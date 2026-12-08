"""Channel adapters: the only place a message could ever leave the system.

`ChannelAdapter` is a Protocol. `DryRunEmailAdapter` validates the message and returns a deterministic result, and never
opens a socket. The real one (`services/smtp_svc.SmtpEmailAdapter`) is injected by the caller, so this module stays free
of I/O. Switching on live sending without a real adapter must fail closed (see `select_adapter`).
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from typing import Protocol

from services.outreach_os.normalize import normalize_email

_UNSUBSCRIBE_URL = re.compile(r"https?://\S+/api/unsubscribe/\S+")

# Every adapter starts the error of a refused key or account (SMTP 535, HTTP 401/403) with these words, so the mandate's
# fixed "authentication error" stop (`mandate_repo.auth_error_since`) sees it whichever provider carried the message.
AUTH_FAILED = "authentication failed"

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_TOKEN = re.compile(r"\b[A-Za-z0-9_\-]{32,}\b")  # anything shaped like a key or a token


def provider_reason(body: object, limit: int = 240) -> str | None:
    """The reason a provider gave for refusing a message (its JSON `message`), safe to store and to show: every e-mail
    address and anything shaped like a key is masked, and it is cut to `limit` characters. None when there is none."""
    if not isinstance(body, dict):
        return None
    message = body.get("message")
    if not isinstance(message, str) or not message.strip():
        return None
    text = _TOKEN.sub("[…]", _EMAIL.sub("[adresse]", " ".join(message.split())))
    return text if len(text) <= limit else text[: limit - 1] + "…"


@dataclass(frozen=True)
class ChannelMessage:
    to: str
    subject: str
    body: str
    sender_name: str
    sender_email: str
    idempotency_key: str
    headers: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class SendResult:
    status: str  # "sent" | "failed" | "unknown" (a real adapter lost the connection mid-send: never retry blindly)
    provider_id: str | None
    error: str | None = None
    simulated: bool = True


class ChannelAdapter(Protocol):
    channel: str
    name: str
    dry_run: bool

    def send(self, message: ChannelMessage) -> SendResult: ...


def unsubscribe_headers(unsubscribe_url: str) -> dict[str, str]:
    """RFC 8058 one-click unsubscribe headers, so mail clients can offer a native 'unsubscribe' button."""
    return {"List-Unsubscribe": f"<{unsubscribe_url}>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}


def find_unsubscribe_url(body: str) -> str | None:
    match = _UNSUBSCRIBE_URL.search(body)
    return match.group(0).rstrip(".,)") if match else None


class DryRunEmailAdapter:
    """Deterministic local provider simulator. Nothing leaves the process."""

    channel = "email"
    name = "dry_run_email"
    dry_run = True

    def __init__(self, outcome: str = "accepted") -> None:
        if outcome not in {"accepted", "rejected", "failure"}:
            raise ValueError("dry-run outcome must be accepted, rejected, or failure")
        self.outcome = outcome

    def send(self, message: ChannelMessage) -> SendResult:
        if normalize_email(message.to) is None:
            return SendResult("failed", None, "invalid recipient address")
        if not message.subject.strip() or not message.body.strip():
            return SendResult("failed", None, "empty subject or body")
        if "List-Unsubscribe" not in message.headers:
            return SendResult("failed", None, "missing List-Unsubscribe header")
        digest = hashlib.sha256(message.idempotency_key.encode()).hexdigest()[:16]
        provider_id = f"dryrun-{digest}"
        if self.outcome == "rejected":
            return SendResult("failed", provider_id, "simulated provider rejection")
        if self.outcome == "failure":
            return SendResult("failed", provider_id, "simulated provider failure")
        return SendResult("sent", provider_id)


class LiveSendingNotAvailable(RuntimeError):
    """Live sending was requested but no real adapter is implemented: refuse instead of falling back silently."""


def select_adapter(
    channel: str,
    *,
    live_sending_enabled: bool,
    live_adapter: ChannelAdapter | None = None,
    dry_run_outcome: str | None = None,
) -> ChannelAdapter:
    """Dry-run unless live sending is on; live needs a configured real adapter, else it refuses (fail closed)."""
    if channel != "email":
        raise LiveSendingNotAvailable(f"le canal « {channel} » n'a pas d'adaptateur")
    if live_sending_enabled:
        if dry_run_outcome is not None:
            raise LiveSendingNotAvailable("dry-run outcomes are only available while live sending is off")
        if live_adapter is None:
            raise LiveSendingNotAvailable(
                "Envoi refusé : FEATURE_LIVE_SENDING est activé mais les réglages SMTP sont incomplets "
                "(SMTP_HOST, SMTP_USERNAME, SMTP_PASSWORD)"
            )
        return live_adapter
    return DryRunEmailAdapter(outcome=dry_run_outcome or "accepted")
