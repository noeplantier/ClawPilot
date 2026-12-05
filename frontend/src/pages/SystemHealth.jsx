import { useState } from "react";
import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { useAuth } from "@/contexts/AuthContext";
import { canDecide, systemApi } from "@/lib/outreach";
import { describeApiError } from "@/lib/outreachFormat";
import { JOB_WORD, OVERALL_TEXT, STATUS, checks, coolingLine, jobRunsLine, jobsLine, overallOf, overview, probeLine } from "@/lib/systemHealth";
import { ErrorBlock, LoadingBlock } from "@/components/outreach/States";
import { useLive } from "@/lib/live";

const HEALTH_WORD = { healthy: "Opérationnel", degraded: "Dégradé", failing: "En panne" };

export default function SystemHealth() {
  const { user } = useAuth();
  const page = useLive(() => systemApi.health(), [], { intervalMs: 15000, key: "system:health" });
  const [probe, setProbe] = useState(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState(null);

  const runProbe = async () => {
    setProbing(true);
    setProbeError(null);
    try {
      setProbe(await systemApi.probeOverpass());
    } catch (e) {
      setProbeError(describeApiError(e));
    } finally {
      setProbing(false);
    }
  };

  const d = page.data;
  const healthChecks = checks(d);
  const criticalFailure = healthChecks.some((check) => ["database", "migrations"].includes(check.key) && !check.ok);
  const degraded = healthChecks.some((check) => !check.ok && !["smtp", "imap", "groq"].includes(check.key));
  const healthStatus = criticalFailure ? "failing" : degraded ? "degraded" : "healthy";
  const lines = overview(d);
  const overall = overallOf(lines);
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 md:px-8 md:py-8" data-testid="system-page">
      <div>
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">Santé du système</h1>
        <p className="mt-1 text-soft">Ce qui fonctionne maintenant, mesuré par le serveur, pas supposé.</p>
      </div>
      {page.loading && !d && <LoadingBlock label="Vérification…" />}
      {page.error && <ErrorBlock message={page.error} onRetry={page.reload} />}
      {d && (
        <>
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-5" data-testid="health-summary" data-status={overall}>
            <div>
              <span className={`chip ${STATUS[overall].tone}`}>{STATUS[overall].label}</span>
              <p className="mt-2 text-lg font-semibold">{OVERALL_TEXT[overall]}</p>
            </div>
            <span className="text-xs text-faint" data-testid="health-checked-at">Vérifié le {new Date(d.generated_at).toLocaleString("fr-FR")}</span>
          </div>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" data-testid="health-lines">
            {lines.map((l) => (
              <li key={l.key} className="flex flex-wrap items-start justify-between gap-3 p-4" data-testid={`health-line-${l.key}`} data-status={l.status}>
                <div className="min-w-0 flex-1"><div className="font-semibold">{l.label}</div><div className="text-sm text-soft">{l.text}</div></div>
                <span className={`chip ${STATUS[l.status].tone}`}>{STATUS[l.status].label}</span>
              </li>
            ))}
          </ul>
          <details className="rounded-xl border border-border px-4 py-3" data-testid="health-details">
            <summary className="cursor-pointer select-none font-mono text-xs uppercase tracking-[0.18em] text-soft">Détails techniques</summary>
            <div className="mt-4 space-y-6">
          <div role="status" className="surface p-4 flex items-center justify-between gap-3" data-testid="health-overall" data-status={healthStatus}>
            <div><p className="mono-accent">État général</p><p className="text-xl font-bold">{HEALTH_WORD[healthStatus]}</p></div>
            <span className="text-sm text-muted-foreground">{healthStatus === "healthy" ? "Les contrôles essentiels répondent." : criticalFailure ? "La base de données ou ses migrations demandent une intervention immédiate." : "Un ou plusieurs services essentiels demandent votre attention."}</span>
          </div>
          <ul className="surface divide-y divide-border" data-testid="health-checks">
            {healthChecks.map((c) => (
              <li key={c.key} className="p-4 flex items-start gap-3" data-testid={`health-${c.key}`} data-ok={c.ok}>
                {c.ok ? <CheckCircle size={20} weight="fill" className="text-emerald-300 shrink-0" /> : <WarningCircle size={20} weight="fill" className="text-brand-lilac shrink-0" />}
                <div><div className="font-semibold">{c.label}</div><div className="text-sm text-soft">{c.detail}</div></div>
              </li>
            ))}
          </ul>
          <p className="text-sm" data-testid="health-jobs">{jobsLine(d.map_jobs_24h)}</p>
          <p className="text-sm" data-testid="health-job-run-counts">{jobRunsLine(d.jobs_24h)}</p>
          <section className="surface p-5 space-y-3" data-testid="health-job-runs">
            <div className="flex justify-between items-center"><h2 className="font-display text-lg font-bold">Scoring et tâches de fond</h2><span className="text-xs text-soft">{Object.entries(d.jobs_24h || {}).map(([status, count]) => `${count} ${JOB_WORD[status] || status}`).join(" · ") || "Aucune exécution sur 24 h"}</span></div>
            {d.recent_jobs?.length ? <ul className="divide-y divide-border">{d.recent_jobs.map((job) => <li key={job.id} className="py-2 flex flex-wrap justify-between gap-2 text-sm" data-testid={`health-job-${job.id}`}>
              <span><strong>{job.job_type}</strong> · {JOB_WORD[job.status] || job.status}</span><span>{job.processed_items}/{job.total_items} traités · {job.failed_items} en échec</span>
              {job.error && <span className="w-full text-xs text-red-300">{job.error}</span>}
            </li>)}</ul> : <p className="text-sm text-soft">Aucune exécution enregistrée pour l&apos;instant.</p>}
          </section>
          <section className="surface p-5 space-y-2" data-testid="health-quotas">
            <h2 className="font-display text-lg font-bold">Consommation et quotas</h2>
            <p className="text-sm">Offre : {d.quotas?.plan || "inconnue"} · période depuis le {d.quotas?.period_started_at ? new Date(d.quotas.period_started_at).toLocaleDateString("fr-FR") : "inconnu"}</p>
            <p className="text-sm">{Object.entries(d.quotas?.consumed || {}).map(([kind, count]) => `${kind}: ${count}`).join(" · ") || "Aucune consommation mesurée sur cette période."}</p>
            <p className="text-xs text-soft">{d.quotas?.limits_configured ? "Les limites de l'offre configurées sont affichées ci-dessus." : "La consommation est enregistrée ; aucune limite chiffrée n'est configurée dans cette application."}</p>
          </section>
          <section className="surface p-5 space-y-3" data-testid="health-overpass">
            <h2 className="font-display text-lg font-bold">Serveurs OpenStreetMap</h2>
            <p className="text-sm text-soft">Serveurs publics utilisés par la recherche sur la carte : {d.overpass.endpoints.join(", ")}. Le test demande à chacun sa page d&apos;état, depuis ce serveur.</p>
            {coolingLine(d.overpass.cooling_down) && <p className="text-sm text-amber-300" data-testid="health-cooling">{coolingLine(d.overpass.cooling_down)}</p>}
            {canDecide(user) && <button className="btn-ink" onClick={runProbe} disabled={probing} data-testid="probe-run">{probing ? "VÉRIFICATION…" : "VÉRIFIER DEPUIS LE SERVEUR"}</button>}
            {probeError && <p role="alert" className="text-sm text-red-300">{probeError}</p>}
            {probe && (
              <ul className="text-sm space-y-1" data-testid="probe-result">
                <li>Vérifié le {new Date(probe.checked_at).toLocaleString("fr-FR")}</li>
                {probe.servers.map((s) => <li key={s.host} data-ok={s.ok}>{s.ok ? "✓" : "✗"} {probeLine(s)}</li>)}
                {!probe.ok && <li className="text-red-300">Aucun n&apos;a répondu : le serveur ne joint pas OpenStreetMap d&apos;ici. Les recherches passent par votre navigateur.</li>}
              </ul>
            )}
          </section>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
