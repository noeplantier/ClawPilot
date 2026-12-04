import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, UploadSimple, ShieldCheck } from "@phosphor-icons/react";
import { useAuth } from "@/contexts/AuthContext";
import { canDecide, importsApi, prospectsApi, useAsync } from "@/lib/outreach";
import { describeApiError, formatDateTime } from "@/lib/outreachFormat";
import { LEGAL_BASES, MAX_ROWS, describeImport, fileProblem, formatFromFilename, validateImportForm } from "@/lib/importForm";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/outreach/States";

const EMPTY = {
  content: "", format: "", filename: "", origin: "", legal_basis: "", legal_basis_note: "", country: "FR", language: "fr",
  vertical: "",
};

function Field({ label, error, children, testId }) {
  return (
    <label className="block">
      <span className="mono-accent block mb-1">{label}</span>
      {children}
      {error && <span role="alert" className="text-xs text-red-300 mt-1 block" data-testid={`${testId}-error`}>{error}</span>}
    </label>
  );
}

function ImportForm({ onImported, externalSources }) {
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [attest, setAttest] = useState(false);
  const [checkSites, setCheckSites] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [apiError, setApiError] = useState(null);
  const set = (key) => (e) => { setValues((v) => ({ ...v, [key]: e.target.value })); setResult(null); };

  const pick = async (e) => {
    const file = e.target.files && e.target.files[0];
    setResult(null);
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) { setErrors({ content: problem }); setValues((v) => ({ ...v, content: "", format: "", filename: "" })); return; }
    const text = await file.text();
    setErrors({});
    setValues((v) => ({ ...v, content: text, format: formatFromFilename(file.name), filename: file.name }));
  };

  const run = async (preview) => {
    const check = validateImportForm(values);
    if (!check.ok) { setErrors(check.errors); return; }
    setErrors({});
    setApiError(null);
    setBusy(true);
    try {
      const body = { ...check.data, country: check.data.country.toUpperCase(), language: check.data.language.toLowerCase(), filename: values.filename || null, legal_basis_note: check.data.legal_basis_note || null, preview, attestation: !preview && attest, check_websites: !preview && externalSources && checkSites };
      const data = await importsApi.submit(body);
      setResult(data);
      if (!preview) {
        toast.success(`Import terminé : ${data.created} nouveau${data.created === 1 ? "" : "x"} prospect${data.created === 1 ? "" : "s"}, tous en attente de votre relecture${checkSites ? ` · ${data.sites_checked} site${data.sites_checked === 1 ? "" : "s"} vérifié${data.sites_checked === 1 ? "" : "s"}` : ""}`);
        setAttest(false);
        onImported();
      }
    } catch (err) {
      setApiError(describeApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface p-6 space-y-5" data-testid="import-form">
      <div className="flex items-start gap-2 text-sm text-soft">
        <ShieldCheck size={18} className="shrink-0 mt-0.5" />
        <p>
          N&apos;importez qu&apos;une liste que vous avez le droit d&apos;utiliser. Rien n&apos;est envoyé ni lu sur le web : chaque prospect importé reste
          <strong> à relire</strong> tant qu&apos;une personne ne l&apos;a pas approuvé. Jusqu&apos;à {MAX_ROWS} lignes. Colonnes : name (obligatoire), email, phone, website,
          address, postcode, city, category, description, hours, last_updated (AAAA-MM-JJ). Une cellule vide est enregistrée comme inconnue, jamais comme un constat.
        </p>
      </div>

      <Field label="fichier (.csv ou .json)" error={errors.content || errors.format} testId="file">
        <input type="file" accept=".csv,.json,text/csv,application/json" onChange={pick} className="neo-input" data-testid="import-file" />
        {values.filename && <span className="text-xs text-soft mt-1 block" data-testid="import-filename">{values.filename} · {values.format}</span>}
      </Field>

      <div className="grid md:grid-cols-2 gap-4">
        <Field label="d'où vient cette liste ?" error={errors.origin} testId="origin">
          <input className="neo-input" value={values.origin} onChange={set("origin")} placeholder="ex. export de mon propre CRM clients, mars 2026" data-testid="import-origin" />
        </Field>
        <Field label="activité de ces entreprises" error={errors.vertical} testId="vertical">
          <input className="neo-input" value={values.vertical} onChange={set("vertical")} placeholder="ex. restaurants, artisans" data-testid="import-vertical" />
        </Field>
        <Field label="base légale" error={errors.legal_basis} testId="basis">
          <select className="neo-input" value={values.legal_basis} onChange={set("legal_basis")} data-testid="import-basis">
            <option value="">Choisir…</option>
            {LEGAL_BASES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
          </select>
        </Field>
        <Field label="précision sur la base légale (obligatoire pour « autre »)" error={errors.legal_basis_note} testId="note">
          <input className="neo-input" value={values.legal_basis_note} onChange={set("legal_basis_note")} data-testid="import-note" />
        </Field>
        <Field label="pays" error={errors.country} testId="country">
          <input className="neo-input font-mono" value={values.country} onChange={set("country")} maxLength={2} data-testid="import-country" />
        </Field>
        <Field label="langue des messages" error={errors.language} testId="language">
          <input className="neo-input font-mono" value={values.language} onChange={set("language")} maxLength={2} data-testid="import-language" />
        </Field>
      </div>

      {apiError && <div role="alert" className="text-sm text-red-300" data-testid="import-api-error">{apiError}</div>}

      <div className="flex gap-2 flex-wrap items-center">
        <button className="btn-ghost" disabled={busy} onClick={() => run(true)} data-testid="import-preview"><UploadSimple size={14} /> APERÇU (N&apos;ÉCRIT RIEN)</button>
      </div>

      {result && (
        <div className="border border-border rounded-md p-4 bg-card space-y-3" data-testid="import-result" role="status">
          <p className="text-sm" data-testid="import-summary">{describeImport(result)}</p>
          {result.already_imported && <p className="text-sm text-amber-300" data-testid="import-already">Un fichier au contenu identique a déjà été importé.</p>}
          {result.ignored_columns.length > 0 && <p className="text-xs text-soft">Colonnes ignorées : {result.ignored_columns.join(", ")}</p>}
          {result.errors.length > 0 && (
            <ul className="text-xs text-red-300 list-disc pl-5" data-testid="import-errors">
              {result.errors.map((e) => <li key={e.row}>ligne {e.row} : {e.message}</li>)}
              {result.errors_count > result.errors.length && <li>…et {result.errors_count - result.errors.length} de plus</li>}
            </ul>
          )}
          {result.preview && (
            <div className="space-y-2 border-t border-border pt-3">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={attest} onChange={(e) => setAttest(e.target.checked)} className="mt-1" data-testid="import-attest" />
                <span>Je confirme avoir le droit d&apos;utiliser cette liste pour de la prospection B2B sur la base légale indiquée, et que l&apos;origine donnée est exacte.</span>
              </label>
              <label className={`flex items-start gap-2 text-sm ${externalSources ? "" : "opacity-60"}`}>
                <input type="checkbox" checked={externalSources && checkSites} disabled={!externalSources} onChange={(e) => setCheckSites(e.target.checked)} className="mt-1" data-testid="import-check-sites" />
                <span>
                  Lire aussi la page d&apos;accueil publique de chaque entreprise (robots.txt respecté, une requête mesurée par site, 25 au plus par import ; un site
                  qui refuse, limite ou reste illisible reste « non vérifié », jamais « mauvais »). {externalSources ? "" : "Désactivé : FEATURE_EXTERNAL_SOURCES est coupé sur ce serveur."}
                </span>
              </label>
              <button className="btn-ink" disabled={busy || !attest || result.rows_valid === 0} onClick={() => run(false)} data-testid="import-commit">
                IMPORTER {result.created + result.updated} PROSPECT{result.created + result.updated === 1 ? "" : "S"}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default function ProspectImport() {
  const { user } = useAuth();
  const page = useAsync(async () => {
    const [settings, batches] = await Promise.all([prospectsApi.settings(), importsApi.list()]);
    return { settings, batches };
  }, []);
  const enabled = page.data && page.data.settings.flags.prospect_import;

  return (
    <div className="p-6 md:p-10 space-y-6 max-w-4xl" data-testid="import-page">
      <div>
        <Link to="/app/prospects" className="text-sm text-soft inline-flex items-center gap-1"><ArrowLeft size={14} /> Prospects</Link>
        <div className="mono-accent mt-2">Carte › Importer une liste</div>
        <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15]">Importer une liste</h1>
      </div>

      {page.loading && !page.data && <LoadingBlock label="Lecture de la configuration du serveur…" />}
      {page.error && <ErrorBlock message={page.error} onRetry={page.reload} />}

      {page.data && !enabled && (
        <EmptyBlock title="L'import est désactivé sur ce serveur" testId="import-disabled">
          <p>Réglez <code>FEATURE_PROSPECT_IMPORT=true</code> sur le serveur puis redéployez pour autoriser l&apos;import d&apos;une liste. Il reste désactivé par défaut.</p>
        </EmptyBlock>
      )}
      {page.data && enabled && !canDecide(user) && (
        <EmptyBlock title="Seul un propriétaire ou un administrateur peut importer une liste" testId="import-forbidden"><p>Demandez à un propriétaire ou un administrateur de votre organisation.</p></EmptyBlock>
      )}
      {page.data && enabled && canDecide(user) && <ImportForm onImported={page.reload} externalSources={Boolean(page.data.settings.flags.external_sources)} />}

      {page.data && (
        <section className="space-y-3" data-testid="import-history">
          <h2 className="font-display text-xl font-bold">Imports précédents</h2>
          {page.data.batches.length === 0 ? (
            <EmptyBlock title="Aucune liste importée pour l'instant" testId="import-history-empty"><p>Chaque import est enregistré ici avec son origine et sa base légale.</p></EmptyBlock>
          ) : (
            <div className="surface overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-white/[0.04] border-b border-border"><tr className="text-left mono-accent"><th className="p-3">date</th><th className="p-3">fichier</th><th className="p-3">origine</th><th className="p-3">base</th><th className="p-3">lignes</th><th className="p-3">créés</th></tr></thead>
                <tbody>
                  {page.data.batches.map((b) => (
                    <tr key={b.id} className="border-b border-border" data-testid="import-batch">
                      <td className="p-3">{formatDateTime(b.created_at)}</td>
                      <td className="p-3">{b.filename || "—"}</td>
                      <td className="p-3">{b.origin}</td>
                      <td className="p-3 font-mono text-xs">{b.legal_basis}</td>
                      <td className="p-3">{b.rows_total}</td>
                      <td className="p-3">{b.summary.prospects_created ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
