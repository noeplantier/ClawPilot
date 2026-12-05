// Signal evidence recorded before the server wrote it in French (before 2026-12) is stored in English. The rows are kept as
// they were observed (nothing is rewritten in the database); this only shows the same fact in French. A text that matches
// no known wording is shown unchanged, never guessed. Pure: no React, no network.

const FIELD = { phone: "téléphone", address: "adresse", "opening hours": "horaires", "website or e-mail": "site web ou e-mail", email: "e-mail" };
const KIND = { hiring: "recrutement", "own site being built": "site en construction" };
const STATE = { detected: "détecté", not_detected: "non détecté", unknown: "inconnu" };

const fields = (list) => list.split(", ").map((f) => FIELD[f] || f).join(", ");
const markers = (list) => list.replace(/legacy markup \(([^)]*)\)/g, "balisage ancien ($1)");

// [pattern, replacement]: the first match wins. Each pattern is anchored on the whole text.
const RULES = [
  [/^Website listed in (.+?): (.+)$/, (m) => `Site web indiqué dans ${m[1]} : ${m[2]}`],
  [/^Only a third-party page is listed \((.+)\); no own website$/, (m) => `Seule une page tierce est indiquée (${m[1]}) ; pas de site web propre`],
  [/^No website in (.+?); an empty cell in a supplied list is not evidence that none exists$/,
    (m) => `Pas de site web dans ${m[1]} ; une cellule vide dans une liste fournie ne prouve pas qu'il n'en existe pas`],
  [/^No website listed in (.+)$/, (m) => `Aucun site web indiqué dans ${m[1]}`],
  [/^Not applicable: no own website listed$/, () => "Sans objet : aucun site web propre indiqué"],
  [/^Website was not checked$/, () => "Le site web n'a pas été vérifié"],
  [/^Homepage request failed: (.+)$/, (m) => `La page d'accueil n'a pas répondu : ${m[1]}`],
  [/^Homepage answered HTTP (\d+)$/, (m) => `La page d'accueil a répondu HTTP ${m[1]}`],
  [/^Homepage HTML not available$/, () => "HTML de la page d'accueil indisponible"],
  [/^Booking marker "(.+)" found$/, (m) => `Marqueur de réservation « ${m[1]} » trouvé`],
  [/^No booking link or keyword found on the homepage \(other pages were not checked\)$/,
    () => "Aucun lien ni mot-clé de réservation sur la page d'accueil (les autres pages n'ont pas été vérifiées)"],
  [/^Analyzer could not give a verdict$/, () => "L'analyse n'a pas pu conclure"],
  [/^Mobile viewport declared \(heuristic\)$/, () => "Affichage mobile déclaré (heuristique)"],
  [/^No <meta viewport width=device-width> on the homepage \(heuristic, the page was not rendered\)$/,
    () => "Pas de <meta viewport width=device-width> sur la page d'accueil (heuristique, la page n'a pas été affichée)"],
  [/^Found on the homepage: (.+) \(heuristic from the HTML, other pages not checked\)$/,
    (m) => `Trouvé sur la page d'accueil : ${markers(m[1])} (heuristique sur le HTML, autres pages non vérifiées)`],
  [/^No outdated marker on the homepage \(heuristic, other pages not checked\)$/,
    () => "Aucun marqueur de technologie dépassée sur la page d'accueil (heuristique, autres pages non vérifiées)"],
  [/^The listed page is a profile on (.+)$/, (m) => `La page indiquée est un profil sur ${m[1]}`],
  [/^Homepage links to: (.+)$/, (m) => `La page d'accueil renvoie vers : ${m[1]}`],
  [/^No link to a social network on the homepage \(other pages not checked; a presence may exist without being linked\)$/,
    () => "Aucun lien vers un réseau social sur la page d'accueil (autres pages non vérifiées ; une présence peut exister sans y être liée)"],
  [/^(hiring|own site being built): the homepage (\S+) says "(.*)" \(stated by the business; other pages not checked\)$/s,
    (m) => `${KIND[m[1]]} : la page d'accueil ${m[2]} indique « ${m[3]} » (déclaré par l'entreprise ; autres pages non vérifiées)`],
  [/^No hiring or site-under-construction statement on the homepage \(other pages not checked\)$/,
    () => "Aucune annonce de recrutement ni de site en construction sur la page d'accueil (autres pages non vérifiées)"],
  [/^Public (phone and email|phone|email) published in (.+)$/, (m) => {
    const parts = m[1].split(" and ").map((p) => FIELD[p] || p);
    const text = parts.join(" et ");
    return `${text[0].toUpperCase()}${text.slice(1)} publié${parts.length > 1 ? "s" : ""} dans ${m[2]}`;
  }],
  [/^No phone or e-mail in (.+)$/, (m) => `Ni téléphone ni e-mail dans ${m[1]}`],
  [/^The source gives no last-updated date$/, () => "La source ne donne pas de date de mise à jour"],
  [/^Listing last updated (\S+) \((\d+) days ago, threshold (\d+)\)$/,
    (m) => `Fiche mise à jour le ${m[1]} (il y a ${m[2]} jours, seuil ${m[3]})`],
  [/^Listing updated (\S+) \((\d+) days ago\)$/, (m) => `Fiche mise à jour le ${m[1]} (il y a ${m[2]} jours)`],
  [/^Columns empty in (.+?): (.+) \(a supplied list may simply not carry them\)$/,
    (m) => `Colonnes vides dans ${m[1]} : ${fields(m[2])} (une liste fournie peut simplement ne pas les contenir)`],
  [/^Missing in (.+?): (.+) \(absent from this source only\)$/,
    (m) => `Absent de ${m[1]} : ${fields(m[2])} (absent de cette source seulement)`],
  [/^(\d+) of (\d+) key fields missing(?: \((.+)\))?$/,
    (m) => `${m[1]} champ(s) clé(s) manquant(s) sur ${m[2]}${m[3] ? ` (${fields(m[3])})` : ""}`],
  [/^Signal was not evaluated$/, () => "Signal non évalué"],
];

export function evidenceText(text) {
  if (typeof text !== "string" || !text) return text;
  const dismissed = /^Dismissed by a reviewer \((.*?)\)\. Observed: (\w+)\. (.*)$/s.exec(text);
  if (dismissed) {
    const reason = dismissed[1] === "no reason given" ? "sans motif" : dismissed[1];
    return `Écarté à la relecture (${reason}). Constaté : ${STATE[dismissed[2]] || dismissed[2]}. ${evidenceText(dismissed[3])}`;
  }
  for (const [re, to] of RULES) {
    const m = re.exec(text);
    if (m) return to(m);
  }
  return text;
}
