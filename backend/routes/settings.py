"""Settings — integration status, computed from the real configuration of this server (nothing hard-coded).

`GET /settings/integrations` returns one entry per integration (`items`) plus the older per-provider blocks.
`POST /settings/integrations/{id}/test` runs the read-only live check of one integration (owner/admin, rate limited).
Only variable NAMES are ever returned, never a value.
"""

import asyncio
import os
import time
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from db.session import get_db_session
from db.url import describe_database
from deps import get_current_user, require_roles
from models import (
    AIStatus,
    IntegrationSettings,
    IntegrationTestOut,
    OfferCaseOut,
    OfferIn,
    OfferItemIn,
    OfferOut,
    OffersIn,
    OffersOut,
    OutreachStatus,
    WebhookStatus,
)
from repositories import audit_repo, draft_job_repo
from services import (
    ai_svc,
    brevo_svc,
    draft_runner,
    feature_flags,
    imap_svc,
    integration_checks,
    integrations_status,
    mail_diagnostics,
    overpass_svc,
    resend_svc,
    sendgrid_svc,
    smtp_svc,
    twilio_svc,
    whatsapp_cloud_svc,
)
from services.outreach_os import ai_draft
from services.outreach_os.drafts import SenderIdentity
from services.rate_limit import AttemptLimiter

router = APIRouter(prefix="/settings", tags=["settings"])
decider = require_roles("owner", "admin")
_test_limiter = AttemptLimiter(10, 60.0)


def _env_set() -> frozenset[str]:
    return frozenset(n for n in integrations_status.TRACKED_ENV if os.environ.get(n, "").strip())


async def _ping(session: AsyncSession) -> tuple[bool, int | None]:
    started = time.monotonic()
    try:
        await session.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001 (an unreachable database is the fact to report)
        await session.rollback()
        return False, None
    return True, int((time.monotonic() - started) * 1000)


@router.get("/integrations", response_model=IntegrationSettings)
async def integrations(user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)):
    sender = SenderIdentity.from_env()
    smtp = smtp_svc.status()
    imap = imap_svc.status()
    ai = ai_svc.status()
    db = describe_database()
    db_ok, db_latency = await _ping(session)
    production = os.environ.get("APP_ENV", "").lower() == "production"
    catalog = integrations_status.build(
        integrations_status.Facts(
            env_set=_env_set(),
            app_env=os.environ.get("APP_ENV", ""),
            public_base_url=os.environ.get("PUBLIC_BASE_URL") or None,
            database_kind=db["kind"],
            database_port=db["port"],
            database_ok=db_ok,
            database_latency_ms=db_latency,
            overpass_hosts=tuple(e.split("//", 1)[1].split("/", 1)[0] for e in overpass_svc.endpoints()),
            overpass_cooling=tuple(overpass_svc.cooling_hosts()),
            live_sending=feature_flags.is_enabled("live_sending"),
            external_sources=feature_flags.is_enabled("external_sources"),
            kill_switch=feature_flags.kill_switch(),
            sandbox=feature_flags.sandbox(),
            allowlist_size=len(feature_flags.live_allowlist()),
            phones_size=len(feature_flags.live_phones()),
            test_sink=feature_flags.test_sink(),
            sender_configured=sender is not None,
            sender_email=sender.reply_to if sender else None,
            resend_configured=resend_svc.is_configured(),
            resend_webhook_configured=bool(resend_svc.webhook_secret()),
            brevo_configured=brevo_svc.is_configured(),
            smtp_configured=smtp["configured"],
            smtp_host=smtp["host"],
            smtp_security=smtp["security"],
            imap_configured=imap["configured"],
            imap_host=imap["host"],
            sendgrid_configured=sendgrid_svc.is_configured(),
            sendgrid_from=os.environ.get("SENDGRID_FROM_EMAIL") or None,
            twilio_configured=twilio_svc.is_configured(),
            twilio_from=os.environ.get("TWILIO_WHATSAPP_FROM") or None,
            twilio_sid_is_account=(twilio_svc.SID or "").startswith("AC"),
            twilio_signature_ready=bool(twilio_svc.TOKEN),
            whatsapp_cloud_configured=whatsapp_cloud_svc.is_configured(),
            whatsapp_cloud_webhook_ready=bool(whatsapp_cloud_svc.app_secret() and whatsapp_cloud_svc.verify_token()),
            sendgrid_signature_ready=bool(sendgrid_svc.WEBHOOK_PUBLIC_KEY),
            ai=ai,
        )
    )
    return IntegrationSettings(
        sendgrid_from_email=os.environ.get("SENDGRID_FROM_EMAIL") or None,
        twilio_whatsapp_from=os.environ.get("TWILIO_WHATSAPP_FROM") or None,
        twilio_account_sid_configured=twilio_svc.is_configured(),
        sendgrid_configured=sendgrid_svc.is_configured(),
        ai=AIStatus(**ai),
        outreach=OutreachStatus(
            dry_run=feature_flags.dry_run(),
            live_sending_flag=feature_flags.is_enabled("live_sending"),
            kill_switch=feature_flags.kill_switch(),
            sender_configured=sender is not None,
            sender_email=sender.reply_to if sender else None,
            smtp_configured=smtp["configured"],
            smtp_host=smtp["host"],
            imap_configured=imap["configured"],
            imap_host=imap["host"],
            sandbox=feature_flags.sandbox(),
            allowlist_size=len(feature_flags.live_allowlist()),
        ),
        webhooks=WebhookStatus(
            production=production,
            twilio_signature_ready=bool(twilio_svc.TOKEN),
            twilio_webhook_url_set=bool(os.environ.get("TWILIO_WEBHOOK_URL")),
            sendgrid_signature_ready=bool(sendgrid_svc.WEBHOOK_PUBLIC_KEY),
        ),
        items=catalog["items"],
        counts=catalog["counts"],
        generated_at=datetime.now(timezone.utc),
    )


def _checks() -> dict:
    """The server-side checks by integration id. A function, so tests can swap it for offline replays."""
    return {
        "osm": integration_checks.osm,
        "registry": integration_checks.registry,
        "resend": integration_checks.resend,
        "brevo": integration_checks.brevo,
        "smtp": integration_checks.smtp,
        "imap": integration_checks.imap,
        "sendgrid": integration_checks.sendgrid,
        "whatsapp_cloud": integration_checks.whatsapp_cloud,
        "twilio": integration_checks.twilio,
        "ai": integration_checks.ai,
    }


@router.post("/integrations/{item_id}/test", response_model=IntegrationTestOut)
async def test_integration(
    item_id: str, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    if item_id in integrations_status.BROWSER_TESTS:
        raise HTTPException(status_code=400, detail="Ce service est appelé depuis votre navigateur : il se teste là")
    if item_id not in integrations_status.TESTABLE:
        raise HTTPException(status_code=404, detail="Pas de test réel pour cette intégration")
    key = str(uuid.UUID(user["org_id"]))
    wait = _test_limiter.retry_after(key)
    if wait:
        raise HTTPException(
            status_code=429, detail="Limite de tests atteinte : attendez une minute", headers={"Retry-After": str(wait)}
        )
    _test_limiter.record(key)
    if item_id == "database":
        ok, latency = await _ping(session)
        result = integration_checks.database(
            latency, None if ok else "La base de données n'a pas répondu à une requête."
        )
    else:
        result = await asyncio.to_thread(_checks()[item_id])  # blocking sockets: never on the event loop
    return IntegrationTestOut(id=item_id, checked_at=datetime.now(timezone.utc), **result)


def _diagnostics_inputs():
    """What the diagnosis reads: this server's own mailbox settings (a function, so tests can swap the whole run)."""
    sender = SenderIdentity.from_env()
    inputs: dict = {
        "smtp_config": smtp_svc.SmtpConfig.from_env(),
        "imap_config": imap_svc.ImapConfig.from_env(),
        "sender_email": sender.reply_to if sender else None,
    }
    if feature_flags.test_sink():  # automated tests: no real DNS query, whatever the machine can reach

        def _no_dns(name: str) -> list[str]:
            raise mail_diagnostics.DnsError("disabled while OUTREACH_TEST_SINK is on")

        inputs["txt"] = _no_dns
    return inputs


@router.post("/email/diagnostics")
async def email_diagnostics(user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)):
    """Technical diagnosis of the mailbox (names, ports, TLS, sign-in, read-only IMAP folder, SPF/DKIM/DMARC).

    Nothing is sent. It signs in to the real mailbox, so it only runs when an owner or administrator asks for it here:
    never on a schedule, never as a side effect of opening a page."""
    key = str(uuid.UUID(user["org_id"]))
    wait = _test_limiter.retry_after(key)
    if wait:
        raise HTTPException(
            status_code=429, detail="Limite de tests atteinte : attendez une minute", headers={"Retry-After": str(wait)}
        )
    _test_limiter.record(key)
    try:
        result = await asyncio.wait_for(asyncio.to_thread(lambda: mail_diagnostics.run(**_diagnostics_inputs())), 90)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Le diagnostic a pris trop de temps : un serveur ne répond pas")
    await audit_repo.log(
        session,
        uuid.UUID(user["org_id"]),
        action="email.diagnostics",
        resource_type="mailbox",
        actor_user_id=uuid.UUID(user["id"]),
        diff={"failed": result["failed"], "warnings": result["warnings"]},  # counts only: no host, no address
    )
    return result


@router.get("/offer", response_model=OfferOut)
async def get_offer(user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)):
    """The offer the automatic drafts talk about. Nothing is invented: `configured: false` until it is complete."""
    offer = ai_draft.valid_offer(await draft_job_repo.offer_of(session, uuid.UUID(user["org_id"])))
    return OfferOut(configured=offer is not None, offer=OfferIn(**offer) if offer else None)


@router.put("/offer", response_model=OfferOut)
async def put_offer(payload: OfferIn, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)):
    """Save the offer, then prepare the drafts of the prospects that were waiting for it (in the background)."""
    account_id = uuid.UUID(user["org_id"])
    offer = ai_draft.valid_offer(payload.model_dump())
    if offer is None:
        raise HTTPException(status_code=422, detail="L'offre est incomplète")
    stored = ai_draft.valid_offers(await draft_job_repo.offer_of(session, account_id))
    if stored and stored["default"] != ai_draft.SINGLE:
        # three offers are kept: this older screen edits the default one only, never erases the others
        offers = {k: dict(v) for k, v in stored["offers"].items()}
        offers[stored["default"]] = {k: offer[k] for k in ("name", "pitch", "cta")}
        await draft_job_repo.set_offer(
            session, account_id, {"language": offer["language"], "default": stored["default"], "offers": offers}
        )
    else:
        await draft_job_repo.set_offer(session, account_id, offer)
    await audit_repo.log(
        session,
        account_id,
        action="offer.updated",
        resource_type="account",
        resource_id=account_id,
        actor_user_id=uuid.UUID(user["id"]),
        diff={"name": offer["name"][:80], "language": offer["language"]},
    )
    await session.commit()
    draft_runner.kick(account_id)
    return OfferOut(configured=True, offer=OfferIn(**offer))


WHEN = {
    ai_draft.KIND_CREATION: "Prospects sans site identifié après recherche dans leur annuaire.",
    ai_draft.KIND_REDESIGN: "Prospects dont le site n'a pas répondu à la dernière vérification.",
    ai_draft.KIND_SEO_GEO: "Prospects dont le site existe.",
    ai_draft.KIND_APP: "Prospects pour qui vous choisissez ce programme (« Brouillon IA » sur la fiche prospect).",
}


def _offers_out(found: Optional[dict]) -> OffersOut:
    offers = (found or {}).get("offers", {})
    default = (found or {}).get("default")
    cases = []
    for kind in ai_draft.OFFER_KINDS:
        item = offers.get(kind) or (offers.get(ai_draft.SINGLE) if default == ai_draft.SINGLE else None)
        when = WHEN[kind] + (" Et, par défaut, ceux dont le site est inconnu." if kind == default else "")
        cases.append(
            OfferCaseOut(
                kind=kind,
                label=ai_draft.KIND_LABELS[kind],
                when=when,
                configured=item is not None,
                offer=OfferItemIn(**item) if item else None,
            )
        )
    return OffersOut(
        configured=found is not None, language=(found or {}).get("language", "fr"), default=default, cases=cases
    )


@router.get("/offers", response_model=OffersOut)
async def get_offers(user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)):
    """The three offers and which prospects receive each one (from what is known of their web presence)."""
    return _offers_out(ai_draft.valid_offers(await draft_job_repo.offer_of(session, uuid.UUID(user["org_id"]))))


@router.put("/offers", response_model=OffersOut)
async def put_offers(payload: OffersIn, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)):
    """Save one to three offers, then prepare again the drafts that change (in the background). Nothing is sent."""
    account_id = uuid.UUID(user["org_id"])
    raw = {
        "language": payload.language,
        "default": payload.default,
        "offers": {k: v.model_dump() for k, v in payload.offers.items()},
    }
    found = ai_draft.valid_offers(raw)
    if found is None or found["default"] != payload.default:
        raise HTTPException(
            status_code=422,
            detail={"code": "offers_incomplete", "message": "L'offre par défaut doit être complète.", "retry_at": None},
        )
    await draft_job_repo.set_offer(
        session, account_id, {"language": found["language"], "default": found["default"], "offers": found["offers"]}
    )
    await audit_repo.log(
        session,
        account_id,
        action="offer.updated",
        resource_type="account",
        resource_id=account_id,
        actor_user_id=uuid.UUID(user["id"]),
        diff={"kinds": sorted(found["offers"]), "default": found["default"], "language": found["language"]},
    )
    await session.commit()
    draft_runner.kick(account_id)
    return _offers_out(found)
