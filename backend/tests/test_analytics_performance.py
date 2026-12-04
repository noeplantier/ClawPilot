"""GET /analytics/performance: real sends only (a dry run never counts), accepted is not delivered, an unknown outcome
is apart, the pipeline by stage with its win rate, for this organisation only."""

import uuid
from datetime import datetime, timedelta, timezone

import requests

from db.models import OutboundMessage
from tasks._bridge import run_async
from tests.prospect_fixtures import insert_rows, row
from tests.test_map_quick_add import API, _org


def _perf(h, **params):
    r = requests.get(f"{API}/analytics/performance", headers=h, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _sends(account, lead_id, items):
    async def add(session):
        for dry_run, status, error, age_days in items:
            session.add(
                OutboundMessage(
                    account_id=account, lead_id=lead_id, channel="email", to_email="x@y.example", subject="s",
                    body="b", adapter="resend", dry_run=dry_run, status=status, error=error,
                    idempotency_key=f"a:{uuid.uuid4()}",
                    dispatched_at=datetime.now(timezone.utc) - timedelta(days=age_days),
                )
            )  # fmt: skip
        await session.commit()

    run_async(add)


def test_an_empty_account_has_no_rate_and_a_full_window_of_real_zeros():
    _, h, _ = _org()
    out = _perf(h)
    assert out["days"] == 30 and len(out["send_series"]) == 30 and len(out["leads_series"]) == 30
    assert out["sends"]["accepted"] == 0 and out["sends"]["reply_rate"] is None  # never a made-up 0 %
    assert out["failure_reasons"] == [] and out["pipeline"]["win_rate"] is None
    assert [s["stage"] for s in out["pipeline"]["stages"]][:2] == ["new", "qualified"]


def test_real_sends_are_counted_a_dry_run_and_an_old_send_are_not_and_other_organisations_see_nothing():
    _, h, me = _org()
    _, other_h, _ = _org()
    account = uuid.UUID(me["org_id"])
    lead_id = uuid.UUID(insert_rows(account, [row("Analyse")])[0])
    refusal = "Resend 403: the domain is not verified."
    _sends(
        account,
        lead_id,
        [
            (False, "sent", None, 0),
            (False, "replied", None, 1),
            (False, "bounced", None, 2),
            (False, "failed", refusal, 0),
            (False, "failed", refusal, 3),
            (False, "sending", None, 0),  # unknown outcome: apart, never « sent »
            (True, "sent", None, 0),  # a dry run is not a send
            (False, "sent", None, 45),  # outside the 30-day window
        ],
    )
    out = _perf(h)
    sends = out["sends"]
    assert sends["accepted"] == 3 and sends["replied"] == 1 and sends["bounced"] == 1
    assert sends["failed"] == 2 and sends["unknown"] == 1 and sends["attempted"] == 6
    assert sends["reply_rate"] == 33.3 and sends["failure_rate"] == 40.0
    assert out["failure_reasons"] == [{"error": refusal, "count": 2}]
    today = out["send_series"][-1]
    assert today["accepted"] == 1 and today["failed"] == 1
    assert sum(d["accepted"] for d in out["send_series"]) == 3
    assert sum(d["created"] for d in out["leads_series"]) >= 1
    assert _perf(h, days=90)["sends"]["accepted"] == 4  # a wider window takes the old one in
    assert _perf(other_h)["sends"]["attempted"] == 0


def test_the_pipeline_follows_the_crm_and_the_window_is_bounded():
    _, h, me = _org()
    account = uuid.UUID(me["org_id"])
    ids = insert_rows(account, [row("Gagné"), row("Perdu"), row("Ouvert")])
    for lead_id, stage in zip(ids, ["won", "lost", "meeting"]):
        assert requests.patch(f"{API}/leads/{lead_id}", headers=h, json={"stage": stage}).status_code == 200
    p = _perf(h)["pipeline"]
    assert p["won"] == 1 and p["lost"] == 1 and p["open"] == 1 and p["win_rate"] == 50.0
    assert requests.get(f"{API}/analytics/performance", headers=h, params={"days": 3}).status_code == 422
    assert requests.get(f"{API}/analytics/performance").status_code in (401, 403)
