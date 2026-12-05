"""Campaign suggestions computed from the organisation's REAL leads and prospects.

Pure: no I/O, no clock, no model call. A suggestion is a group of people that share something that was actually stored
(a vertical and a city, a signal detected on their own pages, a stage), ranked by how hot its members are. The text is
built from counted facts; nothing is guessed about a person. Eligibility mirrors the send rules (`sendable_now`): a
discovery prospect only counts once a human approved it and live sending is on, so the page can say what blocks a
campaign instead of pretending.
"""

from __future__ import annotations

import hashlib
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Iterable, Literal, Optional

from services.outreach_os import signals as sig

MIN_GROUP = 2
TOP_EXAMPLES = 3
MAX_SUGGESTIONS = 8
HEAT_SAMPLE = 10  # the ranking looks at the hottest members, not at the average of a long tail

# What each detected signal lets you offer: a factual angle, never a claim about the person.
ANGLES: dict[str, tuple[str, str]] = {
    sig.NO_WEBSITE: ("Pas de site web propre indiqué", "un premier site web"),
    sig.WEBSITE_UNREACHABLE: ("Le site web n'a pas répondu correctement", "un site web qui fonctionne"),
    sig.BOOKING_PAGE_MISSING: ("Aucune réservation en ligne détectée", "la réservation en ligne"),
    sig.NOT_MOBILE_FRIENDLY: ("Page d'accueil non déclarée adaptée au mobile", "un site adapté au mobile"),
    sig.OUTDATED_TECHNOLOGY: ("Technologie du site ancienne", "une refonte du site"),
    sig.NO_SOCIAL_PRESENCE: (
        "Aucun réseau social lié depuis la page d'accueil",
        "une présence sur les réseaux sociaux",
    ),
    sig.STALE_LISTING: ("Fiche non mise à jour récemment", "une fiche actualisée"),
    sig.INCOMPLETE_LISTING: ("Fiche sans informations essentielles", "une fiche complétée"),
}

Kind = Literal["segment", "signal", "hot", "new_leads"]


@dataclass(frozen=True)
class Candidate:
    id: str
    name: str
    is_prospect: bool  # a discovery prospect (reviewed by a human) rather than a CRM lead
    review_status: Optional[str]  # pending | approved | rejected; None for a CRM lead
    vertical: Optional[str]
    city: Optional[str]
    stage: Optional[str]  # CRM stage
    heat: int
    tier: str
    has_email: bool
    has_phone: bool
    signals: frozenset[str]
    sendable_now: bool


@dataclass
class Suggestion:
    id: str
    kind: Kind
    title: str
    angle: Optional[str]
    rationale: str
    total: int
    eligible: int  # can be put in a campaign today
    pending_review: int
    hot: int
    with_email: int
    with_phone: int
    avg_heat: int
    priority: int
    examples: list[str]
    blocked_reason: Optional[str]
    member_ids: list[str] = field(default_factory=list)
    eligible_ids: list[str] = field(default_factory=list)


def _sid(kind: str, key: str) -> str:
    return hashlib.sha1(f"{kind}|{key}".encode()).hexdigest()[:12]


def _reachable(c: Candidate) -> bool:
    return c.has_email or c.has_phone


def _plural(n: int, one: str, many: Optional[str] = None) -> str:
    return f"{n} {one if n == 1 else (many or one + 's')}"


def _build(
    kind: Kind, key: str, title: str, angle: Optional[str], members: list[Candidate], what: str, dry_run: bool
) -> Suggestion:
    ordered = sorted(members, key=lambda c: (-c.heat, c.name.casefold(), c.id))
    eligible = [c for c in ordered if c.sendable_now and _reachable(c)]
    pending = sum(1 for c in ordered if c.is_prospect and c.review_status == "pending")
    approved = sum(1 for c in ordered if c.is_prospect and c.review_status == "approved")
    hot = sum(1 for c in ordered if c.tier == "hot")
    with_email = sum(1 for c in ordered if c.has_email)
    with_phone = sum(1 for c in ordered if c.has_phone)
    sample = [c.heat for c in ordered[:HEAT_SAMPLE]]
    avg = (sum(sample) + len(sample) // 2) // len(sample)
    facts = [
        f"{_plural(len(ordered), 'personne')} {what}",
        f"{hot} chaude{'s' if hot > 1 else ''}",
        f"{with_email} avec un e-mail connu",
        f"{with_phone} avec un téléphone connu",
    ]
    rationale = ", ".join(facts) + "."
    blocked: Optional[str] = None
    if not eligible:
        if any(c.is_prospect for c in ordered) and dry_run:
            blocked = (
                "L'envoi réel est désactivé (simulation) : les prospects de la découverte ne peuvent "
                "pas encore rejoindre une campagne."
            )
        elif pending:
            blocked = (
                f"{_plural(pending, 'prospect')} attend{'ent' if pending > 1 else ''} une approbation "
                f"dans la file de relecture."
            )
        elif approved and not (with_email or with_phone):
            blocked = "Personne dans ce groupe n'a d'e-mail ni de téléphone connu."
        else:
            blocked = "Personne dans ce groupe ne peut encore recevoir de message."
    return Suggestion(
        id=_sid(kind, key),
        kind=kind,
        title=title,
        angle=angle,
        rationale=rationale,
        total=len(ordered),
        eligible=len(eligible),
        pending_review=pending,
        hot=hot,
        with_email=with_email,
        with_phone=with_phone,
        avg_heat=avg,
        priority=avg + min(len(ordered), 20),
        examples=[c.name for c in ordered[:TOP_EXAMPLES]],
        blocked_reason=blocked,
        member_ids=[c.id for c in ordered],
        eligible_ids=[c.id for c in eligible],
    )


def suggest(candidates: Iterable[Candidate], *, dry_run: bool) -> list[Suggestion]:
    """Up to MAX_SUGGESTIONS suggestions, the most promising first (hottest members, then size)."""
    people = [c for c in candidates if c.review_status != "rejected"]
    out: list[Suggestion] = []

    segments: dict[tuple[str, str], list[Candidate]] = defaultdict(list)
    for c in people:
        if c.is_prospect and c.vertical and c.city:
            segments[(c.vertical.strip().casefold(), c.city.strip().casefold())].append(c)
    for (vertical, city), members in segments.items():
        if len(members) >= MIN_GROUP:
            label = (members[0].vertical or "").strip()
            title = f"{label[:1].upper()}{label[1:]} à {(members[0].city or '').strip()}"
            out.append(
                _build("segment", f"{vertical}|{city}", title, None, members, "trouvées dans ce secteur", dry_run)
            )

    for key, (label, offer) in ANGLES.items():
        members = [c for c in people if c.is_prospect and key in c.signals]
        if len(members) >= MIN_GROUP:
            out.append(
                _build(
                    "signal",
                    key,
                    label,
                    f"Offre : {offer}",
                    members,
                    f"avec ce signal détecté sur leurs propres pages : {label[:1].lower()}{label[1:]}",
                    dry_run,
                )
            )

    hot = [c for c in people if c.tier == "hot" and _reachable(c)]
    if len(hot) >= MIN_GROUP:
        out.append(
            _build(
                "hot", "hot-reachable", "Vos contacts chauds et joignables", None, hot, "chaudes et joignables", dry_run
            )
        )

    fresh = [c for c in people if not c.is_prospect and c.stage == "new" and _reachable(c)]
    if len(fresh) >= MIN_GROUP:
        out.append(
            _build(
                "new_leads",
                "new-leads",
                "Nouveaux leads en attente d'un premier message",
                None,
                fresh,
                ": nouveaux leads avec un contact connu",
                dry_run,
            )
        )

    out.sort(key=lambda s: (-s.priority, -s.hot, s.title.casefold()))
    return out[:MAX_SUGGESTIONS]
