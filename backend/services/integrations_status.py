"""Settings > Integrations: one entry per integration, computed from this server's real configuration.

Pure: `build(facts)` takes plain facts and returns the entries; it never reads the environment, opens a socket or
sees a secret. `Facts.env_set` carries variable NAMES that are set and non-empty, never their values, so `needs`
(the names still to set) is exact without anything sensitive crossing this module. The route gathers the facts.

Status vocabulary (the UI maps each to a colour and a label, nothing is hard-coded there):
    ready       works as configured (nothing to check from here, or the check passed)
    unchecked   nothing missing, but only a live test can prove it works: shown with a "Test" button
    partial     works with a limit, or is set but unusable as is
    missing     not configured: the product refuses to act and says what to configure
    blocked     a safety stop or a configuration that makes sends or links fail
    off         deliberately disabled (a feature flag, dry-run) or not needed yet
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional
from urllib.parse import urlsplit

STATUSES = ("ready", "unchecked", "partial", "missing", "blocked", "off")
GROUPS = ("data", "sources", "sending", "inbound", "ai")
TESTABLE = (
    "database",
    "osm",
    "registry",
    "resend",
    "brevo",
    "smtp",
    "imap",
    "sendgrid",
    "whatsapp_cloud",
    "twilio",
    "ai",
)  # run on the server
BROWSER_TESTS = ("geocoder",)  # the browser itself calls this service, so the browser is what must be tested
DOCS = "docs/integrations.md"

# Every variable the entries above refer to: the route reports which of them are set (names only, never values).
TRACKED_ENV = (
    "DATABASE_URL",
    "PUBLIC_BASE_URL",
    "APP_ENV",
    "OVERPASS_ENDPOINTS",
    "FEATURE_EXTERNAL_SOURCES",
    "FEATURE_LIVE_SENDING",
    "FEATURE_AUTOMATION_MAX",
    "SEND_KILL_SWITCH",
    "OUTREACH_SANDBOX",
    "OUTREACH_LIVE_ALLOWLIST",
    "OUTREACH_LIVE_PHONES",
    "OUTREACH_TEST_SINK",
    "FEATURE_DEMO_DATA",
    "OUTREACH_SENDER_NAME",
    "OUTREACH_SENDER_COMPANY",
    "OUTREACH_SENDER_ADDRESS",
    "OUTREACH_SENDER_EMAIL",
    "OUTREACH_SENDER_WHATSAPP",
    "RESEND_API_KEY",
    "RESEND_WEBHOOK_SECRET",
    "BREVO_API_KEY",
    "SMTP_HOST",
    "SMTP_USERNAME",
    "SMTP_PASSWORD",
    "SMTP_SECURITY",
    "SMTP_PORT",
    "IMAP_HOST",
    "IMAP_USERNAME",
    "IMAP_PASSWORD",
    "IMAP_PORT",
    "IMAP_FOLDER",
    "SENDGRID_API_KEY",
    "SENDGRID_FROM_EMAIL",
    "SENDGRID_WEBHOOK_PUBLIC_KEY",
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_WHATSAPP_FROM",
    "TWILIO_WEBHOOK_URL",
    "WHATSAPP_ACCESS_TOKEN",
    "WHATSAPP_PHONE_NUMBER_ID",
    "WHATSAPP_BUSINESS_ACCOUNT_ID",
    "WHATSAPP_APP_SECRET",
    "WHATSAPP_VERIFY_TOKEN",
    "WHATSAPP_TEMPLATE_NAME",
    "AI_PROVIDER",
    "AI_API_KEY",
    "AI_MODEL",
    "AI_BASE_URL",
    "AI_MODEL_LIGHT",
)

DATABASE_KINDS = {
    "supabase_session_pooler": "Supabase · Session pooler",
    "supabase_transaction_pooler": "Supabase · Transaction pooler",
    "supabase_direct": "Supabase · connexion directe",
    "render_postgres": "Render PostgreSQL",
    "local": "PostgreSQL local",
    "other": "PostgreSQL",
}


@dataclass(frozen=True)
class Facts:
    env_set: frozenset[str] = frozenset()  # names of variables that are set and non-empty — never values
    app_env: str = ""
    public_base_url: Optional[str] = None
    database_kind: str = "other"
    database_port: str = ""
    database_ok: bool = False
    database_latency_ms: Optional[int] = None
    overpass_hosts: tuple[str, ...] = ()
    overpass_cooling: tuple[str, ...] = ()
    live_sending: bool = False
    external_sources: bool = False
    kill_switch: bool = False
    sandbox: bool = True
    allowlist_size: int = 0
    phones_size: int = 0  # numbers in OUTREACH_LIVE_PHONES
    test_sink: bool = False  # automated tests only: sends are recorded in-process, never sent
    sender_configured: bool = False
    sender_email: Optional[str] = None
    resend_configured: bool = False
    resend_webhook_configured: bool = False
    brevo_configured: bool = False
    smtp_configured: bool = False
    smtp_host: Optional[str] = None
    smtp_security: Optional[str] = None
    imap_configured: bool = False
    imap_host: Optional[str] = None
    sendgrid_configured: bool = False
    sendgrid_from: Optional[str] = None
    twilio_configured: bool = False
    twilio_from: Optional[str] = None
    twilio_sid_is_account: bool = True  # an API key (SK…) cannot send; only an account SID (AC…) can
    twilio_signature_ready: bool = False
    whatsapp_cloud_configured: bool = False
    whatsapp_cloud_webhook_ready: bool = False
    sendgrid_signature_ready: bool = False
    ai: dict[str, Any] = field(default_factory=dict)


def _missing(facts: Facts, names: tuple[str, ...]) -> list[str]:
    return [n for n in names if n not in facts.env_set]


def _item(
    id_: str,
    name: str,
    group: str,
    status: str,
    label: str,
    summary: str,
    *,
    env: tuple[str, ...] = (),
    needs: Optional[list[str]] = None,
    facts: Optional[list[tuple[str, str]]] = None,
    test: Optional[str] = None,
    hint: Optional[str] = None,
) -> dict[str, Any]:
    assert status in STATUSES and group in GROUPS
    return {
        "id": id_,
        "name": name,
        "group": group,
        "status": status,
        "label": label,
        "summary": summary,
        "env": list(env),
        "needs": needs if needs is not None else [],
        "facts": [[k, v] for k, v in (facts or [])],
        "test": test,
        "hint": hint,
        "docs": f"{DOCS}#{id_}",
    }


def _database(f: Facts) -> dict[str, Any]:
    kind = DATABASE_KINDS.get(f.database_kind, DATABASE_KINDS["other"])
    facts = [("host.kind", kind), ("port", f.database_port or "par défaut")]
    if f.database_ok:
        facts.append(("latence", f"{f.database_latency_ms} ms" if f.database_latency_ms is not None else "—"))
    hint = None
    status, label = ("ready", "CONNECTÉE") if f.database_ok else ("blocked", "INJOIGNABLE")
    summary = "Chaque lead, prospect, campagne et événement est enregistré ici." + (
        "" if f.database_ok else " Le serveur n'a pas pu exécuter de requête à l'instant."
    )
    if f.database_kind == "supabase_direct":
        status, label = ("partial", "CONNEXION DIRECTE") if f.database_ok else (status, label)
        hint = (
            "L'hôte Supabase direct est en IPv6 seulement ; un hébergeur sans IPv6 (Render) ne peut pas le joindre : "
            "utilisez le Session pooler (port 5432)."
        )
    elif f.database_kind == "render_postgres":
        hint = (
            "Une base Render gratuite est temporaire : pour un stockage durable, "
            "faites pointer DATABASE_URL vers Supabase (Session pooler)."
        )
    elif f.database_kind == "supabase_transaction_pooler":
        hint = (
            "Préférez le Session pooler (port 5432) : le transaction pooler (6543) ne garde pas les requêtes préparées."
        )
    return _item(
        "database",
        "Base de données",
        "data",
        status,
        label,
        summary,
        env=("DATABASE_URL",),
        facts=facts,
        test="server",
        hint=hint,
    )


def _public_url(f: Facts) -> dict[str, Any]:
    url = (f.public_base_url or "").strip()
    host = (urlsplit(url).hostname or "") if url else ""
    local = host in ("", "localhost", "127.0.0.1")
    production = f.app_env.lower() == "production"
    facts = [
        ("APP_ENV", f.app_env or "non défini"),
        ("PUBLIC_BASE_URL", url or "non défini (par défaut http://localhost:8000)"),
    ]
    needs = [] if "PUBLIC_BASE_URL" in f.env_set else ["PUBLIC_BASE_URL"]
    summary = "Base du lien de désinscription de chaque e-mail : ce doit être l'adresse publique de cette API."
    if production and local:
        return _item(
            "public_url",
            "URL publique",
            "data",
            "blocked",
            "LES LIENS DE DÉSINSCRIPTION NE MÈNENT NULLE PART",
            summary,
            env=("PUBLIC_BASE_URL", "APP_ENV"),
            needs=needs,
            facts=facts,
        )
    if production and not url.startswith("https://"):
        return _item(
            "public_url",
            "URL publique",
            "data",
            "partial",
            "PAS EN HTTPS",
            summary,
            env=("PUBLIC_BASE_URL", "APP_ENV"),
            needs=[],
            facts=facts,
        )
    return _item(
        "public_url",
        "URL publique",
        "data",
        "ready",
        "LOCALE" if local else "CONFIGURÉ",
        summary,
        env=("PUBLIC_BASE_URL", "APP_ENV"),
        needs=[],
        facts=facts,
    )


def _osm(f: Facts) -> dict[str, Any]:
    cooling = list(f.overpass_cooling)
    facts = [("serveurs", ", ".join(f.overpass_hosts) or "aucun"), ("en pause", ", ".join(cooling) or "aucun")]
    if f.overpass_hosts and len(cooling) >= len(f.overpass_hosts):
        status, label = "partial", "TOUS LES SERVEURS EN PAUSE"
    elif cooling:
        status, label = "partial", f"{len(cooling)} SUR {len(f.overpass_hosts)} EN PAUSE"
    else:
        status, label = "unchecked", "SANS CLÉ · NON TESTÉ"
    return _item(
        "osm",
        "OpenStreetMap (Overpass)",
        "sources",
        status,
        label,
        "Les vrais lieux de la recherche sur la carte. Serveurs publics, sans clé ; une recherche qui n'aboutit pas "
        "passe par le navigateur.",
        env=("OVERPASS_ENDPOINTS",),
        facts=facts,
        test="server",
        hint="Facultatif : OVERPASS_ENDPOINTS remplace les serveurs publics par votre propre instance.",
    )


def _geocoder() -> dict[str, Any]:
    return _item(
        "geocoder",
        "Recherche de ville (geo.api.gouv.fr)",
        "sources",
        "unchecked",
        "SANS CLÉ · NON TESTÉ",
        "Propose des villes pendant la saisie sur la carte et convertit celle choisie en coordonnées "
        ": la liste officielle "
        "des "
        "communes, le service d'adresses en repli. Appelé depuis votre navigateur : le test s'y exécute donc.",
        facts=[("appelé depuis", "votre navigateur"), ("clé", "aucune"), ("repli", "api-adresse.data.gouv.fr")],
        test="browser",
    )


def _registry(f: Facts) -> dict[str, Any]:
    facts = [("FEATURE_EXTERNAL_SOURCES", "activé" if f.external_sources else "désactivé"), ("clé", "aucune")]
    if not f.external_sources:
        return _item(
            "registry",
            "Registre des entreprises françaises",
            "sources",
            "off",
            "DÉSACTIVÉ · FEATURE_EXTERNAL_SOURCES",
            "Les données publiques des entreprises comme source de prospects. Désactivé par défaut "
            ": les sources réseau "
            "demandent un drapeau explicite.",
            env=("FEATURE_EXTERNAL_SOURCES",),
            needs=["FEATURE_EXTERNAL_SOURCES"],
            facts=facts,
            test="server",
        )
    return _item(
        "registry",
        "Registre des entreprises françaises",
        "sources",
        "unchecked",
        "SANS CLÉ · NON TESTÉ",
        "Les données publiques des entreprises (recherche-entreprises.api.gouv.fr) comme source de prospects.",
        env=("FEATURE_EXTERNAL_SOURCES",),
        facts=facts,
        test="server",
    )


def _sender(f: Facts) -> dict[str, Any]:
    names = ("OUTREACH_SENDER_NAME", "OUTREACH_SENDER_COMPANY", "OUTREACH_SENDER_ADDRESS", "OUTREACH_SENDER_EMAIL")
    needs = _missing(f, names)
    shown = (*names, "OUTREACH_SENDER_WHATSAPP")  # the WhatsApp number is optional: printed in the footer only when set
    summary = "L'identité, l'adresse postale et les coordonnées que chaque e-mail sortant doit porter."
    if f.sender_configured:
        return _item(
            "sender",
            "Identité de l'expéditeur",
            "sending",
            "ready",
            "CONFIGURÉ",
            summary,
            env=shown,
            facts=[("sender.email", f.sender_email or "—")],
        )
    return _item(
        "sender",
        "Identité de l'expéditeur",
        "sending",
        "missing",
        "NON CONFIGURÉ",
        summary + " Sans elle, brouillons et envois sont refusés.",
        env=shown,
        needs=needs,
    )


def _sending_mode(f: Facts) -> dict[str, Any]:
    facts = [
        ("FEATURE_LIVE_SENDING", "activé" if f.live_sending else "désactivé"),
        ("SEND_KILL_SWITCH", "ACTIVÉ" if f.kill_switch else "désactivé"),
        (
            "OUTREACH_SANDBOX",
            (
                f"activé ({f.allowlist_size} e-mail(s), {f.phones_size} téléphone(s) autorisé(s))"
                if f.sandbox
                else "désactivé"
            ),
        ),
    ]
    if not f.sandbox and f.live_sending and f.allowlist_size:
        facts.append(
            (
                "OUTREACH_LIVE_ALLOWLIST",
                f"{f.allowlist_size} entrée(s), INACTIVE : le bac à sable est désactivé, personne n'est restreint",
            )
        )
    env = (
        "FEATURE_LIVE_SENDING",
        "SEND_KILL_SWITCH",
        "OUTREACH_SANDBOX",
        "OUTREACH_LIVE_ALLOWLIST",
        "OUTREACH_LIVE_PHONES",
    )
    summary = (
        "Ce qui sort réellement du système. Limites, pause et contrôles de conformité s'appliquent à chaque chemin "
        "d'envoi."
    )
    if f.kill_switch:
        return _item(
            "sending_mode",
            "Mode d'envoi",
            "sending",
            "blocked",
            "ARRÊTÉ PAR L'ARRÊT D'URGENCE",
            summary,
            env=env,
            facts=facts,
        )
    if f.test_sink:
        return _item(
            "sending_mode",
            "Mode d'envoi",
            "sending",
            "partial",
            "COLLECTEUR DE TEST · RIEN NE PART",
            summary + " Tests automatisés seulement : les envois sont enregistrés en mémoire.",
            env=env,
            facts=facts,
        )
    if not f.live_sending:
        return _item(
            "sending_mode", "Mode d'envoi", "sending", "off", "SIMULATION · RIEN NE SORT", summary, env=env, facts=facts
        )
    if not (f.resend_configured or f.brevo_configured or f.smtp_configured):  # mail_provider.live_adapter's order
        return _item(
            "sending_mode",
            "Mode d'envoi",
            "sending",
            "blocked",
            "ENVOI RÉEL ACTIVÉ · AUCUN CANAL E-MAIL",
            summary
            + " Les envois sont refusés : définissez RESEND_API_KEY (ou BREVO_API_KEY, ou SMTP_HOST, SMTP_USERNAME et "
            "SMTP_PASSWORD).",
            env=env,
            facts=facts,
        )
    if f.sandbox:
        return _item(
            "sending_mode",
            "Mode d'envoi",
            "sending",
            "partial",
            "RÉEL · BAC À SABLE",
            summary + " Seulement les destinataires autorisés.",
            env=env,
            facts=facts,
        )
    inert = " La liste autorisée n'est PAS appliquée tant que le bac à sable est désactivé." if f.allowlist_size else ""
    return _item(
        "sending_mode",
        "Mode d'envoi",
        "sending",
        "ready",
        "RÉEL · VRAIS E-MAILS",
        summary + inert,
        env=env,
        facts=facts,
    )


def _resend_bounces(f: Facts) -> str:
    """Under Resend the bounce reports go back to Resend: only its signed webhook brings bounces and complaints here."""
    if f.resend_webhook_configured:
        return "webhook signé /api/webhooks/resend (non testé : c'est Resend qui envoie les événements)"
    return "non reçus : ajoutez le webhook dans Resend et définissez RESEND_WEBHOOK_SECRET"


def _resend(f: Facts) -> dict[str, Any]:
    names = ("RESEND_API_KEY", "RESEND_WEBHOOK_SECRET")
    summary = (
        "Envoie les e-mails par l'API HTTPS de Resend (port 443), en premier quand elle est définie (avant Brevo et "
        "SMTP) : le vrai canal "
        "là où les ports SMTP sortants sont fermés (une instance Render gratuite). L'expéditeur est "
        "OUTREACH_SENDER_EMAIL, "
        "sur un "
        "domaine vérifié dans Resend. Accepté par Resend ne veut pas dire livré."
    )
    if f.resend_configured:
        return _item(
            "resend",
            "E-mail Resend (API)",
            "sending",
            "unchecked",
            "CONFIGURÉ · NON TESTÉ",
            summary,
            env=names,
            facts=[
                ("sender.email", f.sender_email or "—"),
                ("utilisé", "en premier" if f.live_sending else "simulation"),
                ("rebonds", _resend_bounces(f)),
            ],
            test="server",
            hint="Le test lit les domaines du compte ; il n'envoie jamais de message.",
        )
    return _item(
        "resend",
        "E-mail Resend (API)",
        "sending",
        "off",
        "FACULTATIF · NON DÉFINI",
        summary,
        env=names,
        needs=["RESEND_API_KEY"],
        test="server",
    )


def _brevo(f: Facts) -> dict[str, Any]:
    names = ("BREVO_API_KEY",)
    summary = (
        "Envoie les e-mails par l'API HTTPS de Brevo (port 443), avant SMTP quand elle est définie : le vrai canal "
        "là où les ports SMTP "
        "sortants sont fermés (une instance Render gratuite). L'expéditeur est OUTREACH_SENDER_EMAIL, vérifié dans "
        "Brevo."
    )
    if f.brevo_configured:
        return _item(
            "brevo",
            "E-mail Brevo (API)",
            "sending",
            "unchecked",
            "CONFIGURÉ · NON TESTÉ",
            summary,
            env=names,
            facts=[("sender.email", f.sender_email or "—"), ("utilisé", _brevo_use(f))],
            test="server",
            hint="Le test lit le compte ; il n'envoie jamais de message.",
        )
    return _item(
        "brevo",
        "E-mail Brevo (API)",
        "sending",
        "off",
        "FACULTATIF · NON DÉFINI",
        summary,
        env=names,
        needs=list(names),
        test="server",
    )


def _brevo_use(f: Facts) -> str:
    if not f.live_sending:
        return "simulation"
    return "en réserve : Resend est utilisé en premier" if f.resend_configured else "avant SMTP"


def _smtp(f: Facts) -> dict[str, Any]:
    names = ("SMTP_HOST", "SMTP_USERNAME", "SMTP_PASSWORD")
    summary = "Le vrai canal e-mail vers les prospects : TLS obligatoire, certificat vérifié."
    optional = ("SMTP_SECURITY", "SMTP_PORT")
    if f.smtp_configured:
        return _item(
            "smtp",
            "E-mail SMTP",
            "sending",
            "unchecked",
            "CONFIGURÉ · NON TESTÉ",
            summary,
            env=names + optional,
            facts=[("smtp.host", f.smtp_host or "—"), ("sécurité", f.smtp_security or "starttls")],
            test="server",
            hint="Le test se connecte et s'identifie ; il n'envoie jamais de message.",
        )
    present = [n for n in names if n in f.env_set]
    if present:  # something is set but the whole is unusable (a missing field, or an invalid security / port)
        return _item(
            "smtp",
            "E-mail SMTP",
            "sending",
            "partial",
            "DÉFINI MAIS INUTILISABLE",
            summary + " SMTP_SECURITY doit valoir starttls ou ssl, et SMTP_PORT être un port valide.",
            env=names + optional,
            needs=_missing(f, names),
            test="server",
        )
    return _item(
        "smtp",
        "E-mail SMTP",
        "sending",
        "missing",
        "NON CONFIGURÉ",
        summary,
        env=names + optional,
        needs=list(names),
        test="server",
    )


def _imap(f: Facts) -> dict[str, Any]:
    names = ("IMAP_HOST", "IMAP_USERNAME", "IMAP_PASSWORD")
    summary = (
        "Lit les réponses, les rebonds définitifs et les demandes STOP dans la boîte d'envoi (TLS seulement, port 993)."
    )
    optional = ("IMAP_PORT", "IMAP_FOLDER")
    if f.imap_configured:
        return _item(
            "imap",
            "Boîte IMAP",
            "sending",
            "unchecked",
            "CONFIGURÉ · NON TESTÉ",
            summary,
            env=names + optional,
            facts=[("imap.host", f.imap_host or "—")],
            test="server",
            hint=(
                "Le test s'identifie et ouvre le dossier en lecture seule ; il ne marque ni ne modifie "
                "jamais un message."
            ),
        )
    if any(n in f.env_set for n in names):
        return _item(
            "imap",
            "Boîte IMAP",
            "sending",
            "partial",
            "DÉFINI MAIS INUTILISABLE",
            summary,
            env=names + optional,
            needs=_missing(f, names),
            test="server",
        )
    return _item(
        "imap",
        "Boîte IMAP",
        "sending",
        "missing",
        "NON CONFIGURÉ",
        summary + " Sans elle, réponses et rebonds se traitent à la main.",
        env=names + optional,
        needs=list(names),
        test="server",
    )


def _sendgrid(f: Facts) -> dict[str, Any]:
    names = ("SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL")
    summary = (
        "Fournisseur e-mail des messages du CRM et des campagnes (suivi des ouvertures et des clics). SMTP passe en "
        "premier quand il est défini."
    )
    if f.sendgrid_configured:
        return _item(
            "sendgrid",
            "E-mail SendGrid",
            "sending",
            "unchecked",
            "CONFIGURÉ · NON TESTÉ",
            summary,
            env=names,
            facts=[("from.email", f.sendgrid_from or "—")],
            test="server",
            hint="Le test lit seulement les droits de la clé.",
        )
    if f.smtp_configured or f.brevo_configured or f.resend_configured:  # another channel carries the e-mail
        used = "RESEND" if f.resend_configured else "BREVO" if f.brevo_configured else "SMTP"
        return _item(
            "sendgrid",
            "E-mail SendGrid",
            "sending",
            "off",
            f"INUTILE · {used} EST UTILISÉ",
            summary,
            env=names,
            test="server",
        )
    return _item(
        "sendgrid",
        "E-mail SendGrid",
        "sending",
        "missing",
        "NON CONFIGURÉ · RIEN NE PART",
        summary,
        env=names,
        needs=_missing(f, names),
        test="server",
    )


def _twilio(f: Facts) -> dict[str, Any]:
    names = ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM")
    summary = (
        "Fournisseur WhatsApp, seulement vers les contacts qui ont donné leur accord. Tant qu'il n'est pas configuré, "
        "rien n'est envoyé ni enregistré comme envoyé."
    )
    if f.twilio_configured:
        return _item(
            "twilio",
            "Twilio WhatsApp",
            "sending",
            "unchecked",
            "CONFIGURÉ · NON TESTÉ",
            summary,
            env=names,
            facts=[("from.number", f.twilio_from or "numéro du bac à sable par défaut")],
            test="server",
            hint="Le test lit seulement la fiche du compte.",
        )
    if "TWILIO_ACCOUNT_SID" in f.env_set and not f.twilio_sid_is_account:
        return _item(
            "twilio",
            "Twilio WhatsApp",
            "sending",
            "partial",
            "LE SID DOIT COMMENCER PAR AC",
            summary + " Une clé d'API (SK…) ne peut pas envoyer.",
            env=names,
            needs=_missing(f, ("TWILIO_AUTH_TOKEN",)),
            test="server",
        )
    return _item(
        "twilio",
        "Twilio WhatsApp",
        "sending",
        "missing",
        "NON CONFIGURÉ · RIEN NE PART",
        summary,
        env=names,
        needs=_missing(f, ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN")),
        test="server",
    )


def _twilio_webhook(f: Facts) -> dict[str, Any]:
    names = ("TWILIO_AUTH_TOKEN", "TWILIO_WEBHOOK_URL")
    summary = (
        "Les événements WhatsApp entrants doivent être signés par Twilio ; un appel non signé est refusé en production."
    )
    if not f.twilio_configured and not f.twilio_signature_ready:
        return _item(
            "twilio_webhook",
            "Signature du webhook Twilio",
            "inbound",
            "off",
            "PAS ENCORE UTILE",
            summary + " Utile dès que Twilio est configuré.",
            env=names,
        )
    needs = _missing(f, names)
    if needs:
        return _item(
            "twilio_webhook",
            "Signature du webhook Twilio",
            "inbound",
            "partial",
            "INCOMPLET",
            summary,
            env=names,
            needs=needs,
        )
    return _item("twilio_webhook", "Signature du webhook Twilio", "inbound", "ready", "VÉRIFIÉE", summary, env=names)


def _sendgrid_webhook(f: Facts) -> dict[str, Any]:
    names = ("SENDGRID_WEBHOOK_PUBLIC_KEY",)
    summary = "Les événements e-mail entrants (livré, rebond, ouvert) doivent porter la signature de SendGrid."
    if not f.sendgrid_configured and not f.sendgrid_signature_ready:
        return _item(
            "sendgrid_webhook",
            "Signature du webhook SendGrid",
            "inbound",
            "off",
            "PAS ENCORE UTILE",
            summary + " Utile dès que SendGrid est configuré.",
            env=names,
        )
    if not f.sendgrid_signature_ready:
        return _item(
            "sendgrid_webhook",
            "Signature du webhook SendGrid",
            "inbound",
            "partial",
            "PAS DE CLÉ PUBLIQUE",
            summary,
            env=names,
            needs=list(names),
        )
    return _item(
        "sendgrid_webhook", "Signature du webhook SendGrid", "inbound", "ready", "VÉRIFIÉE", summary, env=names
    )


def _light(ai: dict[str, Any]) -> str:
    """The lighter model the short messages ("Rapide") ask for, or that they use the main one."""
    light = ai.get("model_light")
    return "le même que le principal" if not light or light == ai.get("model") else str(light)


def _ai(f: Facts) -> dict[str, Any]:
    ai = f.ai
    names = ("AI_PROVIDER", "AI_API_KEY", "AI_MODEL", "AI_BASE_URL", "AI_MODEL_LIGHT")
    summary = (
        "Rédige les messages avec le fournisseur choisi. Rien n'est généré et aucun texte tout fait n'est proposé tant "
        "qu'il n'est pas "
        "configuré."
    )
    if ai.get("active"):
        return _item(
            "ai",
            "Composer IA",
            "ai",
            "unchecked",
            "CONFIGURÉ · NON TESTÉ",
            summary,
            env=names,
            facts=[
                ("fournisseur", str(ai.get("provider"))),
                ("modèle", str(ai.get("model"))),
                ("modèle.léger", _light(ai)),
                ("envoyé à", str(ai.get("host"))),
                ("api.key", "configurée"),
            ],
            test="server",
            hint=(
                "Le nom et l'entreprise du destinataire, l'offre et l'objectif sont envoyés à ce fournisseur. "
                "L'e-mail et le téléphone, jamais."
            ),
        )
    reason = ai.get("reason") or "aucun modèle ne peut être appelé"
    provider_set = bool(ai.get("provider"))
    needs = [n for n in ("AI_PROVIDER", "AI_API_KEY") if n not in f.env_set]
    if ai.get("provider") == "custom":
        needs += [n for n in ("AI_BASE_URL", "AI_MODEL") if n not in f.env_set]
    return _item(
        "ai",
        "Composer IA",
        "ai",
        "partial" if (ai.get("key_configured") or provider_set) else "missing",
        "DÉSACTIVÉ · RIEN N'EST GÉNÉRÉ",
        f"{summary} Raison : {reason}.",
        env=names,
        needs=needs,
        facts=[
            ("fournisseur", str(ai.get("provider") or "non défini")),
            ("api.key", "configurée" if ai.get("key_configured") else "non définie"),
        ],
        test="server",
        hint=(
            "Groq et Mistral ont une offre gratuite. Les offres gratuites ont des limites de débit, "
            "et certaines (celle "
            "de Gemini) peuvent utiliser ce qui est "
            "envoyé pour améliorer les produits du fournisseur."
        ),
    )


def _whatsapp_cloud(f: Facts) -> dict[str, Any]:
    names = (
        "WHATSAPP_ACCESS_TOKEN",
        "WHATSAPP_PHONE_NUMBER_ID",
        "WHATSAPP_BUSINESS_ACCOUNT_ID",
        "WHATSAPP_TEMPLATE_NAME",
    )
    summary = "Official Meta WhatsApp Business Cloud API (approved templates & opt-in only)."
    if f.whatsapp_cloud_configured:
        return _item(
            "whatsapp_cloud",
            "WhatsApp Cloud API (Meta)",
            "sending",
            "unchecked",
            "CONFIGURED · NOT TESTED",
            summary,
            env=names,
            test="server",
            hint="The test reads the phone number profile from Meta Graph API; nothing is sent.",
        )
    if any(n in f.env_set for n in ("WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID")):
        return _item(
            "whatsapp_cloud",
            "WhatsApp Cloud API (Meta)",
            "sending",
            "partial",
            "INCOMPLETE",
            summary,
            env=names,
            needs=_missing(f, ("WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID")),
            test="server",
        )
    return _item(
        "whatsapp_cloud",
        "WhatsApp Cloud API (Meta)",
        "sending",
        "off" if f.twilio_configured else "missing",
        "STANDBY (TWILIO ACTIVE)" if f.twilio_configured else "NOT CONFIGURED",
        summary,
        env=names,
        needs=_missing(f, ("WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID")),
        test="server",
    )


def _whatsapp_webhook(f: Facts) -> dict[str, Any]:
    names = ("WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN")
    summary = "Meta Cloud API delivery, read and STOP reply webhook (/api/webhooks/whatsapp)."
    if not f.whatsapp_cloud_configured and not f.whatsapp_cloud_webhook_ready:
        return _item(
            "whatsapp_webhook",
            "WhatsApp Cloud webhook",
            "inbound",
            "off",
            "NOT NEEDED YET",
            summary + " Needed once WhatsApp Cloud API is configured.",
            env=names,
        )
    needs = _missing(f, names)
    if needs:
        return _item(
            "whatsapp_webhook",
            "WhatsApp Cloud webhook",
            "inbound",
            "partial",
            "INCOMPLETE",
            summary,
            env=names,
            needs=needs,
        )
    return _item("whatsapp_webhook", "WhatsApp Cloud webhook", "inbound", "ready", "VERIFIED", summary, env=names)


def build(f: Facts) -> dict[str, Any]:
    items = [
        _database(f),
        _public_url(f),
        _osm(f),
        _geocoder(),
        _registry(f),
        _sender(f),
        _sending_mode(f),
        _resend(f),
        _brevo(f),
        _smtp(f),
        _imap(f),
        _sendgrid(f),
        _whatsapp_cloud(f),
        _whatsapp_webhook(f),
        _twilio(f),
        _twilio_webhook(f),
        _sendgrid_webhook(f),
        _ai(f),
    ]
    counts = {s: sum(1 for i in items if i["status"] == s) for s in STATUSES}
    return {"items": items, "counts": counts, "total": len(items)}
