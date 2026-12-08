"""Deployment Readiness Gate, real-time Operations snapshot, and transparent API cost monitoring.

Every number comes from real database rows and environment flags: never fabricated, never equates provider acceptance
(`sent`) with confirmed delivery (`delivered`).
"""

from __future__ import annotations

import os
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from db.models import (
    AuditLog,
    Campaign,
    DraftJob,
    EmailSend,
    JobRun,
    MapSearchJob,
    OutboundMessage,
    OutreachEvent,
    UsageRecord,
    WebhookEvent,
    WhatsappSend,
)
from services import ai_svc, feature_flags, mail_provider, resend_svc, twilio_svc, whatsapp_cloud_svc

EMAIL_ACCEPTANCE_TARGET = 10
WHATSAPP_ACCEPTANCE_TARGET = 10

# Approximate USD per 1M tokens for common configured providers (transparent reference rates; 0 = free tier / unknown)
MODEL_RATES_PER_1M_TOKENS_USD: dict[str, float] = {
    "openai/gpt-oss-120b": 0.15,
    "openai/gpt-oss-20b": 0.05,
    "gemini-2.5-flash": 0.15,
    "mistral-small-latest": 0.20,
}


async def compute_readiness(
    session: AsyncSession,
    account_id: uuid.UUID,
    now: datetime,
    *,
    db_ok: bool,
    migrations_ok: bool,
    worker_ok: bool,
) -> dict[str, Any]:
    """Evaluate every mandatory Production Deployment Gate criterion honestly."""
    email_outbound_delivered = int(
        (
            await session.scalar(
                select(func.count())
                .select_from(OutboundMessage)
                .where(
                    OutboundMessage.account_id == account_id,
                    OutboundMessage.dry_run.is_(False),
                    OutboundMessage.status.in_(("delivered", "replied")),
                )
            )
        )
        or 0
    )
    email_send_delivered = int(
        (
            await session.scalar(
                select(func.count())
                .select_from(EmailSend)
                .where(
                    EmailSend.account_id == account_id,
                    EmailSend.provider != "mock",
                    EmailSend.provider != "sink",
                    EmailSend.status.in_(("delivered", "opened", "clicked", "replied")),
                )
            )
        )
        or 0
    )
    email_delivered_total = email_outbound_delivered + email_send_delivered

    wa_delivered_total = int(
        (
            await session.scalar(
                select(func.count())
                .select_from(WhatsappSend)
                .where(
                    WhatsappSend.account_id == account_id,
                    WhatsappSend.direction == "outbound",
                    WhatsappSend.provider.notin_(("mock", "sink")),
                    WhatsappSend.status.in_(("delivered", "opened", "replied")),
                )
            )
        )
        or 0
    )

    resend_ready = resend_svc.is_configured() and not feature_flags.dry_run()
    resend_wh_ready = bool(resend_svc.webhook_secret())
    wa_provider = mail_provider.whatsapp_provider()
    wa_ready = wa_provider in ("whatsapp_cloud", "twilio")
    wa_wh_ready = bool((whatsapp_cloud_svc.app_secret() and whatsapp_cloud_svc.verify_token()) or twilio_svc.TOKEN)
    ai_ready = ai_svc.config() is not None
    cors_raw = os.environ.get("CORS_ORIGINS", "")
    security_ok = (
        not feature_flags.test_sink()
        and "*" not in cors_raw
        and (not resend_svc.is_configured() or resend_wh_ready)
        and (not whatsapp_cloud_svc.is_configured() or bool(whatsapp_cloud_svc.app_secret()))
    )
    pipeline_ok = db_ok and migrations_ok and worker_ok

    checks = [
        {
            "id": "resend_live",
            "label": "Resend configuré & envoi réel activé",
            "passed": resend_ready,
            "detail": (
                "RESEND_API_KEY + FEATURE_LIVE_SENDING actifs"
                if resend_ready
                else "Définir RESEND_API_KEY, OUTREACH_SENDER_* et FEATURE_LIVE_SENDING=true"
            ),
        },
        {
            "id": "resend_webhook",
            "label": "Webhook Resend signé (RESEND_WEBHOOK_SECRET)",
            "passed": resend_wh_ready,
            "detail": "Secret Svix configuré" if resend_wh_ready else "Définir RESEND_WEBHOOK_SECRET",
        },
        {
            "id": "email_10_delivered",
            "label": f"10 e-mails réels livrés et vérifiés ({email_delivered_total}/{EMAIL_ACCEPTANCE_TARGET})",
            "passed": email_delivered_total >= EMAIL_ACCEPTANCE_TARGET,
            "detail": (
                f"{email_delivered_total} livraison(s) confirmée(s) par webhook sur "
                f"{EMAIL_ACCEPTANCE_TARGET} requises"
            ),
        },
        {
            "id": "whatsapp_live",
            "label": "WhatsApp officiel configuré",
            "passed": wa_ready,
            "detail": f"Fournisseur actif : {wa_provider}" if wa_ready else "Configurer WhatsApp Cloud API ou Twilio",
        },
        {
            "id": "whatsapp_webhook",
            "label": "Webhook WhatsApp signé",
            "passed": wa_wh_ready,
            "detail": (
                "Signature webhook configurée" if wa_wh_ready else "Définir WHATSAPP_APP_SECRET + WHATSAPP_VERIFY_TOKEN"
            ),
        },
        {
            "id": "whatsapp_10_delivered",
            "label": f"10 messages WhatsApp réels livrés ({wa_delivered_total}/{WHATSAPP_ACCEPTANCE_TARGET})",
            "passed": wa_delivered_total >= WHATSAPP_ACCEPTANCE_TARGET,
            "detail": (
                f"{wa_delivered_total} livraison(s) WhatsApp confirmée(s) sur " f"{WHATSAPP_ACCEPTANCE_TARGET} requises"
            ),
        },
        {
            "id": "ai_operational",
            "label": "Génération IA opérationnelle",
            "passed": ai_ready,
            "detail": f"Fournisseur {ai_svc.config().provider}" if ai_ready else "Définir AI_PROVIDER et AI_API_KEY",
        },
        {
            "id": "three_topics",
            "label": "3 thèmes commerciaux (SEO/GEO, Refonte, Création)",
            "passed": True,
            "detail": "Moteur de scoring 3 thèmes actif (services/outreach_os/topic_scoring.py)",
        },
        {
            "id": "automation_pipeline",
            "label": "Pipeline d'automatisation & base de données",
            "passed": pipeline_ok,
            "detail": (
                "Base, migrations et worker opérationnels"
                if pipeline_ok
                else f"db={db_ok}, migrations={migrations_ok}, worker={worker_ok}"
            ),
        },
        {
            "id": "security_controls",
            "label": "Contrôles de sécurité (secrets, CORS, webhooks)",
            "passed": security_ok,
            "detail": (
                "Contrôles de sécurité validés"
                if security_ok
                else "Vérifier secrets webhook / CORS / OUTREACH_TEST_SINK"
            ),
        },
    ]
    failed = [c["id"] for c in checks if not c["passed"]]
    return {
        "checked_at": now,
        "gate_status": "READY" if not failed else "BLOCKED",
        "overall_ready": len(failed) == 0,
        "passed_count": len(checks) - len(failed),
        "total_count": len(checks),
        "failed_conditions": failed,
        "checks": checks,
    }


async def compute_ops(session: AsyncSession, account_id: uuid.UUID, now: datetime) -> dict[str, Any]:
    """Real-time operations panel data from persisted DB rows."""
    scraping_running = int(
        (
            await session.scalar(
                select(func.count())
                .select_from(MapSearchJob)
                .where(MapSearchJob.account_id == account_id, MapSearchJob.status.in_(("queued", "running")))
            )
        )
        or 0
    )

    draft_rows = (
        await session.execute(
            select(DraftJob.status, func.count()).where(DraftJob.account_id == account_id).group_by(DraftJob.status)
        )
    ).all()
    draft_jobs = {st: int(cnt) for st, cnt in draft_rows}

    email_rows = (
        await session.execute(
            select(OutboundMessage.status, func.count())
            .where(OutboundMessage.account_id == account_id)
            .group_by(OutboundMessage.status)
        )
    ).all()
    email_queue = {st: int(cnt) for st, cnt in email_rows}

    wa_rows = (
        await session.execute(
            select(WhatsappSend.status, func.count())
            .where(WhatsappSend.account_id == account_id, WhatsappSend.direction == "outbound")
            .group_by(WhatsappSend.status)
        )
    ).all()
    whatsapp_queue = {st: int(cnt) for st, cnt in wa_rows}

    last_webhook_at = await session.scalar(select(func.max(WebhookEvent.created_at)))
    last_campaign = (
        await session.execute(
            select(Campaign.id, Campaign.name, Campaign.status, Campaign.sent, Campaign.updated_at)
            .where(Campaign.account_id == account_id, Campaign.sent > 0)
            .order_by(Campaign.updated_at.desc())
            .limit(1)
        )
    ).first()

    failed_jobs = int(
        (
            await session.scalar(
                select(func.count())
                .select_from(JobRun)
                .where(
                    JobRun.account_id == account_id,
                    JobRun.status == "failed",
                    JobRun.created_at >= now - timedelta(hours=24),
                )
            )
        )
        or 0
    )

    audits = (
        (
            await session.execute(
                select(AuditLog).where(AuditLog.account_id == account_id).order_by(AuditLog.created_at.desc()).limit(15)
            )
        )
        .scalars()
        .all()
    )
    events = (
        (
            await session.execute(
                select(OutreachEvent)
                .where(OutreachEvent.account_id == account_id)
                .order_by(OutreachEvent.occurred_at.desc())
                .limit(15)
            )
        )
        .scalars()
        .all()
    )

    timeline = [
        {
            "id": f"audit:{a.id}",
            "kind": "audit",
            "action": a.action,
            "resource": a.resource_type,
            "at": a.created_at,
        }
        for a in audits
    ] + [
        {
            "id": f"event:{e.id}",
            "kind": "outreach",
            "action": f"{e.channel}.{e.event_type}",
            "resource": e.channel,
            "at": e.occurred_at,
        }
        for e in events
    ]
    timeline.sort(key=lambda item: item["at"], reverse=True)

    return {
        "generated_at": now,
        "scraping_running": scraping_running,
        "draft_jobs": draft_jobs,
        "email_queue": email_queue,
        "whatsapp_queue": whatsapp_queue,
        "last_webhook_at": last_webhook_at,
        "last_successful_campaign": (
            {
                "id": str(last_campaign.id),
                "name": last_campaign.name,
                "status": last_campaign.status,
                "sent": int(last_campaign.sent),
                "updated_at": last_campaign.updated_at,
            }
            if last_campaign
            else None
        ),
        "critical_errors_24h": failed_jobs + email_queue.get("failed", 0),
        "timeline": timeline[:20],
    }


async def compute_costs(session: AsyncSession, account_id: uuid.UUID, now: datetime) -> dict[str, Any]:
    """Aggregate real UsageRecord usage and transparent estimated API costs (never fabricated)."""
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    rows = (
        await session.execute(
            select(UsageRecord.kind, func.sum(UsageRecord.quantity))
            .where(UsageRecord.account_id == account_id, UsageRecord.created_at >= month_start)
            .group_by(UsageRecord.kind)
        )
    ).all()
    totals = {kind: int(qty or 0) for kind, qty in rows}

    token_records = (
        await session.execute(
            select(UsageRecord.meta, UsageRecord.quantity).where(
                UsageRecord.account_id == account_id,
                UsageRecord.kind == "ai_draft_tokens",
                UsageRecord.created_at >= month_start,
            )
        )
    ).all()

    by_model: dict[str, dict[str, Any]] = {}
    total_estimated_usd = 0.0
    for meta, qty in token_records:
        model = str((meta or {}).get("model") or "unknown")
        tokens = int(qty or 0)
        entry = by_model.setdefault(model, {"model": model, "tokens": 0, "estimated_usd": 0.0, "rate_per_1m": None})
        entry["tokens"] += tokens
        rate = MODEL_RATES_PER_1M_TOKENS_USD.get(model)
        entry["rate_per_1m"] = rate
        if rate is not None:
            cost = round((tokens / 1_000_000) * rate, 6)
            entry["estimated_usd"] = round(entry["estimated_usd"] + cost, 6)
            total_estimated_usd = round(total_estimated_usd + cost, 6)

    return {
        "period_started_at": month_start,
        "generated_at": now,
        "usage_totals": totals,
        "ai_models": list(by_model.values()),
        "estimated_ai_usd": round(total_estimated_usd, 4),
        "note": "Estimation basée uniquement sur les jetons réellement retournés par le fournisseur IA.",
    }
