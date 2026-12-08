import { useState } from "react";
import { toast } from "sonner";
import { ArrowsClockwise, Calendar, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { analyticsApi, canDecide, dashboardApi, outboundApi, systemApi, useAsync } from "@/lib/outreach";
import { LIVE_MS } from "@/lib/live";
import { describeApiError } from "@/lib/outreachFormat";
import { ErrorBlock, LoadingBlock } from "@/components/outreach/States";
import FocusPanel from "@/components/outreach/FocusPanel";
import {
  ActivityChart,
  CampaignHealth,
  ConversionFunnel,
  GeoDistribution,
  Inbox,
  KpiStrip,
  LimitsCompliance,
  LiveSignals,
  QualificationBreakdown,
  TopSignals,
  Widget,
} from "@/components/dashboard/Widgets";

const DATE_RANGES = [
  { label: "Aujourd'hui", days: 1 },
  { label: "7 jours", days: 7 },
  { label: "14 jours", days: 14 },
  { label: "30 jours", days: 30 },
  { label: "90 jours", days: 90 },
];

export default function Dashboard() {
  const { user } = useAuth();
  const [selectedRange, setSelectedRange] = useState(14);
  const [busy, setBusy] = useState(false);

  // Live query: updates when selectedRange changes
  const page = useAsync(
    () => dashboardApi.overview(selectedRange),
    [selectedRange],
    { key: `dashboard:${selectedRange}`, intervalMs: LIVE_MS }
  );
  const { reload } = page;
  const readiness = useAsync(() => systemApi.readiness(), [], { key: "system:readiness", intervalMs: LIVE_MS * 2 });
  const ops = useAsync(() => systemApi.ops(), [], { key: "system:ops", intervalMs: LIVE_MS * 2 });
  const costs = useAsync(() => systemApi.costs(), [], { key: "system:costs", intervalMs: LIVE_MS * 4 });
  const analytics = useAsync(() => analyticsApi.overview(selectedRange), [selectedRange], { key: `analytics:${selectedRange}`, intervalMs: LIVE_MS * 2 });

  const togglePause = async () => {
    setBusy(true);
    try {
      const paused = !page.data.limits.paused;
      await outboundApi.putLimits({ sending_paused: paused });
      toast.success(paused ? "Envois en pause pour cette organisation" : "Envois repris");
      await reload();
    } catch (err) {
      toast.error(describeApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const d = page.data;
  return (
    <div className="p-6 md:p-10 space-y-6" data-testid="dashboard-page">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <div className="mono-accent inline-flex items-center gap-2">
            <span className="pos-live-dot" aria-hidden="true" /> en direct
          </div>
          <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15]">Résumé</h1>
          <p className="text-soft mt-1 max-w-2xl">
            Votre centre de pilotage commercial : leads qualifiés, campagnes, délivrabilité et opportunités réelles. Chaque chiffre provient de la base de données.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Date range filter */}
          <div className="flex items-center rounded-xl bg-white/[0.04] border border-white/10 p-1" data-testid="dashboard-date-filter" role="group" aria-label="Période">
            <Calendar size={14} className="text-brand-lilac ml-2 mr-1" />
            {DATE_RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                aria-pressed={selectedRange === r.days}
                onClick={() => setSelectedRange(r.days)}
                className={`px-2.5 py-1 text-xs rounded-lg transition-all ${
                  selectedRange === r.days
                    ? "bg-brand-500 text-white font-medium shadow-[0_0_12px_rgba(124,58,237,0.5)]"
                    : "text-white/70 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <button className="btn-ghost" onClick={reload} disabled={page.loading} data-testid="dashboard-refresh">
            <ArrowsClockwise size={14} className={page.loading ? "animate-spin" : ""} /> ACTUALISER
          </button>
        </div>
      </div>

      {d?.kpis?.pending_review > 0 && (
        <Link
          to="/app/prospects/review"
          className="surface flex flex-wrap items-center justify-between gap-3 p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-violet hover:border-brand-400/40"
          data-testid="dashboard-review-action"
        >
          <span>
            <strong>{d.kpis.pending_review} prospects awaiting review</strong>
            <span className="block text-sm text-muted-foreground">
              Check their sources and decide what belongs in your CRM.
            </span>
          </span>
          <span className="btn-primary">OPEN REVIEW QUEUE</span>
        </Link>
      )}

      <FocusPanel />

      {page.loading && !d && <LoadingBlock label="Reading your data…" />}
      {page.error && <ErrorBlock message={page.error} onRetry={reload} />}

      {d && (
        <>
          <KpiStrip kpis={d.kpis} limits={d.limits} />

          {/* 1 · Pipeline: from discovered to replied, then where the review stands */}
          <section aria-label="Pipeline" className="space-y-3" data-testid="dash-pipeline">
            <h2 className="eyebrow">Pipeline</h2>
            <div className="grid md:grid-cols-2 gap-4">
              <Widget title="De la découverte à la réponse" testId="widget-funnel"><ConversionFunnel kpis={d.kpis} /></Widget>
              <Widget title="Revue des prospects" testId="widget-qualification"><QualificationBreakdown kpis={d.kpis} /></Widget>
            </div>
          </section>

          {/* 2 · Discovery and qualification: what was just found, and the signals that justify it */}
          <section aria-label="Découverte et qualification" className="space-y-3" data-testid="dash-discovery">
            <h2 className="eyebrow">Découverte et qualification</h2>
            <div className="grid xl:grid-cols-3 gap-4">
              <div className="xl:col-span-2">
                <Widget title="Dernières découvertes" testId="widget-signals"><LiveSignals prospects={d.latest_prospects} signals={d.latest_signals} /></Widget>
              </div>
              <Widget title="Signaux les plus fréquents" testId="widget-top-signals"><TopSignals items={d.top_signals} /></Widget>
            </div>
          </section>

          {/* 3 · Campaigns and replies */}
          <section aria-label="Campagnes et réponses" className="space-y-3" data-testid="dash-campaigns">
            <h2 className="eyebrow">Campagnes et réponses</h2>
            <Widget title="Envois et réponses" kicker={`${selectedRange} derniers jours`} testId="widget-activity"><ActivityChart series={d.series} /></Widget>
            <div className="grid md:grid-cols-2 gap-4">
              <Widget title="Santé des campagnes" testId="widget-campaigns"><CampaignHealth campaigns={d.campaigns} /></Widget>
              <Widget title="Dernières réponses" testId="widget-inbox"><Inbox items={d.inbox} /></Widget>
            </div>
          </section>

          {/* 4 · Channel health: limits, pause, kill switch, sandbox */}
          <section aria-label="Santé des canaux" className="space-y-3" data-testid="dash-channels">
            <h2 className="eyebrow">Santé des canaux</h2>
            <Widget title="Limites et conformité" testId="widget-limits">
              <LimitsCompliance limits={d.limits} canEdit={canDecide(user)} busy={busy} onTogglePause={togglePause} />
            </Widget>
          </section>

          {analytics.data && (
            <section aria-label="Performance commerciale" className="space-y-3" data-testid="dash-commercial">
              <h2 className="eyebrow">Performance commerciale</h2>
              <div className="grid md:grid-cols-2 gap-4">
                <Widget title="3 thèmes commerciaux" testId="widget-topics">
                  <ul className="space-y-2 text-sm">
                    {(analytics.data.topic_distribution || []).map((t) => (
                      <li key={t.topic} className="flex items-center justify-between gap-3">
                        <span className="text-soft">{t.label || t.topic}</span>
                        <span className="font-mono font-medium">{t.count ?? 0}</span>
                      </li>
                    ))}
                    {(!analytics.data.topic_distribution || analytics.data.topic_distribution.length === 0) && <li className="text-soft">Aucune donnée (les brouillons IA classifieront les leads par thème).</li>}
                  </ul>
                </Widget>
                <Widget title="Délivrabilité réelle" testId="widget-deliverability">
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <div className="mono-accent mb-2">Email</div>
                      <dl className="space-y-1">
                        {Object.entries(analytics.data.email_performance || {}).map(([k, v]) => <div key={k} className="flex justify-between gap-2"><dt className="text-soft">{k}</dt><dd>{v}</dd></div>)}
                        {Object.keys(analytics.data.email_performance || {}).length === 0 && <div className="text-soft">Aucun envoi réel.</div>}
                      </dl>
                    </div>
                    <div>
                      <div className="mono-accent mb-2">WhatsApp</div>
                      <dl className="space-y-1">
                        {Object.entries(analytics.data.whatsapp_performance || {}).map(([k, v]) => <div key={k} className="flex justify-between gap-2"><dt className="text-soft">{k}</dt><dd>{v}</dd></div>)}
                        {Object.keys(analytics.data.whatsapp_performance || {}).length === 0 && <div className="text-soft">Aucun envoi réel.</div>}
                      </dl>
                    </div>
                  </div>
                </Widget>
              </div>
            </section>
          )}

          {/* Details on demand: they do not compete with the decisions above */}
          <details className="rounded-xl border border-border bg-card/60 px-4 py-3 text-sm" data-testid="dash-details">
            <summary className="cursor-pointer select-none font-mono text-xs uppercase tracking-[0.18em] text-soft">Détails : répartition géographique</summary>
            <div className="mt-3"><Widget title="Où sont vos prospects" testId="widget-geo"><GeoDistribution geo={d.geography} /></Widget></div>
          </details>

          {readiness.data?.checks && (
            <section aria-label="Déploiement et opérations" className="space-y-3" data-testid="dash-readiness">
              <h2 className="eyebrow">Déploiement & opérations</h2>
              <div className="grid md:grid-cols-2 gap-4">
                <Widget title="Deployment readiness gate" kicker={readiness.data.gate_status} testId="widget-readiness">
                  <ul className="space-y-2 text-sm">
                    {readiness.data.checks.map((c) => (
                      <li key={c.id} className="flex items-start gap-2">
                        {c.passed ? <CheckCircle size={16} className="text-emerald-400 mt-0.5 shrink-0" /> : <WarningCircle size={16} className="text-amber-300 mt-0.5 shrink-0" />}
                        <span><span className="font-medium">{c.label}</span><span className="block text-xs text-soft">{c.detail}</span></span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-soft mt-3">{readiness.data.passed_count}/{readiness.data.total_count} checks passed. Production deploy remains blocked until all mandatory checks pass.</p>
                </Widget>
                <Widget title="Operations & coûts API" testId="widget-ops">
                  {ops.data && typeof ops.data === "object" ? (
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                      <dt className="text-soft">Scraping jobs running</dt><dd>{ops.data.scraping_running ?? "—"}</dd>
                      <dt className="text-soft">Email queue (queued)</dt><dd>{ops.data.email_queue?.queued ?? 0}</dd>
                      <dt className="text-soft">Email failed</dt><dd>{ops.data.email_queue?.failed ?? 0}</dd>
                      <dt className="text-soft">WhatsApp queued</dt><dd>{ops.data.whatsapp_queue?.queued ?? 0}</dd>
                      <dt className="text-soft">WhatsApp failed</dt><dd>{ops.data.whatsapp_queue?.failed ?? 0}</dd>
                      <dt className="text-soft">Failed jobs (24h)</dt><dd>{ops.data.failed_jobs_24h ?? 0}</dd>
                      <dt className="text-soft">Last webhook</dt><dd className="truncate">{ops.data.last_webhook_at || "—"}</dd>
                      <dt className="text-soft">Last campaign</dt><dd className="truncate">{ops.data.last_campaign?.name || "—"}</dd>
                      <dt className="text-soft">AI spend (month, est.)</dt><dd>{costs.data?.total_estimated_usd != null ? `$${Number(costs.data.total_estimated_usd).toFixed(4)}` : "—"}</dd>
                      <dt className="text-soft">AI calls (month)</dt><dd>{costs.data?.ai_calls ?? "—"}</dd>
                    </dl>
                  ) : <p className="text-sm text-soft">Operations data unavailable.</p>}
                </Widget>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
