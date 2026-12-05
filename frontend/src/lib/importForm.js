// Validation and wording for the prospect-list import form. Zod mirrors the API's own rules so mistakes are caught
// before upload; the server remains the authority.
import { z } from "zod";

export const MAX_BYTES = 2_000_000;
export const MAX_ROWS = 1000;

export const LEGAL_BASES = [
  { value: "legitimate_interest_b2b", label: "Intérêt légitime (B2B, en lien avec le métier du destinataire)" },
  { value: "consent", label: "Consentement des personnes concernées" },
  { value: "contract", label: "Contrat ou relation client existante" },
  { value: "other", label: "Autre (expliquez ci-dessous)" },
];

export const importFormSchema = z
  .object({
    content: z.string().min(1, "Choisissez un fichier CSV ou JSON"),
    format: z.enum(["csv", "json"], { errorMap: () => ({ message: "Le fichier doit être en .csv ou .json" }) }),
    origin: z.string().trim().min(10, "Indiquez d'où vient cette liste (au moins 10 caractères)").max(1000),
    legal_basis: z.enum(["legitimate_interest_b2b", "consent", "contract", "other"], {
      errorMap: () => ({ message: "Choisissez une base légale" }),
    }),
    legal_basis_note: z.string().max(1000).optional().or(z.literal("")),
    country: z.string().regex(/^[A-Za-z]{2}$/, "Code pays à deux lettres, ex. FR"),
    language: z.string().regex(/^[A-Za-z]{2}$/, "Code langue à deux lettres, ex. fr"),
    vertical: z.string().trim().min(1, "Indiquez l'activité de ces entreprises").max(60),
  })
  .refine((v) => v.legal_basis !== "other" || (v.legal_basis_note || "").trim().length >= 10, {
    path: ["legal_basis_note"],
    message: "Expliquez la base légale (au moins 10 caractères)",
  });

// -> { ok: true, data } | { ok: false, errors: { field: message } }
export function validateImportForm(values) {
  const parsed = importFormSchema.safeParse(values);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] || "form";
    if (!errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

export function formatFromFilename(name) {
  const lower = (name || "").toLowerCase();
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".json")) return "json";
  return null;
}

export function fileProblem(file) {
  if (!file) return null;
  if (!formatFromFilename(file.name)) return "Le fichier doit être en .csv ou .json";
  if (file.size > MAX_BYTES) return `Le fichier est trop lourd (${Math.round(file.size / 1000)} ko, maximum ${MAX_BYTES / 1000} ko)`;
  return null;
}

const plural = (n, word) => `${n} ${word.replace(/(\S+)/g, (w) => `${w}${n === 1 ? "" : "s"}`)}`;

// One honest sentence about a preview or an import. Counts come from the server; nothing is estimated here.
export function describeImport(r) {
  const parts = [
    `${plural(r.rows_valid, "ligne valide")} sur ${r.rows_total}`,
    r.duplicates_merged ? `${plural(r.duplicates_merged, "doublon fusionné")}` : null,
    r.suppressed ? `${plural(r.suppressed, "ligne ignorée")} (liste d'opposition)` : null,
    r.errors_count ? `${plural(r.errors_count, "ligne rejetée")}` : null,
  ].filter(Boolean);
  const verb = r.preview ? ["Créerait", "mettrait à jour"] : ["Créé", "mis à jour"];
  return `${parts.join(", ")}. ${verb[0]} : ${plural(r.created, "prospect")}, ${verb[1]} : ${r.updated}.`;
}
