"""3-topic commercial intelligence & scoring unit tests (offline, deterministic)."""

from services.outreach_os import signals as sig
from services.outreach_os import topic_scoring
from services.outreach_os.types import SignalResult, SignalState


def test_no_website_routes_to_digital_product_creation():
    results = [
        SignalResult(sig.NO_WEBSITE, SignalState.DETECTED, "No website listed in osm"),
        SignalResult(sig.BOOKING_PAGE_MISSING, SignalState.DETECTED, "No booking page detected"),
    ]
    ev = topic_scoring.evaluate_lead(
        vertical="restaurants",
        website=None,
        results=results,
        has_email=True,
        has_phone=True,
    )
    assert ev.best_topic == topic_scoring.TOPIC_CREATION
    assert ev.topic_scores[topic_scoring.TOPIC_CREATION] > ev.topic_scores[topic_scoring.TOPIC_SEO_GEO]
    assert len(ev.evidence) >= 1
    assert ev.lead_temperature == "warm"


def test_outdated_non_mobile_site_routes_to_redesign():
    results = [
        SignalResult(sig.NO_WEBSITE, SignalState.NOT_DETECTED, "Website listed: example.fr"),
        SignalResult(sig.WEBSITE_UNREACHABLE, SignalState.NOT_DETECTED, "Homepage answered HTTP 200"),
        SignalResult(sig.OUTDATED_TECHNOLOGY, SignalState.DETECTED, "jQuery 1.8 detected"),
        SignalResult(sig.NOT_MOBILE_FRIENDLY, SignalState.DETECTED, "Missing viewport meta"),
    ]
    ev = topic_scoring.evaluate_lead(
        vertical="shops",
        website="https://example.fr",
        results=results,
        website_quality=35,
        has_email=True,
    )
    assert ev.best_topic == topic_scoring.TOPIC_REDESIGN
    assert "jQuery 1.8 detected" in ev.evidence
    assert ev.personalization_confidence >= 60


def test_modern_reachable_site_routes_to_seo_geo_and_commercial_intent_is_hot():
    results = [
        SignalResult(sig.NO_WEBSITE, SignalState.NOT_DETECTED, "Website listed: modern.fr"),
        SignalResult(sig.WEBSITE_UNREACHABLE, SignalState.NOT_DETECTED, "Homepage answered HTTP 200"),
        SignalResult(sig.OUTDATED_TECHNOLOGY, SignalState.NOT_DETECTED, "Modern stack"),
        SignalResult(sig.NOT_MOBILE_FRIENDLY, SignalState.NOT_DETECTED, "Viewport present"),
        SignalResult(sig.NO_SOCIAL_PRESENCE, SignalState.DETECTED, "No social links"),
        SignalResult(sig.COMMERCIAL_INTENT, SignalState.DETECTED, "Hiring banner detected"),
    ]
    ev = topic_scoring.evaluate_lead(
        vertical="offices",
        website="https://modern.fr",
        results=results,
        fit_score=85,
        has_email=True,
    )
    assert ev.best_topic == topic_scoring.TOPIC_SEO_GEO
    assert ev.lead_temperature == "hot"
    assert ev.secondary_topic is not None
