"""Read-only counts behind the Analytics page, for one organisation and a window. Real sends only (never a dry run)."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Optional

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from db.models import Lead
from db.models.outbound import OutboundMessage

_REAL = OutboundMessage.dry_run.is_(False)


def _day(column):  # type: ignore[no-untyped-def]
    return func.date(func.timezone("UTC", column))  # the calendar day in UTC, whatever the session time zone


async def send_status_counts(session: AsyncSession, account_id: uuid.UUID, since: datetime) -> dict[str, int]:
    rows = await session.execute(
        select(OutboundMessage.status, func.count())
        .where(OutboundMessage.account_id == account_id, _REAL, OutboundMessage.dispatched_at >= since)
        .group_by(OutboundMessage.status)
    )
    return {status: int(count) for status, count in rows.all()}


async def send_daily(session: AsyncSession, account_id: uuid.UUID, since: datetime) -> list[tuple[date, str, int]]:
    day = _day(OutboundMessage.dispatched_at)
    rows = await session.execute(
        select(day, OutboundMessage.status, func.count())
        .where(OutboundMessage.account_id == account_id, _REAL, OutboundMessage.dispatched_at >= since)
        .group_by(day, OutboundMessage.status)
    )
    return [(d, status, int(count)) for d, status, count in rows.all()]


async def send_failures(
    session: AsyncSession, account_id: uuid.UUID, since: datetime, limit: int = 50
) -> list[tuple[Optional[str], int]]:
    rows = await session.execute(
        select(OutboundMessage.error, func.count())
        .where(
            OutboundMessage.account_id == account_id,
            _REAL,
            OutboundMessage.status == "failed",
            OutboundMessage.dispatched_at >= since,
        )
        .group_by(OutboundMessage.error)
        .order_by(func.count().desc())
        .limit(limit)
    )
    return [(error, int(count)) for error, count in rows.all()]


async def leads_created_daily(session: AsyncSession, account_id: uuid.UUID, since: datetime) -> list[tuple[date, int]]:
    day = _day(Lead.created_at)
    rows = await session.execute(
        select(day, func.count())
        .where(Lead.account_id == account_id, Lead.deleted_at.is_(None), Lead.created_at >= since)
        .group_by(day)
    )
    return [(d, int(count)) for d, count in rows.all()]
