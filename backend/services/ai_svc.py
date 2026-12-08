"""AI message generation through any OpenAI-compatible provider (Groq, Gemini, Mistral, or your own endpoint).

Nothing here is canned: with no provider configured the composer refuses and says what to set (`AIUnavailable`). The
provider is chosen on purpose (`AI_PROVIDER`), because what is sent to it leaves this server: the recipient's name and
company, the offer and the goal. Never the e-mail address, the phone number or any other field of the lead.

    AI_PROVIDER  groq | gemini | mistral | custom      (no default: the choice of who receives names is yours)
    AI_API_KEY   the provider's key (never shown, never logged)
    AI_MODEL            optional: overrides the provider's default model (the "main" one)
    AI_MODEL_LIGHT      optional: a lighter model of the SAME provider for the "Rapide" tier (Groq has a default)
    AI_MODEL_PRECISION  optional: a second, more capable model reserved for the best Hot Leads
    AI_BASE_URL         only for `custom`: https://…/v1 (the API root that serves /chat/completions and /models)
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from dataclasses import dataclass
from typing import Any, Optional
from urllib.parse import urlsplit

import requests

logger = logging.getLogger(__name__)

# provider -> (API root, default model). Models change: AI_MODEL overrides; the Settings test checks the model exists
# and, when it does not, lists the ones the key can use. Groq retired its Llama chat models in 2026 (gpt-oss replaced
# them).
PROVIDERS: dict[str, tuple[Optional[str], Optional[str]]] = {
    "groq": ("https://api.groq.com/openai/v1", "openai/gpt-oss-120b"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash"),
    "mistral": ("https://api.mistral.ai/v1", "mistral-small-latest"),
    "custom": (None, None),
}
# provider -> the lighter model of the same provider, used for the "light" tier (short messages). A provider without
# one here uses its main model unless AI_MODEL_LIGHT names one. If the light model is unknown or retired (HTTP 400 or
# 404), the message is asked once from the main model: never the other way round.
LIGHT_MODELS: dict[str, str] = {"groq": "openai/gpt-oss-20b"}
TIERS = ("main", "light")
TIMEOUT = (5, 40)  # connect, read (seconds)
RETRY_PAUSE = 1.0  # seconds before the one retry after a provider-side failure (HTTP 5xx)
MAX_TOKENS = 700
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


class AIUnavailable(Exception):
    """The composer cannot write a real message right now. Never replaced by a canned text that pretends to be one."""

    def __init__(self, code: str, message: str, retry_at: Optional[int] = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retry_at = retry_at


@dataclass(frozen=True)
class AIConfig:
    provider: str
    base_url: str
    model: str
    key: str = ""
    light_model: str = ""  # empty: the light tier uses the main model

    def model_for(self, tier: str = "main") -> str:
        return (self.light_model or self.model) if tier == "light" else self.model

    @property
    def host(self) -> str:
        return urlsplit(self.base_url).hostname or ""


def _read() -> tuple[Optional[AIConfig], Optional[str]]:
    """(config, None) when a provider can be called, else (None, why not): the reason is safe to show."""
    provider = os.environ.get("AI_PROVIDER", "").strip().lower()
    key = os.environ.get("AI_API_KEY", "").strip()
    if not provider:
        return None, "AI_PROVIDER n'est pas défini (groq, gemini, mistral ou custom)"
    if provider not in PROVIDERS:
        return None, f"AI_PROVIDER « {provider} » ne fait pas partie de : {', '.join(PROVIDERS)}"
    if not key:
        return None, "AI_API_KEY n'est pas défini"
    default_url, default_model = PROVIDERS[provider]
    base_url = (os.environ.get("AI_BASE_URL", "").strip() or default_url or "").rstrip("/")
    model = os.environ.get("AI_MODEL", "").strip() or default_model or ""
    if not base_url:
        return None, "AI_BASE_URL n'est pas défini (obligatoire avec AI_PROVIDER=custom)"
    if not model:
        return None, "AI_MODEL n'est pas défini (obligatoire avec AI_PROVIDER=custom)"
    parts = urlsplit(base_url)
    if parts.scheme != "https" and not (parts.scheme == "http" and parts.hostname in LOCAL_HOSTS):
        return None, "AI_BASE_URL doit commencer par https:// (la clé voyage dans chaque requête)"
    if not parts.hostname:
        return None, "AI_BASE_URL n'est pas une adresse valide"
    light = os.environ.get("AI_MODEL_LIGHT", "").strip() or LIGHT_MODELS.get(provider, "")
    return AIConfig(provider, base_url, model, key, light if light != model else ""), None


def config() -> Optional[AIConfig]:
    return _read()[0]


def precision_model() -> Optional[str]:
    """The optional model reserved for the best Hot Leads. None = no precision tier is configured: say so, never
    pretend that a slower model was used. The provider will reject an invalid name (HTTP 404), which fails closed."""
    return os.environ.get("AI_MODEL_PRECISION", "").strip() or None


def status() -> dict[str, Any]:
    """What the AI composer will really do right now. Settings shows this instead of a hard-coded 'ACTIVE'."""
    cfg, reason = _read()
    return {
        "key_configured": bool(os.environ.get("AI_API_KEY", "").strip()),
        "provider": cfg.provider if cfg else (os.environ.get("AI_PROVIDER", "").strip().lower() or None),
        "model": cfg.model if cfg else None,
        "model_light": cfg.model_for("light") if cfg else None,
        "host": cfg.host if cfg else None,
        "active": cfg is not None,
        "mode": "live" if cfg else "off",
        "reason": reason,
    }


def _headers(cfg: AIConfig) -> dict[str, str]:
    return {"Authorization": f"Bearer {cfg.key}", "Content-Type": "application/json"}


def _post(cfg: AIConfig, payload: dict[str, Any]) -> requests.Response:
    return requests.post(
        f"{cfg.base_url}/chat/completions", headers=_headers(cfg), json=payload, timeout=TIMEOUT, allow_redirects=False
    )


def explain_http_error(status_code: int, retry_after: Optional[str] = None) -> tuple[str, str]:
    """(code, message) for a provider's HTTP answer. Only the status is used: a body can echo the request."""
    if status_code in (401, 403):
        return "ai_failed", f"Le fournisseur d'IA a refusé la clé (HTTP {status_code}). Vérifiez AI_API_KEY."
    if status_code == 404:
        return "ai_failed", (
            "Le fournisseur d'IA ne connaît pas ce modèle ou cette adresse (HTTP 404). Le test de Paramètres "
            "> Intégrations "
            "liste les modèles que votre clé peut utiliser : donnez à AI_MODEL l'un d'eux."
        )
    if status_code == 429:
        wait = (
            f" Réessayez dans {retry_after} s."
            if retry_after and retry_after.isdigit()
            else " Réessayez dans un instant."
        )
        return "ai_rate_limited", f"La limite gratuite du fournisseur d'IA est atteinte (HTTP 429).{wait}"
    if status_code == 400:
        return "ai_failed", (
            "Le fournisseur d'IA a refusé la demande (HTTP 400) : le modèle a peut-être été retiré, "
            "ou un réglage n'est "
            "pas accepté. Vérifiez AI_MODEL avec le test de Paramètres > Intégrations. Rien n'a été généré."
        )
    if status_code >= 500:
        return "ai_failed", (
            f"Le fournisseur d'IA est en panne de son côté (HTTP {status_code}), même après un nouvel essai. Rien n'a "
            "été généré : réessayez plus tard."
        )
    return "ai_failed", f"Le fournisseur d'IA a répondu HTTP {status_code}. Rien n'a été généré."


def build_messages(
    recipient_name: str,
    product: str,
    language: str,
    tone: str,
    channel: str,
    goal: Optional[str],
    company: Optional[str],
) -> list[dict[str, str]]:
    """The only data that leaves this server for a message: these fields, never the lead's e-mail or phone."""
    system = (
        "You are an expert B2B outreach copywriter. Write concise, personalised messages. "
        "Use ONLY the facts given below about the recipient and their company: never invent a fact, a figure, an "
        "event or a relationship ('I saw that you…', 'congratulations on…'). "
        "If something is not given, do not mention it. "
        'Output STRICT JSON only: {"subject": string|null, "body": string}. No markdown, no code fences, no commentary.'
    )
    channel_hint = (
        "Format for EMAIL: subject (max 8 words) and body (120-160 words, 2-4 short paragraphs)."
        if channel == "email"
        else "Format for WHATSAPP: subject=null, body under 60 words, friendly, no formal signature."
    )
    user = (
        f"Recipient: {recipient_name}\n"
        f"Company: {company or 'not given'}\n"
        f"Product/Offer: {product}\n"
        f"Goal: {goal or 'book a meeting'}\n"
        f"Tone: {tone}\n"
        f"Language: {language} (write the message in this language)\n"
        f"Channel: {channel}\n"
        f"{channel_hint}\n"
        "Greet the recipient by the name given and tie the offer to the goal. End with a clear single-sentence CTA."
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def parse_answer(raw: str) -> dict[str, Optional[str]]:
    """{"subject", "body", "whatsapp"} from the model's text: JSON (even in a fence or prose), else the text itself as
    the body."""
    text = (raw or "").strip()
    match = re.search(r"\{[\s\S]*\}", text)
    if match:
        try:
            data = json.loads(match.group(0))
            if isinstance(data, dict) and isinstance(data.get("body"), str) and data["body"].strip():
                subject = data.get("subject")
                whatsapp = data.get("whatsapp")
                return {
                    "subject": subject.strip() if isinstance(subject, str) and subject.strip() else None,
                    "body": data["body"].strip(),
                    "whatsapp": whatsapp.strip() if isinstance(whatsapp, str) and whatsapp.strip() else None,
                }
        except ValueError:
            pass
    return {"subject": None, "body": text, "whatsapp": None}


class Generated(str):
    """The provider's text, with the model that really wrote it and the tokens the provider reported (None when it
    reported none: never estimated)."""

    model: str = ""
    tokens: Optional[int] = None


def _ask(cfg: AIConfig, model: str, messages: list[dict[str, str]], max_tokens: int, temperature: float):
    payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "response_format": {"type": "json_object"},
    }
    if "gpt-oss" in model:  # a reasoning model: keep its thinking short, so the answer fits in max_tokens
        payload["reasoning_effort"] = "low"
    response = _post(cfg, payload)
    if response.status_code == 400:  # a provider or model without JSON mode: ask again in plain mode, once
        payload.pop("response_format")
        response = _post(cfg, payload)
    if response.status_code >= 500:  # the provider's own failure: one bounded retry (nothing is stored or spent before)
        time.sleep(RETRY_PAUSE)
        response = _post(cfg, payload)
    return response


def _tokens(data: Any) -> Optional[int]:
    usage = data.get("usage") if isinstance(data, dict) else None
    total = usage.get("total_tokens") if isinstance(usage, dict) else None
    return total if isinstance(total, int) and not isinstance(total, bool) and total >= 0 else None


def _generate_sync(
    cfg: AIConfig,
    messages: list[dict[str, str]],
    max_tokens: Optional[int] = None,
    temperature: Optional[float] = None,
    tier: str = "main",
    explicit_model: Optional[str] = None,
) -> Generated:
    # `explicit_model` is the optional precision tier: it is an internal override, never user input. An invalid
    # precision model is refused by the provider and fails closed (no silent fallback to a weaker model).
    model = explicit_model or cfg.model_for(tier)
    budget, warmth = max_tokens or MAX_TOKENS, 0.7 if temperature is None else temperature
    response = _ask(cfg, model, messages, budget, warmth)
    if explicit_model is None and response.status_code in (400, 404) and model != cfg.model:  # light model retired
        logger.warning(
            "AI provider=%s light model=%s answered HTTP %s: main model used", cfg.provider, model, response.status_code
        )
        model = cfg.model
        response = _ask(cfg, model, messages, budget, warmth)
    if response.status_code != 200:
        # What the operator needs to fix it, in the server log: the provider, the model and the status (never the key
        # nor the body, which can echo the request).
        logger.warning("AI provider=%s model=%s answered HTTP %s", cfg.provider, model, response.status_code)
        after = response.headers.get("Retry-After", "")
        code, message = explain_http_error(response.status_code, after)
        # A provider limit has a known delay; surface it so the UI can say when to try again.
        raise AIUnavailable(code, message, int(after) if code == "ai_rate_limited" and after.isdigit() else None)
    try:
        data = response.json()
        content = data["choices"][0]["message"]["content"]
    except (ValueError, KeyError, IndexError, TypeError):
        raise AIUnavailable("ai_failed", "Le fournisseur d'IA a répondu dans un format que ce serveur ne comprend pas.")
    if not isinstance(content, str) or not content.strip():
        raise AIUnavailable("ai_failed", "Le fournisseur d'IA a renvoyé un message vide. Rien n'a été généré.")
    out = Generated(content)
    out.model, out.tokens = model, _tokens(data)
    return out


async def complete(
    messages: list[dict[str, str]],
    *,
    max_tokens: Optional[int] = None,
    temperature: Optional[float] = None,
    tier: str = "main",
    model: Optional[str] = None,
) -> dict[str, Any]:
    """The provider's answer to `messages` as {"subject", "body", "whatsapp", "usage"}, or `AIUnavailable` saying why
    (not configured, rejected, limit, unreachable). The one place that talks to the provider, for the composer and the
    automatic drafts. `tier` "light" asks the provider's lighter model (see LIGHT_MODELS). `usage` is
    {"model", "tokens"}: the model that really wrote the answer and the tokens the provider reported (or None).
    `model` is an internal override used only for the configured precision tier; never taken from user input.
    """
    cfg, reason = _read()
    if cfg is None:
        raise AIUnavailable(
            "ai_not_configured",
            f"La rédaction par IA est désactivée : {reason}. Écrivez le message vous-même, ou configurez-la "
            f"dans Paramètres > Intégrations.",
        )
    try:
        raw = await asyncio.to_thread(
            _generate_sync,
            cfg,
            messages,
            max_tokens,
            temperature,
            tier if tier in TIERS else "main",
            model,
        )  # blocking socket: never on the event loop
    except AIUnavailable:
        raise
    except requests.Timeout:
        raise AIUnavailable("ai_timeout", "Le fournisseur d'IA n'a pas répondu à temps. Rien n'a été généré.")
    except requests.RequestException as exc:
        logger.warning("AI provider unreachable: %s", type(exc).__name__)
        raise AIUnavailable("ai_unreachable", "Le fournisseur d'IA est injoignable. Rien n'a été généré.")
    return {**parse_answer(raw), "usage": {"model": raw.model, "tokens": raw.tokens}}


async def generate_message(
    recipient_name: str,
    product: str,
    language: str = "en",
    tone: str = "professional",
    channel: str = "email",
    goal: str | None = None,
    company: str | None = None,
    style: Any = None,
) -> dict:
    """A message from the provider, or `AIUnavailable` saying why (not configured, rejected, limit, unreachable).
    `style`: the outreach model (services/outreach_os/credits.py) whose length and tone are asked for."""
    messages = build_messages(recipient_name, product, language, tone, channel, goal, company)
    if style is not None:
        from services.outreach_os.credits import with_instruction

        messages = with_instruction(messages, style)
    answer = await complete(
        messages,
        max_tokens=getattr(style, "max_tokens", None),
        temperature=getattr(style, "temperature", None),
        tier=getattr(style, "tier", "main"),
    )
    return {
        "subject": answer.get("subject") if channel == "email" else None,
        "body": answer.get("body") or "",
        "whatsapp": answer.get("whatsapp"),
        "language": language,
        "usage": answer.get("usage"),  # {"model", "tokens"}: recorded with the credits, never sent back to the browser
    }
