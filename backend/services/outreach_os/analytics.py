"""Performance analytics, pure: counts the database recorded, turned into the figures the Analytics page shows. No I/O.

Sends come from the dispatch ledger (`outbound_messages`), real ones only (a dry run is never a send).
« Accepted » means the provider took the message: it is not « delivered » (no delivery proof is recorded).
A message whose outcome is unknown (`sending`) is counted apart, never as sent. A rate whose denominator is zero is
None (« pas encore de donnée »), never 0 %.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Iterable, Mapping, Optional, Sequence

ACCEPTED = ("sent", "replied", "bounced")  # the provider took them; a bounce or a reply came afterwards
CLOSED = ("won", "lost")


def rate(part: int, whole: int) -> Optional[float]:
    """Percentage with one decimal, or None when there is nothing to divide by (never a made-up 0 %)."""
    return None if whole <= 0 else round(100.0 * part / whole, 1)


def send_summary(by_status: Mapping[str, int]) -> dict[str, Any]:
    accepted = sum(int(by_status.get(s, 0)) for s in ACCEPTED)
    replied = int(by_status.get("replied", 0))
    bounced = int(by_status.get("bounced", 0))
    failed = int(by_status.get("failed", 0))
    unknown = int(by_status.get("sending", 0))
    return {
        "attempted": accepted + failed + unknown,
        "accepted": accepted,
        "replied": replied,
        "bounced": bounced,
        "failed": failed,
        "unknown": unknown,
        "reply_rate": rate(replied, accepted),
        "bounce_rate": rate(bounced, accepted),
        "failure_rate": rate(failed, accepted + failed),
    }


def days_back(today: date, days: int) -> list[date]:
    """The `days` calendar days ending today, oldest first."""
    return [today - timedelta(days=i) for i in range(days - 1, -1, -1)]


def send_series(rows: Iterable[tuple[date, str, int]], today: date, days: int) -> list[dict[str, Any]]:
    """Per day (by dispatch date): messages accepted, of which answered, and refused. A day with none is a real 0."""
    per: dict[date, dict[str, int]] = {}
    for day, status, count in rows:
        bucket = per.setdefault(day, {})
        bucket[status] = bucket.get(status, 0) + int(count)
    out = []
    for day in days_back(today, days):
        b = per.get(day, {})
        out.append(
            {
                "date": day.isoformat(),
                "accepted": sum(b.get(s, 0) for s in ACCEPTED),
                "replied": b.get("replied", 0),
                "failed": b.get("failed", 0),
            }
        )
    return out


def count_series(rows: Iterable[tuple[date, int]], today: date, days: int, key: str) -> list[dict[str, Any]]:
    per = {day: int(count) for day, count in rows}
    return [{"date": day.isoformat(), key: per.get(day, 0)} for day in days_back(today, days)]


def pipeline(stage_counts: Mapping[str, int], stages: Sequence[str]) -> dict[str, Any]:
    """The pipeline in its order. Win rate = won / (won + lost): None while no deal is closed."""
    ordered = [(s, int(stage_counts.get(s, 0))) for s in stages]
    ordered += [(s, int(c)) for s, c in stage_counts.items() if s not in stages]  # an unknown stage is never dropped
    rows = [{"stage": s, "count": c} for s, c in ordered]
    won, lost = int(stage_counts.get("won", 0)), int(stage_counts.get("lost", 0))
    total = sum(c for _, c in ordered)
    return {
        "stages": rows,
        "total": total,
        "open": total - won - lost,
        "won": won,
        "lost": lost,
        "win_rate": rate(won, won + lost),
    }


def failure_reasons(rows: Iterable[tuple[Optional[str], int]], limit: int = 5) -> list[dict[str, Any]]:
    """The most frequent refusals, as the provider worded them (already masked when stored); a missing reason stays
    None. Grouped on the first 160 characters, so the same refusal with a different tail counts once."""
    grouped: dict[Optional[str], int] = {}
    for error, count in rows:
        key = " ".join(error.split())[:160] if error else None
        grouped[key] = grouped.get(key, 0) + int(count)
    ranked = sorted(grouped.items(), key=lambda kv: (-kv[1], kv[0] or ""))
    return [{"error": error, "count": count} for error, count in ranked[:limit]]
