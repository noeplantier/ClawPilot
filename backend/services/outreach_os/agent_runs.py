"""The execution console, pure: the real runs the database already records, in one vocabulary. No I/O, no invention.

Four agents really execute work and leave a trace: lead scoring (`job_runs`), map searches (`map_search_jobs`), AI
drafts (`draft_jobs`) and the autopilot (an `autopilot.run` audit entry per pass). An agent with no run is IDLE;
otherwise its state is its latest run's. A run's output sums up what it recorded (counts, a short error), never a
made-up line.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Optional

AGENTS: dict[str, str] = {
    "scoring": "Notation des leads",
    "map_search": "Recherche sur la carte",
    "draft": "Brouillons IA",
    "autopilot": "Pilote automatique",
}

QUEUED, RUNNING, COMPLETED, FAILED, IDLE = "QUEUED", "RUNNING", "COMPLETED", "FAILED", "IDLE"

_STATUS: dict[str, dict[str, str]] = {
    "scoring": {"queued": QUEUED, "running": RUNNING, "succeeded": COMPLETED, "partial": COMPLETED, "failed": FAILED},
    "map_search": {"queued": QUEUED, "running": RUNNING, "succeeded": COMPLETED, "failed": FAILED},
    "draft": {
        "queued": QUEUED,
        "generating": RUNNING,
        "ready": COMPLETED,
        "failed": FAILED,
        "unavailable": FAILED,
        "offer_required": FAILED,
    },
}


@dataclass(frozen=True)
class Run:
    agent: str
    id: str
    task: str
    status: str
    started_at: Optional[datetime]
    finished_at: Optional[datetime]
    duration_ms: Optional[int]
    output: str
    error: Optional[str]

    def as_dict(self) -> dict[str, Any]:
        return {**self.__dict__, "agent_name": AGENTS.get(self.agent, self.agent)}


def status_of(agent: str, raw: str) -> str:
    """The console's word for a stored status; an unknown one stays visible as it is (upper case), never guessed."""
    return _STATUS.get(agent, {}).get(raw, raw.upper())


def duration(started: Optional[datetime], finished: Optional[datetime], stored: Optional[int] = None) -> Optional[int]:
    """Milliseconds the run took: the stored value, else finished - started; None while it is not finished."""
    if stored is not None:
        return stored
    if started is None or finished is None:
        return None
    return max(0, int((finished - started).total_seconds() * 1000))


def _short(error: Optional[str], limit: int = 200) -> Optional[str]:
    if not error:
        return None
    text = " ".join(error.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def scoring_run(row: dict[str, Any]) -> Run:
    total, done, failed = row["total_items"], row["processed_items"], row["failed_items"]
    return Run(
        agent="scoring",
        id=str(row["id"]),
        task=f"Noter {total} lead{'s' if total > 1 else ''}",
        status=status_of("scoring", row["status"]),
        started_at=row["started_at"] or row["created_at"],
        finished_at=row["finished_at"],
        duration_ms=duration(row["started_at"], row["finished_at"], row["duration_ms"]),
        output=f"{done} noté{'s' if done > 1 else ''} sur {total}" + (f", {failed} en échec" if failed else ""),
        error=_short(row["error"]),
    )


def map_run(row: dict[str, Any]) -> Run:
    n = row["result_count"]
    found = f"{n} lieu{'x' if n > 1 else ''} trouvé{'s' if n > 1 else ''}"
    extra = " (réponse du cache)" if row["cache_hit"] else (" (liste tronquée)" if row["truncated"] else "")
    return Run(
        agent="map_search",
        id=str(row["id"]),
        task=f"Rechercher « {row['category']} » dans une zone",
        status=status_of("map_search", row["status"]),
        started_at=row["started_at"] or row["created_at"],
        finished_at=row["finished_at"],
        duration_ms=duration(row["started_at"], row["finished_at"], row["duration_ms"]),
        output=found + extra if row["status"] == "succeeded" else "",
        error=_short(row["error"] or row["error_code"]),
    )


_DRAFT_OUTPUT = {"ready": "Brouillon prêt à relire", "offer_required": "", "unavailable": "", "failed": ""}


def draft_run(row: dict[str, Any]) -> Run:
    raw = row["status"]
    error = row["error"] or row["error_code"]
    if raw == "offer_required" and not error:
        error = "Aucune offre définie : décrivez ce que vous vendez dans Offres."
    return Run(
        agent="draft",
        id=str(row["id"]),
        task="Rédiger un brouillon d'e-mail pour un prospect",
        status=status_of("draft", raw),
        started_at=row["started_at"] or row["created_at"],
        finished_at=row["finished_at"],
        duration_ms=duration(row["started_at"], row["finished_at"]),
        output=_DRAFT_OUTPUT.get(raw, ""),
        error=_short(error),
    )


def autopilot_run(row: dict[str, Any]) -> Run:
    diff = row["diff"] if isinstance(row["diff"], dict) else {}
    counts = [f"{k.replace('_', ' ')} : {v}" for k, v in diff.items() if isinstance(v, int) and not isinstance(v, bool)]
    error = diff.get("error") if isinstance(diff.get("error"), str) else None
    return Run(
        agent="autopilot",
        id=str(row["id"]),
        task="Un passage du pilote automatique",
        status=FAILED if error else COMPLETED,
        started_at=row["created_at"],
        finished_at=row["created_at"],
        duration_ms=None,  # the audit entry is written once, at the end of the pass: its duration is not recorded
        output=" · ".join(counts) if counts else "Rien à faire à ce passage",
        error=_short(error),
    )


def latest_first(runs: list[Run], limit: int) -> list[Run]:
    def key(run: Run) -> float:
        return run.started_at.timestamp() if run.started_at else 0.0

    return sorted(runs, key=key, reverse=True)[:limit]


def agent_states(runs: list[Run]) -> list[dict[str, Any]]:
    """One line per agent: its latest run's state and time, or IDLE when it never ran."""
    out = []
    for key, name in AGENTS.items():
        mine = [r for r in runs if r.agent == key]
        last = latest_first(mine, 1)[0] if mine else None
        out.append(
            {
                "agent": key,
                "name": name,
                "state": last.status if last else IDLE,
                "last_run_at": last.started_at if last else None,
                "runs": len(mine),
            }
        )
    return out
