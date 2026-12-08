"""Persisted OutreachOS pipeline: discover -> score -> draft -> queue -> dry-run task -> webhook -> analytics.

The test uses the real discovery, draft, campaign-planning, dispatch and webhook services and the real HTTP routes.
Only the AI text generator is deterministic test input; no network provider is contacted and no message leaves the app.
"""

import asyncio
import os
import uuid
from dataclasses import replace
from datetime import date, timedelta, timezone
from urllib.parse import urlsplit

import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/")
API = f"{BASE_URL}/api"
IS_CI = os.environ.get("CI", "").strip().lower() == "true"

_missing = [name for name in ("DATABASE_URL", "REACT_APP_BACKEND_URL") if not os.environ.get(name)]
_missing += [
    f"OUTREACH_SENDER_{key}"
    for key in ("NAME", "COMPANY", "ADDRESS", "EMAIL")
    if not os.environ.get(f"OUTREACH_SENDER_{key}")
]
if _missing:
    _message = "persisted pipeline E2E requires: " + ", ".join(_missing)
    if IS_CI:
        raise RuntimeError(_message)
    pytest.skip(_message, allow_module_level=True)

# This test permanently creates tenant-scoped records. Refuse any non-local or non-test database/API target.
_db_url = urlsplit(os.environ["DATABASE_URL"])
_db_name = _db_url.path.lstrip("/")
_api_url = urlsplit(BASE_URL)
_local_hosts = {"localhost", "127.0.0.1", "::1"}
if (
    _db_url.hostname not in _local_hosts
    or not (_db_name.endswith("_test") or _db_name.endswith("_ci"))
    or _api_url.hostname not in _local_hosts
):
    raise RuntimeError("persisted pipeline E2E refuses non-local or non-test database/API targets")

from sqlalchemy import select  # noqa: E402

from db.models import CampaignDispatch, DraftJob, Lead, OutboundMessage, SendPolicy  # noqa: E402
from db.session import AsyncSessionLocal  # noqa: E402
from repositories import draft_job_repo  # noqa: E402
from services import draft_runner  # noqa: E402
from services.outreach_os import pipeline  # noqa: E402
from services.outreach_os.importer import ListAdapter  # noqa: E402
from services.outreach_os.types import RawListing, SiteSnapshot  # noqa: E402
from tasks._bridge import run_async  # noqa: E402
from tasks.campaign_tasks import process_due_dispatches  # noqa: E402


def _register():
    token = uuid.uuid4().hex[:12]
    response = requests.post(
        f"{API}/auth/register",
        json={
            "email": f"pipeline_{token}@test.example",
            "password": uuid.uuid4().hex,
            "full_name": "Pipeline Tester",
            "organization_name": f"Pipeline {token}",
        },
    )
    assert response.status_code == 200, response.text
    headers = {"Authorization": f"Bearer {response.json()['access_token']}"}
    user = requests.get(f"{API}/auth/me", headers=headers).json()["user"]
    return headers, uuid.UUID(user["org_id"]), uuid.UUID(user["id"]), token


class FixtureSiteFetcher:
    """Return deterministic homepage HTML without making an outbound request."""

    def __init__(self, html: str) -> None:
        self.html = html
        self.urls: list[str] = []

    def fetch(self, url: str) -> SiteSnapshot:
        self.urls.append(url)
        return SiteSnapshot(url=url, status=200, html=self.html)


def test_real_pipeline_through_campaign_queue_and_simulated_delivery():
    from services import feature_flags

    assert feature_flags.dry_run(), "CI E2E must never enable live sending"
    headers, account_id, user_id, token = _register()
    send_status = requests.get(f"{API}/outbound/status", headers=headers)
    assert send_status.status_code == 200, send_status.text
    assert send_status.json()["dry_run"] is True
    website = f"https://atelier-{token}.plantiers-test.fr"
    listing = RawListing(
        external_id=f"pipeline-{token}",
        name=f"Atelier du Marché {token}",
        source_name=f"pipeline-e2e-{token}",
        source_url=f"import://pipeline-e2e/{token}",
        category="restaurant",
        address="12 rue de la République",
        postcode="69002",
        city="Lyon",
        phone="+33612000001",
        email=f"contact.{token}@pipeline-fixture.fr",
        website=website,
        lat=45.7579,
        lon=4.8320,
        description="Restaurant indépendant proposant une cuisine de saison.",
    )
    duplicate = replace(
        listing,
        external_id=f"pipeline-duplicate-{token}",
        source_name=f"pipeline-e2e-duplicate-{token}",
        source_url=f"import://pipeline-e2e/{token}/duplicate",
    )
    adapter = ListAdapter(
        f"pipeline-e2e-{token}",
        f"Test fixture; legal basis: legitimate_interest_b2b; run {token}",
        [listing, duplicate],
    )
    fetcher = FixtureSiteFetcher(
        '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>'
        "<body><h1>Atelier du Marché</h1><p>Restaurant à Lyon</p>"
        '<a href="https://instagram.com/atelier">Instagram</a></body></html>'
    )

    async def discover(session):
        result = await pipeline.run_discovery(
            session,
            account_id,
            adapter=adapter,
            fetcher=fetcher,
            now=date.today(),
            user_id=user_id,
            vertical="restaurant",
            country="FR",
            language="fr",
            trust_absence=True,
        )
        await session.commit()
        lead = (
            await session.execute(select(Lead).where(Lead.account_id == account_id, Lead.email == listing.email))
        ).scalar_one_or_none()
        return result, lead

    discovery, lead = run_async(discover)
    assert discovery.listings_found == 2 and discovery.entities == 1 and discovery.duplicates_merged == 1
    assert discovery.prospects_created == 1 and discovery.sources_recorded == 2
    assert discovery.sites_checked == 1 and fetcher.urls == [website]
    assert discovery.signals_recorded > 0 and discovery.scores_recorded == 1
    assert lead is not None and lead.fit_score >= 60
    lead_id = str(lead.id)

    listed = requests.get(f"{API}/prospects", headers=headers, params={"limit": 200})
    assert listed.status_code == 200, listed.text
    assert any(row["id"] == lead_id for row in listed.json()["items"])
    intelligence = requests.get(f"{API}/prospects/{lead_id}/intelligence", headers=headers)
    assert intelligence.status_code == 200, intelligence.text
    topic = intelligence.json()["best_topic"]
    assert topic in {"seo_geo", "refonte_maintenance", "creation"}
    reviewed = requests.post(f"{API}/prospects/{lead_id}/review", headers=headers, json={"decision": "approve"})
    assert reviewed.status_code == 200, reviewed.text

    offers = {
        "language": "fr",
        "default": "seo_geo",
        "offers": {
            "seo_geo": {
                "name": "SEO et GEO",
                "pitch": "Améliorer la visibilité locale dans les moteurs de recherche et les assistants IA.",
                "cta": "Un échange de quinze minutes",
            },
            "refonte_maintenance": {
                "name": "Refonte et maintenance",
                "pitch": "Faire évoluer un site et garder ses contenus à jour au fil des besoins.",
                "cta": "Un échange de quinze minutes",
            },
            "creation": {
                "name": "Création de site",
                "pitch": "Présenter une activité et faciliter les réservations avec un site adapté.",
                "cta": "Un échange de quinze minutes",
            },
        },
    }

    async def save_offer(session):
        await draft_job_repo.set_offer(session, account_id, offers)

    run_async(save_offer)
    prompts = []

    async def deterministic_ai(messages, **_style):
        prompts.append(messages)
        return {
            "subject": "Votre établissement en ligne",
            "body": (
                "Bonjour, je me permets de vous contacter au sujet de votre restaurant à Lyon. Nous accompagnons des "
                "établissements dans la présentation de leur carte et la prise de réservation, selon leurs besoins. "
                "Notre proposition porte sur une présence en ligne claire et facile à faire évoluer. Si vous souhaitez "
                "en discuter, seriez-vous disponible pour un échange de quinze minutes cette semaine ? Cet échange "
                "permettrait de comprendre vos priorités et de vérifier si notre accompagnement peut y répondre. Je "
                "vous remercie de votre attention et vous souhaite une excellente journée."
            ),
        }

    generated = asyncio.run(
        draft_runner.prepare(
            account_id,
            session_factory=AsyncSessionLocal,
            generator=deterministic_ai,
            only={uuid.UUID(lead_id)},
        )
    )
    assert generated["ready"] == 1 and len(prompts) == 1
    selected_offer = offers["offers"][topic]["name"]
    assert selected_offer in str(prompts[0])
    assert sum(name in str(prompts[0]) for name in ("SEO et GEO", "Refonte et maintenance", "Création de site")) == 1
    job_response = requests.get(f"{API}/prospects/{lead_id}/draft-job", headers=headers)
    assert job_response.status_code == 200 and job_response.json()["status"] == "ready"
    draft_id = job_response.json()["draft_id"]

    async def draft_site_state(session):
        return (
            await session.execute(
                select(DraftJob.site_state).where(
                    DraftJob.account_id == account_id, DraftJob.draft_id == uuid.UUID(draft_id)
                )
            )
        ).scalar_one()

    job_topic = run_async(draft_site_state)
    assert job_topic == "site_found"

    limits = requests.put(
        f"{API}/outbound/limits",
        headers=headers,
        json={"max_per_day": 10, "max_per_hour": 10, "min_delay_seconds": 0},
    )
    assert limits.status_code == 200, limits.text

    # Keep the test independent of wall-clock time: the production default is an 08:00–18:00 local send window.
    async def open_test_send_window(session):
        policy = (
            await session.execute(
                select(SendPolicy).where(SendPolicy.account_id == account_id, SendPolicy.channel == "email")
            )
        ).scalar_one()
        policy.window_start_hour = 0
        policy.window_end_hour = 24
        policy.timezone_source = "account_default"
        policy.account_default_timezone = "UTC"
        await session.commit()

    run_async(open_test_send_window)
    created = requests.post(f"{API}/launches", headers=headers, json={"name": f"E2E {token}", "size": 1})
    assert created.status_code == 200, created.text
    assert created.json()["selected"] == 1
    launch_id = created.json()["launch"]["id"]
    review_page = requests.get(f"{API}/launches/{launch_id}/review", headers=headers)
    assert review_page.status_code == 200 and review_page.json()["total"] == 1
    assert review_page.json()["items"][0]["draft"]["id"] == draft_id
    approved = requests.post(
        f"{API}/launches/{launch_id}/review-drafts",
        headers=headers,
        json={"draft_ids": [draft_id], "decision": "approve"},
    )
    assert approved.status_code == 200 and approved.json()["done"] == 1
    plan = requests.get(f"{API}/launches/{launch_id}/plan", headers=headers)
    assert plan.status_code == 200 and plan.json()["sendable"] == 1
    scheduled = requests.post(f"{API}/launches/{launch_id}/schedule", headers=headers, json={"expected_count": 1})
    assert scheduled.status_code == 200 and scheduled.json()["scheduled"] == 1

    async def scheduled_at(session):
        row = (
            await session.execute(
                select(CampaignDispatch).where(
                    CampaignDispatch.account_id == account_id,
                    CampaignDispatch.campaign_id == uuid.UUID(launch_id),
                    CampaignDispatch.lead_id == uuid.UUID(lead_id),
                )
            )
        ).scalar_one()
        return row.planned_at

    due_at = run_async(scheduled_at) + timedelta(minutes=1)
    task_result = process_due_dispatches.apply_async(
        kwargs={"account_id": str(account_id), "now": due_at.astimezone(timezone.utc).isoformat()},
        queue="sends",
    ).get(timeout=45, propagate=True)
    assert task_result["accepted"] == 1 and task_result["failed"] == 0, task_result

    async def outbound_row(session):
        return (
            await session.execute(
                select(OutboundMessage).where(
                    OutboundMessage.account_id == account_id,
                    OutboundMessage.draft_id == uuid.UUID(draft_id),
                )
            )
        ).scalar_one()

    message = run_async(outbound_row)
    assert message.dry_run is True
    assert message.adapter == "dry_run_email"
    assert message.provider_message_id.startswith("dryrun-")
    tracking = requests.get(f"{API}/launches/{launch_id}/tracking", headers=headers)
    assert tracking.status_code == 200 and tracking.json()["counts"]["simulated"] == 1

    delivered = requests.post(f"{API}/outbound/{message.id}/simulate", headers=headers, json={"event": "delivered"})
    assert delivered.status_code == 200 and delivered.json()["status"] == "delivered"
    replayed = requests.post(f"{API}/outbound/{message.id}/simulate", headers=headers, json={"event": "delivered"})
    assert replayed.status_code == 200 and replayed.json()["status"] == "delivered"
    detail = requests.get(f"{API}/outbound/{message.id}", headers=headers).json()
    assert [row["event_type"] for row in detail["events"]] == ["sent", "delivered"]
    assert all(row["detail"].get("simulated") is True for row in detail["events"])

    # A hard bounce from the simulated webhook suppresses the address and blocks further human approval.
    bounced = requests.post(f"{API}/outbound/{message.id}/simulate", headers=headers, json={"event": "bounced"})
    assert bounced.status_code == 200 and bounced.json()["status"] == "bounced"
    suppressed_approval = requests.post(
        f"{API}/prospects/{lead_id}/review", headers=headers, json={"decision": "approve"}
    )
    assert suppressed_approval.status_code == 409
    assert "suppression list" in suppressed_approval.text.lower()
    detail = requests.get(f"{API}/outbound/{message.id}", headers=headers).json()
    assert [row["event_type"] for row in detail["events"]] == ["sent", "delivered", "bounced"]
    assert all(row["detail"].get("simulated") is True for row in detail["events"])
    analytics = requests.get(f"{API}/analytics/overview", headers=headers).json()
    assert analytics["email_performance"] == {}
