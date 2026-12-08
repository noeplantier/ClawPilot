"""Official Meta WhatsApp Business Platform / Cloud API adapter.

Uses Graph API v21.0 (`https://graph.facebook.com/v21.0/{phone_number_id}/messages`).
Never simulates a send: when credentials are missing, refuses explicitly and returns a setup checklist.
Respects SEND_KILL_SWITCH and OUTREACH_SANDBOX / OUTREACH_LIVE_PHONES.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

import requests

from services import feature_flags
from services.outreach_os.normalize import normalize_phone

logger = logging.getLogger(__name__)

GRAPH_ROOT = "https://graph.facebook.com/v21.0"
TIMEOUT = (5, 20)


@dataclass(frozen=True)
class WhatsAppCloudConfig:
    access_token: str = field(repr=False)
    phone_number_id: str
    waba_id: str = ""
    app_secret: str = field(default="", repr=False)
    verify_token: str = field(default="", repr=False)
    default_template: str = ""
    default_language: str = "fr"

    @classmethod
    def from_env(cls) -> Optional["WhatsAppCloudConfig"]:
        token = os.environ.get("WHATSAPP_ACCESS_TOKEN", "").strip()
        phone_id = os.environ.get("WHATSAPP_PHONE_NUMBER_ID", "").strip()
        if not token or not phone_id:
            return None
        return cls(
            access_token=token,
            phone_number_id=phone_id,
            waba_id=os.environ.get("WHATSAPP_BUSINESS_ACCOUNT_ID", "").strip(),
            app_secret=os.environ.get("WHATSAPP_APP_SECRET", "").strip(),
            verify_token=os.environ.get("WHATSAPP_VERIFY_TOKEN", "").strip(),
            default_template=os.environ.get("WHATSAPP_TEMPLATE_NAME", "").strip(),
            default_language=os.environ.get("WHATSAPP_TEMPLATE_LANG", "fr").strip() or "fr",
        )


def is_configured() -> bool:
    return WhatsAppCloudConfig.from_env() is not None


def app_secret() -> str:
    return os.environ.get("WHATSAPP_APP_SECRET", "").strip()


def verify_token() -> str:
    return os.environ.get("WHATSAPP_VERIFY_TOKEN", "").strip()


def verify_challenge(
    mode: Optional[str], token: Optional[str], challenge: Optional[str], expected: str
) -> Optional[str]:
    if mode != "subscribe" or not expected or not token or not challenge:
        return None
    if not hmac.compare_digest(token, expected):
        return None
    return challenge


def verify_webhook_signature(raw_body: bytes, signature_header: Optional[str], secret: Optional[str] = None) -> bool:
    """Verify Meta `X-Hub-Signature-256: sha256=<hex>` using HMAC-SHA256."""
    sec = app_secret() if secret is None else secret
    if not sec or not signature_header or not signature_header.startswith("sha256="):
        return False
    provided = signature_header[7:].strip().lower()
    expected = hmac.new(sec.encode("utf-8"), raw_body, hashlib.sha256).hexdigest().lower()
    return hmac.compare_digest(provided, expected)


def setup_checklist() -> list[dict[str, Any]]:
    """Explicit readiness items for the official WhatsApp Business Platform."""
    env = os.environ
    items = [
        (
            "WHATSAPP_ACCESS_TOKEN",
            "Jeton d'accès Meta Cloud API (System User)",
            bool(env.get("WHATSAPP_ACCESS_TOKEN", "").strip()),
        ),
        (
            "WHATSAPP_PHONE_NUMBER_ID",
            "Identifiant du numéro WhatsApp Business",
            bool(env.get("WHATSAPP_PHONE_NUMBER_ID", "").strip()),
        ),
        (
            "WHATSAPP_BUSINESS_ACCOUNT_ID",
            "Identifiant WABA (liste des modèles approuvés)",
            bool(env.get("WHATSAPP_BUSINESS_ACCOUNT_ID", "").strip()),
        ),
        (
            "WHATSAPP_APP_SECRET",
            "Secret d'application Meta (signature webhook HMAC-SHA256)",
            bool(env.get("WHATSAPP_APP_SECRET", "").strip()),
        ),
        (
            "WHATSAPP_VERIFY_TOKEN",
            "Jeton de vérification GET /api/webhooks/whatsapp",
            bool(env.get("WHATSAPP_VERIFY_TOKEN", "").strip()),
        ),
        (
            "WHATSAPP_TEMPLATE_NAME",
            "Nom du modèle Meta approuvé (conversation initiée)",
            bool(env.get("WHATSAPP_TEMPLATE_NAME", "").strip()),
        ),
    ]
    return [{"variable": var, "label": label, "configured": ok} for var, label, ok in items]


def payload_for(
    to_e164: str,
    body: str,
    *,
    template_name: Optional[str] = None,
    template_language: str = "fr",
    template_params: Optional[list[str]] = None,
) -> dict[str, Any]:
    """Build Meta Cloud API /messages payload (template when required/specified, else text)."""
    to_digits = to_e164.lstrip("+")
    if template_name:
        components: list[dict[str, Any]] = []
        if template_params:
            components.append(
                {
                    "type": "body",
                    "parameters": [{"type": "text", "text": str(p)[:1024]} for p in template_params],
                }
            )
        tpl: dict[str, Any] = {"name": template_name, "language": {"code": template_language}}
        if components:
            tpl["components"] = components
        return {"messaging_product": "whatsapp", "to": to_digits, "type": "template", "template": tpl}
    return {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": to_digits,
        "type": "text",
        "text": {"preview_url": False, "body": body},
    }


def send_whatsapp(
    to_number: str,
    body: str,
    *,
    template_name: Optional[str] = None,
    template_language: Optional[str] = None,
    template_params: Optional[list[str]] = None,
    post: Callable[..., Any] = requests.post,
) -> dict[str, Any]:
    """Send one WhatsApp message via official Meta Cloud API. Never simulates success."""
    if feature_flags.kill_switch():
        return {
            "status": "failed",
            "provider_id": None,
            "error": "sending halted by the kill switch",
            "provider": "whatsapp_cloud",
        }
    normalized = normalize_phone(to_number)
    if normalized is None:
        return {
            "status": "failed",
            "provider_id": None,
            "error": "invalid E.164 phone number",
            "provider": "whatsapp_cloud",
        }
    if feature_flags.sandbox() and normalized not in feature_flags.live_phones():
        return {
            "status": "failed",
            "provider_id": None,
            "error": "sandbox: this number is not in OUTREACH_LIVE_PHONES, so nothing was sent",
            "provider": "whatsapp_cloud",
        }
    cfg = WhatsAppCloudConfig.from_env()
    if cfg is None:
        return {
            "status": "failed",
            "provider_id": None,
            "error": "WhatsApp Cloud API is not configured (WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID)",
            "provider": "whatsapp_cloud",
        }
    tpl = (template_name or cfg.default_template or "").strip() or None
    lang = (template_language or cfg.default_language or "fr").strip()
    if not tpl and not (body or "").strip():
        return {
            "status": "failed",
            "provider_id": None,
            "error": "empty WhatsApp message body",
            "provider": "whatsapp_cloud",
        }

    try:
        response = post(
            f"{GRAPH_ROOT}/{cfg.phone_number_id}/messages",
            headers={"Authorization": f"Bearer {cfg.access_token}", "Content-Type": "application/json"},
            json=payload_for(
                normalized, body, template_name=tpl, template_language=lang, template_params=template_params
            ),
            timeout=TIMEOUT,
            allow_redirects=False,
        )
    except requests.Timeout:
        return {
            "status": "failed",
            "provider_id": None,
            "error": "WhatsApp Cloud API timed out",
            "provider": "whatsapp_cloud",
        }
    except requests.RequestException as exc:
        return {
            "status": "failed",
            "provider_id": None,
            "error": f"WhatsApp Cloud API request failed ({type(exc).__name__})",
            "provider": "whatsapp_cloud",
        }

    code = int(response.status_code)
    if 200 <= code < 300:
        try:
            msgs = (response.json() or {}).get("messages") or []
            wamid = str(msgs[0].get("id") or "") or None if msgs else None
        except (ValueError, IndexError, KeyError, TypeError):
            wamid = None
        return {"status": "sent", "provider_id": wamid, "error": None, "provider": "whatsapp_cloud"}

    err_code = None
    try:
        err_obj = (response.json() or {}).get("error") or {}
        err_code = err_obj.get("code")
    except Exception:  # noqa: BLE001
        err_obj = {}
    logger.warning("WhatsApp Cloud API answered HTTP %s (code=%s)", code, err_code)
    if code in (401, 403):
        return {
            "status": "failed",
            "provider_id": None,
            "error": f"WhatsApp Cloud API rejected credentials (HTTP {code}): check WHATSAPP_ACCESS_TOKEN",
            "provider": "whatsapp_cloud",
        }
    return {
        "status": "failed",
        "provider_id": None,
        "error": f"WhatsApp Cloud API refused the message (HTTP {code}"
        + (f", code {err_code}" if err_code else "")
        + ")",
        "provider": "whatsapp_cloud",
    }


def list_templates(get: Callable[..., Any] = requests.get) -> dict[str, Any]:
    """List approved Meta WhatsApp templates for the configured WABA (read-only)."""
    cfg = WhatsAppCloudConfig.from_env()
    if cfg is None or not cfg.waba_id:
        return {
            "configured": False,
            "templates": [],
            "reason": "WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_BUSINESS_ACCOUNT_ID are required",
        }
    try:
        response = get(
            f"{GRAPH_ROOT}/{cfg.waba_id}/message_templates",
            params={"status": "APPROVED", "limit": 50},
            headers={"Authorization": f"Bearer {cfg.access_token}", "Accept": "application/json"},
            timeout=(5, 15),
            allow_redirects=False,
        )
    except requests.RequestException as exc:
        return {"configured": True, "templates": [], "reason": f"Request failed ({type(exc).__name__})"}
    if response.status_code != 200:
        return {"configured": True, "templates": [], "reason": f"Meta API answered HTTP {response.status_code}"}
    rows = (response.json() or {}).get("data") or []
    templates = [
        {
            "name": str(r.get("name") or ""),
            "language": str(r.get("language") or ""),
            "category": str(r.get("category") or ""),
            "status": str(r.get("status") or ""),
        }
        for r in rows
        if isinstance(r, dict) and r.get("name")
    ]
    return {"configured": True, "templates": templates, "reason": None}
