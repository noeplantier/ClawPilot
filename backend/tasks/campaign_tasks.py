"""Sends what an individual campaign has planned, one message at a time, when its time has come.

Runs every minute on the `sends` queue (Celery Beat). The work is in services/campaign_launch.process_due: every gate
is checked again for each message at the moment it would leave, and the message goes through the same dispatch as every
other path (kill switch, pause, suppression, consent, compliance, limits, sandbox, at most once). A refusal that time
can fix reschedules the message; one that cannot stops it; nothing is retried after an unclear outcome.
"""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

from celery_app import celery_app
from services import campaign_launch, mail_provider
from tasks._bridge import run_async


async def _process_due_impl(session, *, account_id: str | None = None, now: str | None = None) -> dict:
    return await campaign_launch.process_due(
        session,
        now=datetime.fromisoformat(now) if now else datetime.now(timezone.utc),
        live_adapter=mail_provider.live_adapter(),
        account_id=UUID(account_id) if account_id else None,
    )


@celery_app.task(name="tasks.campaign_tasks.process_due_dispatches")
def process_due_dispatches(account_id: str | None = None, now: str | None = None) -> dict:
    """Consume due queue rows. Optional account/clock values support scoped, deterministic task integration tests.

    Celery Beat calls this with no arguments in production; the regular task always uses the current UTC time and
    processes every account. Nothing in the HTTP API can set these internal task arguments.
    """
    return run_async(lambda session: _process_due_impl(session, account_id=account_id, now=now))
