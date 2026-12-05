"""Verifiable digital-need signals, each with an explicit three-state outcome and its evidence.

DETECTED     — the observation was made and says what the signal describes.
NOT_DETECTED — the observation was made and says the opposite.
UNKNOWN      — the observation could not be made (nothing fetched, no date, not applicable).

UNKNOWN never counts for or against a prospect. Evidence strings state exactly what was looked at and
what the limits are, so a human reviewer can judge them.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Protocol

from services.outreach_os.normalize import is_third_party_profile, normalize_domain
from services.outreach_os.types import RawListing, SignalResult, SignalState, SiteSnapshot

NO_WEBSITE = "no_website"
WEBSITE_UNREACHABLE = "website_unreachable"
BOOKING_PAGE_MISSING = "booking_page_missing"
NOT_MOBILE_FRIENDLY = "not_mobile_friendly"
PUBLIC_CONTACT_PRESENT = "public_contact_present"
STALE_LISTING = "stale_listing"
INCOMPLETE_LISTING = "incomplete_listing"
OUTDATED_TECHNOLOGY = "outdated_technology"
NO_SOCIAL_PRESENCE = "no_social_presence"
# The one signal "hot" rests on (eligibility.INTENT_SIGNAL): what the business states itself, on its
# own homepage, that shows it is acting now (it is hiring, or it says its own site is being built). Never a guess.
COMMERCIAL_INTENT = "commercial_intent"

SIGNAL_LABELS: dict[str, str] = {
    NO_WEBSITE: "Aucun site web propre dans la fiche",
    WEBSITE_UNREACHABLE: "Le site web n'a pas répondu correctement",
    BOOKING_PAGE_MISSING: "Aucune réservation en ligne repérée sur la page d'accueil",
    NOT_MOBILE_FRIENDLY: "La page d'accueil ne déclare pas d'affichage mobile",
    PUBLIC_CONTACT_PRESENT: "Coordonnées publiques disponibles",
    STALE_LISTING: "Fiche non mise à jour récemment",
    INCOMPLETE_LISTING: "Il manque des informations clés à la fiche",
    OUTDATED_TECHNOLOGY: "La page d'accueil montre une technologie dépassée",
    NO_SOCIAL_PRESENCE: "Aucun réseau social lié depuis la page d'accueil",
    COMMERCIAL_INTENT: "Intention commerciale déclarée sur sa propre page d'accueil",
}
ALL_SIGNALS = tuple(SIGNAL_LABELS)

BOOKING_MARKERS = ("reserv", "réserv", "book", "thefork", "lafourchette", "zenchef", "opentable", "resy", "calendly")
_VIEWPORT_RE = re.compile(r"<meta[^>]+name=[\"']viewport[\"'][^>]*content=[\"']([^\"']*)[\"']", re.IGNORECASE)
INCOMPLETE_THRESHOLD = 2

# Outdated technology: markers read from the homepage HTML only (never from another page, never from a third party).
_JQUERY_RE = re.compile(r"jquery[-.]?(?:min[-.]?)?v?(\d+)\.(\d+)(?:\.\d+)?", re.IGNORECASE)
_GENERATOR_RE = re.compile(
    r"<meta[^>]+name=[\"']generator[\"'][^>]*content=[\"']\s*(WordPress|Joomla!?|Drupal)\s*v?(\d+)(?:\.(\d+))?",
    re.IGNORECASE,
)
_OLD_CMS_BELOW = {"wordpress": 5, "joomla": 3, "drupal": 8}  # major versions before these are no longer maintained
_LEGACY_TAGS = ("<marquee", "<blink", "<frameset", "<font ", "<center>", ".swf")
_SOCIAL_HOSTS = (
    "facebook.com",
    "instagram.com",
    "linkedin.com",
    "tiktok.com",
    "twitter.com",
    "x.com",
    "youtube.com",
    "pinterest.com",
)
_HREF_RE = re.compile(r"href=[\"']([^\"']+)[\"']", re.IGNORECASE)

# Commercial intent: phrases the business writes about itself. The page is untrusted data: it is only matched against
# these fixed patterns, never interpreted, never sent anywhere. A builder's "maison en construction" is not its website:
# only a sentence about the site itself counts.
_INTENT_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "recrutement",
        re.compile(
            r"\b(nous recrutons|on recrute|recrutement en cours|rejoignez[- ]nous|rejoignez notre [ée]quipe|"
            r"offres? d'emploi|we are hiring|we're hiring|join our team)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "site en construction",
        re.compile(
            r"\b(site (?:internet |web )?(?:est )?en (?:cours de )?construction|bient[ôo]t en ligne|coming soon|"
            r"(?:website|site) under construction)\b",
            re.IGNORECASE,
        ),
    ),
)
_DROP_BLOCKS_RE = re.compile(r"<(script|style|noscript)\b.*?</\1\s*>", re.IGNORECASE | re.DOTALL)
_TAG_RE = re.compile(r"<[^>]+>")
_SPACES_RE = re.compile(r"\s+")
EXCERPT_CHARS = 60


class MobileAnalyzer(Protocol):
    def is_mobile_friendly(self, html: str) -> bool | None:
        """True/False when a verdict can be given, None when it cannot."""
        ...


class ViewportMobileAnalyzer:
    """Local heuristic: a page without `<meta name="viewport" content="width=device-width…">` is flagged.

    It does not render the page, so the verdict is a heuristic, and the evidence says so.
    """

    def is_mobile_friendly(self, html: str) -> bool | None:
        match = _VIEWPORT_RE.search(html)
        return bool(match and "width=device-width" in match.group(1).replace(" ", "").lower())


def _own_website(listing: RawListing) -> tuple[str | None, str | None]:
    """Return (own domain, third-party host). At most one is set."""
    domain = normalize_domain(listing.website)
    if not domain:
        return None, None
    return (None, domain) if is_third_party_profile(domain) else (domain, None)


def _no_website(listing: RawListing, trust_absence: bool = True) -> SignalResult:
    own, third = _own_website(listing)
    if own:
        return SignalResult(
            NO_WEBSITE, SignalState.NOT_DETECTED, f"Site web indiqué dans {listing.source_name} : {own}"
        )
    if third:
        return SignalResult(
            NO_WEBSITE, SignalState.DETECTED, f"Seule une page tierce est indiquée ({third}) ; pas de site web propre"
        )
    if not trust_absence:
        return SignalResult(
            NO_WEBSITE,
            SignalState.UNKNOWN,
            f"Pas de site web dans {listing.source_name} ; une cellule vide dans une liste fournie ne prouve pas qu'il "
            f"n'en existe pas",
        )
    return SignalResult(NO_WEBSITE, SignalState.DETECTED, f"Aucun site web indiqué dans {listing.source_name}")


def _unreachable(listing: RawListing, snap: SiteSnapshot | None) -> SignalResult:
    if not _own_website(listing)[0]:
        return SignalResult(WEBSITE_UNREACHABLE, SignalState.UNKNOWN, "Sans objet : aucun site web propre indiqué")
    if snap is None:
        return SignalResult(WEBSITE_UNREACHABLE, SignalState.UNKNOWN, "Le site web n'a pas été vérifié")
    if snap.status is None or snap.status >= 400:
        reason = snap.error or f"HTTP {snap.status}"
        return SignalResult(WEBSITE_UNREACHABLE, SignalState.DETECTED, f"La page d'accueil n'a pas répondu : {reason}")
    return SignalResult(
        WEBSITE_UNREACHABLE, SignalState.NOT_DETECTED, f"La page d'accueil a répondu HTTP {snap.status}"
    )


def _has_html(snap: SiteSnapshot | None) -> bool:
    return bool(snap and snap.status is not None and snap.status < 400 and snap.html)


def _booking(snap: SiteSnapshot | None) -> SignalResult:
    if not snap or not _has_html(snap):
        return SignalResult(BOOKING_PAGE_MISSING, SignalState.UNKNOWN, "HTML de la page d'accueil indisponible")
    assert snap.html is not None
    lowered = snap.html.lower()
    found = next((m for m in BOOKING_MARKERS if m in lowered), None)
    if found:
        return SignalResult(
            BOOKING_PAGE_MISSING, SignalState.NOT_DETECTED, f"Marqueur de réservation « {found} » trouvé"
        )
    return SignalResult(
        BOOKING_PAGE_MISSING,
        SignalState.DETECTED,
        "Aucun lien ni mot-clé de réservation sur la page d'accueil (les autres pages n'ont pas été vérifiées)",
    )


def _mobile(snap: SiteSnapshot | None, analyzer: MobileAnalyzer) -> SignalResult:
    if not snap or not _has_html(snap):
        return SignalResult(NOT_MOBILE_FRIENDLY, SignalState.UNKNOWN, "HTML de la page d'accueil indisponible")
    assert snap.html is not None
    verdict = analyzer.is_mobile_friendly(snap.html)
    if verdict is None:
        return SignalResult(NOT_MOBILE_FRIENDLY, SignalState.UNKNOWN, "L'analyse n'a pas pu conclure")
    if verdict:
        return SignalResult(NOT_MOBILE_FRIENDLY, SignalState.NOT_DETECTED, "Affichage mobile déclaré (heuristique)")
    return SignalResult(
        NOT_MOBILE_FRIENDLY,
        SignalState.DETECTED,
        "Pas de <meta viewport width=device-width> sur la page d'accueil (heuristique, la page n'a pas été affichée)",
    )


def _outdated(listing: RawListing, snap: SiteSnapshot | None) -> SignalResult:
    if not _own_website(listing)[0]:
        return SignalResult(OUTDATED_TECHNOLOGY, SignalState.UNKNOWN, "Sans objet : aucun site web propre indiqué")
    if not snap or not _has_html(snap):
        return SignalResult(OUTDATED_TECHNOLOGY, SignalState.UNKNOWN, "HTML de la page d'accueil indisponible")
    assert snap.html is not None
    html = snap.html
    found: list[str] = []
    for match in _JQUERY_RE.finditer(html):
        if int(match.group(1)) < 3:
            found.append(f"jQuery {match.group(1)}.{match.group(2)}")
            break
    generator = _GENERATOR_RE.search(html)
    if generator and int(generator.group(2)) < _OLD_CMS_BELOW[generator.group(1).lower().rstrip("!")]:
        found.append(f"{generator.group(1).rstrip('!')} {generator.group(2)}.{generator.group(3) or 0}")
    lowered = html.lower()
    found += [f"balisage ancien ({tag.strip('<. >')})" for tag in _LEGACY_TAGS if tag in lowered]
    if found:
        return SignalResult(
            OUTDATED_TECHNOLOGY,
            SignalState.DETECTED,
            f"Trouvé sur la page d'accueil : {', '.join(found)} (heuristique sur le HTML, autres pages non vérifiées)",
        )
    return SignalResult(
        OUTDATED_TECHNOLOGY,
        SignalState.NOT_DETECTED,
        "Aucun marqueur de technologie dépassée sur la page d'accueil (heuristique, autres pages non vérifiées)",
    )


def _social(listing: RawListing, snap: SiteSnapshot | None) -> SignalResult:
    own, third = _own_website(listing)
    if third:
        return SignalResult(NO_SOCIAL_PRESENCE, SignalState.NOT_DETECTED, f"La page indiquée est un profil sur {third}")
    if not own:
        return SignalResult(NO_SOCIAL_PRESENCE, SignalState.UNKNOWN, "Sans objet : aucun site web propre indiqué")
    if not snap or not _has_html(snap):
        return SignalResult(NO_SOCIAL_PRESENCE, SignalState.UNKNOWN, "HTML de la page d'accueil indisponible")
    assert snap.html is not None
    hosts = {
        host
        for href in _HREF_RE.findall(snap.html)
        for host in _SOCIAL_HOSTS
        if (normalize_domain(href) or "") == host or (normalize_domain(href) or "").endswith("." + host)
    }
    if hosts:
        return SignalResult(
            NO_SOCIAL_PRESENCE, SignalState.NOT_DETECTED, f"La page d'accueil renvoie vers : {', '.join(sorted(hosts))}"
        )
    return SignalResult(
        NO_SOCIAL_PRESENCE,
        SignalState.DETECTED,
        "Aucun lien vers un réseau social sur la page d'accueil "
        "(autres pages non vérifiées ; une présence peut exister sans y être liée)",
    )


def _visible_text(html: str) -> str:
    return _SPACES_RE.sub(" ", _TAG_RE.sub(" ", _DROP_BLOCKS_RE.sub(" ", html))).strip()


def _intent(listing: RawListing, snap: SiteSnapshot | None) -> SignalResult:
    own, third = _own_website(listing)
    if third or not own:
        return SignalResult(COMMERCIAL_INTENT, SignalState.UNKNOWN, "Sans objet : aucun site web propre indiqué")
    if not snap or not _has_html(snap):
        return SignalResult(COMMERCIAL_INTENT, SignalState.UNKNOWN, "HTML de la page d'accueil indisponible")
    assert snap.html is not None
    text = _visible_text(snap.html)
    for kind, pattern in _INTENT_PATTERNS:
        match = pattern.search(text)
        if match:
            start, end = max(0, match.start() - EXCERPT_CHARS), min(len(text), match.end() + EXCERPT_CHARS)
            excerpt = text[start:end].replace('"', "'").strip()
            return SignalResult(
                COMMERCIAL_INTENT,
                SignalState.DETECTED,
                f"{kind} : la page d'accueil {snap.url} indique « …{excerpt}… » (déclaré par l'entreprise "
                f"; autres pages "
                f"non vérifiées)",
            )
    return SignalResult(
        COMMERCIAL_INTENT,
        SignalState.NOT_DETECTED,
        "Aucune annonce de recrutement ni de site en construction sur la page d'accueil (autres pages non vérifiées)",
    )


def _contact(listing: RawListing) -> SignalResult:
    present = [label for label, value in (("téléphone", listing.phone), ("e-mail", listing.email)) if value]
    if present:
        return SignalResult(
            PUBLIC_CONTACT_PRESENT,
            SignalState.DETECTED,
            f"{' et '.join(present).capitalize()} publié{'s' if len(present) > 1 else ''} dans {listing.source_name}",
        )
    return SignalResult(
        PUBLIC_CONTACT_PRESENT, SignalState.NOT_DETECTED, f"Ni téléphone ni e-mail dans {listing.source_name}"
    )


def _stale(listing: RawListing, now: date, stale_days: int) -> SignalResult:
    if listing.last_updated is None:
        return SignalResult(STALE_LISTING, SignalState.UNKNOWN, "La source ne donne pas de date de mise à jour")
    age = (now - listing.last_updated).days
    if age > stale_days:
        return SignalResult(
            STALE_LISTING,
            SignalState.DETECTED,
            f"Fiche mise à jour le {listing.last_updated.isoformat()} (il y a {age} jours, seuil {stale_days})",
        )
    return SignalResult(
        STALE_LISTING,
        SignalState.NOT_DETECTED,
        f"Fiche mise à jour le {listing.last_updated.isoformat()} (il y a {age} jours)",
    )


def _incomplete(listing: RawListing, trust_absence: bool = True) -> SignalResult:
    checks = {
        "téléphone": listing.phone,
        "adresse": listing.address,
        "horaires": listing.hours,
        "description": listing.description,
        "site web ou e-mail": listing.website or listing.email,
    }
    missing = [name for name, value in checks.items() if not value]
    if len(missing) >= INCOMPLETE_THRESHOLD and not trust_absence:
        return SignalResult(
            INCOMPLETE_LISTING,
            SignalState.UNKNOWN,
            f"Colonnes vides dans {listing.source_name} : {', '.join(missing)} (une liste fournie peut simplement ne "
            f"pas les contenir)",
        )
    if len(missing) >= INCOMPLETE_THRESHOLD:
        return SignalResult(
            INCOMPLETE_LISTING,
            SignalState.DETECTED,
            f"Absent de {listing.source_name} : {', '.join(missing)} (absent de cette source seulement)",
        )
    return SignalResult(
        INCOMPLETE_LISTING,
        SignalState.NOT_DETECTED,
        f"{len(missing)} champ(s) clé(s) manquant(s) sur {len(checks)}"
        + (f" ({', '.join(missing)})" if missing else ""),
    )


def analyze(
    listing: RawListing,
    snapshot: SiteSnapshot | None,
    *,
    now: date,
    stale_days: int = 365,
    mobile_analyzer: MobileAnalyzer | None = None,
    trust_absence: bool = True,
) -> list[SignalResult]:
    """Run every signal for one listing. Always returns one result per signal, in `ALL_SIGNALS` order.

    `trust_absence=False` is for lists a human supplied: a missing website or column is UNKNOWN, not a finding."""
    analyzer = mobile_analyzer or ViewportMobileAnalyzer()
    results = [
        _no_website(listing, trust_absence),
        _unreachable(listing, snapshot),
        _booking(snapshot),
        _mobile(snapshot, analyzer),
        _contact(listing),
        _stale(listing, now, stale_days),
        _incomplete(listing, trust_absence),
        _outdated(listing, snapshot),
        _social(listing, snapshot),
        _intent(listing, snapshot),
    ]
    assert tuple(r.key for r in results) == ALL_SIGNALS
    return results


DISMISSED_PREFIX = "Écarté à la relecture"
_STATE_WORD = {"detected": "détecté", "not_detected": "non détecté", "unknown": "inconnu"}


def apply_dismissals(results: list[SignalResult], dismissed: dict[str, str]) -> list[SignalResult]:
    """A reviewer's dismissal turns the signal into UNKNOWN (never into 'not detected'): it neither counts for nor
    against the prospect, and no draft may state it. The original observation stays visible in the evidence."""
    out: list[SignalResult] = []
    for r in results:
        if r.key in dismissed and r.state is not SignalState.UNKNOWN:
            reason = dismissed[r.key].strip() or "sans motif"
            out.append(
                SignalResult(
                    r.key,
                    SignalState.UNKNOWN,
                    f"{DISMISSED_PREFIX} ({reason}). Constaté : {_STATE_WORD.get(r.state.value, r.state.value)}. "
                    f"{r.evidence}",
                )
            )
        else:
            out.append(r)
    return out
