import { nextAction, previewOf } from "@/lib/mapPreview";

test("the preview keeps what is missing missing and links to this lead in the CRM", () => {
  const v = previewOf({ id: "a b", name: "X", review_status: "approved", website: "javascript:alert(1)" });
  expect(v.stage).toBeNull();
  expect(v.where).toBe("Adresse non renseignée");
  expect(v.website).toBeNull(); // only http(s) links are shown
  expect(v.heat).toBe("Non noté");
  expect(v.crm).toBe("/app/leads?lead=a%20b");
  expect(v.canMove).toBe(true);
});

test("the next step follows the review first, then the CRM stage", () => {
  expect(nextAction({ review_status: "pending", stage: "new", email: "a@b.c" })).toMatch(/Relire/);
  expect(nextAction({ review_status: "rejected", stage: "new" })).toBeNull();
  expect(nextAction({ review_status: "approved", stage: "qualified", email: "a@b.c" })).toBe("Préparer un brouillon IA");
  expect(nextAction({ review_status: "approved" })).toBeNull();
});
