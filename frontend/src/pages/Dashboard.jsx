import { useState } from "react";
import { toast } from "sonner";
import { ArrowsClockwise, Calendar } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { canDecide, dashboardApi, outboundApi, useAsync } from "@/lib/outreach";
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
            Ce qui aide à décider, par sujet. Chaque chiffre vient de vos données ; un tiret veut dire « pas encore connu ».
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

          {/* Details on demand: they do not compete with the decisions above */}
          <details className="rounded-xl border border-border bg-card/60 px-4 py-3 text-sm" data-testid="dash-details">
            <summary className="cursor-pointer select-none font-mono text-xs uppercase tracking-[0.18em] text-soft">Détails : répartition géographique</summary>
            <div className="mt-3"><Widget title="Où sont vos prospects" testId="widget-geo"><GeoDistribution geo={d.geography} /></Widget></div>
          </details>
        </>
      )}
    </div>
  );
}
