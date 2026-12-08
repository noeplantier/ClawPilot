import { failureText } from "@/lib/outreachFormat";

// The business view of the health report: one line per service a person relies on, in plain French, from what the server
// measured. Five words only: OK, À surveiller, Erreur, Non configuré, and Configuré, non testé (configured is never
// presented as working). The technical rows below (checks) stay for the details.
export const STATUS = {
  HEALTHY: { label: "OK", tone: "chip-success" },
  WARNING: { label: "À surveiller", tone: "chip-warn" },
  ERROR: { label: "Erreur", tone: "chip-danger" },
  NOT_CONFIGURED: { label: "Non configuré", tone: "chip-ink" },
  UNCHECKED: { label: "Configuré, non testé", tone: "chip-ink" },
};
const CHANNEL = { resend: "Resend", brevo: "Brevo", smtp: "SMTP" };
const when = (iso) => (iso ? new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : null);
const failedIn = (counts) => Object.entries(counts || {}).filter(([k]) => k === "failed").reduce((n, [, c]) => n + c, 0);
const totalIn = (counts) => Object.values(counts || {}).reduce((n, c) => n + c, 0);

export function overview(report) {
  if (!report) return [];
  const db = report.database || {};
  const mig = report.migrations || {};
  const rows = [];
  rows.push(
    !db.ok
      ? { key: "db", label: "Base de données", status: "ERROR", text: "La base ne répond pas : plus rien ne peut être lu ni enregistré." }
      : db.latency_ms > 150
        ? { key: "db", label: "Base de données", status: "WARNING", text: `Répond, mais lentement : ${db.latency_ms} ms par requête (chaque page en fait plusieurs). La base est sans doute loin du serveur.` }
        : { key: "db", label: "Base de données", status: "HEALTHY", text: `Répond en ${db.latency_ms} ms.` },
  );
  if (!mig.ok) rows.push({ key: "migrations", label: "Mise à jour de la base", status: "ERROR", text: "La base n'est pas à jour avec le code : redéployez." });
  rows.push({ key: "auth", label: "Connexion", status: "HEALTHY", text: "Vous êtes connecté : l'authentification répond." });

  const ai = report.integrations?.groq;
  rows.push(ai?.status === "configured"
    ? { key: "ai", label: "Intelligence artificielle", status: "UNCHECKED", text: "Clé posée. Pour la tester sans rien générer : Pilotage › Intégrations." }
    : { key: "ai", label: "Intelligence artificielle", status: "NOT_CONFIGURED", text: "Aucune clé d'IA : pas de brouillon IA." });

  const email = report.integrations?.email;
  const last = email?.last_real_send;
  const channel = CHANNEL[email?.channel] || email?.channel;
  if (!email || email.status !== "configured") {
    rows.push({ key: "email", label: "Envoi d'e-mails", status: "NOT_CONFIGURED", text: "Aucun canal d'envoi (Resend, Brevo ou SMTP) : rien ne peut partir pour de vrai." });
  } else if (last && (last.status === "failed" || last.status === "bounced")) {
    rows.push({ key: "email", label: "Envoi d'e-mails", status: "ERROR", text: `${channel} : le dernier envoi réel a échoué (${when(last.at)}). ${failureText(last.error) || ""}`.trim() });
  } else if (last) {
    rows.push({ key: "email", label: "Envoi d'e-mails", status: "HEALTHY", text: `${channel} : dernier envoi réel accepté le ${when(last.at)} (accepté ne veut pas dire livré).` });
  } else {
    rows.push({ key: "email", label: "Envoi d'e-mails", status: "UNCHECKED", text: `${channel} configuré, aucun envoi réel encore : faites un envoi de test (Outreach › Canaux).` });
  }

  const runs = totalIn(report.jobs_24h) + totalIn(report.map_jobs_24h);
  const failed = failedIn(report.jobs_24h) + failedIn(report.map_jobs_24h);
  rows.push(failed
    ? { key: "agents", label: "Agents", status: "WARNING", text: `${failed} exécution${failed > 1 ? "s" : ""} en échec sur 24 h (sur ${runs}) : voir Pilotage › Automatisations › Agents.` }
    : runs
      ? { key: "agents", label: "Agents", status: "HEALTHY", text: `${runs} exécution${runs > 1 ? "s" : ""} sur 24 h, aucune en échec.` }
      : { key: "agents", label: "Agents", status: "UNCHECKED", text: "Aucune exécution sur 24 h." });

  const worker = report.workers?.ok === true;
  const beat = report.beat?.ok === true;
  rows.push(worker && beat
    ? { key: "queue", label: "Tâches automatiques", status: "HEALTHY", text: `Le planificateur et le worker répondent (${report.automation_queue?.pending ?? "—"} en attente).` }
    : { key: "queue", label: "Tâches automatiques", status: "WARNING", text: `${worker ? "" : "Aucun worker ne répond. "}${beat ? "" : "Le planificateur ne bat pas. "}Les envois planifiés et les recherches automatiques attendent.`.trim() });

  const cooling = report.overpass?.cooling_down || [];
  rows.push(cooling.length
    ? { key: "map", label: "Carte (OpenStreetMap)", status: "WARNING", text: `${cooling.length} serveur${cooling.length > 1 ? "s" : ""} en échec récent, essayé${cooling.length > 1 ? "s" : ""} en dernier.` }
    : { key: "map", label: "Carte (OpenStreetMap)", status: "UNCHECKED", text: "Aucun échec récent. Vérification possible dans les détails techniques." });

  const done = (report.recent_jobs || []).find((j) => j.status === "succeeded" && j.finished_at);
  rows.push({ key: "last", label: "Dernière exécution réussie", status: done ? "HEALTHY" : "UNCHECKED", text: done ? `${done.job_type}, le ${when(done.finished_at)}.` : "Aucune encore enregistrée." });
  return rows;
}

// ERROR if any line is in error, WARNING if any needs attention, else HEALTHY. Unconfigured or untested lines do not
// make it healthy or unhealthy: they are said on their own line.
export function overallOf(rows) {
  if (rows.some((r) => r.status === "ERROR")) return "ERROR";
  if (rows.some((r) => r.status === "WARNING")) return "WARNING";
  return "HEALTHY";
}

export const OVERALL_TEXT = {
  HEALTHY: "Tout ce qui est configuré répond.",
  WARNING: "Ça fonctionne, mais un point demande votre attention.",
  ERROR: "Un service essentiel est en erreur : voir la ligne en rouge.",
};

// Pure reading of the health report: what is OK, what is not, and what to do. No invented status.
export function checks(report) {
  if (!report) return [];
  const db = report.database;
  const mig = report.migrations;
  const where = { supabase_session_pooler: "Supabase (session pooler)", supabase_transaction_pooler: "Supabase (transaction pooler)", supabase_direct: "Supabase (direct)", render_postgres: "Render PostgreSQL", local: "PostgreSQL local" }[db.kind] || "PostgreSQL";
  const rows = [
    { key: "database", ok: db.ok, label: "Supabase / PostgreSQL", detail: db.ok ? `${where}, réponse en ${db.latency_ms} ms` : `${where} : injoignable` },
    { key: "migrations", ok: mig.ok, label: "Migrations", detail: mig.ok ? `à jour (${mig.current})` : `base à ${mig.current || "inconnue"}, le code attend ${mig.head || "inconnue"}` },
    { key: "cache", ok: report.cache.ok, label: "Cache des sources", detail: report.cache.ok ? `${report.cache.live_entries} entrée${report.cache.live_entries > 1 ? "s" : ""} valide${report.cache.live_entries > 1 ? "s" : ""}` : "illisible" },
    { key: "public-page-cache", ok: report.public_page_cache?.ok === true, label: "Cache d'enrichissement", detail: report.public_page_cache?.ok ? `${report.public_page_cache.live_entries} page(s) en cache non expirée(s)` : "cache indisponible" },
    { key: "workers", ok: report.workers?.ok === true && report.workers?.automation_queue === true, label: "Worker Celery", detail: report.workers?.ok ? `${report.workers.active_count} actif(s) ; file automation ${report.workers.automation_queue ? "consommée" : "non confirmée"}` : "Aucun worker n'a répondu au ping du broker" },
    { key: "beat", ok: report.beat?.ok === true, label: "Celery Beat", detail: report.beat?.last_tick_at ? `dernier battement planifié il y a ${report.beat.age_seconds} s` : "Aucun battement récent de Beat vers le worker" },
    { key: "automation-queue", ok: report.automation_queue?.broker_ok === true, label: "File automation", detail: report.automation_queue?.pending == null ? "broker indisponible" : `${report.automation_queue.pending} tâche(s) en attente` },
  ];
  for (const id of ["smtp", "imap", "groq"]) {
    const item = report.integrations?.[id];
    rows.push({
      key: id,
      ok: item?.status === "configured",
      label: id.toUpperCase(),
      detail: item?.status === "configured" ? "Configuration présente ; connexion non testée ici" : "Non configuré",
    });
  }
  if (db.kind === "supabase_direct") rows[0] = { ...rows[0], ok: false, detail: `${where} : IPv6 seulement sur l'offre gratuite ; utilisez l'adresse du session pooler, sauf si cet hébergeur a l'IPv6` };
  if (db.kind === "supabase_transaction_pooler") rows[0] = { ...rows[0], ok: false, detail: `${where} : les requêtes préparées ne sont pas prises en charge ; utilisez le session pooler (port 5432)` };
  return rows;
}

// The job statuses of the server, in the words a person reads; an unknown status is shown as it is.
export const JOB_WORD = { queued: "en file", running: "en cours", succeeded: "réussie(s)", failed: "en échec", partial: "partielle(s)", cancelled: "annulée(s)" };

export function jobsLine(counts) {
  const entries = Object.entries(counts || {});
  if (entries.length === 0) return "Aucune recherche sur la carte ces dernières 24 heures.";
  const total = entries.reduce((a, [, n]) => a + n, 0);
  return `${total} recherche${total > 1 ? "s" : ""} sur 24 h : ` + entries.map(([k, n]) => `${n} ${JOB_WORD[k] || k}`).join(", ") + ".";
}

export function jobRunsLine(counts) {
  const entries = Object.entries(counts || {});
  if (!entries.length) return "Aucune exécution enregistrée ces dernières 24 heures.";
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  return `${total} exécution(s) enregistrée(s) sur 24 h : ` + entries.map(([status, count]) => `${count} ${JOB_WORD[status] || status}`).join(", ") + ".";
}

export function probeLine(server) {
  if (server.ok) return `${server.host} : joignable (HTTP ${server.status}, ${server.ms} ms)`;
  if (server.status) return `${server.host} : a répondu HTTP ${server.status} (${server.ms} ms)`;
  return `${server.host} : ${server.error || "pas de réponse"} (${server.ms} ms)`;
}

// Servers that failed recently are tried last for a few minutes: say so instead of hiding it.
export const coolingLine = (hosts) =>
  hosts && hosts.length > 0 ? `En échec récemment, essayés en dernier : ${hosts.join(", ")}.` : "";
