// Pure formatting of the Analytics page (GET /analytics/performance). No React, no network, nothing computed that the
// server did not count: a rate the server could not compute (null) reads « pas encore de donnée », never 0 %.
import { stageMeta } from "@/lib/crmFormat";
import { failureText } from "@/lib/outreachFormat";

export const WINDOWS = [7, 30, 90];
export const NO_DATA = "pas encore de donnée";

export const rateText = (v) => (v === null || v === undefined ? NO_DATA : `${String(v).replace(".", ",")} %`);

const DAY = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
export const dayLabel = (iso) => DAY.format(new Date(`${iso}T00:00:00Z`));

// The headline tiles: what the provider accepted (not « delivered »), the answers, the refusals, the bounces and the
// messages whose outcome is unknown (never counted as sent).
export function kpis(sends) {
  const s = sends || {};
  return [
    { key: "accepted", label: "Envois acceptés", value: s.accepted ?? 0, hint: "acceptés par le fournisseur, pas une preuve de réception" },
    { key: "replied", label: "Réponses", value: s.replied ?? 0, hint: `taux de réponse : ${rateText(s.reply_rate)}` },
    { key: "failed", label: "Échecs", value: s.failed ?? 0, hint: `taux d'échec : ${rateText(s.failure_rate)}` },
    { key: "bounced", label: "Rebonds", value: s.bounced ?? 0, hint: `taux de rebond : ${rateText(s.bounce_rate)}` },
    { key: "unknown", label: "Issue inconnue", value: s.unknown ?? 0, hint: "jamais renvoyés automatiquement, jamais comptés comme envoyés" },
  ];
}

export const hasSends = (sends) => Boolean(sends && sends.attempted > 0);

// The chart rows: the server's days, labelled in French (the server's numbers untouched).
export const seriesRows = (series) => (series || []).map((d) => ({ ...d, date: dayLabel(d.date) }));

// The refusals in words: a known refusal is explained (and the same explanation counted once); an unknown one keeps the
// provider's own wording; a missing reason says so.
export function failureRows(reasons) {
  const generic = failureText("?");
  const out = new Map();
  for (const r of reasons || []) {
    const text = failureText(r.error);
    const known = text && text !== generic;
    const key = known ? text : `raw:${r.error || ""}`;
    const label = known ? text : r.error ? "Refus du fournisseur, raison non reconnue" : "Raison non fournie par le fournisseur";
    const row = out.get(key) || { key, label, raw: known ? null : r.error || null, count: 0 };
    row.count += r.count;
    out.set(key, row);
  }
  return [...out.values()].sort((a, b) => b.count - a.count);
}

// The pipeline as bars, in the server's order, with French stage names.
export const pipelineBars = (pipeline) =>
  ((pipeline && pipeline.stages) || []).map((s) => ({ name: stageMeta(s.stage).label, value: s.count, fill: "var(--brand-violet)" }));

export function pipelineLine(pipeline) {
  const p = pipeline || {};
  if (!p.total) return "Aucun lead dans le pipeline.";
  const win = p.win_rate === null || p.win_rate === undefined ? "taux de gain : aucun deal clos" : `taux de gain : ${rateText(p.win_rate)}`;
  return `${p.open} en cours · ${p.won} gagné${p.won > 1 ? "s" : ""} · ${p.lost} perdu${p.lost > 1 ? "s" : ""} · ${win}`;
}
