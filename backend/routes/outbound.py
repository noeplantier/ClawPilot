"""Outbound dispatch: send an approved draft through a channel adapter, under limits and a kill switch.

Dry-run unless `FEATURE_LIVE_SENDING` is on; then the SMTP adapter is used (refused when it is not fully configured).
Reading is open to any member; dispatching, simulating events, testing the SMTP / WhatsApp connections and
changing limits
need owner/admin. Refused attempts are written to the audit log (committed before the 4xx is returned).
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from db.models import OutboundMessage
from db.session import get_db_session
from deps import get_current_user, require_roles
from models import (
    DispatchIn,
    InboxSyncOut,
    LimitsOut,
    LimitsPatch,
    OutboundEventOut,
    OutboundMessageDetail,
    OutboundMessageOut,
    SendStatusOut,
    SimulateIn,
    SmtpCheckIn,
    SmtpCheckOut,
    WhatsAppCheckIn,
    WhatsAppCheckOut,
)
from repositories import audit_repo, draft_repo, outbound_repo, outreach_repo, send_policy_repo
from routes._refusal import refusal
from services import feature_flags, imap_svc, inbox_sync, mail_provider, send_gate, whatsapp_cloud_svc
from services.outreach_os import channels
from services.outreach_os import dispatch as dispatch_svc
from services.outreach_os import drafts, sandbox
from services.outreach_os.normalize import normalize_phone

router = APIRouter(prefix="/outbound", tags=["outbound"])
decider = require_roles("owner", "admin")


def _account(user: dict) -> uuid.UUID:
    return uuid.UUID(user["org_id"])


def _out(m: OutboundMessage, created: bool = True) -> OutboundMessageOut:
    return OutboundMessageOut(
        id=str(m.id),
        lead_id=str(m.lead_id),
        draft_id=str(m.draft_id) if m.draft_id else None,
        channel=m.channel,
        to_email=m.to_email,
        subject=m.subject,
        status=m.status,
        dry_run=m.dry_run,
        adapter=m.adapter,
        provider_message_id=m.provider_message_id,
        error=m.error,
        dispatched_at=m.dispatched_at,
        created=created,
    )


# ---------------------------------------------------------------- status and limits
CHANNEL_QUERY = Query(default="email", pattern="^(email|whatsapp)$")


@router.get("/status", response_model=SendStatusOut)
async def status(
    channel: str = CHANNEL_QUERY,
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    s = await send_gate.status(session, _account(user), channel, datetime.now(timezone.utc))
    return SendStatusOut(
        dry_run=s.dry_run,
        kill_switch=s.halted_by_env,
        paused=s.paused,
        limits=LimitsOut(
            max_per_day=s.limits.max_per_day,
            max_per_hour=s.limits.max_per_hour,
            min_delay_seconds=s.limits.min_delay_seconds,
            sending_paused=s.paused,
        ),
        sent_today=s.sent_today,
        sent_last_hour=s.sent_last_hour,
        last_dispatched_at=s.last_dispatched_at,
        next_allowed_at=s.next_allowed_at,
        blocked_by=s.blocked_by,
    )


def _limits_out(policy: send_policy_repo.EffectivePolicy) -> LimitsOut:
    return LimitsOut(
        max_per_day=policy.max_per_day,
        max_per_hour=policy.max_per_hour,
        min_delay_seconds=policy.min_delay_seconds,
        sending_paused=policy.sending_paused,
    )


@router.get("/limits", response_model=LimitsOut)
async def get_limits(
    channel: str = CHANNEL_QUERY,
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    return _limits_out(await send_policy_repo.get_policy(session, _account(user), channel))


@router.put("/limits", response_model=LimitsOut)
async def put_limits(
    payload: LimitsPatch,
    channel: str = CHANNEL_QUERY,
    user: dict = Depends(decider),
    session: AsyncSession = Depends(get_db_session),
):
    """Change the limits and/or pause sending for this organisation (`sending_paused` is the account kill switch)."""
    changes = payload.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(status_code=422, detail="Indiquez au moins un champ à modifier")
    await send_policy_repo.update_limits(session, _account(user), channel, **changes)
    await audit_repo.log(
        session,
        _account(user),
        action="send_limits.changed",
        resource_type="send_policy",
        actor_user_id=uuid.UUID(user["id"]),
        diff={**changes, "channel": channel},
    )
    return _limits_out(await send_policy_repo.get_policy(session, _account(user), channel))


# ---------------------------------------------------------------- dispatch
@router.post("/dispatch", response_model=OutboundMessageOut)
async def dispatch(
    payload: DispatchIn,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key", max_length=200),
    user: dict = Depends(decider),
    session: AsyncSession = Depends(get_db_session),
):
    """Dispatch of an approved draft (dry-run, or SMTP when live). A draft yields at most one message; same key ⇒ same
    message. A `failed` attempt may be dispatched again; a message left in `sending` (outcome unknown) never is."""
    draft = await draft_repo.get(session, _account(user), payload.draft_id)
    if draft is None:
        raise HTTPException(status_code=404, detail="Brouillon introuvable")
    try:
        message, created = await dispatch_svc.dispatch_draft(
            session,
            _account(user),
            draft,
            now=datetime.now(timezone.utc),
            user_id=uuid.UUID(user["id"]),
            idempotency_key=idempotency_key,
            live_adapter=mail_provider.live_adapter(),
            dry_run_outcome=payload.dry_run_outcome,
        )
    except dispatch_svc.DispatchBlocked as blocked:
        raise await refusal(session, user, blocked, resource_id=draft.id)
    return _out(message, created)


# ---------------------------------------------------------------- Live e-mail channel connection test
TEST_SUBJECT = "[Plantiers - OutreachOS] Email channel connection test"


def _test_body(sender: drafts.SenderIdentity) -> str:
    return (
        "Ceci est un message de test technique envoyé depuis Plantiers - OutreachOS. Il vérifie la connexion au canal "
        "d'envoi (Resend, Brevo ou SMTP) et l'authentification de l'expéditeur ; ce n'est pas un message de "
        "prospection.\n\n"
        f"Expéditeur : {sender.name}, {sender.company}, {sender.postal_address}\n"
        "Origine des données : aucune donnée de prospect ; l'adresse destinataire a été saisie par un administrateur.\n"
        f"Pour ne plus recevoir de test : écrivez à {sender.reply_to}.\n"
    )


@router.post("/test-send", response_model=SmtpCheckOut)
async def smtp_test_send(
    payload: SmtpCheckIn, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    """Send ONE technical message to verify the real e-mail channel (Resend, Brevo, or SMTP) before any prospect.

    Only to the sender's own address or to `OUTREACH_LIVE_ALLOWLIST` (never a prospect), only when live sending is on,
    through the same kill switch, pause and limits as everything else. Records an `email_sends` row (so it counts toward
    the limits) but no outreach event, so the analytics are not polluted.
    """
    account_id = _account(user)

    async def refuse(code: str, message: str):
        return await refusal(
            session,
            user,
            send_gate.SendBlocked(code, message),
            resource_type="smtp_test",
            action="smtp_test.blocked",
            channel="email",
        )

    sender = drafts.SenderIdentity.from_env()
    if sender is None:
        raise await refuse(
            "sender_not_configured", "L'identité de l'expéditeur n'est pas configurée (OUTREACH_SENDER_*)"
        )
    if feature_flags.dry_run():
        raise await refuse(
            "live_not_available", "FEATURE_LIVE_SENDING est désactivé : il n'y a pas de connexion réelle à tester"
        )
    own = sender.reply_to.strip().lower()
    to = str(payload.to).strip().lower()
    if not sandbox.is_allowed(to, (own, *feature_flags.live_allowlist())):
        raise await refuse(
            "sandbox_recipient", "Un test ne part que vers l'adresse de l'expéditeur ou vers OUTREACH_LIVE_ALLOWLIST"
        )
    adapter = mail_provider.live_adapter(extra_allowed=(own,))
    if adapter is None:
        raise await refuse(
            "live_not_available", "Les réglages SMTP sont incomplets (SMTP_HOST, SMTP_USERNAME, SMTP_PASSWORD)"
        )
    try:
        await send_gate.check(session, account_id, "email")
    except send_gate.SendBlocked as blocked:
        raise await refusal(
            session, user, blocked, resource_type="smtp_test", action="smtp_test.blocked", channel="email"
        )

    body = _test_body(sender)
    message = channels.ChannelMessage(
        to=to,
        subject=TEST_SUBJECT,
        body=body,
        sender_name=sender.name,
        sender_email=own,
        idempotency_key=f"email-test:{uuid.uuid4()}",
        headers={"List-Unsubscribe": f"<mailto:{own}?subject=unsubscribe>"},
    )
    result = await asyncio.to_thread(adapter.send, message)
    await outreach_repo.create_email_send(
        session,
        account_id,
        to_email=to,
        subject=TEST_SUBJECT,
        body=body,
        status="sent" if result.status == "sent" else "failed",
        provider=adapter.name,
        provider_message_id=result.provider_id,
        error=result.error,
    )
    await audit_repo.log(
        session,
        account_id,
        action=f"smtp_test.{result.status}",
        resource_type="smtp_test",
        actor_type="user",
        actor_user_id=uuid.UUID(user["id"]),
        diff={"recipient_domain": to.rsplit("@", 1)[1], "adapter": adapter.name},
    )
    return SmtpCheckOut(
        status=result.status, to=to, adapter=adapter.name, provider_message_id=result.provider_id, error=result.error
    )


@router.post("/test-whatsapp", response_model=WhatsAppCheckOut)
async def whatsapp_test_send(
    payload: WhatsAppCheckIn, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    """Send ONE technical WhatsApp message to verify the real Twilio connection, before any prospect.

    Only to a number listed in `OUTREACH_LIVE_PHONES` (your own phones: never a prospect), through the same kill switch,
    pause and limits as everything else. Naming a number in that variable is the owner's own opt-in for it. Records a
    `whatsapp_sends` row (so it counts toward the limits) and an audit entry, but no outreach event.
    """
    account_id = _account(user)

    async def refuse(code: str, message: str):
        return await refusal(
            session,
            user,
            send_gate.SendBlocked(code, message),
            resource_type="whatsapp_test",
            action="whatsapp_test.blocked",
            channel="whatsapp",
        )

    to = normalize_phone(payload.to)
    if to is None:
        raise await refuse(
            "invalid_number", "Numéro illisible : utilisez le format international, par exemple +33612345678"
        )
    if to not in feature_flags.live_phones():
        raise await refuse(
            "sandbox_recipient", "A test only goes to a number listed in OUTREACH_LIVE_PHONES (your own phone)"
        )
    try:
        await send_gate.check(session, account_id, "whatsapp", provider=True)
    except send_gate.SendBlocked as blocked:
        raise await refusal(
            session, user, blocked, resource_type="whatsapp_test", action="whatsapp_test.blocked", channel="whatsapp"
        )

    body = (
        "Message de test technique de Plantiers - OutreachOS : il vérifie la connexion WhatsApp, ce n'est pas de la "
        "prospection. Il a été demandé par l'administrateur de ce compte pour son propre numéro."
    )
    result = await asyncio.to_thread(mail_provider.send_whatsapp, to, body)
    await outreach_repo.create_whatsapp_send(
        session,
        account_id,
        direction="outbound",
        from_number="",
        to_number=to,
        body=body,
        status="sent" if result["status"] == "sent" else "failed",
        provider=result.get("provider") or mail_provider.whatsapp_provider() or "twilio",
        provider_message_sid=result.get("provider_id"),
        error=result.get("error"),
    )
    await audit_repo.log(
        session,
        account_id,
        action=f"whatsapp_test.{result['status']}",
        resource_type="whatsapp_test",
        actor_type="user",
        actor_user_id=uuid.UUID(user["id"]),
        diff={"provider": mail_provider.whatsapp_provider()},
    )
    return WhatsAppCheckOut(
        status=result["status"], to=to, provider_message_id=result.get("provider_id"), error=result.get("error")
    )


@router.get("/whatsapp-status")
async def whatsapp_status(user: dict = Depends(get_current_user)):
    """Real WhatsApp provider connectivity, approved template listing (Meta WABA), and setup checklist."""
    active = mail_provider.whatsapp_provider()
    templates_info = (
        await asyncio.to_thread(whatsapp_cloud_svc.list_templates)
        if whatsapp_cloud_svc.is_configured()
        else {"configured": False, "templates": [], "reason": None}
    )
    return {
        "provider": active,
        "cloud_configured": whatsapp_cloud_svc.is_configured(),
        "sandbox": feature_flags.sandbox(),
        "live_phones_count": len(feature_flags.live_phones()),
        "checklist": whatsapp_cloud_svc.setup_checklist(),
        "templates": templates_info["templates"],
        "templates_error": templates_info["reason"],
    }


# ---------------------------------------------------------------- inbound mailbox
@router.post("/sync-inbox", response_model=InboxSyncOut)
async def sync_inbox(user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)):
    """Read the sending mailbox now (the beat task does it every 5 minutes where a worker runs): replies, hard bounces,
    STOP. 501 when IMAP_* is not configured; a connection or login failure is a 502 that names the error class only."""
    mailbox = imap_svc.mailbox_from_env()
    if mailbox is None:
        raise HTTPException(
            status_code=501, detail="IMAP n'est pas configuré (IMAP_HOST, IMAP_USERNAME, IMAP_PASSWORD)"
        )
    try:
        result = await inbox_sync.sync(session, mailbox)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Boîte de réception injoignable ({type(exc).__name__})")
    return InboxSyncOut(**result.as_dict())


# ---------------------------------------------------------------- history
@router.get("", response_model=list[OutboundMessageOut])
async def list_messages(
    status: Optional[str] = Query(default=None, pattern="^(sending|sent|delivered|failed|bounced|replied)$"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    rows = await outbound_repo.list_messages(session, _account(user), status=status, limit=limit, offset=offset)
    return [_out(m) for m in rows]


@router.get("/{message_id}", response_model=OutboundMessageDetail)
async def get_message(
    message_id: str, user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)
):
    message = await outbound_repo.get(session, _account(user), message_id)
    if message is None:
        raise HTTPException(status_code=404, detail="Message introuvable")
    events = await outbound_repo.events_of(session, message.id)
    return OutboundMessageDetail(
        **_out(message).model_dump(),
        body=message.body,
        events=[
            OutboundEventOut(id=str(e.id), event_type=e.event_type, detail=e.detail, created_at=e.created_at)
            for e in events
        ],
    )


@router.post("/{message_id}/simulate", response_model=OutboundMessageOut)
async def simulate(
    message_id: str,
    payload: SimulateIn,
    user: dict = Depends(decider),
    session: AsyncSession = Depends(get_db_session),
):
    """Dry-run provider webhook stand-in for delivery, delay, failure, bounce, or reply events."""
    message = await outbound_repo.get(session, _account(user), message_id)
    if message is None:
        raise HTTPException(status_code=404, detail="Message introuvable")
    try:
        await dispatch_svc.simulate_event(
            session,
            _account(user),
            message,
            event=payload.event,
            text=payload.text,
            user_id=uuid.UUID(user["id"]),
        )
    except dispatch_svc.DispatchBlocked as blocked:
        raise await refusal(session, user, blocked, resource_id=message.id)
    return _out(message)
