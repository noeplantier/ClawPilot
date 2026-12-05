// Pure helpers for the OutreachOS screens: no React, no network, no clock (callers pass `now`).
// Everything shown on screen comes from the API; these only format and explain it.

export const STATE_META = {
  detected: { label: "Détecté", chip: "chip-ink", glyph: "●", hint: "L'observation a été faite et correspond au signal." },
  not_detected: { label: "Non détecté", chip: "chip-success", glyph: "○", hint: "L'observation a été faite et dit le contraire." },
  unknown: { label: "Inconnu", chip: "chip", glyph: "?", hint: "Impossible à observer. Cela ne compte jamais pour ni contre un prospect." },
};

export const REVIEW_META = {
  pending: { label: "À relire", chip: "chip-warn" },
  approved: { label: "Approuvé", chip: "chip-success" },
  rejected: { label: "Rejeté", chip: "chip-danger" },
};

export const MESSAGE_STATUS_CHIP = { sending: "chip-warn", sent: "chip-ink", failed: "chip-danger", bounced: "chip-danger", replied: "chip-success" };
// Why a message was refused, in words a business owner can act on, from the error the server stored (the provider's own
// reason is kept, masked, after « says: »). null when the message did not fail.
const FAILURE_RULES = [
  [/domain is not verified|domain.*not verified|verify (?:a|your) domain/i, "Le domaine de l'expéditeur n'est pas vérifié chez le fournisseur d'envoi : ajoutez-le (Resend › Domains) et publiez ses enregistrements DNS (SPF, DKIM). Tant que ce n'est pas fait, chaque message est refusé."],
  [/only send testing emails/i, "Le compte du fournisseur est en mode test : il n'envoie qu'à votre propre adresse tant qu'un domaine n'est pas vérifié."],
  [/^authentication failed/i, "Le fournisseur d'envoi a refusé la clé ou l'expéditeur : vérifiez la clé d'API sur le serveur et le domaine de l'expéditeur."],
  [/limit is reached|HTTP 429|quota/i, "La limite d'envoi du fournisseur est atteinte : réessayez plus tard."],
  [/could not be reached|connect failed|OSError/i, "Le fournisseur d'envoi n'a pas pu être joint : rien n'est parti."],
  [/recipient|one recipient|invalid recipient/i, "L'adresse du destinataire est refusée."],
  [/sandbox allowlist/i, "Le bac à sable est actif : cette adresse n'est pas dans la liste autorisée."],
];
export function failureText(error) {
  if (!error) return null;
  const hit = FAILURE_RULES.find(([re]) => re.test(error));
  return hit ? hit[1] : "Le fournisseur d'envoi a refusé le message (détail technique ci-dessous).";
}

// The ledger's status in words. "sent" is accepted by the provider, never "delivered"; "sending" has an unknown outcome.
export const MESSAGE_STATUS_LABEL = { sending: "en cours · issue inconnue", sent: "accepté", failed: "échec", bounced: "rebond", replied: "réponse" };

export function scoreBand(score) {
  if (score === null || score === undefined) return "none";
  if (score >= 60) return "high";
  if (score >= 30) return "medium";
  return "low";
}

// Sum of points vs the 0-100 clamp, so a reviewer can see why 120 raw points shows as 100.
export function explainTotal(breakdown) {
  const lines = breakdown || [];
  const raw = lines.reduce((sum, l) => sum + (l.points || 0), 0);
  const capped = Math.max(0, Math.min(100, raw));
  const weighted = lines.filter((l) => l.weight !== 0);
  const observed = weighted.filter((l) => l.state !== "unknown");
  return { raw, capped, clamped: raw !== capped, weighted: weighted.length, observed: observed.length };
}

export function coverageLabel(coverage) {
  if (coverage === null || coverage === undefined) return "—";
  return `${Math.round(coverage * 100)}%`;
}

export function domainOf(url) {
  if (!url) return null;
  try {
    return new URL(url.includes("//") ? url : `//${url}`, "http://x").hostname.replace(/^www\./, "") || null;
  } catch (e) {
    return null;
  }
}

export function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

export function formatRetry(retryAt, now = new Date()) {
  if (!retryAt) return null;
  const at = new Date(retryAt);
  if (Number.isNaN(at.getTime())) return null;
  const minutes = Math.max(0, Math.ceil((at.getTime() - now.getTime()) / 60000));
  const when = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (minutes < 1) return `now (${when})`;
  if (minutes < 120) return `in ${minutes} min (${when})`;
  return `in ${Math.round(minutes / 60)} h (${when})`;
}

// What a refused dispatch means, in words the operator can act on. Codes come from services/outreach_os/dispatch.py.
const BLOCK_TEXT = {
  kill_switch: "Sending is halted by the kill switch (SEND_KILL_SWITCH). Someone with deploy access must clear it.",
  paused: "Sending is paused for this organisation. Resume it on the Sending page.",
  limit_daily: "The daily limit is reached.",
  limit_hourly: "The hourly limit is reached.",
  limit_delay: "The minimum delay between two messages has not elapsed yet.",
  draft_not_approved: "A human must approve the draft first.",
  prospect_not_approved: "The prospect is no longer approved.",
  suppressed: "This prospect is on the suppression list (opted out, bounced or erased).",
  opted_out: "This prospect opted out of e-mail.",
  no_email: "This prospect has no e-mail address.",
  sender_not_configured: "The sender identity is not configured on the server (OUTREACH_SENDER_*).",
  not_compliant: "The draft is missing a mandatory element (sender, data origin or unsubscribe link).",
  live_not_available: "Real sending is not available: live sending is off, or the SMTP settings are incomplete. Nothing was sent.",
  sandbox_recipient: "Sandbox is on: this recipient is not on the allowlist (OUTREACH_LIVE_ALLOWLIST for e-mail, OUTREACH_LIVE_PHONES for WhatsApp). Nothing was sent.",
  provider_not_configured: "No provider is configured for this channel, so nothing was sent. Set it up in Settings > Integrations.",
  invalid_number: "The number cannot be read: use the international format, e.g. +33612345678.",
  ai_not_configured: "The AI composer is off (no key or package). Write the message yourself, or set it up in Settings > Integrations.",
  demo_disabled: "The demo directory is off: find real businesses on the map or import a list.",
  not_simulated: "Only dry-run messages can be simulated.",
  already_bounced: "This message already bounced.",
  not_delivered: "This message was never sent.",
};

// The channel that carried a test e-mail, from the server's answer (adapter: resend, brevo or smtp).
export const CHANNEL_NAMES = { resend: "Resend", brevo: "Brevo", smtp: "le serveur SMTP", dry_run_email: "la simulation" };
const channelName = (adapter) => CHANNEL_NAMES[adapter] || "le fournisseur d'envoi";

// What a test e-mail result means. "sent" says the provider accepted it, never that it was delivered.
export function describeTestSend(result) {
  const by = channelName(result.adapter);
  if (result.status === "sent") {
    return {
      tone: "ok",
      text: `Accepté par ${by} pour ${result.to} (accepté ne veut pas dire livré). Vérifiez la boîte de réception et les indésirables, puis ouvrez le message d'origine : SPF, DKIM et DMARC doivent indiquer « pass ».`,
    };
  }
  if (result.status === "unknown") {
    return { tone: "warn", text: `Issue inconnue (${result.error}). Vérifiez les messages envoyés avant de réessayer : rien n'est renvoyé automatiquement.` };
  }
  return { tone: "danger", text: `Non envoyé : ${result.error || `${by} a refusé le message`}` };
}

// What a WhatsApp test result means. "sent" says Twilio accepted it; delivery to the phone is confirmed there.
export function describeWhatsappTest(result) {
  if (result.status === "sent") {
    return {
      tone: "ok",
      text: `Accepté par Twilio pour ${result.to}. Il devrait arriver sur ce téléphone en quelques secondes ; avec le bac à sable Twilio, le numéro doit d'abord l'avoir rejoint.`,
    };
  }
  return { tone: "danger", text: `Non envoyé : ${result.error || "Twilio a refusé le message"}` };
}

// What a mailbox read did, in the numbers the API returned. Zero everywhere is said plainly, never dressed up.
export function describeInboxSync(r) {
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const parts = [];
  if (r.replies) parts.push(plural(r.replies, "réponse", "réponses"));
  if (r.opt_outs) parts.push(plural(r.opt_outs, "désinscription appliquée", "désinscriptions appliquées"));
  if (r.bounces) parts.push(plural(r.bounces, "rebond définitif (adresse supprimée)", "rebonds définitifs (adresses supprimées)"));
  if (r.unmatched) parts.push(plural(r.unmatched, "message sans lien avec nos envois", "messages sans lien avec nos envois"));
  if (r.duplicates) parts.push(plural(r.duplicates, "déjà enregistré", "déjà enregistrés"));
  if (!r.fetched) return "Boîte lue : aucun nouveau message.";
  return `Boîte lue : ${plural(r.fetched, "nouveau message", "nouveaux messages")}. ${parts.length ? parts.join(", ") : "Rien à enregistrer."}`;
}

export function blockText(code) {
  return BLOCK_TEXT[code] || null;
}

// Turn an axios error into one readable sentence. Handles string details, {code, message, retry_at} objects,
// FastAPI validation arrays and network failures.
export function describeApiError(err, now = new Date()) {
  const response = err && err.response;
  if (!response) return "Cannot reach the server. Check your connection and try again.";
  const detail = response.data && response.data.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail.map((d) => (d && d.msg ? `${(d.loc || []).slice(1).join(".") || "input"}: ${d.msg}` : String(d))).join("; ");
  }
  if (detail && typeof detail === "object") {
    const base = blockText(detail.code) || detail.message || `Request refused (${detail.code || response.status})`;
    const retry = formatRetry(detail.retry_at, now);
    return retry ? `${base} You can try again ${retry}.` : base;
  }
  return `Request failed (${response.status}).`;
}

const AUDIT_LABEL = {
  "prospect.created": "Découvert",
  "prospect.approved": "Approuvé à la relecture",
  "prospect.rejected": "Rejeté à la relecture",
  "prospect.opted_out": "Désinscrit (lien de désinscription)",
  "prospect.erased": "Effacé",
  "draft.created": "Brouillon préparé",
  "draft.approved": "Brouillon approuvé",
  "draft.rejected": "Brouillon rejeté",
  "message.failed": "Échec de l'envoi",
  "message.bounced": "Rebond enregistré",
  "message.replied": "Réponse enregistrée",
  "send.blocked_review": "Envoi refusé : statut de relecture",
  "send.blocked_consent": "Envoi refusé : pas de consentement",
};
// A dispatch is a test or a real send: the server says which (`dry_run`); when it did not, nothing is assumed.
const dispatchedLabel = (dryRun) =>
  dryRun === true ? "Envoi d'essai (aucun message réel)" : dryRun === false ? "Message envoyé (accepté par le fournisseur)" : "Message envoyé";
const MESSAGE_EVENT_LABEL = {
  failed: "Échec du message",
  bounced: "Rebond définitif",
  replied: "Réponse reçue",
  opted_out: "Désinscription par réponse",
};
const messageEventLabel = (type, dryRun) => {
  if (type === "sent") {
    return dryRun === true ? "Essai accepté par l'adaptateur (aucun envoi réel)" : dryRun === false ? "Accepté par le fournisseur (pas une preuve de réception)" : "Accepté";
  }
  return MESSAGE_EVENT_LABEL[type] || type;
};
// Who recorded a message event: the provider for a real send, the test adapter for a dry run (its replies and bounces are
// simulated), and no guess when the server did not say.
const messageActor = (dryRun) => (dryRun === true ? "essai (simulé)" : dryRun === false ? "fournisseur d'envoi" : "envoi");

export function auditLabel(action, detail) {
  if (action === "dispatch.blocked") return `Envoi refusé${detail && detail.code ? ` : ${detail.code}` : ""}`;
  if (action === "message.dispatched") return dispatchedLabel(detail ? detail.dry_run : undefined);
  return AUDIT_LABEL[action] || action;
}

const ACTOR_TYPE = { system: "système", user: "utilisateur" };

// Merge the prospect's audit trail and its messages' events into one list, newest first.
export function mergeTimeline(auditEvents, messages, currentUserId) {
  const items = [];
  (auditEvents || []).forEach((e) =>
    items.push({
      key: `a-${e.id}`,
      at: e.created_at,
      label: auditLabel(e.action, e.detail),
      actor: e.actor_user_id ? (e.actor_user_id === currentUserId ? "vous" : "un autre utilisateur") : ACTOR_TYPE[e.actor_type] || e.actor_type,
      detail: e.detail || {},
      kind: "audit",
    })
  );
  (messages || []).forEach((m) =>
    (m.events || []).forEach((e) =>
      items.push({
        key: `m-${e.id}`,
        at: e.created_at,
        label: messageEventLabel(e.event_type, m.dry_run),
        actor: messageActor(m.dry_run),
        detail: e.detail || {},
        kind: "message",
      })
    )
  );
  return items.sort((a, b) => new Date(b.at) - new Date(a.at));
}

// Short "key: value" summary of an audit/event detail object, for display only.
export function detailSummary(detail) {
  return Object.entries(detail || {})
    .filter(([, v]) => v !== null && v !== undefined && v !== "" && typeof v !== "object")
    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${String(v)}`)
    .join(" · ");
}

export const LIMIT_RANGES = {
  max_per_day: { min: 0, max: 100000, label: "Messages par jour" },
  max_per_hour: { min: 0, max: 100000, label: "Messages par heure" },
  min_delay_seconds: { min: 0, max: 86400, label: "Délai minimal entre deux messages (secondes)" },
};

// Returns an error message per invalid field (empty object = valid). Mirrors the API ranges.
export function validateLimits(values) {
  const errors = {};
  Object.entries(LIMIT_RANGES).forEach(([key, { min, max, label }]) => {
    const raw = values[key];
    const n = Number(raw);
    if (raw === "" || raw === null || raw === undefined || !Number.isInteger(n)) errors[key] = `${label} : saisissez un nombre entier`;
    else if (n < min || n > max) errors[key] = `${label} : entre ${min} et ${max}`;
  });
  return errors;
}

// Only the fields that changed, as numbers, so the PUT does not rewrite untouched limits.
export function limitsPatch(original, values) {
  const patch = {};
  Object.keys(LIMIT_RANGES).forEach((key) => {
    if (Number(values[key]) !== Number(original[key])) patch[key] = Number(values[key]);
  });
  return patch;
}

// What is missing to qualify a prospect, in plain words (the codes are the server's: eligibility.MISSING_FIELDS).
export const GAP_LABEL = {
  name_missing: "nom",
  email_missing: "e-mail",
  email_invalid: "e-mail valide",
  phone_missing: "téléphone",
  phone_invalid: "téléphone lisible",
  address_missing: "adresse",
  coordinates_missing: "position sur la carte",
  source_missing: "source",
  source_stale: "source récente",
  fit_missing: "score d'adéquation",
  fit_stale: "score d'adéquation récent",
  fit_low: "meilleure adéquation",
};

// "Manque : e-mail, adresse" — an unknown code is shown as it is, never hidden.
export function gapLine(missing) {
  if (!missing || missing.length === 0) return "Rien ne manque";
  return `Manque : ${missing.map((code) => GAP_LABEL[code] || code).join(", ")}`;
}

// The state of one automatic draft, in the words a person reads. A draft is a proposal: it is never sent by this flow.
// The four AI prospecting programs (the offer kinds of the server), in the order a person reads them.
export const PROGRAMS = [
  { kind: "seo_geo", label: "SEO", hint: "Visibilité sur Google, les cartes et les assistants IA" },
  { kind: "refonte_maintenance", label: "Refonte de site", hint: "Moderniser ou maintenir le site existant" },
  { kind: "creation", label: "Création de site", hint: "Un site pour qui n'en a pas" },
  { kind: "application", label: "Application web / mobile", hint: "Une application, un SaaS ou une app sur mesure" },
];
export const programLabel = (kind) => (PROGRAMS.find((p) => p.kind === kind) || {}).label || null;

export const DRAFT_JOB_META = {
  queued: { label: "Brouillon en file", chip: "chip-ink" },
  generating: { label: "Brouillon en rédaction", chip: "chip-warn" },
  ready: { label: "Brouillon prêt à relire", chip: "chip-success" },
  failed: { label: "Brouillon en échec", chip: "chip-danger" },
  unavailable: { label: "Brouillon en attente de l'IA", chip: "chip-warn" },
  offer_required: { label: "Offre à décrire", chip: "chip-warn" },
};

export const SITE_STATE_LABEL = {
  site_found: "Site web trouvé",
  site_unreachable: "Site web trouvé, injoignable au dernier contrôle",
  none_identified: "Aucun site officiel repéré dans la fiche",
  unknown: "Site web non vérifié",
};

// "3 ready · 2 being written · 1 waiting for the AI": exactly the counts the server returned; zero states are left out.
export function draftSummaryLine(summary) {
  if (!summary) return "";
  const parts = [
    ["ready", "prêt", "prêts"],
    ["generating", "en rédaction"],
    ["queued", "en file"],
    ["unavailable", "en attente de l'IA"],
    ["failed", "en échec"],
    ["offer_required", "sans offre définie"],
  ]
    .filter(([key]) => (summary.counts[key] || 0) > 0)
    .map(([key, one, many]) => `${summary.counts[key]} ${summary.counts[key] > 1 && many ? many : one}`);
  return parts.length ? parts.join(" · ") : "Aucun brouillon préparé pour l'instant";
}
