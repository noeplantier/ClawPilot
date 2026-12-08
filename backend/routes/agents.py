"""Agents: the execution console (GET /agents/runs: the real runs recorded by the four agents that execute work)
and the agents table, kept for compatibility. Nothing here is simulated: no heartbeat is refreshed for display, and no
log line is invented.
"""

import uuid
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from db.session import get_db_session, read_concurrently
from deps import get_current_user
from models import Agent, AgentCreate
from repositories import activity_repo, agent_repo, agent_runs_repo
from services.outreach_os import agent_runs as console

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
    return [_to_schema(a) for a in agents]  # the stored heartbeat, as it is: never refreshed for display


@router.get("/runs")
async def agent_runs(limit: int = 40, user: dict = Depends(get_current_user)):
    """The execution console: each agent's state (IDLE when it never ran) and its latest real runs, newest first."""
    account_id, per_source = uuid.UUID(user["org_id"]), max(1, min(100, limit))
    scoring, maps, drafts, autopilot = await read_concurrently(
        lambda s: agent_runs_repo.scoring_runs(s, account_id, per_source),
        lambda s: agent_runs_repo.map_runs(s, account_id, per_source),
        lambda s: agent_runs_repo.draft_runs(s, account_id, per_source),
        lambda s: agent_runs_repo.autopilot_runs(s, account_id, per_source),
    )
    runs = (
        [console.scoring_run(r) for r in scoring]
        + [console.map_run(r) for r in maps]
        + [console.draft_run(r) for r in drafts]
        + [console.autopilot_run(r) for r in autopilot]
    )
    return {
        "agents": console.agent_states(runs),
        "runs": [r.as_dict() for r in console.latest_first(runs, per_source)],
    }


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
        raise HTTPException(status_code=404, detail="Introuvable")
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
        raise HTTPException(status_code=404, detail="Introuvable")
    return {"ok": True}


@router.get("/{agent_id}/logs")
async def agent_logs(
    agent_id: str,
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    """No executor is attached to an entry of the agents table, so it has no log: an empty list, never invented lines.
    The real executions are in GET /agents/runs."""
    a = await agent_repo.get_agent(session, uuid.UUID(user["org_id"]), agent_id)
    if not a:
        raise HTTPException(status_code=404, detail="Introuvable")
    return {
        "agent_id": agent_id,
        "lines": [],
        "note": "Aucune exécution n'est rattachée à cet agent : voir /agents/runs.",
    }
