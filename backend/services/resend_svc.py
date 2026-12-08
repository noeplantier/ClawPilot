"""Resend e-mail adapter: the HTTP API (port 443), the real channel behind `ChannelAdapter` where outbound SMTP ports
are closed (a free Render instance blocks 25, 465 and 587). Chosen first when its key is set (see mail_provider).

Without `RESEND_API_KEY`, `adapter_from_env()` returns None and the caller falls back to Brevo, then SMTP, or refuses
(fail closed); dispatch only uses a real adapter while `FEATURE_LIVE_SENDING` is on. The same rules as `smtp_svc` and
`brevo_svc`:

- One recipient per message, plain text, the List-Unsubscribe headers carried as they are.
- The key is never logged, returned, or part of `repr`; a provider's body is never echoed (it can repeat the request).
- A refusal (HTTP 4xx/5xx) is `failed`. A network error after the request was sent, where we cannot know whether Resend
  accepted the message, is `unknown`: the caller keeps the message in `sending` and never retries it by itself.
- While the sandbox is on, any recipient outside the allowlist is refused here too (dispatch checks first).

    RESEND_API_KEY          required (Resend > API Keys); sender OUTREACH_SENDER_*, on a domain verified in Resend
    RESEND_WEBHOOK_SECRET   optional (Resend > Webhooks, « whsec_… »): signs the bounce and complaint events
                            posted to /api/webhooks/resend (`verify_webhook`); production refuses them without it

Resend's own limits (the free plan's daily cap) and terms apply: a quota left is not an authorization to send.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import logging
import os
import re
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Optional

import requests

from services import feature_flags
from services.outreach_os import sandbox
from services.outreach_os.channels import AUTH_FAILED, ChannelMessage, SendResult
from services.outreach_os.normalize import normalize_email

logger = logging.getLogger(__name__)

API_ROOT = "https://api.resend.com"
HOST = "api.resend.com"
USER_AGENT = "Plantiers-OutreachOS/1.0"
TIMEOUT = (5, 20)  # connect, read (seconds)
WEBHOOK_TOLERANCE = 300  # seconds: an event signed longer ago (or ahead) than this is refused (replay)


@dataclass(frozen=True)
class ResendConfig:
    api_key: str = field(repr=False)

    @classmethod
    def from_env(cls) -> Optional["ResendConfig"]:
        key = os.environ.get("RESEND_API_KEY", "").strip()
        return cls(key) if key else None


def is_configured() -> bool:
    return ResendConfig.from_env() is not None


def payload_for(message: ChannelMessage, recipient: str) -> dict[str, Any]:
    """The JSON Resend receives: one recipient, plain text, the unsubscribe headers. Pure."""
    sender = normalize_email(message.sender_email) or ""
    name = re.sub(r"[<>\"\r\n]", "", message.sender_name or "").strip()  # « Name <address> », as Resend documents it
    return {
        "from": f"{name} <{sender}>" if name else sender,
        "to": [recipient],
        "reply_to": sender,
        "subject": message.subject,
        "text": message.body,
        "headers": dict(message.headers),
    }


class ResendEmailAdapter:
    """Sends one message through Resend's API. Implements `ChannelAdapter`."""

    channel = "email"
    name = "resend"
    dry_run = False

    def __init__(
        self,
        config: ResendConfig,
        allowlist: Optional[tuple[str, ...]] = None,
        post: Callable[..., Any] = requests.post,
    ) -> None:
        self._config = config
        self._allowlist = allowlist  # None = sandbox off; a tuple (possibly empty) = only these recipients
        self._post = post

    def send(self, message: ChannelMessage) -> SendResult:
        recipient = normalize_email(message.to)
        if recipient is None or "," in message.to:
            return SendResult("failed", None, "invalid recipient address (one recipient per message)", simulated=False)
        if self._allowlist is not None and not sandbox.is_allowed(recipient, self._allowlist):
            return SendResult("failed", None, "recipient is not on the sandbox allowlist", simulated=False)
        if not message.subject.strip() or not message.body.strip():
            return SendResult("failed", None, "empty subject or body", simulated=False)
        if "List-Unsubscribe" not in message.headers:
            return SendResult("failed", None, "missing List-Unsubscribe header", simulated=False)
        if not normalize_email(message.sender_email):
            return SendResult("failed", None, "the sender address (OUTREACH_SENDER_*) is not valid", simulated=False)
        try:
            response = self._post(
                f"{API_ROOT}/emails",
                headers={
                    "Authorization": f"Bearer {self._config.api_key}",
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "User-Agent": USER_AGENT,
                },
                json=payload_for(message, recipient),
                timeout=TIMEOUT,
                allow_redirects=False,
            )
        except requests.ConnectTimeout:
            return SendResult("failed", None, "Resend could not be reached (timeout before sending)", simulated=False)
        except requests.ConnectionError as exc:
            if _before_sending(exc):
                return SendResult("failed", None, "Resend could not be reached", simulated=False)
            return SendResult("unknown", None, "the connection to Resend was lost while sending", simulated=False)
        except requests.Timeout:  # the request left; Resend may have accepted it
            return SendResult(
                "unknown", None, "Resend did not answer in time after the message was sent", simulated=False
            )
        except requests.RequestException as exc:
            return SendResult("failed", None, f"Resend request failed ({type(exc).__name__})", simulated=False)
        code = int(response.status_code)
        if code in (200, 201, 202):
            try:
                message_id = str((response.json() or {}).get("id") or "") or None
            except ValueError:
                message_id = None
            return SendResult("sent", message_id, None, simulated=False)
        error_name, error_reason = _extract_error(response)
        # Only safe status, error name, and classified reason are logged: never the key, recipient, or raw body.
        logger.warning(
            "Resend answered HTTP %s (name=%s, reason=%s)", code, error_name or "unknown", error_reason or "-"
        )
        return SendResult(
            "failed", None, explain(code, error_name=error_name, error_reason=error_reason), simulated=False
        )


def _extract_error(response: Any) -> tuple[str, str]:
    """Safely classify Resend's JSON error (`name` + non-PII reason category) without echoing keys or recipient data."""
    try:
        payload = response.json()
    except Exception:  # noqa: BLE001 (non-JSON response such as Cloudflare WAF HTML)
        return "waf_or_non_json", "non_json_response"
    if not isinstance(payload, dict):
        return "", ""
    raw_name = payload.get("name")
    name = raw_name if isinstance(raw_name, str) and re.fullmatch(r"[a-z_]{1,40}", raw_name) else ""
    msg = str(payload.get("message") or "").lower()
    if "not verified" in msg or "unverified" in msg:
        return name, "domain_unverified"
    if "own email" in msg or "testing emails" in msg or "onboarding@resend.dev" in msg:
        return name, "sandbox_own_email_only"
    if "restricted" in msg or name == "restricted_api_key":
        return name or "restricted_api_key", "restricted_api_key"
    if "invalid" in msg and ("key" in msg or name == "invalid_api_key"):
        return name or "invalid_api_key", "invalid_api_key"
    if "domain" in msg:
        return name, "domain_issue"
    return name, ""


def _before_sending(exc: requests.ConnectionError) -> bool:
    """True when the connection never opened (DNS, refused): nothing can have reached Resend."""
    text = repr(exc)
    return any(word in text for word in ("NameResolution", "Failed to establish", "ConnectionRefused"))


def explain(code: int, *, error_name: str = "", error_reason: str = "") -> str:
    if code in (401, 403):
        if error_reason == "domain_unverified":
            return (
                f"{AUTH_FAILED} (Resend HTTP {code}): the sender domain in OUTREACH_SENDER_EMAIL is not verified in "
                "Resend > Domains (check DNS SPF/DKIM records)"
            )
        if error_reason == "sandbox_own_email_only":
            return (
                f"{AUTH_FAILED} (Resend HTTP {code}): Resend testing mode only permits sending to your own verified "
                "account email until a sending domain is verified"
            )
        if error_reason == "restricted_api_key":
            return f"{AUTH_FAILED} (Resend HTTP {code}): RESEND_API_KEY lacks sending permission (restricted API key)"
        if error_reason == "invalid_api_key":
            return f"{AUTH_FAILED} (Resend HTTP {code}): RESEND_API_KEY was rejected by Resend (invalid API key)"
        if error_reason == "non_json_response":
            return (
                f"{AUTH_FAILED} (Resend HTTP {code}): Resend edge/WAF rejected the request; verify RESEND_API_KEY, "
                "sender domain verification, and User-Agent"
            )
        return (
            f"{AUTH_FAILED} (Resend HTTP {code}): Resend rejected the key or the sender: check RESEND_API_KEY and that "
            "the sender's domain is verified in Resend"
        )
    if code == 422:
        return "Resend refused the message (HTTP 422): the sender's domain may not be verified, or a field is invalid"
    if code == 429:
        return "Resend's sending limit is reached (HTTP 429: rate or daily quota): try again later"
    if code >= 500:
        return f"Resend is failing on its side (HTTP {code}): nothing was resent"
    return f"Resend answered HTTP {code}"


def adapter_from_env(extra_allowed: tuple[str, ...] = ()) -> Optional[ResendEmailAdapter]:
    """The configured adapter, or None. While the sandbox is on it only writes to the allowlist (+ `extra_allowed`)."""
    config = ResendConfig.from_env()
    if config is None:
        return None
    return ResendEmailAdapter(
        config, (*feature_flags.live_allowlist(), *extra_allowed) if feature_flags.sandbox() else None
    )


# ---------------------------------------------------------------------------------------------- webhook signature
def webhook_secret() -> str:
    return os.environ.get("RESEND_WEBHOOK_SECRET", "").strip()


def verify_webhook(body: bytes, headers: Mapping[str, str], secret: str, *, now: int) -> bool:
    """Resend signs its webhooks the Svix way: HMAC-SHA256, keyed by the base64 part of `whsec_…`, over
    `{svix-id}.{svix-timestamp}.{raw body}`, sent as space-separated `v1,<base64>` entries. Pure (`now` in seconds);
    constant-time comparison; refuses a missing header, an unusable secret and a timestamp outside the tolerance."""
    msg_id, stamp, signatures = (headers.get(h) for h in ("svix-id", "svix-timestamp", "svix-signature"))
    if not (secret and msg_id and stamp and signatures):
        return False
    try:
        key = base64.b64decode(secret.removeprefix("whsec_"), validate=True)
        sent_at = int(stamp)
    except (ValueError, binascii.Error):
        return False
    if not key or abs(now - sent_at) > WEBHOOK_TOLERANCE:
        return False
    signed = msg_id.encode() + b"." + stamp.encode() + b"." + body
    expected = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest()).decode()
    for entry in signatures.split():
        version, _, value = entry.partition(",")
        if version == "v1" and hmac.compare_digest(value, expected):
            return True
    return False
