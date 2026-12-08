"""OutreachOS prospects: discovery (dry-run), review queue, score explanation, drafts, opt-out, erasure.

Thin routes: logic lives in services/outreach_os and repositories/. Nothing here sends a message.
Reading is open to any member; every action that changes state or decides on a prospect needs owner/admin.
"""

from __future__ import annotations

import hashlib
import os
import uuid
from datetime import date, datetime, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from db.models import AuditLog, Lead, MessageDraft, ScoreVersion
from db.session import get_db_session
from deps import JWT_SECRET, get_current_user, require_roles
from models import (
    AIDraftRequestIn,
    DiscoveryRunIn,
    DiscoveryRunOut,
    DismissIn,
    DismissOut,
    DraftEditIn,
    DraftJobOut,
    DraftJobSummary,
    DraftListItem,
    DraftListPage,
    DraftOut,
    HeatOut,
    OutreachSettingsOut,
    ProspectDetail,
    ProspectEventOut,
    ProspectList,
    ProspectSummary,
    QueueCountsOut,
    ReviewIn,
    ScoreConfigIO,
    ScoreConfigOut,
    ScoreOut,
    SignalOut,
    SourceOut,
    SuppressionIn,
    SuppressionOut,
    ToEnrichItem,
    ToEnrichPage,
)
from repositories import (
    audit_repo,
    consent_repo,
    draft_job_repo,
    draft_repo,
    outbound_repo,
    prospect_repo,
    suppression_repo,
    usage_repo,
)
from services import ai_svc, draft_runner, feature_flags
from services.live_cache import TokenCache
from services.outreach_os import ai_draft
from services.outreach_os import drafts as drafts_svc
from services.outreach_os import email_footer
from services.outreach_os import heat as heat_rules
from services.outreach_os import pipeline
from services.outreach_os import signals as sig
from services.outreach_os import topic_scoring
from services.outreach_os.normalize import normalize_domain, normalize_email, normalize_phone
from services.outreach_os.scoring import ScoreConfig
from services.outreach_os.sources import DEMO_SOURCE_NAME, FixtureDirectoryAdapter, FixtureSiteFetcher
from services.outreach_os.unsubscribe import make_token
from services.rate_limit import AttemptLimiter

router = APIRouter(prefix="/prospects", tags=["prospects"])
decider = require_roles("owner", "admin")  # who may validate, reject, erase or reconfigure


def _uid(user: dict) -> uuid.UUID:
    return uuid.UUID(user["id"])


def _account(user: dict) -> uuid.UUID:
    return uuid.UUID(user["org_id"])


def heat_out(lead: Lead, score: Optional[int]) -> HeatOut:
    h = heat_rules.heat_of(
        {
            "email": lead.email,
            "phone": lead.phone,
            "website": lead.website,
            "city": lead.city,
            "company": lead.company,
            "vertical": lead.vertical,
            "country": lead.country,
            "title": lead.title,
        },
        score,
    )
    return HeatOut(
        value=h.value,
        tier=h.tier,
        info_pct=h.info_pct,
        known=list(h.known),
        missing=list(h.missing),
        scored=h.scored,
        top=h.top,
        has_contact=h.has_contact,
        score=h.score,
    )


def _summary(lead: Lead, score: Optional[int], coverage: Optional[float]) -> dict:
    return {
        "id": str(lead.id),
        "name": lead.full_name,
        "city": lead.city,
        "vertical": lead.vertical,
        "website": lead.website,
        "review_status": lead.review_status,
        "score": score,
        "coverage": coverage,
        "created_at": lead.created_at,
        "heat": heat_out(lead, score),
    }


def _signal_out(s, dismissed: dict[str, str]) -> SignalOut:
    """A dismissed signal is shown as unknown (as the score and drafts see it); what was observed stays visible."""
    is_dismissed = s.signal_key in dismissed and s.state != "unknown"
    return SignalOut(
        key=s.signal_key,
        label=sig.SIGNAL_LABELS.get(s.signal_key, s.signal_key),
        state="unknown" if is_dismissed else s.state,
        evidence=s.evidence,
        observed_at=s.created_at,
        dismissed=is_dismissed,
        dismissed_reason=dismissed.get(s.signal_key) if is_dismissed else None,
        observed_state=s.state if is_dismissed else None,
    )


async def _require_prospect(session: AsyncSession, user: dict, lead_id: str) -> Lead:
    lead = await prospect_repo.get(session, _account(user), lead_id)
    if lead is None:
        raise HTTPException(status_code=404, detail="Prospect introuvable")
    return lead


def _draft_out(d: MessageDraft) -> DraftOut:
    message, footer = email_footer.split_footer(d.body)
    return DraftOut(
        id=str(d.id),
        channel=d.channel,
        subject=d.subject,
        body=d.body,
        facts=d.facts,
        template_version=d.template_version,
        status=d.status,
        dry_run=d.dry_run,
        review_note=d.review_note,
        reviewed_at=d.reviewed_at,
        created_at=d.created_at,
        message=message,
        footer=footer,
        edited_at=d.edited_at,
    )


# ---------------------------------------------------------------- settings / configuration
@router.get("/settings", response_model=OutreachSettingsOut)
async def settings_overview(user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)):
    version = await prospect_repo.active_score_version(session, _account(user))
    return OutreachSettingsOut(
        flags=feature_flags.snapshot(),
        sender_configured=drafts_svc.SenderIdentity.from_env() is not None,
        usage=await usage_repo.totals(session, _account(user)),
        active_score_version=version.version if version else None,
    )


def _config_out(version: ScoreVersion, rescored: int = 0) -> ScoreConfigOut:
    cfg = prospect_repo.config_of(version)
    return ScoreConfigOut(
        label=cfg.label,
        weights=cfg.weights,
        stale_days=cfg.stale_days,
        version=version.version,
        config_hash=version.config_hash,
        rescored=rescored,
    )


@router.get("/score-config", response_model=ScoreConfigOut)
async def get_score_config(user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)):
    version = await prospect_repo.active_score_version(session, _account(user))
    if version is None:  # nothing stored yet: report the defaults without creating a version
        defaults = ScoreConfig()
        return ScoreConfigOut(
            label=defaults.label,
            weights=defaults.weights,
            stale_days=defaults.stale_days,
            version=0,
            config_hash=defaults.config_hash,
        )
    return _config_out(version)


@router.put("/score-config", response_model=ScoreConfigOut)
async def put_score_config(
    payload: ScoreConfigIO, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    """Create a new immutable score version and recompute every prospect from its stored signals.
    `stale_days` only takes effect at the next discovery run (staleness is observed there)."""
    try:
        config = ScoreConfig(**payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    account_id = _account(user)
    before = await prospect_repo.active_score_version(session, account_id)
    version = await prospect_repo.create_score_version(session, account_id, config, _uid(user))
    rescored = 0
    if before is None or before.id != version.id:
        rescored = await pipeline.rescore_all(session, account_id, version, config)
        await audit_repo.log(
            session,
            account_id,
            action="score_config.changed",
            resource_type="score_version",
            resource_id=version.id,
            actor_user_id=_uid(user),
            diff={"version": version.version, "config_hash": version.config_hash, "rescored": rescored},
        )
    return _config_out(version, rescored)


# ---------------------------------------------------------------- discovery
@router.post("/discovery/run", response_model=DiscoveryRunOut)
async def run_discovery(
    payload: DiscoveryRunIn, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    """Run discovery in dry-run mode against the local demo directory (fictional businesses). Needs FEATURE_DEMO_DATA.

    Real prospects come from the map, the sources and list imports; this is only for demos and automated tests.
    """
    if not feature_flags.is_enabled("demo_data"):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "demo_disabled",
                "message": (
                    "L'annuaire de démonstration est désactivé (FEATURE_DEMO_DATA) : utilisez la carte "
                    "ou importez une liste"
                ),
                "retry_at": None,
            },
        )
    if payload.source != DEMO_SOURCE_NAME:
        raise HTTPException(
            status_code=400,
            detail=f"Source non prise en charge « {payload.source} ». Seule « {DEMO_SOURCE_NAME} » est disponible "
            "(les sources réseau sont désactivées à dessein, voir docs/compliance.md).",
        )
    summary = await pipeline.run_discovery(
        session,
        _account(user),
        adapter=FixtureDirectoryAdapter(),
        fetcher=FixtureSiteFetcher(),
        now=date.today(),
        user_id=_uid(user),
    )
    return DiscoveryRunOut(dry_run=True, source=payload.source, **summary.__dict__)


# ---------------------------------------------------------------- opt-out list
@router.post("/suppressions", response_model=SuppressionOut)
async def add_suppression(
    payload: SuppressionIn, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    """Add identities to this organisation's do-not-contact list (stored hashed)."""
    account_id = _account(user)
    added = 0
    for kind, value in (
        ("email", normalize_email(payload.email)),
        ("phone", normalize_phone(payload.phone)),
        ("domain", normalize_domain(payload.domain)),
    ):
        if value and await suppression_repo.add(session, account_id, kind, value, reason="manual"):
            added += 1
    await audit_repo.log(
        session,
        account_id,
        action="suppression.added",
        resource_type="suppression",
        actor_user_id=_uid(user),
        diff={"added": added},  # never the identity itself
    )
    return SuppressionOut(added=added)


# ---------------------------------------------------------------- list / detail
@router.get("", response_model=ProspectList)
async def list_prospects(
    review_status: Optional[str] = Query(default=None, pattern="^(pending|approved|rejected)$"),
    min_score: Optional[int] = Query(default=None, ge=0, le=100),
    order: str = Query(default="heat", pattern="^(heat|score|recent)$"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    hide_empty: bool = Query(default=False, description="leave out leads with no e-mail, phone or website"),
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    """Hottest first by default: real information and score (see services/outreach_os/heat.py)."""
    rows, total = await prospect_repo.list_prospects(
        session,
        _account(user),
        review_status=review_status,
        min_score=min_score,
        order=order,
        limit=limit,
        offset=offset,
        hide_empty=hide_empty,
    )
    return ProspectList(items=[ProspectSummary(**_summary(*row)) for row in rows], total=total)


@router.get("/queues", response_model=QueueCountsOut)
async def queue_counts(
    review_status: Optional[str] = Query(default="pending", pattern="^(pending|approved|rejected)$"),
    hide_empty: bool = Query(default=False, description="leave out leads with no e-mail, phone or website"),
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    """The queues of the review page: how many prospects are hot, warm and cold, how many are TOP, and how many are
    empty (no e-mail, phone or website): counted, never estimated."""
    return QueueCountsOut(**await prospect_repo.tier_counts(session, _account(user), review_status, hide_empty))


_draft_run_limiter = AttemptLimiter(6, 60.0)
_queue_pages = TokenCache()  # recomputed only when the data behind the decision changed


def _job_out(job) -> DraftJobOut:  # type: ignore[no-untyped-def]
    return DraftJobOut(
        id=str(job.id),
        lead_id=str(job.lead_id),
        status=job.status,
        site_state=job.site_state,
        language=job.language,
        attempts=job.attempts,
        error_code=job.error_code,
        error=job.error,
        draft_id=str(job.draft_id) if job.draft_id else None,
        updated_at=job.updated_at,
        program=job.program,
    )


@router.get("/draft-jobs/summary", response_model=DraftJobSummary)
async def draft_jobs_summary(user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)):
    """Prospects by the state of their automatic draft: queued, generating, ready, failed, unavailable, offer needed."""
    account_id = _account(user)
    return DraftJobSummary(
        counts=await draft_job_repo.summary(session, account_id),
        offer_configured=ai_draft.valid_offer(await draft_job_repo.offer_of(session, account_id)) is not None,
        ai_active=ai_svc.config() is not None,
    )


@router.post("/draft-jobs/run", response_model=DraftJobSummary, status_code=202)
async def run_draft_jobs(user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)):
    """Start (or resume, after a provider limit or a configured offer) the preparation of the pending drafts. It runs in
    the background and answers at once; it never sends anything and never touches a prospect's visibility."""
    account_id = _account(user)
    wait = _draft_run_limiter.retry_after(str(account_id))
    if wait:
        raise HTTPException(
            status_code=429, detail="Trop de demandes : attendez une minute", headers={"Retry-After": str(wait)}
        )
    _draft_run_limiter.record(str(account_id))
    draft_runner.kick(account_id)
    return await draft_jobs_summary(user=user, session=session)


@router.post("/{lead_id}/ai-draft", response_model=DraftJobOut, status_code=202)
async def request_ai_draft(
    lead_id: str,
    payload: AIDraftRequestIn,
    user: dict = Depends(decider),
    session: AsyncSession = Depends(get_db_session),
):
    """Ask the AI for a new draft of this prospect, with the chosen program. It is prepared in the background (the
    answer comes at once) and never sent: a person reads, edits and approves it. Refused, saying why, when the prospect
    cannot be written to or when the AI is not configured: never a pretend draft."""
    lead = await _require_prospect(session, user, lead_id)
    account_id = _account(user)
    if lead.review_status != "approved":
        raise HTTPException(status_code=409, detail="Le prospect doit être approuvé avant de préparer un brouillon")
    if not lead.email:
        raise HTTPException(status_code=422, detail="Ce prospect n'a pas d'adresse e-mail publique")
    if await suppression_repo.is_suppressed(
        session,
        account_id,
        email=normalize_email(lead.email),
        phone=normalize_phone(lead.phone),
        domain=normalize_domain(lead.website),
    ):
        raise HTTPException(status_code=409, detail="Ce prospect est sur la liste d'exclusion")
    if ai_svc.config() is None:
        raise HTTPException(
            status_code=503,
            detail={"code": "ai_not_configured", "message": "Le fournisseur d'IA n'est pas configuré (AI_API_KEY)."},
        )
    wait = _draft_run_limiter.retry_after(f"{account_id}:{lead.id}")
    if wait:
        raise HTTPException(
            status_code=429, detail="Trop de demandes : attendez une minute", headers={"Retry-After": str(wait)}
        )
    _draft_run_limiter.record(f"{account_id}:{lead.id}")
    await draft_runner.request_draft(session, account_id, lead, payload.program, datetime.now(timezone.utc))
    await session.commit()  # the background sweep must see the job
    draft_runner.kick(account_id)
    job = await draft_job_repo.latest_for_lead(session, account_id, lead.id)
    return _job_out(job)


@router.get("/{lead_id}/draft-job", response_model=Optional[DraftJobOut])
async def lead_draft_job(
    lead_id: str, user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)
):
    """The state of this prospect's automatic draft; null when none was ever prepared for it."""
    lead = await _require_prospect(session, user, lead_id)
    job = await draft_job_repo.latest_for_lead(session, _account(user), lead.id)
    return _job_out(job) if job else None


@router.get("/drafts", response_model=DraftListPage)
async def list_drafts(
    status: Optional[Literal["draft", "approved", "rejected"]] = None,
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    """Every draft of the organisation, newest first (the AI ones included), to review. Reviewing, editing and approving
    happen on the prospect's sheet; nothing here sends anything."""
    rows, total = await draft_repo.list_for_account(session, _account(user), status=status, limit=limit, offset=offset)
    items = [
        DraftListItem(
            id=str(d.id),
            lead_id=str(d.lead_id),
            lead_name=name,
            city=city,
            subject=d.subject,
            status=d.status,
            auto=d.created_by_user_id is None and d.template_version.startswith("ai-"),
            edited=d.edited_at is not None,
            dry_run=d.dry_run,
            created_at=d.created_at,
        )
        for d, name, city in rows
    ]
    return DraftListPage(items=items, total=total, limit=limit, offset=offset)


@router.get("/to-enrich", response_model=ToEnrichPage)
async def to_enrich(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    """The "to enrich" queue: prospects the common eligibility policy does not qualify yet, each with what is missing
    (e-mail, phone, address, position, source, fit…). Kept, never contactable by default; server pagination."""
    account_id = _account(user)
    token = await prospect_repo.change_token(session, account_id)
    key = (account_id, limit, offset)
    page = _queue_pages.get(key, token)
    if page is None:
        items, total = await prospect_repo.list_to_enrich(session, account_id, limit=limit, offset=offset)
        page = _queue_pages.put(
            key,
            token,
            ToEnrichPage(items=[ToEnrichItem(**item) for item in items], total=total, limit=limit, offset=offset),
        )
    return page


@router.get("/{lead_id}", response_model=ProspectDetail)
async def get_prospect(
    lead_id: str, user: dict = Depends(get_current_user), session: AsyncSession = Depends(get_db_session)
):
    lead = await _require_prospect(session, user, lead_id)
    score_row = await prospect_repo.latest_score(session, lead.id)
    score_out = None
    if score_row:
        version = await prospect_repo.score_version_by_id(session, score_row.score_version_id)
        assert version is not None
        score_out = ScoreOut(
            score=score_row.score,
            coverage=score_row.coverage,
            version=version.version,
            config_label=version.label,
            config_hash=version.config_hash,
            computed_at=score_row.created_at,
            breakdown=score_row.breakdown,
        )
    stored = await prospect_repo.current_signals(session, lead.id)
    dismissed = await prospect_repo.dismissals_in_force(session, lead.id)
    sources = await prospect_repo.sources_of(session, lead.id)
    drafts = await draft_repo.list_for_lead(session, _account(user), lead.id)
    base = _summary(lead, score_row.score if score_row else None, score_row.coverage if score_row else None)
    return ProspectDetail(
        **base,
        contact_email=lead.email,
        contact_phone=lead.phone,
        reviewed_at=lead.reviewed_at,
        sources=[
            SourceOut(
                id=str(s.id),
                source_name=s.source_name,
                source_url=s.source_url,
                external_id=s.external_id,
                license_note=s.license_note,
                fetched_at=s.fetched_at,
                fields=s.fields,
            )
            for s in sources
        ],
        signals=[_signal_out(s, dismissed) for s in stored],
        score_detail=score_out,
        drafts=[_draft_out(d) for d in drafts],
    )


# ---------------------------------------------------------------- human review
@router.post("/{lead_id}/review", response_model=ProspectSummary)
async def review_prospect(
    lead_id: str, payload: ReviewIn, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    lead = await _require_prospect(session, user, lead_id)
    new_status = "approved" if payload.decision == "approve" else "rejected"
    if payload.decision == "approve" and await suppression_repo.is_suppressed(
        session,
        _account(user),
        email=normalize_email(lead.email),
        phone=normalize_phone(lead.phone),
        domain=normalize_domain(lead.website),
    ):
        raise HTTPException(
            status_code=409, detail="Ce prospect est sur la liste d'exclusion : il ne peut pas être approuvé"
        )
    previous = lead.review_status
    await prospect_repo.set_review(session, lead, status=new_status, user_id=_uid(user), note=payload.note)
    await audit_repo.log(
        session,
        _account(user),
        action=f"prospect.{new_status}",
        resource_type="prospect",
        resource_id=lead.id,
        actor_user_id=_uid(user),
        diff={"from": previous, "to": new_status, "has_note": bool(payload.note)},
    )
    score_row = await prospect_repo.latest_score(session, lead.id)
    return ProspectSummary(
        **_summary(lead, score_row.score if score_row else None, score_row.coverage if score_row else None)
    )


@router.post("/{lead_id}/rescore", response_model=ScoreOut)
async def rescore_prospect(
    lead_id: str, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    """Recompute from the stored signals with the active configuration (no new observation is made)."""
    lead = await _require_prospect(session, user, lead_id)
    row, version = await prospect_repo.rescore_lead(session, _account(user), lead, _uid(user))
    return ScoreOut(
        score=row.score,
        coverage=row.coverage,
        version=version.version,
        config_label=version.label,
        config_hash=version.config_hash,
        computed_at=row.created_at,
        breakdown=row.breakdown,
    )


# ---------------------------------------------------------------- signal review
async def _change_signal(
    session: AsyncSession, user: dict, lead_id: str, key: str, action: str, reason: Optional[str]
) -> DismissOut:
    lead = await _require_prospect(session, user, lead_id)
    if key not in sig.ALL_SIGNALS:
        raise HTTPException(status_code=404, detail="Signal inconnu")
    stored = {s.signal_key: s for s in await prospect_repo.current_signals(session, lead.id)}
    if key not in stored:
        raise HTTPException(status_code=409, detail="Ce signal n'a pas été observé pour ce prospect")
    in_force = key in await prospect_repo.dismissals_in_force(session, lead.id)
    if action == "dismiss" and in_force:
        raise HTTPException(status_code=409, detail="Ce signal est déjà écarté")
    if action == "restore" and not in_force:
        raise HTTPException(status_code=409, detail="Ce signal n'est pas écarté")
    account_id = _account(user)
    await prospect_repo.add_dismissal(session, account_id, lead.id, key, action, reason, _uid(user))
    row, version = await prospect_repo.rescore_lead(session, account_id, lead, _uid(user))
    await audit_repo.log(
        session,
        account_id,
        action=f"signal.{action}ed" if action == "dismiss" else "signal.restored",
        resource_type="prospect",
        resource_id=lead.id,
        actor_user_id=_uid(user),
        diff={"signal": key, "score_after": row.score, "reason_length": len(reason or "")},  # never the reason text
    )
    dismissed = await prospect_repo.dismissals_in_force(session, lead.id)
    current = {s.signal_key: s for s in await prospect_repo.current_signals(session, lead.id)}[key]
    return DismissOut(
        signal=_signal_out(current, dismissed),
        score=ScoreOut(
            score=row.score,
            coverage=row.coverage,
            version=version.version,
            config_label=version.label,
            config_hash=version.config_hash,
            computed_at=row.created_at,
            breakdown=row.breakdown,
        ),
    )


@router.post("/{lead_id}/signals/{key}/dismiss", response_model=DismissOut)
async def dismiss_signal(
    lead_id: str,
    key: str,
    payload: DismissIn,
    user: dict = Depends(decider),
    session: AsyncSession = Depends(get_db_session),
):
    """The reviewer says this signal is wrong: it reads as unknown from now on (rescored, never stated in a draft)."""
    return await _change_signal(session, user, lead_id, key, "dismiss", payload.reason.strip())


@router.post("/{lead_id}/signals/{key}/restore", response_model=DismissOut)
async def restore_signal(
    lead_id: str, key: str, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    return await _change_signal(session, user, lead_id, key, "restore", None)


# ---------------------------------------------------------------- drafts
def _public_base_url() -> str:
    return os.environ.get("PUBLIC_BASE_URL", "http://localhost:8000").rstrip("/")


@router.post("/{lead_id}/drafts", response_model=DraftOut)
async def create_draft(
    lead_id: str,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key", max_length=200),
    user: dict = Depends(decider),
    session: AsyncSession = Depends(get_db_session),
):
    """Prepare (never send) an e-mail draft for an approved prospect. Same key ⇒ same draft, no duplicate."""
    lead = await _require_prospect(session, user, lead_id)
    account_id = _account(user)
    if lead.review_status != "approved":
        raise HTTPException(status_code=409, detail="Le prospect doit être approuvé avant de préparer un brouillon")
    if not lead.email:
        raise HTTPException(status_code=422, detail="Ce prospect n'a pas d'adresse e-mail publique")
    if await suppression_repo.is_suppressed(
        session,
        account_id,
        email=normalize_email(lead.email),
        phone=normalize_phone(lead.phone),
        domain=normalize_domain(lead.website),
    ):
        raise HTTPException(status_code=409, detail="Ce prospect est sur la liste d'exclusion")
    contact_id = await consent_repo.get_primary_contact_id(session, lead.id)
    if contact_id is not None:
        status = await consent_repo.get_status(session, contact_id, "email")
        if not consent_repo.can_send("email", status):
            raise HTTPException(status_code=409, detail="Ce prospect s'est désinscrit des e-mails")
    sender = drafts_svc.SenderIdentity.from_env()
    if sender is None:
        raise HTTPException(
            status_code=409,
            detail="L'identité de l'expéditeur n'est pas configurée (OUTREACH_SENDER_NAME, _COMPANY, _ADDRESS, _EMAIL)",
        )

    version = await prospect_repo.active_score_version(session, account_id)
    sources = await prospect_repo.sources_of(session, lead.id)
    if not sources:
        raise HTTPException(status_code=409, detail="Ce prospect n'a pas de source enregistrée")
    source = max(sources, key=lambda s: s.fields.get("last_updated") or "")
    results = await prospect_repo.effective_results(session, lead.id)  # a dismissed signal is never stated in a draft
    last_updated = date.fromisoformat(source.fields["last_updated"]) if source.fields.get("last_updated") else None
    token = make_token(JWT_SECRET, account_id, lead.id)
    content = drafts_svc.render_email_draft(
        business_name=lead.full_name,
        city=lead.city,
        results=results,
        source_name=source.source_name,
        last_updated=last_updated,
        sender=sender,
        unsubscribe_url=f"{_public_base_url()}/api/unsubscribe/{token}",
    )
    key = (
        idempotency_key
        or hashlib.sha256(
            f"{lead.id}|{version.id if version else ''}|{content.template_version}|email".encode()
        ).hexdigest()
    )
    draft, created = await draft_repo.create_idempotent(
        session,
        account_id,
        idempotency_key=key,
        lead_id=lead.id,
        channel="email",
        subject=content.subject,
        body=content.body,
        facts=content.facts,
        template_version=content.template_version,
        status="draft",
        dry_run=feature_flags.dry_run(),
        created_by_user_id=_uid(user),
    )
    if created:
        await usage_repo.record(session, account_id, "drafts_generated", 1)
        await audit_repo.log(
            session,
            account_id,
            action="draft.created",
            resource_type="draft",
            resource_id=draft.id,
            actor_user_id=_uid(user),
            diff={"prospect_id": str(lead.id), "dry_run": draft.dry_run, "facts": len(content.facts)},
        )
    return _draft_out(draft)


async def _footer_for(
    session: AsyncSession, account_id: uuid.UUID, lead: Lead, sender: drafts_svc.SenderIdentity
) -> str:
    """The footer of this prospect's e-mails today: sender coordinates, recorded data origin, own unsubscribe link."""
    sources = await prospect_repo.sources_of(session, lead.id)
    latest = max(sources, key=lambda s: s.fields.get("last_updated") or "") if sources else None
    token = make_token(JWT_SECRET, account_id, lead.id)
    return email_footer.render_footer(
        name=sender.name,
        company=sender.company,
        postal_address=sender.postal_address,
        source=f"annuaire « {latest.source_name} »" if latest else None,
        unsubscribe_url=f"{_public_base_url()}/api/unsubscribe/{token}",
        reply_to=sender.reply_to,
        whatsapp=sender.whatsapp,
    )


@router.patch("/drafts/{draft_id}", response_model=DraftOut)
async def edit_draft(
    draft_id: str, payload: DraftEditIn, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    """Change the subject and the message of a draft. The footer (sender coordinates, data origin, unsubscribe link)
    is rebuilt from the current configuration, so it can neither be edited nor dropped. An approved draft that is
    edited goes back to review (what was approved is no longer what would leave); a dispatched or rejected one cannot
    be edited."""
    account_id = _account(user)
    draft = await draft_repo.get(session, account_id, draft_id)
    if draft is None:
        raise HTTPException(status_code=404, detail="Brouillon introuvable")
    if draft.status == "rejected":
        raise HTTPException(
            status_code=409, detail="Un brouillon rejeté ne peut pas être modifié : préparez-en un nouveau"
        )
    if await outbound_repo.get_for_draft(session, account_id, draft.id) is not None:
        raise HTTPException(status_code=409, detail="Ce brouillon est déjà parti : il ne peut plus être modifié")
    sender = drafts_svc.SenderIdentity.from_env()
    if sender is None:
        raise HTTPException(
            status_code=409,
            detail="L'identité de l'expéditeur n'est pas configurée (OUTREACH_SENDER_NAME, _COMPANY, _ADDRESS, _EMAIL)",
        )
    lead = await prospect_repo.get(session, account_id, str(draft.lead_id))
    if lead is None:
        raise HTTPException(status_code=404, detail="Prospect introuvable")
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=422, detail="Le message est vide")
    if drafts_svc.UNSUBSCRIBE_PLACEHOLDER in message:
        raise HTTPException(
            status_code=422, detail="Retirez {{unsubscribe_url}} du message : le pied de page porte déjà le lien"
        )
    body = f"{message}\n\n{await _footer_for(session, account_id, lead, sender)}"
    problems = drafts_svc.compliance_problems(body, sender)
    if problems:  # defence in depth: the footer was just rebuilt, so this fires only if the rules drift apart
        raise HTTPException(status_code=422, detail=f"Brouillon non conforme : {', '.join(problems)}")
    back_to_review = draft.status == "approved"
    await draft_repo.edit(session, draft, subject=payload.subject.strip(), body=body, back_to_review=back_to_review)
    await audit_repo.log(
        session,
        account_id,
        action="draft.edited",
        resource_type="draft",
        resource_id=draft.id,
        actor_user_id=_uid(user),
        diff={"prospect_id": str(draft.lead_id), "message_chars": len(message), "back_to_review": back_to_review},
    )
    return _draft_out(draft)


@router.post("/drafts/{draft_id}/review", response_model=DraftOut)
async def review_draft(
    draft_id: str, payload: ReviewIn, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
):
    """Human validation of a draft. Approval is refused if mandatory elements (sender identity, data origin,
    unsubscribe link) are missing. An approved draft is still not sent: dry-run, no channel adapter yet."""
    account_id = _account(user)
    draft = await draft_repo.get(session, account_id, draft_id)
    if draft is None:
        raise HTTPException(status_code=404, detail="Brouillon introuvable")
    if draft.status != "draft":
        raise HTTPException(status_code=409, detail=f"Brouillon déjà à l'état {draft.status}")
    new_status = "approved" if payload.decision == "approve" else "rejected"
    if new_status == "approved":
        sender = drafts_svc.SenderIdentity.from_env()
        if sender is None:
            raise HTTPException(status_code=409, detail="L'identité de l'expéditeur n'est pas configurée")
        problems = drafts_svc.compliance_problems(draft.body, sender)
        if problems:
            raise HTTPException(status_code=422, detail=f"Brouillon non conforme : {', '.join(problems)}")
    await draft_repo.review(session, draft, status=new_status, user_id=_uid(user), note=payload.note)
    await audit_repo.log(
        session,
        account_id,
        action=f"draft.{new_status}",
        resource_type="draft",
        resource_id=draft.id,
        actor_user_id=_uid(user),
        diff={"prospect_id": str(draft.lead_id), "dry_run": draft.dry_run},
    )
    return _draft_out(draft)


@router.get("/{lead_id}/intelligence")
async def prospect_intelligence(
    lead_id: str,
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    """Structured 3-topic commercial intelligence evaluation for this prospect (purely from persisted evidence)."""
    lead = await _require_prospect(session, user, lead_id)
    results = await prospect_repo.effective_results(session, lead.id)
    evaluation = topic_scoring.evaluate_lead(
        vertical=lead.vertical,
        website=lead.website if heat_rules.is_known(lead.website) else None,
        results=results,
        fit_score=lead.fit_score,
        website_quality=lead.website_quality,
        digital_maturity=lead.digital_maturity,
        has_email=bool(lead.email),
        has_phone=bool(lead.phone),
    )
    return {
        "lead_id": str(lead.id),
        "company": lead.full_name,
        "website": lead.website,
        "city": lead.city,
        "vertical": lead.vertical,
        **evaluation.as_dict(),
    }


# ---------------------------------------------------------------- history / erasure
@router.get("/{lead_id}/events", response_model=list[ProspectEventOut])
async def prospect_events(
    lead_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    user: dict = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
):
    """Audit history of this prospect, its drafts and its dispatched messages, newest first."""
    lead = await _require_prospect(session, user, lead_id)
    draft_ids = [d.id for d in await draft_repo.list_for_lead(session, _account(user), lead.id)]
    message_ids = await outbound_repo.ids_for_lead(session, _account(user), lead.id)
    rows = await session.execute(
        select(AuditLog)
        .where(AuditLog.account_id == _account(user), AuditLog.resource_id.in_([lead.id, *draft_ids, *message_ids]))
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    return [
        ProspectEventOut(
            id=str(r.id),
            action=r.action,
            actor_type=r.actor_type,
            actor_user_id=str(r.actor_user_id) if r.actor_user_id else None,
            detail=r.diff or {},
            created_at=r.created_at,
        )
        for r in rows.scalars()
    ]


@router.post("/{lead_id}/erase", status_code=204, response_class=Response)
async def erase_prospect(
    lead_id: str, user: dict = Depends(decider), session: AsyncSession = Depends(get_db_session)
) -> Response:
    """Right to erasure: blank personal content everywhere and suppress the identities for this organisation."""
    lead = await _require_prospect(session, user, lead_id)
    await prospect_repo.erase(session, _account(user), lead)
    await audit_repo.log(
        session,
        _account(user),
        action="prospect.erased",
        resource_type="prospect",
        resource_id=lead.id,
        actor_user_id=_uid(user),
        diff={},
    )
    return Response(status_code=204)
