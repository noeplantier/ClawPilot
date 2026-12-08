"""Apply Resend's signed events to the messages Resend carried: delivery, opens, bounces, and spam complaints.

Under Resend the bounce/delivery report goes back to Resend, not to the sending mailbox, so `inbox_sync` never sees it.
Provider acceptance (`sent`), confirmed delivery (`delivered`), and opens (`opened`) are strictly separated:
- `email.delivered`: upgrades `OutboundMessage.status` from `sent` -> `delivered`
  (and `EmailSend.status` -> `delivered`), records a `delivered` event. Never downgrades `bounced` or `replied`.
- `email.delivery_delayed`: records a `delivery_delayed` event without changing `sent` status.
- `email.opened` / `email.clicked`: records an `opened` / `clicked` event (idempotent per event id).
- `email.bounced` with `bounce.type == "Permanent"` only: sets `bounced`, suppresses the address. Transient bounces do
  not suppress.
- `email.complained`: opts the prospect out and records `opted_out`.
- Matched by `provider_message_id` (`email_id`) ONLY for messages Resend carried, with recipient normalization check.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from repositories import audit_repo, campaign_repo, outbound_repo, outreach_repo, prospect_repo, suppression_repo
from services.outreach_os.normalize import normalize_email

HANDLED = (
    "email.sent",
    "email.delivered",
    "email.delivery_delayed",
    "email.opened",
    "email.clicked",
    "email.bounced",
    "email.complained",
)


async def _apply_outbound_message(
    session: AsyncSession, message: Any, kind: str, data: dict[str, Any], event_id: str, address: str
) -> str:
    if await outbound_repo.has_inbound_event(session, message.id, event_id):
        return "duplicate"
    detail = {"via": "resend", "inbound_message_id": event_id}

    if kind == "email.sent":
        return "accepted"
    if kind == "email.delivered":
        if message.status == "sent":
            message.status = "delivered"
        await outbound_repo.add_event(session, message.account_id, message.id, "delivered", detail)
        return "delivered"
    if kind == "email.delivery_delayed":
        await outbound_repo.add_event(session, message.account_id, message.id, "delivery_delayed", detail)
        return "delivery_delayed"
    if kind == "email.opened":
        await outbound_repo.add_event(session, message.account_id, message.id, "opened", detail)
        return "opened"
    if kind == "email.clicked":
        await outbound_repo.add_event(session, message.account_id, message.id, "clicked", detail)
        return "clicked"

    if kind == "email.bounced":
        raw_bounce = data.get("bounce")
        bounce: dict[str, Any] = raw_bounce if isinstance(raw_bounce, dict) else {}
        if bounce.get("type") != "Permanent":
            return "not_permanent"
        message.status = "bounced"
        sub_type = str(bounce.get("subType") or "")[:40]
        await outbound_repo.add_event(
            session, message.account_id, message.id, "bounced", {**detail, "kind": "hard", "sub_type": sub_type}
        )
        await suppression_repo.add(session, message.account_id, "email", address, reason="bounce")
        action, outcome = "message.bounced", "bounced"
    else:
        lead = await prospect_repo.get_any(session, message.account_id, str(message.lead_id))
        if lead is not None:
            await prospect_repo.opt_out(session, message.account_id, lead, source="email_complaint")
        await outbound_repo.add_event(
            session, message.account_id, message.id, "opted_out", {**detail, "kind": "complaint"}
        )
        action, outcome = "message.complained", "opted_out"

    await audit_repo.log(
        session,
        message.account_id,
        action=action,
        resource_type="outbound_message",
        resource_id=message.id,
        actor_type="system",
        diff={"via": "resend"},
    )
    return outcome


async def _apply_email_send(
    session: AsyncSession, send: Any, kind: str, data: dict[str, Any], event_id: str, address: str
) -> str:
    if kind == "email.sent":
        return "accepted"
    if kind == "email.delivered":
        if outreach_repo.status_rank("delivered") > outreach_repo.status_rank(send.status):
            send.status = "delivered"
        await outreach_repo.record_outreach_event(
            session,
            send.account_id,
            channel="email",
            event_type="delivered",
            campaign_id=str(send.campaign_id) if send.campaign_id else None,
            meta={"via": "resend", "event_id": event_id},
        )
        return "delivered"
    if kind in ("email.opened", "email.clicked"):
        event_type = "opened" if kind == "email.opened" else "clicked"
        if outreach_repo.status_rank("opened") > outreach_repo.status_rank(send.status):
            send.status = "opened"
            if send.campaign_id:
                await campaign_repo.increment_counters(session, send.account_id, str(send.campaign_id), opened=1)
        await outreach_repo.record_outreach_event(
            session,
            send.account_id,
            channel="email",
            event_type=event_type,
            campaign_id=str(send.campaign_id) if send.campaign_id else None,
            meta={"via": "resend", "event_id": event_id},
        )
        return event_type
    if kind == "email.bounced":
        raw_bounce = data.get("bounce")
        bounce: dict[str, Any] = raw_bounce if isinstance(raw_bounce, dict) else {}
        if bounce.get("type") != "Permanent":
            return "not_permanent"
        send.status = "failed"
        await suppression_repo.add(session, send.account_id, "email", address, reason="bounce")
        await outreach_repo.record_outreach_event(
            session,
            send.account_id,
            channel="email",
            event_type="bounced",
            campaign_id=str(send.campaign_id) if send.campaign_id else None,
            meta={"via": "resend", "event_id": event_id, "kind": "hard"},
        )
        return "bounced"
    if kind == "email.complained":
        await suppression_repo.add(session, send.account_id, "email", address, reason="opt_out")
        await outreach_repo.record_outreach_event(
            session,
            send.account_id,
            channel="email",
            event_type="failed",
            campaign_id=str(send.campaign_id) if send.campaign_id else None,
            meta={"via": "resend", "event_id": event_id, "kind": "complaint"},
        )
        return "opted_out"
    return "ignored"


async def apply(session: AsyncSession, event: dict[str, Any], event_id: str) -> str:
    """What the event did, as a short code (for the response and the log; never the recipient)."""
    kind = event.get("type")
    if kind not in HANDLED:
        return "ignored"
    raw_data = event.get("data")
    data: dict[str, Any] = raw_data if isinstance(raw_data, dict) else {}
    email_id = str(data.get("email_id") or "")
    if not email_id:
        return "no_email_id"
    recipients = {normalize_email(str(to)) for to in (data.get("to") or []) if isinstance(to, str)}

    message = next(
        (m for m in await outbound_repo.find_by_provider_ids(session, [email_id]) if m.adapter == "resend"), None
    )
    if message is not None:
        address = normalize_email(message.to_email or "")
        if address is None or address not in recipients:
            return "recipient_mismatch"  # never suppress or opt out on a report about another address
        return await _apply_outbound_message(session, message, kind, data, event_id, address)

    send = await outreach_repo.upgrade_email_status_by_provider_id(session, email_id)
    if send is not None and send.provider == "resend":
        address = normalize_email(send.to_email or "")
        if address is None or address not in recipients:
            return "recipient_mismatch"
        return await _apply_email_send(session, send, kind, data, event_id, address)

    return "unmatched"
