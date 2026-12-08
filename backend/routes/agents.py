"""Agent orchestration routes — Postgres-backed (agents table).

Never fabricates heartbeats or synthetic log lines: every timestamp and log line comes from persisted database rows
(`agents`, `audit_logs`, `job_runs`).
"""

import uuid
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from db.models.workspace import AuditLog
from db.session import get_db_session
from deps import get_current_user
from models import Agent, AgentCreate
from repositories import activity_repo, agent_repo

router = APIRouter(prefix="/agents", tags=["agents"])


def _to_schema(a) -> Agent:
    return Agent(
        id=str(a.id),
        org_id=str(a.account_id),
        name=a.name,
        role=a.role,
        status=a.status,
        tasks_completed=a.tasks_completed,
        tasks_in_queue=a.tasks_in_queue,
        last_heartbeat=a.last_heartbeat,
        created_at=a.created_at,
    )


@router.get("", response_model=List[Agent])
async def list_agents(user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)):
    agents = await agent_repo.list_agents(session, uuid.UUID(user["org_id"]))
    return [_to_schema(a) for a in agents]


@router.post("", response_model=Agent)
async def create_agent(
    payload: AgentCreate,
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    a = await agent_repo.create_agent(session, uuid.UUID(user["org_id"]), payload.name, payload.role)
    await activity_repo.record(session, user["org_id"], "agent.created", f"Agent {a.name} spawned")
    return _to_schema(a)


@router.post("/{agent_id}/toggle")
async def toggle_agent(
    agent_id: str,
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    a = await agent_repo.toggle_agent(session, uuid.UUID(user["org_id"]), agent_id)
    if not a:
        raise HTTPException(status_code=404, detail="Not found")
    await activity_repo.record(session, user["org_id"], f"agent.{a.status}", f"Agent {a.name} → {a.status}")
    return {"ok": True, "status": a.status}


@router.delete("/{agent_id}")
async def delete_agent(
    agent_id: str,
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    ok = await agent_repo.delete_agent(session, uuid.UUID(user["org_id"]), agent_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Not found")
    return {"ok": True}


@router.get("/{agent_id}/logs")
async def agent_logs(
    agent_id: str,
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    """Return real persisted audit events for this organisation / agent (never simulated log lines)."""
    account_id = uuid.UUID(user["org_id"])
    a = await agent_repo.get_agent(session, account_id, agent_id)
    if not a:
        raise HTTPException(status_code=404, detail="Not found")

    rows = (
        (
            await session.execute(
                select(AuditLog).where(AuditLog.account_id == account_id).order_by(AuditLog.created_at.desc()).limit(20)
            )
        )
        .scalars()
        .all()
    )
    lines = [
        f"[{row.created_at.strftime('%H:%M:%S')}] {row.action} ({row.resource_type})"
        for row in rows
        if row.resource_id == a.id or row.actor_type == "system" or row.action.startswith("agent.")
    ][:10]
    return {"agent_id": agent_id, "lines": lines}
