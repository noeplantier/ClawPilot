"""Analytics + dashboard aggregation routes (real persisted records only)."""

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from db.models import DraftJob, Lead, OutboundMessage, WhatsappSend
from db.session import get_db_session
from deps import get_current_user
from repositories import activity_repo, agent_repo, campaign_repo, lead_repo, outreach_repo
from services.outreach_os import ai_draft

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/overview")
async def overview(
    days: int = Query(default=14, ge=1, le=90),
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    org_id = user["org_id"]
    account_id = uuid.UUID(org_id)
    totals = await campaign_repo.aggregate_totals(session, account_id)

    leads_total = await lead_repo.count_leads(session, account_id)
    agents_running = await agent_repo.count_agents(session, account_id, status="running")
    agents_total = await agent_repo.count_agents(session, account_id)

    counts = await lead_repo.pipeline_breakdown(session, account_id)
    pipeline = {s: 0 for s in ["new", "contacted", "engaged", "qualified", "won", "lost"]}
    pipeline.update(counts)

    daily = await outreach_repo.daily_event_counts(session, account_id, days=days)
    now = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    timeseries = []
    for i in range(days - 1, -1, -1):
        day = now - timedelta(days=i)
        key = day.strftime("%Y-%m-%d")
        sent = daily.get((key, "sent"), 0)
        opened = daily.get((key, "opened"), 0) + daily.get((key, "clicked"), 0)
        replied = daily.get((key, "replied"), 0)
        timeseries.append({"date": day.strftime("%b %d"), "sent": sent, "opened": opened, "replied": replied})

    channel_counts = await outreach_repo.channel_send_counts(session, account_id)
    email_count = channel_counts.get("email", 0)
    whatsapp_count = channel_counts.get("whatsapp", 0)
    channel_total = email_count + whatsapp_count
    if channel_total:
        email_pct = round(email_count / channel_total * 100)
        whatsapp_pct = 100 - email_pct
    else:
        email_pct = whatsapp_pct = 0
    channel_split = [{"channel": "Email", "value": email_pct}, {"channel": "WhatsApp", "value": whatsapp_pct}]

    top_countries = [
        {"country": country, "leads": count} for country, count in await lead_repo.top_countries(session, account_id)
    ]

    # Real email delivery lifecycle breakdown (accepted vs delivered vs bounced vs replied vs failed)
    email_rows = (
        await session.execute(
            select(OutboundMessage.status, func.count())
            .where(OutboundMessage.account_id == account_id, OutboundMessage.dry_run.is_(False))
            .group_by(OutboundMessage.status)
        )
    ).all()
    email_performance = {st: int(cnt) for st, cnt in email_rows}

    # Real WhatsApp delivery lifecycle breakdown
    wa_rows = (
        await session.execute(
            select(WhatsappSend.status, func.count())
            .where(
                WhatsappSend.account_id == account_id,
                WhatsappSend.direction == "outbound",
                WhatsappSend.provider.notin_(("mock", "sink")),
            )
            .group_by(WhatsappSend.status)
        )
    ).all()
    whatsapp_performance = {st: int(cnt) for st, cnt in wa_rows}

    # Real commercial topic distribution (derived from DraftJob site_state -> 3 topics)
    topic_rows = (
        await session.execute(
            select(DraftJob.site_state, func.count())
            .where(DraftJob.account_id == account_id)
            .group_by(DraftJob.site_state)
        )
    ).all()
    topic_counts = {
        ai_draft.KIND_SEO_GEO: 0,
        ai_draft.KIND_REDESIGN: 0,
        ai_draft.KIND_CREATION: 0,
    }
    for state, cnt in topic_rows:
        kind = ai_draft.KIND_BY_STATE.get(state)
        if kind in topic_counts:
            topic_counts[kind] += int(cnt)

    # Qualified vs unqualified breakdown
    review_rows = (
        await session.execute(
            select(Lead.review_status, func.count())
            .where(Lead.account_id == account_id, Lead.deleted_at.is_(None))
            .group_by(Lead.review_status)
        )
    ).all()
    qualification_split = {str(st or "crm"): int(cnt) for st, cnt in review_rows}

    # Leads by industry/vertical
    vertical_rows = (
        await session.execute(
            select(Lead.vertical, func.count())
            .where(Lead.account_id == account_id, Lead.deleted_at.is_(None), Lead.vertical.is_not(None))
            .group_by(Lead.vertical)
            .order_by(func.count().desc())
            .limit(8)
        )
    ).all()
    by_industry = [{"industry": v, "leads": int(cnt)} for v, cnt in vertical_rows]

    return {
        "totals": totals,
        "leads_total": leads_total,
        "agents_running": agents_running,
        "agents_total": agents_total,
        "pipeline": pipeline,
        "timeseries": timeseries,
        "channel_split": channel_split,
        "top_countries": top_countries,
        "email_performance": email_performance,
        "whatsapp_performance": whatsapp_performance,
        "topic_distribution": [
            {"topic": k, "label": ai_draft.KIND_LABELS[k], "count": v} for k, v in topic_counts.items()
        ],
        "qualification_split": qualification_split,
        "by_industry": by_industry,
    }


@router.get("/activity")
async def activity(
    limit: int = 30, user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)
):
    return await activity_repo.list_recent(session, user["org_id"], limit)
