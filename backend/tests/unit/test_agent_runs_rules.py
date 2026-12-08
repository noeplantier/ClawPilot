"""The execution console, pure: real recorded runs in one vocabulary, IDLE when an agent never ran, nothing invented."""

from datetime import datetime, timedelta, timezone

from services.outreach_os import agent_runs as c

T0 = datetime(2026, 12, 4, 9, 0, tzinfo=timezone.utc)


def test_each_stored_status_has_one_honest_word_and_an_unknown_one_stays_visible():
    assert c.status_of("draft", "generating") == c.RUNNING
    assert c.status_of("draft", "offer_required") == c.FAILED
    assert c.status_of("scoring", "partial") == c.COMPLETED
    assert c.status_of("map_search", "queued") == c.QUEUED
    assert c.status_of("map_search", "exotic") == "EXOTIC"  # never guessed


def test_a_duration_is_the_stored_one_else_finished_minus_started_else_unknown():
    assert c.duration(T0, T0 + timedelta(seconds=2)) == 2000
    assert c.duration(T0, None) is None
    assert c.duration(None, None, 1234) == 1234


def test_runs_say_what_was_recorded_and_errors_are_short():
    m = c.map_run(
        dict(id=1, category="restaurant", status="succeeded", result_count=12, truncated=False, cache_hit=True,
             error_code=None, error=None, duration_ms=None, started_at=T0, finished_at=T0 + timedelta(seconds=3),
             created_at=T0)
    )  # fmt: skip
    assert (m.status, m.output, m.duration_ms) == (c.COMPLETED, "12 lieux trouvés (réponse du cache)", 3000)
    d = c.draft_run(
        dict(
            id=2, status="offer_required", error_code=None, error=None, started_at=None, finished_at=None, created_at=T0
        )
    )
    assert d.status == c.FAILED and "Offres" in d.error and d.output == ""
    s = c.scoring_run(
        dict(id=3, status="partial", total_items=5, processed_items=4, failed_items=1, started_at=T0, finished_at=None,
             duration_ms=None, error="x " * 300, created_at=T0)
    )  # fmt: skip
    assert s.output == "4 notés sur 5, 1 en échec" and len(s.error) == 200
    a = c.autopilot_run(dict(id=4, diff={"searched": 1, "added": 3, "skipped": "no flag", "ok": True}, created_at=T0))
    assert a.status == c.COMPLETED and a.output == "searched : 1 · added : 3"  # booleans and words are not counts
    assert c.autopilot_run(dict(id=5, diff={}, created_at=T0)).output == "Rien à faire à ce passage"


def test_an_agent_that_never_ran_is_idle_and_the_others_show_their_latest_run():
    older = c.draft_run(
        dict(id=1, status="failed", error_code="x", error=None, started_at=T0, finished_at=T0, created_at=T0)
    )
    later = T0 + timedelta(minutes=1)
    newer = c.draft_run(
        dict(id=2, status="generating", error_code=None, error=None, started_at=later, finished_at=None, created_at=T0)
    )
    states = {s["agent"]: s for s in c.agent_states([older, newer])}
    assert states["draft"]["state"] == c.RUNNING and states["draft"]["runs"] == 2
    assert states["map_search"]["state"] == c.IDLE and states["map_search"]["last_run_at"] is None
    assert [r.id for r in c.latest_first([older, newer], 5)] == ["2", "1"]
