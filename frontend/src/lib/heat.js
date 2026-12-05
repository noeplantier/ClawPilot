// Lead heat as the API reports it: real information + score. Pure helpers, no invented figures.
export const TIER_LABEL = { hot: "Prioritaire", warm: "Tiède", cold: "Froid" };
export const FIELD_LABEL = {
  email: "e-mail", phone: "téléphone", website: "site web", city: "ville", company: "entreprise", vertical: "catégorie", country: "pays", title: "fonction",
};
export const TIERS = ["hot", "warm", "cold"];
export const TOP_FROM = 80; // the server's threshold (services/outreach_os/heat.py): the figure shown is `heat.top`, decided there

const names = (keys) => keys.map((k) => FIELD_LABEL[k] || k).join(", ");

// The tooltip / screen-reader sentence: what the figure is made of and what is missing.
export function heatTitle(heat) {
  if (!heat) return "Chaleur non disponible";
  const top = heat.top ? `Priorité TOP (chaleur ${TOP_FROM} ou plus) : à traiter d'abord. ` : "";
  const total = heat.known.length + heat.missing.length;
  const k = heat.known.length;
  const fields = `${k} champ${k === 1 ? " réel connu" : "s réels connus"} sur ${total}`;
  const basis = heat.scored ? `score ${heat.score} et ${fields}` : `non noté : classé sur ${k === 1 ? "son seul" : "ses seuls"} ${fields}`;
  const known = heat.known.length ? ` Connus : ${names(heat.known)}.` : "";
  const missing = heat.missing.length ? ` Manquants : ${names(heat.missing)}.` : "";
  return `${top}${TIER_LABEL[heat.tier]} · chaleur ${heat.value}/100 (${basis}). La priorité n'est pas une intention d'achat confirmée.${known}${missing}`;
}

// Lanes: every lead, the TOP ones (heat 80+), then one per tier.
export const LANES = ["all", "top", ...TIERS];
export const LANE_LABEL = { all: "Tous", top: "TOP", ...TIER_LABEL };

export function laneCounts(items) {
  const out = { top: 0, hot: 0, warm: 0, cold: 0, total: items.length };
  items.forEach((i) => {
    if (!i.heat) return;
    if (out[i.heat.tier] !== undefined) out[i.heat.tier] += 1;
    if (i.heat.top) out.top += 1;
  });
  return out;
}

export const inLane = (items, lane) => {
  if (lane === "all") return items;
  if (lane === "top") return items.filter((i) => i.heat && i.heat.top);
  return items.filter((i) => i.heat && i.heat.tier === lane);
};

// An empty lead has no e-mail, no phone and no website (the server says so in `heat.has_contact`): nothing to reach it with.
// Only an explicit `false` hides a lead; when the server did not say, the lead is shown rather than guessed away.
export const isEmpty = (item) => Boolean(item.heat) && item.heat.has_contact === false;
export const hasContact = (item) => !isEmpty(item);

// What a list shows: everything when `showEmpty`, otherwise only the leads that can be reached; `empty` is how many have none.
export function splitEmpty(items, showEmpty) {
  const empty = items.filter(isEmpty).length;
  return { shown: showEmpty ? items : items.filter(hasContact), empty };
}

export const EMPTY_RULE = "ni e-mail, ni téléphone, ni site web";
const s = (n) => (n === 1 ? "" : "s");
export const emptyNote = (n, showEmpty) =>
  n === 0 ? null : showEmpty ? `${n} lead${s(n)} vide${s(n)} affiché${s(n)} (${EMPTY_RULE}).` : `${n} lead${s(n)} vide${s(n)} masqué${s(n)} (${EMPTY_RULE}).`;
