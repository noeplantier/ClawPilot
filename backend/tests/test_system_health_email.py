"""The health report says which e-mail channel would carry a real send and how the latest real send went (never a dry
run), for this organisation only, with no secret."""

import uuid
from datetime import datetime, timezone

import requests

from db.models import OutboundMessage
from tasks._bridge import run_async
from tests.prospect_fixtures import insert_rows, row
from tests.test_map_quick_add import API, _org


def _health(h):
    r = requests.get(f"{API}/system/health", headers=h)
    assert r.status_code == 200
    return r.json()["integrations"]["email"]


def test_the_latest_real_send_is_reported_and_a_dry_run_is_not():
    _, h, me = _org()
    _, other_h, _ = _org()
    account = uuid.UUID(me["org_id"])
    email = _health(h)
    assert email["last_real_send"] is None and email["status"] in ("configured", "not_configured")
    lead_id = uuid.UUID(insert_rows(account, [row("Santé")])[0])

    async def add(session, dry_run, status, error):
        session.add(
            OutboundMessage(
                account_id=account, lead_id=lead_id, channel="email", to_email="x@y.example", subject="s", body="b",
                adapter="resend", dry_run=dry_run, status=status, error=error, idempotency_key=f"h:{uuid.uuid4()}",
                dispatched_at=datetime.now(timezone.utc),
            )
        )  # fmt: skip
        await session.commit()

    run_async(lambda s: add(s, True, "sent", None))  # a dry run proves nothing about real e-mail
    assert _health(h)["last_real_send"] is None
    run_async(lambda s: add(s, False, "failed", "authentication failed (Resend HTTP 403). Resend says: not verified"))
    last = _health(h)["last_real_send"]
    assert last["status"] == "failed" and last["adapter"] == "resend" and "not verified" in last["error"]
    assert _health(other_h)["last_real_send"] is None  # another organisation sees nothing of it
