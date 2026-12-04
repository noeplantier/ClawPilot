import { PIPELINE, STAGE_KEYS, groupByStage, moveLead, nextStep, scoreText, stageMeta } from "@/lib/crmFormat";

test("the pipeline is the server's eight stages, in the sales order, in French", () => {
  expect(STAGE_KEYS).toEqual(["new", "qualified", "contacted", "replied", "meeting", "proposal", "won", "lost"]);
  expect(PIPELINE.map((s) => s.label)).toEqual(["Nouveau", "Qualifié", "Contacté", "A répondu", "Rendez-vous", "Proposition", "Gagné", "Perdu"]);
  expect(stageMeta("martian").label).toBe("martian"); // an unknown stage is shown as it came
});

test("leads are grouped by stage, none is dropped, and a move changes only that lead", () => {
  const leads = [{ id: "a", stage: "new" }, { id: "b", stage: "won" }, { id: "c", stage: "engaged" }];
  const g = groupByStage(leads);
  expect(g.new.map((l) => l.id)).toEqual(["a"]);
  expect(g.engaged.map((l) => l.id)).toEqual(["c"]);
  expect(Object.keys(g).slice(0, 8)).toEqual(STAGE_KEYS);
  expect(moveLead(leads, "a", "qualified")).toEqual([{ id: "a", stage: "qualified" }, leads[1], leads[2]]);
});

test("the next step is a recommendation from the stage and the known contacts; a closed lead has none", () => {
  expect(nextStep({ stage: "new" })).toBe("Trouver un e-mail ou un téléphone");
  expect(nextStep({ stage: "qualified", email: "a@b.example" })).toBe("Préparer un brouillon IA");
  expect(nextStep({ stage: "meeting" })).toBe("Envoyer une proposition");
  expect(nextStep({ stage: "won" })).toBeNull();
  expect(scoreText({ fit_score: 0 })).toBe("0/100");
  expect(scoreText({ fit_score: null })).toBe("non noté"); // never 0 for « not scored »
});
