import { describeImport, fileProblem, formatFromFilename, validateImportForm } from "@/lib/importForm";

const OK = {
  content: "name\nA", format: "csv", origin: "Export of my own customer CRM", legal_basis: "legitimate_interest_b2b",
  legal_basis_note: "", country: "FR", language: "fr", vertical: "restaurants",
};

test("a complete form passes", () => {
  expect(validateImportForm(OK).ok).toBe(true);
});

test.each([
  [{ content: "" }, "content"],
  [{ format: "xml" }, "format"],
  [{ origin: "list" }, "origin"],
  [{ legal_basis: "because" }, "legal_basis"],
  [{ country: "FRA" }, "country"],
  [{ language: "f" }, "language"],
  [{ vertical: "  " }, "vertical"],
])("%j is refused on %s", (patch, field) => {
  const out = validateImportForm({ ...OK, ...patch });
  expect(out.ok).toBe(false);
  expect(out.errors[field]).toBeTruthy();
});

test("the legal basis 'other' must be explained", () => {
  expect(validateImportForm({ ...OK, legal_basis: "other" }).errors.legal_basis_note).toMatch(/Expliquez/);
  expect(validateImportForm({ ...OK, legal_basis: "other", legal_basis_note: "Signed partnership agreement" }).ok).toBe(true);
});

test("file checks: extension and size", () => {
  expect(formatFromFilename("Clients.CSV")).toBe("csv");
  expect(formatFromFilename("a.json")).toBe("json");
  expect(formatFromFilename("a.xlsx")).toBeNull();
  expect(fileProblem({ name: "a.xlsx", size: 10 })).toMatch(/\.csv ou \.json/);
  expect(fileProblem({ name: "a.csv", size: 3_000_000 })).toMatch(/trop lourd/);
  expect(fileProblem({ name: "a.csv", size: 1000 })).toBeNull();
});

test("the summary uses the server counts and says 'would' for a preview only", () => {
  const r = { rows_total: 6, rows_valid: 4, duplicates_merged: 1, suppressed: 1, errors_count: 2, created: 2, updated: 0, preview: true };
  expect(describeImport(r)).toBe(
    "4 lignes valides sur 6, 1 doublon fusionné, 1 ligne ignorée (liste d'opposition), 2 lignes rejetées. Créerait : 2 prospects, mettrait à jour : 0."
  );
  expect(describeImport({ ...r, preview: false })).toMatch(/Créé : 2 prospects, mis à jour : 0\.$/);
});
