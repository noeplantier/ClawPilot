"""Dashboard overview: one read-only call that returns real aggregates (and explicit nulls where nothing is known)."""

from __future__ import annotations

import uuid
from typing import Optional

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from db.session import get_db_session, read_concurrently
from deps import get_current_user
from models import DashboardOut
from repositories import dashboard_repo
from services import feature_flags, mail_provider, send_gate, smtp_svc
from services.outreach_os.signals import SIGNAL_LABELS


def _email_channel() -> Optional[str]:
    """The real e-mail channel a live send would take ("resend", "brevo", "smtp"), None when none is configured.
    From the configuration only: no network, no secret."""
    endpoint = mail_provider.live_endpoint()
    return endpoint[0] if endpoint else None


router = APIRouter(prefix="/dashboard", tags=["dashboard"])
SERIES_DAYS = 14


def _rate(part: int, whole: int):
    return round(part / whole, 4) if whole > 0 else None  # None = nothing sent yet, never a fabricated 0%


@router.get("/overview", response_model=DashboardOut)
async def overview(
    days: int = 14,
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    account_id = uuid.UUID(user["org_id"])
    now = dashboard_repo.utcnow()
    clamped_days = max(1, min(90, days))
    status = await send_gate.status(session, account_id, "email", now)  # the request's own session
    # The other reads are independent and read-only: at the same time, each in its own session (the latency of the
    # slowest read for the page instead of one round trip per query).
    prospects, out, signals, campaigns, series, latest, inbox, top, geography = await read_concurrently(
        lambda s: dashboard_repo.prospect_kpis(s, account_id),
        lambda s: dashboard_repo.outbound_totals(s, account_id),
        lambda s: dashboard_repo.latest_detected_signals(s, account_id, 8),
        lambda s: dashboard_repo.campaigns(s, account_id, 8),
        lambda s: dashboard_repo.daily_series(s, account_id, clamped_days, now),
        lambda s: dashboard_repo.latest_prospects(s, account_id, 6),
        lambda s: dashboard_repo.inbox(s, account_id, 6),
        lambda s: dashboard_repo.top_signals(s, account_id, 6),
        lambda s: dashboard_repo.geography(s, account_id, 6),
    )
    return DashboardOut(
        generated_at=now,
        kpis={
            "prospects": prospects["total"],
            "pending_review": prospects["by_review"]["pending"],
            "approved": prospects["by_review"]["approved"],
            "scored": prospects["scored"],
            "avg_score": prospects["avg_score"],
            "hot_leads": prospects.get("hot_leads", 0),
            "qualified_leads": prospects.get("qualified_leads", 0),
            "emails_available": prospects.get("emails_available", 0),
            "phones_available": prospects.get("phones_available", 0),
            "sent_today": status.sent_today,
            "messages": out["messages"],
            "replies": out["replied"],
            "reply_rate": _rate(out["replied"], out["messages"]),
            "bounces": out["bounced"],
            "bounce_rate": _rate(out["bounced"], out["messages"]),
            "unsubscribed": out["unsubscribed"],
        },
        series=series,
        latest_prospects=latest,
        latest_signals=[{**s, "label": SIGNAL_LABELS.get(s["key"], s["key"])} for s in signals],
        campaigns=[
            {**c, "open_rate": _rate(c["opened"], c["sent"]), "reply_rate": _rate(c["replied"], c["sent"])}
            for c in campaigns
        ],
        limits={
            "dry_run": status.dry_run,
            "kill_switch": status.halted_by_env,
            "paused": status.paused,
            "blocked_by": status.blocked_by,
            "max_per_day": status.limits.max_per_day,
            "max_per_hour": status.limits.max_per_hour,
            "min_delay_seconds": status.limits.min_delay_seconds,
            "sent_today": status.sent_today,
            "remaining_today": max(0, status.limits.max_per_day - status.sent_today),
            "sent_last_hour": status.sent_last_hour,
            "next_allowed_at": status.next_allowed_at,
            "sandbox": feature_flags.sandbox(),
            "allowlist_size": len(feature_flags.live_allowlist()),
            "smtp_configured": smtp_svc.is_configured(),
            "email_channel": _email_channel(),
        },
        inbox=inbox,
        top_signals=[{**t, "label": SIGNAL_LABELS.get(t["key"], t["key"])} for t in top],
        geography=geography,
    )
