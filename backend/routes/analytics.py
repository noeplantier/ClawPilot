"""Analytics + dashboard aggregation routes."""

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from db.models.lead import LEAD_STAGES
from db.session import get_db_session, read_concurrently
from deps import get_current_user
from repositories import activity_repo, agent_repo, analytics_repo, campaign_repo, lead_repo, outreach_repo
from services.outreach_os import analytics as figures

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/overview")
async def overview(user: dict = Depends(get_current_user)):
    account_id = uuid.UUID(user["org_id"])
    # independent read-only counts: in parallel sessions, one round trip of latency instead of eight
    totals, leads_total, agents_running, agents_total, counts, daily, channel_counts, countries = (
        await read_concurrently(
            lambda s: campaign_repo.aggregate_totals(s, account_id),
            lambda s: lead_repo.count_leads(s, account_id),
            lambda s: agent_repo.count_agents(s, account_id, status="running"),
            lambda s: agent_repo.count_agents(s, account_id),
            lambda s: lead_repo.pipeline_breakdown(s, account_id),
            # Timeseries last 14 days: real counts from outreach_events (never synthetic data)
            lambda s: outreach_repo.daily_event_counts(s, account_id, days=14),
            lambda s: outreach_repo.channel_send_counts(s, account_id),
            lambda s: lead_repo.top_countries(s, account_id),
        )
    )
    pipeline = {s: 0 for s in LEAD_STAGES}
    pipeline.update(counts)
    now = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    timeseries = []
    for i in range(13, -1, -1):
        day = now - timedelta(days=i)
        key = day.strftime("%Y-%m-%d")
        sent = daily.get((key, "sent"), 0)
        opened = daily.get((key, "opened"), 0) + daily.get((key, "clicked"), 0)
        replied = daily.get((key, "replied"), 0)
        timeseries.append(
            {
                "date": day.strftime("%b %d"),
                "sent": sent,
                "opened": opened,
                "replied": replied,
            }
        )

    email_count = channel_counts.get("email", 0)
    whatsapp_count = channel_counts.get("whatsapp", 0)
    channel_total = email_count + whatsapp_count
    if channel_total:
        email_pct = round(email_count / channel_total * 100)
        whatsapp_pct = 100 - email_pct
    else:
        email_pct = whatsapp_pct = 0
    channel_split = [
        {"channel": "Email", "value": email_pct},
        {"channel": "WhatsApp", "value": whatsapp_pct},
    ]

    top_countries = [{"country": country, "leads": count} for country, count in countries]

    return {
        "totals": totals,
        "leads_total": leads_total,
        "agents_running": agents_running,
        "agents_total": agents_total,
        "pipeline": pipeline,
        "timeseries": timeseries,
        "channel_split": channel_split,
        "top_countries": top_countries,
    }


@router.get("/activity")
async def activity(
    limit: int = 30, user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)
):
    return await activity_repo.list_recent(session, user["org_id"], limit)


@router.get("/performance")
async def performance(days: int = Query(30, ge=7, le=90), user: dict = Depends(get_current_user)):
    """The Analytics page: real sends of the dispatch ledger over `days` (accepted is not delivered; an unknown
    outcome is counted apart), their most frequent refusals, the pipeline by stage with its win rate, and the leads
    created per day. Read-only; a dry run never counts."""
    account_id = uuid.UUID(user["org_id"])
    now = datetime.now(timezone.utc)
    today = now.date()
    since = datetime.combine(today - timedelta(days=days - 1), datetime.min.time(), tzinfo=timezone.utc)
    by_status, daily, failures, stages, created = await read_concurrently(
        lambda s: analytics_repo.send_status_counts(s, account_id, since),
        lambda s: analytics_repo.send_daily(s, account_id, since),
        lambda s: analytics_repo.send_failures(s, account_id, since),
        lambda s: lead_repo.pipeline_breakdown(s, account_id),
        lambda s: analytics_repo.leads_created_daily(s, account_id, since),
    )
    return {
        "days": days,
        "since": since,
        "generated_at": now,
        "sends": figures.send_summary(by_status),
        "send_series": figures.send_series(daily, today, days),
        "failure_reasons": figures.failure_reasons(failures),
        "pipeline": figures.pipeline(stages, LEAD_STAGES),
        "leads_series": figures.count_series(created, today, days, "created"),
    }
