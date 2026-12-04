// What a prospect's marker shows when it is clicked: the server's facts about this lead, in French, and the ways into the CRM.
// Pure: no React, no network. Nothing is inferred: a missing stage, score or contact stays missing, never a default.
import { nextStep, stageMeta } from "@/lib/crmFormat";

export const REVIEW_LABEL = { pending: "À relire", approved: "Approuvé", rejected: "Rejeté" };

const webLink = (url) => (url && /^https?:\/\//i.test(url) ? url : null);

// The suggested next step: a recommendation from the review state and the CRM stage, never a fact about the business.
export function nextAction(p) {
  if (p.review_status === "pending") return "Relire ce prospect avant tout contact";
  if (p.review_status === "rejected") return null;
  return p.stage ? nextStep(p) : null;
}

export function previewOf(p) {
  const hot = p.priority === "hot";
  const website = webLink(p.website);
  return {
    id: p.id,
    title: p.name,
    where: [p.address, p.city].filter(Boolean).join(" · ") || "Adresse non renseignée",
    hot,
    priority: p.priority_label || (hot ? "Hot — intention observée" : "Qualifié prioritaire"),
    why: hot && p.intent_evidence ? p.intent_evidence : null,
    stage: p.stage ? stageMeta(p.stage) : null, // null when the server sent none: never « Nouveau » by default
    review: REVIEW_LABEL[p.review_status] || p.review_status || "Statut inconnu",
    heat: p.heat && typeof p.heat.value === "number" ? `Chaleur ${p.heat.value}` : "Non noté",
    fit: typeof p.fit_score === "number" ? `Adéquation ${p.fit_score}/100` : "Adéquation non notée",
    phone: p.phone || null,
    email: p.email || null,
    website,
    websiteText: website ? website.replace(/^https?:\/\//i, "").replace(/\/$/, "") : null,
    next: nextAction(p),
    canMove: p.review_status === "approved", // only a lead approved in review moves through the pipeline from the map
    crm: `/app/leads?lead=${encodeURIComponent(p.id)}`,
    sheet: `/app/prospects/${encodeURIComponent(p.id)}`,
  };
}
