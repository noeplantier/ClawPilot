import { dayLabel, failureRows, hasSends, kpis, pipelineBars, pipelineLine, rateText } from "@/lib/analyticsFormat";

test("a rate the server could not compute is never shown as 0 %", () => {
  expect(rateText(null)).toBe("pas encore de donnée");
  expect(rateText(33.3)).toBe("33,3 %");
  expect(rateText(0)).toBe("0 %"); // a real 0 % (sends, no answer) stays a 0 %
});

test("the tiles say accepted, never delivered, and keep an unknown outcome apart", () => {
  const tiles = kpis({ accepted: 3, replied: 1, failed: 2, bounced: 0, unknown: 1, reply_rate: 33.3, failure_rate: 40, bounce_rate: 0 });
  expect(tiles.map((t) => t.key)).toEqual(["accepted", "replied", "failed", "bounced", "unknown"]);
  expect(tiles[0].hint).toMatch(/pas une preuve de réception/);
  expect(tiles.map((t) => t.label).join(" ")).not.toMatch(/livr/i);
  expect(tiles[1].hint).toBe("taux de réponse : 33,3 %");
  expect(kpis({ accepted: 0, reply_rate: null })[1].hint).toBe("taux de réponse : pas encore de donnée");
  expect(hasSends({ attempted: 0 })).toBe(false);
  expect(hasSends({ attempted: 1 })).toBe(true);
});

test("days are labelled in French, from the server's UTC day", () => {
  expect(dayLabel("2026-12-04")).toMatch(/^4 déc/);
});

test("known refusals are explained and merged, an unknown one keeps the provider's words, a missing one says so", () => {
  const rows = failureRows([
    { error: "Resend 403: The plantiers.com domain is not verified.", count: 3 },
    { error: "Brevo: domain not verified", count: 1 },
    { error: "Something odd happened", count: 2 },
    { error: null, count: 1 },
  ]);
  expect(rows[0]).toMatchObject({ count: 4, raw: null });
  expect(rows[0].label).toMatch(/n'est pas vérifié/);
  expect(rows[1]).toMatchObject({ count: 2, label: "Refus du fournisseur, raison non reconnue", raw: "Something odd happened" });
  expect(rows[2]).toMatchObject({ count: 1, label: "Raison non fournie par le fournisseur", raw: null });
});

test("the pipeline keeps the server's order in French and a win rate only with a closed deal", () => {
  const p = { stages: [{ stage: "new", count: 2 }, { stage: "won", count: 1 }], total: 3, open: 2, won: 1, lost: 0, win_rate: 100 };
  expect(pipelineBars(p).map((b) => [b.name, b.value])).toEqual([["Nouveau", 2], ["Gagné", 1]]);
  expect(pipelineLine(p)).toBe("2 en cours · 1 gagné · 0 perdu · taux de gain : 100 %");
  expect(pipelineLine({ ...p, win_rate: null, won: 0 })).toMatch(/aucun deal clos/);
  expect(pipelineLine({ total: 0 })).toBe("Aucun lead dans le pipeline.");
});
