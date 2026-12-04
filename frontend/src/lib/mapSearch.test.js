import { areaTooLarge, importRows, summarize, summaryText, markerColor, panelPadding, reachablePlace, isHot, readyOnly, readySummary, zoneOf, zoneSummary, journeyLink, classifyProspect, mapSiteState, resultBreakdown, breakdownText } from "@/lib/mapSearch";

const A = { external_id: "node/1", name: "A", lat: 45.7, lon: 4.8, email: "a@a.fr", phone: "+33 1", website: "https://a.fr", source_url: "u" };
const B = { external_id: "node/2", name: "B", lat: 45.7, lon: 4.8, email: null, phone: "+33 2", website: null, source_url: "u" };
const C = { external_id: "node/3", name: "C", lat: 45.7, lon: 4.8, email: null, phone: null, website: null, source_url: "u" };

test("the area limits mirror the API", () => {
  expect(areaTooLarge({ south: 45.75, north: 45.77, west: 4.8, east: 4.85 })).toBe(false);
  expect(areaTooLarge({ south: 45.0, north: 45.5, west: 4.8, east: 4.85 })).toBe(true);
  expect(areaTooLarge({ south: 45.75, north: 45.77, west: 4.0, east: 4.5 })).toBe(true);
});

test("counts are exact and a missing value is not invented", () => {
  expect(summarize([A, B, C])).toEqual({ total: 3, email: 1, phone: 2, website: 1 });
  expect(summaryText([A, B, C], false)).toBe("3 lieux : 1 avec un e-mail publié, 2 avec un téléphone, 1 avec un site web.");
  expect(summaryText([], false)).toBe("Aucun lieu nommé avec des données publiées dans cette zone.");
  expect(summaryText([A], true)).toContain("zoomez pour voir le reste");
});

test("import rows carry only what was published, and the position", () => {
  const [row] = importRows([B]);
  expect(row).toMatchObject({ name: "B", phone: "+33 2", email: null, lat: 45.7, lon: 4.8, external_id: "node/2" });
  expect(Object.keys(row)).not.toContain("score");
});

test("marker colours tell what is reachable", () => {
  expect(markerColor(A)).toBe("#15803D");
  expect(markerColor(B)).toBe("#B45309");
  expect(markerColor(C)).toBe("#6B6B66");
});

test("only the prospects the server qualified are drawn, and the summary counts them exactly, hot apart", () => {
  const mine = [
    { id: "1", map_ready: true, has_website: true, priority: "hot" },
    { id: "2", map_ready: true, has_website: false, priority: "qualified" },
    { id: "3", map_ready: false, has_website: true }, // an e-mail, a phone, an address or a position is missing: the server decided
    { id: "4" }, // an older answer without the flag is never guessed qualified
  ];
  expect(readyOnly(mine).map((p) => p.id)).toEqual(["1", "2"]);
  expect(isHot(mine[0])).toBe(true);
  expect(isHot(mine[1])).toBe(false); // qualified is not hot: only an observed, sourced intent makes a prospect hot
  expect(readySummary(mine)).toBe("2 prospects qualifiés avec e-mail, téléphone et adresse, 1 avec un site web, 1 Hot (intention observée).");
  expect(readySummary([mine[1]])).toBe("1 prospect qualifié avec e-mail, téléphone et adresse, 0 avec un site web, aucun Hot : aucune intention commerciale observée.");
  expect(readySummary([mine[2], mine[3]])).toBe("Aucun prospect qualifié sur la carte pour l'instant : les incomplets attendent dans Leads › À traiter.");
  expect(readySummary([])).toBe("Aucun prospect qualifié sur la carte pour l'instant : les incomplets attendent dans Leads › À traiter.");
});

describe("panelPadding", () => {
  it("keeps a popup clear of the one Prospection panel on the left, and leaves the right of the map free", () => {
    expect(panelPadding({ narrow: false, open: true, hidden: false })).toEqual({ topLeft: [440, 70], bottomRight: [20, 50] });
  });
  it("frees the room of the panel when it is minimised, and of every panel when they are hidden", () => {
    expect(panelPadding({ narrow: false, open: false, hidden: false })).toEqual({ topLeft: [20, 70], bottomRight: [20, 50] });
    expect(panelPadding({ narrow: false, open: true, hidden: true })).toEqual({ topLeft: [20, 70], bottomRight: [20, 50] });
  });
  it("on a phone the panel is above the map, not beside it", () => {
    expect(panelPadding({ narrow: true, open: true, hidden: false })).toEqual({ topLeft: [20, 360], bottomRight: [20, 50] });
  });
});

const BOX = { status: "succeeded", south: 45.7, west: 4.78, north: 45.8, east: 4.9, category: "restaurant" };

describe("the zone a search really looked at", () => {
  it("is the box and the category of a succeeded search, and nothing before that", () => {
    expect(zoneOf(BOX)).toEqual({ south: 45.7, west: 4.78, north: 45.8, east: 4.9, category: "restaurant" });
    expect(zoneOf(null)).toBeNull();
    expect(zoneOf({ ...BOX, status: "running" })).toBeNull();
    expect(zoneOf({ ...BOX, status: "failed" })).toBeNull();
    expect(zoneOf({ ...BOX, south: undefined })).toBeNull();
    expect(zoneOf({ ...BOX, category: "" })).toBeNull();
  });
  it("is described with its real coordinates and size, never an estimate of how many places it holds", () => {
    const text = zoneSummary(zoneOf(BOX));
    expect(text).toContain("45.700–45.800° N");
    expect(text).toContain("4.780–4.900° E");
    expect(text).toContain("≈ 9 × 11 km");
    expect(text).toContain("restaurant");
    expect(text).not.toMatch(/\d+ (établissements|places|prospects)/);
    expect(zoneSummary(null)).toBe("");
  });
  it("travels to the campaign in the address, the label only when there is one", () => {
    const link = journeyLink(zoneOf(BOX));
    expect(link.startsWith("/app/journey?")).toBe(true);
    const q = new URLSearchParams(link.split("?")[1]);
    expect([q.get("south"), q.get("west"), q.get("north"), q.get("east"), q.get("category")]).toEqual(["45.7", "4.78", "45.8", "4.9", "restaurant"]);
    expect(q.has("label")).toBe(false);
    expect(new URLSearchParams(journeyLink(zoneOf(BOX), "Lyon 6").split("?")[1]).get("label")).toBe("Lyon 6");
  });
});

describe("hot is the server's observed intent, never a score", () => {
  const base = { email: "a@b.example", phone: "+33 4 78 12 34 56", website: "https://x.example", review_status: "pending" };
  it("a high score or a hot heat band alone leaves a prospect qualified", () => {
    const scored = { ...base, priority: "qualified", score: 96, heat: { tier: "hot", value: 96 } };
    expect(isHot(scored)).toBe(false);
    expect(classifyProspect(scored).tier).not.toBe("HOT");
    expect(readySummary([{ ...scored, map_ready: true, has_website: true }])).toContain("aucun Hot");
  });
  it("the server's priority makes it hot, whatever the score", () => {
    const intent = { ...base, priority: "hot", score: 10 };
    expect(isHot(intent)).toBe(true);
    expect(classifyProspect(intent).tier).toBe("HOT");
    expect(isHot(null)).toBe(false);
  });
});

describe("the map says only what the API returned", () => {
  const ready = { email: "a@b.example", phone: "+33 4 78 12 34 56", review_status: "pending", map_ready: true, priority: "qualified", signals: [] };

  it("an empty website field is unknown, never « no website »", () => {
    for (const website of [undefined, null, ""]) {
      const p = { ...ready, website, has_website: false };
      expect(mapSiteState(p)).toBe("unknown");
      const cls = classifyProspect(p);
      expect(cls.siteKey).toBe("unknown");
      expect(cls.site.label).toBe("Site inconnu (non vérifié)");
      expect(JSON.stringify(cls)).not.toMatch(/no website|aucun site|opportunit/i);
    }
  });

  it("« no website identified » only when the server detected the no_website signal", () => {
    const p = { ...ready, website: null, has_website: false, signals: ["no_website"] };
    expect(mapSiteState(p)).toBe("none_identified");
    expect(classifyProspect(p).site.label).toBe("Aucun site identifié après recherche");
  });

  it("a website the server returned is present, unreachable only on the detected signal", () => {
    const p = { ...ready, website: "https://x.example", has_website: true };
    expect(mapSiteState(p)).toBe("site_found");
    expect(mapSiteState({ ...p, signals: ["website_unreachable"] })).toBe("site_unreachable");
  });

  it("gives no confidence and no opportunity: the API provides neither", () => {
    const cls = classifyProspect({ ...ready, score: 96, heat: { tier: "hot", value: 96 } });
    expect(cls).not.toHaveProperty("confidence");
    expect(cls).not.toHaveProperty("opportunity");
    expect(classifyProspect(null)).not.toHaveProperty("confidence");
  });

  it("an old site is said only on the server's detected signal, and never as a non-responsive layout", () => {
    const site = { ...ready, website: "https://x.example", has_website: true };
    expect(classifyProspect({ ...site, signals: ["legacy_tech"] }).reasons.join(" ")).not.toMatch(/ancien|outdated|responsive/i);
    const reasons = classifyProspect({ ...site, signals: ["outdated_technology"] }).reasons.join(" ");
    expect(reasons).toContain("Marqueur technique ancien");
    expect(reasons).not.toMatch(/responsive/i);
  });

  it("the tier is the server's decision, in French, never re-ranked from the contacts", () => {
    expect(classifyProspect(ready)).toMatchObject({ tier: "QUALIFIED", label: "Qualifié prioritaire" });
    expect(classifyProspect({ ...ready, priority: "hot" }).label).toBe("Hot — intention observée");
    expect(classifyProspect({ ...ready, priority_label: "Qualifié prioritaire (serveur)" }).label).toBe("Qualifié prioritaire (serveur)");
    expect(classifyProspect({ email: "a@b.example", phone: "+33 4 78 12 34 56" })).toMatchObject({ tier: "NEEDS_REVIEW", label: "À compléter" });
  });
});

describe("what a search found, explained", () => {
  const P = (id, over = {}) => ({ external_id: id, name: id, phone: "+33 4", email: `${id}@x.example`, ...over });
  it("counts reachable, excluded and already known places, each place once", () => {
    const b = resultBreakdown([P("a"), P("a"), P("b", { email: null }), P("c", { phone: "" }), P("d")], new Set(["d"]));
    expect(b).toEqual({ total: 4, alreadyKnown: 1, reachable: 1, noContact: 2 });
    expect(breakdownText(b)).toBe("4 lieux trouvés · 1 joignable (téléphone et e-mail publiés) · 2 exclus : téléphone ou e-mail non publié · 1 déjà dans vos prospects.");
  });
  it("says nothing when nothing was found, and leaves a zero line out", () => {
    expect(breakdownText(resultBreakdown([], new Set()))).toBe("");
    expect(breakdownText(resultBreakdown([P("a")], new Set()))).toBe("1 lieu trouvé · 1 joignable (téléphone et e-mail publiés).");
  });
});

test("a hot prospect says why, with the server's quoted evidence; a qualified one never borrows it", () => {
  const evidence = "hiring: the homepage https://fournil.fr says \"…Nous recrutons un boulanger…\"";
  const hot = classifyProspect({ email: "a@b.fr", phone: "+33 1", priority: "hot", intent_evidence: evidence });
  expect(hot.reasons[0]).toBe(`Pourquoi Hot : ${evidence}`);
  const qualified = classifyProspect({ email: "a@b.fr", phone: "+33 1", map_ready: true, priority: "qualified", intent_evidence: evidence });
  expect(qualified.reasons.join(" ")).not.toContain("Pourquoi Hot");
});
