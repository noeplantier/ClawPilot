import { evidenceText } from "./evidenceText";

describe("evidence recorded in English is shown in French, unchanged in substance", () => {
  test.each([
    ["No website listed in annuaire", "Aucun site web indiqué dans annuaire"],
    ["Website listed in fixture_directory: https://alice.example", "Site web indiqué dans fixture_directory : https://alice.example"],
    ["Only a third-party page is listed (facebook.com); no own website", "Seule une page tierce est indiquée (facebook.com) ; pas de site web propre"],
    ["Not applicable: no own website listed", "Sans objet : aucun site web propre indiqué"],
    ["Homepage request failed: TimeoutError", "La page d'accueil n'a pas répondu : TimeoutError"],
    ["Homepage answered HTTP 200", "La page d'accueil a répondu HTTP 200"],
    ["Homepage HTML not available", "HTML de la page d'accueil indisponible"],
    ['Booking marker "reservation" found', "Marqueur de réservation « reservation » trouvé"],
    ["Found on the homepage: jQuery 1.12, legacy markup (font) (heuristic from the HTML, other pages not checked)",
      "Trouvé sur la page d'accueil : jQuery 1.12, balisage ancien (font) (heuristique sur le HTML, autres pages non vérifiées)"],
    ["Homepage links to: facebook.com, instagram.com", "La page d'accueil renvoie vers : facebook.com, instagram.com"],
    ['hiring: the homepage https://a.example/ says "…nous recrutons…" (stated by the business; other pages not checked)',
      "recrutement : la page d'accueil https://a.example/ indique « …nous recrutons… » (déclaré par l'entreprise ; autres pages non vérifiées)"],
    ["Public phone and email published in annuaire", "Téléphone et e-mail publiés dans annuaire"],
    ["Public phone published in annuaire", "Téléphone publié dans annuaire"],
    ["Listing last updated 2025-01-02 (400 days ago, threshold 365)", "Fiche mise à jour le 2025-01-02 (il y a 400 jours, seuil 365)"],
    ["Missing in annuaire: phone, opening hours (absent from this source only)", "Absent de annuaire : téléphone, horaires (absent de cette source seulement)"],
    ["2 of 4 key fields missing (address, website or e-mail)", "2 champ(s) clé(s) manquant(s) sur 4 (adresse, site web ou e-mail)"],
    ["0 of 4 key fields missing", "0 champ(s) clé(s) manquant(s) sur 4"],
    ["Signal was not evaluated", "Signal non évalué"],
  ])("%s", (english, french) => {
    expect(evidenceText(english)).toBe(french);
  });

  test("a reviewer's dismissal keeps its reason and the observed fact, both shown in French", () => {
    expect(evidenceText("Dismissed by a reviewer (no reason given). Observed: detected. No website listed in annuaire"))
      .toBe("Écarté à la relecture (sans motif). Constaté : détecté. Aucun site web indiqué dans annuaire");
    expect(evidenceText("Dismissed by a reviewer (site found). Observed: unknown. Homepage HTML not available"))
      .toBe("Écarté à la relecture (site found). Constaté : inconnu. HTML de la page d'accueil indisponible");
  });

  test("French text, unknown wording and empty values are returned as they are, never guessed", () => {
    expect(evidenceText("Aucun site web indiqué dans annuaire")).toBe("Aucun site web indiqué dans annuaire");
    expect(evidenceText("Something new from a source")).toBe("Something new from a source");
    expect(evidenceText("")).toBe("");
    expect(evidenceText(null)).toBeNull();
    expect(evidenceText(undefined)).toBeUndefined();
  });
});
