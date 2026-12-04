"""The performance analytics, pure: accepted is not delivered, unknown is never sent, an empty ratio is None."""

from datetime import date

from services.outreach_os import analytics as a

STAGES = ("new", "qualified", "contacted", "replied", "meeting", "proposal", "won", "lost")


def test_accepted_counts_what_the_provider_took_and_an_unknown_outcome_is_apart():
    s = a.send_summary({"sent": 6, "replied": 2, "bounced": 2, "failed": 5, "sending": 1})
    assert s["accepted"] == 10 and s["replied"] == 2 and s["bounced"] == 2
    assert s["failed"] == 5 and s["unknown"] == 1 and s["attempted"] == 16
    assert s["reply_rate"] == 20.0 and s["bounce_rate"] == 20.0 and s["failure_rate"] == 33.3


def test_no_send_gives_no_rate_rather_than_zero_percent():
    s = a.send_summary({})
    assert s["accepted"] == 0 and s["reply_rate"] is None and s["bounce_rate"] is None and s["failure_rate"] is None
    only_failed = a.send_summary({"failed": 3})
    assert only_failed["failure_rate"] == 100.0 and only_failed["reply_rate"] is None


def test_the_daily_series_covers_every_day_oldest_first_with_real_zeros():
    today = date(2026, 12, 4)
    rows = [(date(2026, 12, 4), "sent", 2), (date(2026, 12, 4), "replied", 1), (date(2026, 12, 2), "failed", 3)]
    series = a.send_series(rows, today, 3)
    assert [d["date"] for d in series] == ["2026-12-02", "2026-12-03", "2026-12-04"]
    assert series[0] == {"date": "2026-12-02", "accepted": 0, "replied": 0, "failed": 3}
    assert series[1] == {"date": "2026-12-03", "accepted": 0, "replied": 0, "failed": 0}
    assert series[2] == {"date": "2026-12-04", "accepted": 3, "replied": 1, "failed": 0}
    leads = a.count_series([(date(2026, 12, 3), 4)], today, 2, "created")
    assert leads == [{"date": "2026-12-03", "created": 4}, {"date": "2026-12-04", "created": 0}]


def test_the_pipeline_keeps_its_order_and_wins_need_a_closed_deal():
    p = a.pipeline({"new": 3, "won": 1, "lost": 3, "meeting": 2}, STAGES)
    assert [r["stage"] for r in p["stages"]] == list(STAGES)
    assert p["total"] == 9 and p["open"] == 5 and p["win_rate"] == 25.0
    assert a.pipeline({"new": 4}, STAGES)["win_rate"] is None
    odd = a.pipeline({"engaged": 2}, STAGES)  # an unknown stage is shown, never dropped
    assert odd["stages"][-1] == {"stage": "engaged", "count": 2} and odd["total"] == 2


def test_failure_reasons_group_the_same_refusal_and_keep_a_missing_reason_missing():
    rows = [
        ("Resend 403: domain not verified.  Resend says: x", 3),
        ("Resend 403: domain not verified. Resend says: x", 2),
        (None, 1),
        ("SMTP unreachable", 4),
    ]
    out = a.failure_reasons(rows, limit=2)
    assert out == [
        {"error": "Resend 403: domain not verified. Resend says: x", "count": 5},
        {"error": "SMTP unreachable", "count": 4},
    ]
    assert {"error": None, "count": 1} in a.failure_reasons(rows)
