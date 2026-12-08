"""Structured 3-topic commercial intelligence & scoring (pure, no I/O).

Evaluates a prospect strictly from persisted signals and verified attributes against Plantiers' three commercial
topics:
  - Topic A (seo_geo): SEO / GEO & Digital Growth
  - Topic B (refonte_maintenance): Website & Application Redesign
  - Topic C (creation): Digital Product Creation

Never invents weaknesses, contact details, or measurements that were not observed.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping, Optional, Sequence

from services.outreach_os import ai_draft
from services.outreach_os import signals as sig
from services.outreach_os.types import SignalResult, SignalState

TOPIC_SEO_GEO = ai_draft.KIND_SEO_GEO
TOPIC_REDESIGN = ai_draft.KIND_REDESIGN
TOPIC_CREATION = ai_draft.KIND_CREATION
TOPICS = (TOPIC_SEO_GEO, TOPIC_REDESIGN, TOPIC_CREATION)

TOPIC_TITLES: dict[str, str] = {
    TOPIC_SEO_GEO: "SEO / GEO & Croissance Digitale",
    TOPIC_REDESIGN: "Refonte Site Web & Application",
    TOPIC_CREATION: "Création de Produit Digital",
}

TOPIC_SERVICES: dict[str, tuple[str, ...]] = {
    TOPIC_SEO_GEO: (
        "Optimisation SEO & GEO (visibilité IA)",
        "Stratégie de contenu & SEO technique",
        "Acquisition organique & visibilité locale",
    ),
    TOPIC_REDESIGN: (
        "Refonte UX/UI & modernisation web",
        "Refonte d'application web ou mobile",
        "Optimisation performance & maintenance technique",
    ),
    TOPIC_CREATION: (
        "Création de site web sur-mesure",
        "Développement SaaS / MVP & architecture produit",
        "Application web / mobile & solutions IA",
    ),
}


@dataclass(frozen=True)
class TopicEvaluation:
    best_topic: str
    secondary_topic: Optional[str]
    topic_scores: dict[str, int]
    business_pain_point: str
    evidence: tuple[str, ...]
    recommended_service: str
    outreach_angle: str
    personalization_confidence: int
    lead_temperature: str

    def as_dict(self) -> dict[str, object]:
        return {
            "best_topic": self.best_topic,
            "best_topic_label": TOPIC_TITLES[self.best_topic],
            "secondary_topic": self.secondary_topic,
            "secondary_topic_label": TOPIC_TITLES[self.secondary_topic] if self.secondary_topic else None,
            "topic_scores": dict(self.topic_scores),
            "business_pain_point": self.business_pain_point,
            "evidence": list(self.evidence),
            "recommended_service": self.recommended_service,
            "outreach_angle": self.outreach_angle,
            "personalization_confidence": self.personalization_confidence,
            "lead_temperature": self.lead_temperature,
        }


def _detected_map(results: Sequence[SignalResult]) -> dict[str, str]:
    return {r.key: r.evidence for r in results if r.state is SignalState.DETECTED}


def _not_detected_keys(results: Sequence[SignalResult]) -> set[str]:
    return {r.key for r in results if r.state is SignalState.NOT_DETECTED}


def _temperature(
    *,
    detected: Mapping[str, str],
    fit_score: Optional[int],
    has_email: bool,
    has_phone: bool,
    known_signals: int,
) -> str:
    if sig.COMMERCIAL_INTENT in detected and (has_email or has_phone):
        return "hot"
    if (fit_score is not None and fit_score >= 60) or (len(detected) >= 2 and (has_email or has_phone)):
        return "warm"
    if known_signals >= 3 and (has_email or has_phone) and len(detected) >= 1:
        return "warm"
    return "cold"


def evaluate_lead(
    *,
    vertical: Optional[str],
    website: Optional[str],
    results: Sequence[SignalResult],
    fit_score: Optional[int] = None,
    website_quality: Optional[int] = None,
    digital_maturity: Optional[int] = None,
    has_email: bool = False,
    has_phone: bool = False,
) -> TopicEvaluation:
    """Score the three commercial topics from observed signals only. Deterministic and explainable."""
    detected = _detected_map(results)
    not_detected = _not_detected_keys(results)
    state = ai_draft.site_state(website=website, detected=detected)
    known_signals = sum(1 for r in results if r.state is not SignalState.UNKNOWN)

    scores: dict[str, int] = {TOPIC_SEO_GEO: 10, TOPIC_REDESIGN: 10, TOPIC_CREATION: 10}
    evidence_by_topic: dict[str, list[str]] = {TOPIC_SEO_GEO: [], TOPIC_REDESIGN: [], TOPIC_CREATION: []}

    # --- Topic C: Digital Product / Website Creation ---
    if state == ai_draft.SITE_NONE_IDENTIFIED:
        scores[TOPIC_CREATION] += 65
        evidence_by_topic[TOPIC_CREATION].append(detected[sig.NO_WEBSITE])
    elif not website and sig.NO_WEBSITE not in not_detected:
        scores[TOPIC_CREATION] += 20
    if sig.BOOKING_PAGE_MISSING in detected and state == ai_draft.SITE_NONE_IDENTIFIED:
        scores[TOPIC_CREATION] += 15
        evidence_by_topic[TOPIC_CREATION].append(detected[sig.BOOKING_PAGE_MISSING])
    if sig.COMMERCIAL_INTENT in detected:
        scores[TOPIC_CREATION] += 15
        evidence_by_topic[TOPIC_CREATION].append(detected[sig.COMMERCIAL_INTENT])
    if digital_maturity is not None and digital_maturity < 40:
        scores[TOPIC_CREATION] += 10

    # --- Topic B: Website & Application Redesign ---
    if state == ai_draft.SITE_UNREACHABLE:
        scores[TOPIC_REDESIGN] += 55
        evidence_by_topic[TOPIC_REDESIGN].append(detected[sig.WEBSITE_UNREACHABLE])
    if sig.OUTDATED_TECHNOLOGY in detected:
        scores[TOPIC_REDESIGN] += 35
        evidence_by_topic[TOPIC_REDESIGN].append(detected[sig.OUTDATED_TECHNOLOGY])
    if sig.NOT_MOBILE_FRIENDLY in detected:
        scores[TOPIC_REDESIGN] += 30
        evidence_by_topic[TOPIC_REDESIGN].append(detected[sig.NOT_MOBILE_FRIENDLY])
    if website_quality is not None and website_quality < 55 and state != ai_draft.SITE_NONE_IDENTIFIED:
        scores[TOPIC_REDESIGN] += 15

    # --- Topic A: SEO / GEO & Digital Growth ---
    if state == ai_draft.SITE_FOUND:
        scores[TOPIC_SEO_GEO] += 40
        if sig.NO_WEBSITE in not_detected:
            for r in results:
                if r.key == sig.NO_WEBSITE:
                    evidence_by_topic[TOPIC_SEO_GEO].append(r.evidence)
                    break
    if sig.BOOKING_PAGE_MISSING in detected and state == ai_draft.SITE_FOUND:
        scores[TOPIC_SEO_GEO] += 20
        evidence_by_topic[TOPIC_SEO_GEO].append(detected[sig.BOOKING_PAGE_MISSING])
    if sig.NO_SOCIAL_PRESENCE in detected:
        scores[TOPIC_SEO_GEO] += 15
        evidence_by_topic[TOPIC_SEO_GEO].append(detected[sig.NO_SOCIAL_PRESENCE])
    if sig.STALE_LISTING in detected:
        scores[TOPIC_SEO_GEO] += 12
        evidence_by_topic[TOPIC_SEO_GEO].append(detected[sig.STALE_LISTING])
    if sig.INCOMPLETE_LISTING in detected:
        scores[TOPIC_SEO_GEO] += 12
        evidence_by_topic[TOPIC_SEO_GEO].append(detected[sig.INCOMPLETE_LISTING])
    if sig.OUTDATED_TECHNOLOGY in not_detected and sig.NOT_MOBILE_FRIENDLY in not_detected:
        scores[TOPIC_SEO_GEO] += 15

    clamped = {k: max(0, min(100, v)) for k, v in scores.items()}
    ranked = sorted(TOPICS, key=lambda k: (-clamped[k], TOPICS.index(k)))
    best = ranked[0]
    secondary = ranked[1] if clamped[ranked[1]] > 10 else None

    pain_points = {
        TOPIC_CREATION: (
            "Absence de vitrine ou produit digital propriétaire identifié pour capter la demande en ligne."
            if state == ai_draft.SITE_NONE_IDENTIFIED
            else "Opportunité de création d'un nouveau produit digital ou portail client."
        ),
        TOPIC_REDESIGN: (
            "Site web actuellement injoignable lors de la dernière vérification."
            if state == ai_draft.SITE_UNREACHABLE
            else (
                "Signaux techniques d'ancienneté ou de non-compatibilité mobile observés sur la page d'accueil."
                if (sig.OUTDATED_TECHNOLOGY in detected or sig.NOT_MOBILE_FRIENDLY in detected)
                else "Modernisation UX/UI et performance du support digital existant."
            )
        ),
        TOPIC_SEO_GEO: (
            "Présence web active mais leviers d'acquisition locale, prise de contact et visibilité IA perfectibles."
            if evidence_by_topic[TOPIC_SEO_GEO]
            else "Développement de la visibilité SEO, locale et GEO (moteurs IA) sur un site existant."
        ),
    }

    service = TOPIC_SERVICES[best][0]
    if best == TOPIC_CREATION and state == ai_draft.SITE_NONE_IDENTIFIED:
        service = TOPIC_SERVICES[TOPIC_CREATION][0]
    elif best == TOPIC_REDESIGN and (sig.OUTDATED_TECHNOLOGY in detected or sig.NOT_MOBILE_FRIENDLY in detected):
        service = TOPIC_SERVICES[TOPIC_REDESIGN][0]

    angle = ai_draft.KIND_ANGLES.get(best, "")
    ev_tuple = tuple(dict.fromkeys(evidence_by_topic[best]))  # preserve order, deduplicate

    coverage_pts = min(50, known_signals * 8)
    evidence_pts = min(35, len(ev_tuple) * 15)
    contact_pts = (10 if has_email else 0) + (5 if has_phone else 0)
    confidence = max(10, min(100, coverage_pts + evidence_pts + contact_pts))

    temp = _temperature(
        detected=detected,
        fit_score=fit_score,
        has_email=has_email,
        has_phone=has_phone,
        known_signals=known_signals,
    )

    return TopicEvaluation(
        best_topic=best,
        secondary_topic=secondary,
        topic_scores=clamped,
        business_pain_point=pain_points[best],
        evidence=ev_tuple,
        recommended_service=service,
        outreach_angle=angle,
        personalization_confidence=confidence,
        lead_temperature=temp,
    )
