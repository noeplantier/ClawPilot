/* global AbortController */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Database, MagnifyingGlass } from "@phosphor-icons/react";
import { useAuth } from "@/contexts/AuthContext";
import { canDecide, prospectsApi, sourcesApi, useAsync } from "@/lib/outreach";
import { describeApiError } from "@/lib/outreachFormat";
import {
  PAGE_SIZE, VERTICAL_LABELS, defaultProvider, detectedSignals, hasContact, isGem, km, opportunityOf, radiiFor, resultSummary,
  unknownCount, validateDiscover, zoneLine,
} from "@/lib/sourcesForm";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/outreach/States";

// "3 ajoutés, 1 mis à jour : ils attendent votre relecture." Counts from the server only.
const addedLine = (out) => {
  const s = (n) => (n === 1 ? "" : "s");
  return `${out.created} ajouté${s(out.created)}, ${out.updated} mis à jour : ils attendent votre relecture.`;
};

const EMPTY = { vertical: "restaurants", limit: 25, country: "", city: "", lat: "", lon: "", radius_m: 5000 };

function ProviderCard({ provider, active, onPick }) {
  return (
    <button type="button" onClick={() => provider.available && onPick(provider.name)} disabled={!provider.available} aria-pressed={active}
      className={`text-left surface p-4 space-y-1 transition ${active ? "ring-2 ring-white/30" : ""} ${provider.available ? "" : "opacity-60 cursor-not-allowed"}`}
      data-testid={`source-${provider.name}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-display font-bold">{provider.label}</span>
        <span className="mono-accent">{provider.kind === "network" ? "données réelles" : "démo locale"}</span>
      </div>
      <p className="text-xs text-soft">{provider.license_note}</p>
      <p className="text-xs">Coût : {provider.cost} · limite : {provider.rate_limit_per_minute}/min par organisation ({provider.rate_limit_note})</p>
      {!provider.available && <p className="text-xs text-amber-300" data-testid={`source-${provider.name}-off`}>{provider.unavailable_reason}</p>}
    </button>
  );
}

function Field({ label, error, children }) {
  return (
    <label className="block">
      <span className="mono-accent block mb-1">{label}</span>
      {children}
      {error && <span role="alert" className="text-xs text-red-300 block mt-1">{error}</span>}
    </label>
  );
}

function TownSearch({ onPick }) {
  const [query, setQuery] = useState("");
  const [towns, setTowns] = useState([]);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setTowns([]); return undefined; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      // French national address API (free, no key): only the typed town name leaves the browser.
      fetch(`https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(q)}&type=municipality&limit=5`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((d) => setTowns((d.features || []).map((f) => ({ label: `${f.properties.city} (${f.properties.postcode})`, city: f.properties.city, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }))))
        .catch(() => setTowns([]));
    }, 300);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [query]);
  return (
    <div className="relative">
      <input className="neo-input w-full" placeholder="Choisissez une ville française… (ou saisissez une position)" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Chercher une ville française" data-testid="source-town" />
      {towns.length > 0 && (
        <ul className="absolute z-10 left-0 right-0 mt-1 surface max-h-48 overflow-auto">
          {towns.map((t) => (
            <li key={t.label}><button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-white/[0.04]" onClick={() => { onPick(t); setQuery(""); setTowns([]); }}>{t.label}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Results({ run, offset, onPage, selected, toggle, onSelectPage, flags, canAdd }) {
  const [gemsOnly, setGemsOnly] = useState(false);
  const rows = gemsOnly ? run.places.filter(isGem) : run.places;
  const gems = run.places.filter(isGem).length;
  const [attest, setAttest] = useState(false);
  const [sites, setSites] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const add = async () => {
    setBusy(true); setError(null); setDone(null);
    try {
      const out = await sourcesApi.add(run.run_id, { external_ids: [...selected], attestation: attest, check_websites: sites && Boolean(flags.external_sources) });
      setDone(out);
      toast.success(addedLine(out));
    } catch (e) {
      setError(describeApiError(e));
    } finally {
      setBusy(false);
    }
  };
  const last = Math.min(offset + PAGE_SIZE, run.total);
  return (
    <section className="space-y-3" data-testid="source-results">
      <p className="text-sm" data-testid="source-summary">{resultSummary(run)} <span className="text-soft">Source : {run.license_note}</span></p>
      {run.total > 0 && (
        <label className="flex items-center gap-2 text-sm" data-testid="source-gems">
          <input type="checkbox" checked={gemsOnly} onChange={(e) => setGemsOnly(e.target.checked)} data-testid="source-gems-only" />
          <span>Pépites seulement : {gems} sur {run.places.length} dans cette page, chacune justifiée par un manque que la source montre elle-même.</span>
        </label>
      )}
      {run.total === 0 ? (
        <EmptyBlock title="Aucun lieu trouvé" testId="source-empty"><p>Essayez un rayon plus grand, un autre secteur ou une autre source.</p></EmptyBlock>
      ) : (
        <>
          <div className="surface overflow-x-auto">
            <table className="w-full text-sm" data-testid="source-table">
              <thead className="bg-white/[0.04] border-b border-border">
                <tr className="text-left mono-accent"><th className="p-3 w-10"><input type="checkbox" aria-label="Sélectionner cette page" onChange={(e) => onSelectPage(e.target.checked)} /></th><th className="p-3">nom</th><th className="p-3">lieu</th><th className="p-3">contact (tel que publié)</th><th className="p-3">opportunité</th><th className="p-3">signaux</th></tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.external_id} className="border-b border-border align-top" data-testid={`place-${p.external_id}`}>
                    <td className="p-3"><input type="checkbox" checked={selected.has(p.external_id)} onChange={() => toggle(p.external_id)} aria-label={`Sélectionner ${p.name}`} /></td>
                    <td className="p-3"><span className="font-medium">{p.name}</span><a className="block text-xs underline text-soft" href={p.source_url.startsWith("http") ? p.source_url : undefined} rel="noopener noreferrer" target="_blank">{p.source_name}</a></td>
                    <td className="p-3 text-xs">{[p.city, p.postcode].filter(Boolean).join(" ") || <i>non publié</i>}</td>
                    <td className="p-3 text-xs">{hasContact(p) ? [p.email, p.phone, p.website].filter(Boolean).join(" · ") : <i>aucun contact publié</i>}</td>
                    <td className="p-3 text-xs" data-testid={`gem-${p.external_id}`}>
                      {opportunityOf(p).map((o) => (
                        <span key={o.key} className="block"><strong>{o.label}</strong> <span className="text-soft">— {o.evidence} (source : {o.source})</span></span>
                      ))}
                      {!isGem(p) && <span className="text-soft">—</span>}
                    </td>
                    <td className="p-3 text-xs">
                      {detectedSignals(p).map((s) => <span key={s.key} title={s.evidence} className="chip-red mr-1">{s.key.replace(/_/g, " ")}</span>)}
                      <span className="text-soft">{unknownCount(p)} inconnu{unknownCount(p) === 1 ? "" : "s"}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <button className="btn-ghost" disabled={offset === 0} onClick={() => onPage(Math.max(0, offset - PAGE_SIZE))} data-testid="source-prev">PRÉCÉDENT</button>
            <span data-testid="source-range">{offset + 1}–{last} sur {run.total}</span>
            <button className="btn-ghost" disabled={last >= run.total} onClick={() => onPage(offset + PAGE_SIZE)} data-testid="source-next">SUIVANT</button>
          </div>
          {selected.size > 0 && (
            <div className="surface p-4 space-y-3" data-testid="source-add">
              <h2 className="font-display text-lg font-bold">Ajouter {selected.size} aux prospects</h2>
              <p className="text-xs text-soft">Ils rejoignent la file de relecture avec leur source comme provenance. Rien n&apos;est envoyé.</p>
              {flags.external_sources && (
                <label className="flex gap-2 text-sm"><input type="checkbox" checked={sites} onChange={(e) => setSites(e.target.checked)} className="mt-1" /><span>Chercher un e-mail de contact public sur le site de chaque établissement (robots.txt respecté, 25 sites au plus).</span></label>
              )}
              <label className="flex gap-2 text-sm"><input type="checkbox" checked={attest} onChange={(e) => setAttest(e.target.checked)} className="mt-1" data-testid="source-attest" /><span>Je confirme pouvoir utiliser ces coordonnées professionnelles pour de la prospection B2B (intérêt légitime) et respecter les désinscriptions.</span></label>
              {!canAdd && <p className="text-xs text-amber-300" data-testid="source-add-off">L&apos;ajout de données réelles est désactivé : réglez FEATURE_PROSPECT_IMPORT=true sur le serveur.</p>}
              {error && <div role="alert" className="text-sm text-red-300" data-testid="source-add-error">{error}</div>}
              {done && <p className="text-sm text-emerald-300" data-testid="source-add-done">{addedLine(done)} <Link className="underline" to="/app/prospects/review">Ouvrir la file de relecture</Link></p>}
              <button className="btn-ink" disabled={busy || !attest || !canAdd} onClick={add} data-testid="source-add-run">{busy ? "AJOUT…" : `AJOUTER ${selected.size}`}</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default function Sources() {
  const { user } = useAuth();
  const page = useAsync(async () => {
    const [providers, settings] = await Promise.all([sourcesApi.list(), prospectsApi.settings().catch(() => null)]);
    return { providers, flags: settings ? settings.flags : {} };
  }, []);
  const [name, setName] = useState(null); // null until the sources are known: then the first real one available
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [run, setRun] = useState(null);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState(new Set());

  if (page.loading && !page.data) return <div className="p-6 md:p-10"><LoadingBlock label="Chargement des sources…" /></div>;
  if (page.error) return <div className="p-6 md:p-10"><ErrorBlock message={page.error} onRetry={page.reload} /></div>;
  // Real sources only: the built-in demo directory (fictional businesses) is never offered here, even when the server allows it.
  const { flags } = page.data;
  const providers = page.data.providers.filter((p) => p.kind !== "local");
  const provider = providers.find((p) => p.name === name) || defaultProvider(providers);
  const edit = canDecide(user);
  const set = (k) => (e) => setValues((v) => ({ ...v, [k]: e.target.value }));
  const pick = (n) => { setName(n); setErrors({}); setRun(null); setError(null); setSelected(new Set()); setValues((v) => ({ ...v, vertical: providers.find((p) => p.name === n).verticals.includes(v.vertical) ? v.vertical : providers.find((p) => p.name === n).verticals[0] })); };

  const discover = async (e) => {
    e.preventDefault();
    const check = validateDiscover(provider, values);
    if (!check.ok) { setErrors(check.errors); return; }
    setErrors({}); setError(null); setBusy(true);
    try {
      setRun(await sourcesApi.discover(check.body));
      setOffset(0); setSelected(new Set());
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setBusy(false);
    }
  };
  const goto = async (next) => {
    try { setRun(await sourcesApi.page(run.run_id, next, PAGE_SIZE)); setOffset(next); } catch (err) { setError(describeApiError(err)); }
  };
  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectPage = (on) => setSelected((s) => { const n = new Set(s); run.places.forEach((p) => (on ? n.add(p.external_id) : n.delete(p.external_id))); return n; });

  return (
    <div className="p-6 md:p-10 space-y-6 max-w-6xl" data-testid="sources-page">
      <div>
        <div className="eyebrow">Carte › Sources</div>
        <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15] flex items-center gap-3"><Database size={32} /> Sources</h1>
        <p className="text-soft mt-1 max-w-3xl">Trouvez des établissements dans des données ouvertes et officielles. Chaque résultat garde sa source et sa licence ; les signaux disent pourquoi, et « inconnu » n&apos;est jamais un verdict. Rien n&apos;est envoyé d&apos;ici.</p>
      </div>
      <div className="grid md:grid-cols-3 gap-3">{providers.map((p) => <ProviderCard key={p.name} provider={p} active={p.name === provider.name} onPick={pick} />)}</div>

      <form onSubmit={discover} className="surface p-5 space-y-4" data-testid="source-form">
        <div className="grid md:grid-cols-4 gap-3">
          <Field label="secteur" error={errors.vertical}>
            <select className="neo-input w-full" value={values.vertical} onChange={set("vertical")} data-testid="source-vertical">
              {provider.verticals.map((v) => <option key={v} value={v}>{VERTICAL_LABELS[v] || v}</option>)}
            </select>
          </Field>
          <Field label="limite" error={errors.limit}><input className="neo-input w-full" type="number" value={values.limit} onChange={set("limit")} data-testid="source-limit" /></Field>
          <Field label="pays (ISO, ex. FR)" error={errors.country}><input className="neo-input w-full" value={values.country} onChange={set("country")} maxLength={2} data-testid="source-country" /></Field>
          {provider.kind === "local" && <Field label="ville (facultatif)" error={errors.city}><input className="neo-input w-full" value={values.city} onChange={set("city")} data-testid="source-city" /></Field>}
        </div>
        {provider.kind === "network" && (
          <div className="space-y-3">
            <TownSearch onPick={(t) => setValues((v) => ({ ...v, lat: String(t.lat), lon: String(t.lon), city: t.city, country: "FR" }))} />
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Rayon autour de la ville">
              <span className="text-sm text-soft">Rayon</span>
              {radiiFor(provider).map((r) => (
                <button key={r} type="button" onClick={() => setValues((v) => ({ ...v, radius_m: r }))} aria-pressed={Number(values.radius_m) === r} data-testid={`source-radius-${r}`}
                  className={`px-3 py-1 rounded-full text-xs border ${Number(values.radius_m) === r ? "bg-brand-violet text-white border-brand-violet" : "bg-card border-border hover:bg-white/[0.04]"}`}>
                  {km(r)}
                </button>
              ))}
            </div>
            <p className="text-sm" data-testid="source-zone">{zoneLine(values) ? <>Zone : <strong>{zoneLine(values)}</strong></> : <span className="text-soft">Choisissez une ville : la zone se règle seule.</span>}</p>
            {errors.lat && <p className="text-xs text-red-300">{errors.lat}</p>}
            <details className="text-sm">
              <summary className="cursor-pointer text-soft">Saisie manuelle (latitude, longitude, rayon en mètres)</summary>
              <div className="mt-2 grid md:grid-cols-3 gap-3">
                <Field label="latitude" error={errors.lat}><input className="neo-input w-full" value={values.lat} onChange={set("lat")} data-testid="source-lat" /></Field>
                <Field label="longitude" error={errors.lon}><input className="neo-input w-full" value={values.lon} onChange={set("lon")} data-testid="source-lon" /></Field>
                <Field label={`rayon (m, max ${provider.max_radius_m})`} error={errors.radius_m}><input className="neo-input w-full" type="number" value={values.radius_m} onChange={set("radius_m")} data-testid="source-radius" /></Field>
              </div>
            </details>
          </div>
        )}
        {!edit && <p className="text-xs text-amber-300">Seuls les propriétaires et administrateurs peuvent lancer une recherche.</p>}
        {error && <div role="alert" className="text-sm text-red-300" data-testid="source-error">{error}</div>}
        <button className="btn-ink" type="submit" disabled={busy || !edit} data-testid="source-discover"><MagnifyingGlass size={14} /> {busy ? "RECHERCHE…" : "RECHERCHER"}</button>
        {busy && <p className="text-xs text-soft" role="status" aria-live="polite" data-testid="source-progress">Recherche dans {provider.label}… Seuls les établissements publiés par cette source sont trouvés : la liste n&apos;est jamais exhaustive.</p>}
      </form>

      {run && <Results run={run} offset={offset} onPage={goto} selected={selected} toggle={toggle} onSelectPage={selectPage} flags={flags} canAdd={provider.kind === "local" || Boolean(flags.prospect_import)} />}
    </div>
  );
}
