import { useState } from "react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/outreach";
import { LIVE_MS } from "@/lib/live";
import { hasAnyValue } from "@/lib/chartMath";
import { readPref, writePref } from "@/lib/uiPrefs";
import { WINDOWS, dayLabel, failureRows, hasSends, kpis, pipelineBars, pipelineLine } from "@/lib/analyticsFormat";
import { AreaLineChart, HBarChart, VBarChart } from "@/components/charts/SvgCharts";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/outreach/States";

function Panel({ kicker, title, children, testId }) {
  return (
    <section className="surface p-6" aria-label={title} data-testid={testId}>
      <div className="mono-accent">{kicker}</div>
      <h2 className="font-display font-bold text-lg mt-0.5 mb-4">{title}</h2>
      {children}
    </section>
  );
}

const Swatch = ({ color, children }) => (
  <span className="inline-flex items-center gap-1.5"><span className="inline-block w-3 h-[3px] rounded-full" style={{ background: color }} aria-hidden="true" />{children}</span>
);

// The campaigns' counters and the countries: the older send paths, kept as they are, out of the way.
function LegacyPanels() {
  const page = useAsync(() => api.get("/analytics/overview").then((r) => r.data), [], { key: "analytics", intervalMs: LIVE_MS });
  if (page.error) return <ErrorBlock message="Impossible de charger l'historique des campagnes." onRetry={page.reload} />;
  if (!page.data) return <LoadingBlock label="Chargement…" />;
  const totals = page.data.totals || {};
  const countries = page.data.top_countries || [];
  const funnel = [
    { name: "Envoyés", value: totals.sent || 0, fill: "var(--brand-violet)" },
    { name: "Ouverts", value: totals.opened || 0, fill: "var(--brand-violet)" },
    { name: "Réponses", value: totals.replied || 0, fill: "var(--brand-violet)" },
    { name: "Convertis", value: totals.converted || 0, fill: "var(--brand-violet)" },
  ];
  return (
    <div className="grid lg:grid-cols-2 gap-4 mt-4">
      <Panel kicker="/// compteurs des campagnes" title="Anciens envois (campagnes et envois unitaires)">
        {funnel.every((f) => f.value === 0)
          ? <EmptyBlock title="Aucun envoi par les anciens chemins" testId="funnel-empty"><p>Les compteurs des campagnes restent à zéro.</p></EmptyBlock>
          : <HBarChart items={funnel} label="Compteurs des campagnes" />}
      </Panel>
      <Panel kicker="/// territoires" title="Leads par pays">
        {countries.length === 0
          ? <EmptyBlock title="Aucun pays enregistré" testId="countries-empty"><p>Les leads dont le pays est connu apparaissent ici.</p></EmptyBlock>
          : <VBarChart rows={countries} labelKey="country" valueKey="leads" label="Leads par pays" />}
      </Panel>
    </div>
  );
}

export default function Analytics() {
  const [days, setDays] = useState(() => { const d = Number(readPref("analytics.days", 30)); return WINDOWS.includes(d) ? d : 30; });
  const choose = (d) => { setDays(d); writePref("analytics.days", d); };
  const page = useAsync(() => api.get("/analytics/performance", { params: { days } }).then((r) => r.data), [days], { key: `analytics:performance:${days}`, intervalMs: LIVE_MS });
  const data = page.data;

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="eyebrow">Vue d&apos;ensemble</div>
        <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15]">Analytics</h1>
        <p className="text-soft mt-1 max-w-3xl">Ce que le serveur a enregistré : envois réels (jamais les essais), réponses, refus, pipeline et nouveaux leads. Rien n&apos;est estimé.</p>
      </div>
      <div className="flex gap-1 p-1 rounded-full border border-border bg-card" role="radiogroup" aria-label="Période" data-testid="analytics-window">
        {WINDOWS.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => choose(d)} data-testid={`window-${d}`}
            className={`px-3 py-1 rounded-full text-xs ${days === d ? "bg-brand-violet text-white" : "text-soft hover:text-foreground"}`}>
            {d} jours
          </button>
        ))}
      </div>
    </div>
  );

  if (page.error && !data) return <div className="p-6 md:p-10 space-y-6">{header}<ErrorBlock message="Impossible de charger les analytics. Réessayez." onRetry={page.reload} /></div>;
  if (!data) return <div className="p-6 md:p-10 space-y-6">{header}<LoadingBlock label="Chargement des analytics…" /></div>;

  const tiles = kpis(data.sends);
  const series = data.send_series || [];
  const reasons = failureRows(data.failure_reasons);
  const bars = pipelineBars(data.pipeline);
  const leads = data.leads_series || [];

  return (
    <div className="p-6 md:p-10 space-y-6" data-testid="analytics-page">
      {header}

      <section aria-label="Envois réels" className="space-y-2">
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
          {tiles.map((k) => (
            <div key={k.key} className="surface p-4" data-testid={`kpi-${k.key}`}>
              <div className="mono-accent">{k.label}</div>
              <div className="font-display text-3xl font-bold mt-1 tabular-nums" data-testid={`kpi-${k.key}-value`}>{k.value}</div>
              <div className="text-xs text-soft mt-1">{k.hint}</div>
            </div>
          ))}
        </div>
        {!hasSends(data.sends) && <p className="text-sm text-soft" data-testid="sends-none">Aucun envoi réel sur les {data.days} derniers jours : les taux s&apos;afficheront après les premiers envois.</p>}
      </section>

      <div className="grid lg:grid-cols-2 gap-4">
        <Panel kicker={`/// ${data.days} derniers jours`} title="Envois par jour" testId="panel-sends">
          {!hasAnyValue(series, ["accepted", "replied"])
            ? <EmptyBlock title="Aucun envoi accepté sur la période" testId="sends-empty"><p>La courbe se remplit avec les envois réels acceptés par le fournisseur.</p></EmptyBlock>
            : (
              <>
                <AreaLineChart rows={series} areaKey="replied" lineKey="accepted" tickLabel={dayLabel} label="Envois acceptés (ligne) et réponses (aire) par jour" areaColor="var(--brand-lilac)" lineColor="var(--brand-violet)" />
                <p className="flex flex-wrap gap-4 text-xs text-soft mt-1" data-testid="sends-legend">
                  <Swatch color="var(--brand-violet)">Envois acceptés</Swatch>
                  <Swatch color="var(--brand-lilac)">Réponses (au jour de l&apos;envoi)</Swatch>
                </p>
              </>
            )}
        </Panel>

        <Panel kicker="/// refus des fournisseurs" title="Pourquoi les envois échouent" testId="panel-failures">
          {reasons.length === 0
            ? <EmptyBlock title="Aucun échec sur la période" testId="failures-empty"><p>Les refus du fournisseur d&apos;envoi s&apos;affichent ici, avec leur raison.</p></EmptyBlock>
            : (
              <ul className="divide-y divide-border" data-testid="failure-list">
                {reasons.map((r) => (
                  <li key={r.key} className="py-2 flex gap-3 items-start text-sm" data-testid="failure-row">
                    <span className="font-mono text-base font-bold tabular-nums w-10 shrink-0 text-right">{r.count}</span>
                    <span className="min-w-0">
                      <span className="block">{r.label}</span>
                      {r.raw && <span className="block text-xs text-soft break-words font-mono mt-0.5">{r.raw}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
        </Panel>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Panel kicker="/// CRM" title="Pipeline par étape" testId="panel-pipeline">
          {!data.pipeline || !data.pipeline.total
            ? <EmptyBlock title="Aucun lead dans le pipeline" testId="pipeline-empty"><p>Ajoutez ou importez des leads pour voir où ils en sont.</p></EmptyBlock>
            : (
              <>
                <HBarChart items={bars} label="Leads par étape du pipeline" />
                <p className="text-sm text-soft mt-3" data-testid="pipeline-line">{pipelineLine(data.pipeline)}</p>
              </>
            )}
        </Panel>

        <Panel kicker={`/// ${data.days} derniers jours`} title="Nouveaux leads par jour" testId="panel-leads">
          {!hasAnyValue(leads, ["created"])
            ? <EmptyBlock title="Aucun nouveau lead sur la période" testId="leads-empty"><p>Les leads ajoutés (carte, import, saisie) apparaissent ici.</p></EmptyBlock>
            : <VBarChart rows={leads} labelKey="date" valueKey="created" tickLabel={dayLabel} label="Nouveaux leads par jour" color="var(--brand-violet)" />}
        </Panel>
      </div>

      <details className="surface p-4" data-testid="analytics-legacy">
        <summary className="cursor-pointer mono-accent">Anciens envois et territoires</summary>
        <LegacyPanels />
      </details>
    </div>
  );
}
