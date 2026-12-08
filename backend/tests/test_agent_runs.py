"""GET /agents/runs reads the real recorded runs of the organisation; the agents table no longer fakes life."""

import uuid
from datetime import datetime, timedelta, timezone

import requests

from db.models.map_jobs import MapSearchJob
from tasks._bridge import run_async
from tests.test_map_quick_add import API, _org


def _map_job(account_id, **over):
    async def go(session):
        job = MapSearchJob(account_id=account_id, category="bakery", south=45.7, west=4.8, north=45.8, east=4.9, **over)
        session.add(job)
        await session.commit()

    run_async(go)


def test_the_console_shows_this_organisation_s_real_runs_and_idle_agents():
    _, h, me = _org()
    _, other_h, _ = _org()
    now = datetime.now(timezone.utc)
    _map_job(
        uuid.UUID(me["org_id"]),
        status="succeeded",
        result_count=7,
        started_at=now - timedelta(seconds=4),
        finished_at=now,
    )
    _map_job(
        uuid.UUID(me["org_id"]), status="failed", error_code="overpass_unreachable", started_at=now, finished_at=now
    )
    body = requests.get(f"{API}/agents/runs", headers=h).json()
    runs = [r for r in body["runs"] if r["agent"] == "map_search"]
    assert {r["status"] for r in runs} == {"COMPLETED", "FAILED"}
    done = next(r for r in runs if r["status"] == "COMPLETED")
    assert (
        done["output"] == "7 lieux trouvés"
        and done["duration_ms"] == 4000
        and done["agent_name"] == "Recherche sur la carte"
    )
    assert next(r for r in runs if r["status"] == "FAILED")["error"] == "overpass_unreachable"
    states = {s["agent"]: s["state"] for s in body["agents"]}
    assert states["scoring"] == "IDLE" and states["autopilot"] == "IDLE"
    assert requests.get(f"{API}/agents/runs", headers=other_h).json()["runs"] == []  # another organisation sees none


def test_an_agent_entry_has_no_invented_log_and_its_heartbeat_is_not_faked():
    _, h, _ = _org()
    created = requests.post(f"{API}/agents", headers=h, json={"name": "TEST_Console", "role": "enrichment"}).json()
    logs = requests.get(f"{API}/agents/{created['id']}/logs", headers=h).json()
    assert logs["lines"] == []
    listed = next(a for a in requests.get(f"{API}/agents", headers=h).json() if a["id"] == created["id"])
    assert listed["last_heartbeat"] == created["last_heartbeat"]  # stored value, never "now" for display
    assert requests.get(f"{API}/agents/runs", headers={}).status_code in (401, 403)
