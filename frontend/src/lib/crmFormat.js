// Pure formatting of the CRM pipeline. The stages are the server's (db/models/lead.py LEAD_STAGES), in their order.
// A suggested next step is a recommendation from the stage and the known contact details, never a fact about the person.

export const PIPELINE = [
  { key: "new", label: "Nouveau", tone: "chip-ink" },
  { key: "qualified", label: "Qualifié", tone: "chip-cold" },
  { key: "contacted", label: "Contacté", tone: "chip-ink" },
  { key: "replied", label: "A répondu", tone: "chip-success" },
  { key: "meeting", label: "Rendez-vous", tone: "chip-success" },
  { key: "proposal", label: "Proposition", tone: "chip-warn" },
  { key: "won", label: "Gagné", tone: "chip-success" },
  { key: "lost", label: "Perdu", tone: "chip-danger" },
];
export const STAGE_KEYS = PIPELINE.map((s) => s.key);
export const stageMeta = (key) => PIPELINE.find((s) => s.key === key) || { key, label: key, tone: "chip-ink" };

// { stage: [lead…] } for every stage, in order; a lead with an unknown stage is kept under its own key, never dropped.
export function groupByStage(leads) {
  const out = Object.fromEntries(STAGE_KEYS.map((k) => [k, []]));
  for (const l of leads || []) (out[l.stage] = out[l.stage] || []).push(l);
  return out;
}

// The list with one lead moved to `stage` (for the optimistic update; the server's answer replaces it).
export const moveLead = (leads, id, stage) => (leads || []).map((l) => (l.id === id ? { ...l, stage } : l));

export function nextStep(lead) {
  const reachable = Boolean(lead.email || lead.phone);
  switch (lead.stage) {
    case "new": return reachable ? "Qualifier ce prospect" : "Trouver un e-mail ou un téléphone";
    case "qualified": return lead.email ? "Préparer un brouillon IA" : "Trouver un e-mail";
    case "contacted": return "Attendre la réponse, puis relancer";
    case "replied": return "Proposer un rendez-vous";
    case "meeting": return "Envoyer une proposition";
    case "proposal": return "Relancer la proposition";
    default: return null;
  }
}

// The score to show: the server's fit score, or « non noté » (never a 0 for « not scored »).
export const scoreText = (lead) => (typeof lead.fit_score === "number" ? `${lead.fit_score}/100` : "non noté");
