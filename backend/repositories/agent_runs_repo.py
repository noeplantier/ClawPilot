"""The real executions recorded for one organisation, read-only, newest first (the execution console's data)."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from db.models import AuditLog
from db.models.job_run import JobRun
from db.models.map_jobs import MapSearchJob
from db.models.prospect import DraftJob


def _rows(result: Any, fields: tuple[str, ...]) -> list[dict[str, Any]]:
    return [{f: getattr(obj, f) for f in fields} for obj in result.scalars()]


async def scoring_runs(session: AsyncSession, account_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
    result = await session.execute(
        select(JobRun).where(JobRun.account_id == account_id).order_by(JobRun.created_at.desc()).limit(limit)
    )
    fields = ("id", "status", "total_items", "processed_items", "failed_items", "started_at", "finished_at")
    return _rows(result, (*fields, "duration_ms", "error", "created_at"))


async def map_runs(session: AsyncSession, account_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
    result = await session.execute(
        select(MapSearchJob)
        .where(MapSearchJob.account_id == account_id)
        .order_by(MapSearchJob.created_at.desc())
        .limit(limit)
    )
    fields = ("id", "category", "status", "result_count", "truncated", "cache_hit", "error_code", "error")
    return _rows(result, (*fields, "duration_ms", "started_at", "finished_at", "created_at"))


async def draft_runs(session: AsyncSession, account_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
    result = await session.execute(
        select(DraftJob).where(DraftJob.account_id == account_id).order_by(DraftJob.created_at.desc()).limit(limit)
    )
    return _rows(result, ("id", "status", "error_code", "error", "started_at", "finished_at", "created_at"))


async def autopilot_runs(session: AsyncSession, account_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
    result = await session.execute(
        select(AuditLog)
        .where(AuditLog.account_id == account_id, AuditLog.action == "autopilot.run")
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    return _rows(result, ("id", "diff", "created_at"))
