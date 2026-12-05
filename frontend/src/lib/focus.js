// "What to do next" as the API reports it: counted facts about the organisation's own leads. Pure helpers, no I/O.
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// "4 prospects qualifiés avec e-mail, téléphone et adresse, 3 avec un site web": exactly the counts the server returned.
export function zoneLine(z) {
  const base = `${plural(z.ready, "prospect qualifié", "prospects qualifiés")} avec e-mail, téléphone et adresse`;
  return z.site > 0 ? `${base}, ${z.site} avec un site web` : base;
}

export const mapLink = (z) => `/app/map?city=${encodeURIComponent(z.city)}`;

// A prospect opens its review page; a CRM lead opens the CRM. The status says what a person still has to do.
export const leadLink = (l) => (l.kind === "prospect" ? `/app/prospects/${l.id}` : "/app/leads");

export function leadLine(l) {
  const place = [l.company && l.company !== l.name ? l.company : null, l.city].filter(Boolean).join(" · ");
  const status = l.review_status === "pending" ? "à relire" : l.review_status === "approved" ? "approuvé" : null;
  return [place, status].filter(Boolean).join(" · ");
}

export const EMPTY_FOCUS =
  "Rien à suggérer pour l'instant : zones et contacts apparaissent dès qu'un prospect a un e-mail, un téléphone et une adresse sur une source récente. Complétez les incomplets pour y arriver.";
