import { useState } from "react";
import { toast } from "sonner";
import { ArrowsClockwise, EnvelopeOpen, Lightning, MagnifyingGlass, Robot, ShieldCheck } from "@phosphor-icons/react";
import PageShell from "@/components/PageShell";
import HubTabs from "@/components/shell/HubTabs";
import { canDecide, draftJobsApi, mandatesApi, outboundApi, prospectsApi, systemApi, useAsync } from "@/lib/outreach";
import { describeApiError } from "@/lib/outreachFormat";
import { useAuth } from "@/contexts/AuthContext";
import AutomationMax from "@/pages/AutomationMax";
import Agents from "@/pages/Agents";
import AutopilotPanel from "@/components/hub/AutopilotPanel";

function OpsControls() {
  const { user } = useAuth();
  const decide = canDecide(user);
  const [busy, setBusy] = useState("");
  const ops = useAsync(() => systemApi.ops(), [], { key: "system:ops", intervalMs: 30000 });
  const drafts = useAsync(() => draftJobsApi.summary(), [], { key: "draft-jobs:summary", intervalMs: 30000 });

  const run = async (name, fn, ok) => {
    setBusy(name);
    try { await fn(); toast.success(ok); await Promise.all([ops.reload(), drafts.reload()]); }
    catch (e) { toast.error(describeApiError(e)); }
    finally { setBusy(""); }
  };

  return (
    <section className="surface p-5 space-y-4" data-testid="automation-ops-controls">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="mono-accent">// Pipeline controls</div>
          <h2 className="font-display text-lg font-bold">Exécution du moteur</h2>
          <p className="text-sm text-soft">Actions réelles sur le pipeline existant. Aucun envoi non autorisé, aucun résultat simulé.</p>
        </div>
        <button className="btn-ghost" onClick={() => { ops.reload(); drafts.reload(); }} data-testid="ops-refresh"><ArrowsClockwise size={14} /> REFRESH</button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={!decide || busy === "discovery"} onClick={() => run("discovery", () => prospectsApi.runDiscovery(), "Découverte lancée (source configurée).")} data-testid="ops-run-discovery">
          <MagnifyingGlass size={14} /> {busy === "discovery" ? "RUNNING…" : "RUN DISCOVERY"}
        </button>
        <button className="btn-ghost" disabled={!decide || busy === "drafts"} onClick={() => run("drafts", () => draftJobsApi.run(), "Préparation des brouillons IA lancée.")} data-testid="ops-run-drafts">
          <Lightning size={14} /> {busy === "drafts" ? "RUNNING…" : "GENERATE AI DRAFTS"}
        </button>
        <button className="btn-ghost" disabled={!decide || busy === "inbox"} onClick={() => run("inbox", () => outboundApi.syncInbox(), "Synchronisation des réponses/bounces lancée.")} data-testid="ops-sync-inbox">
          <EnvelopeOpen size={14} /> {busy === "inbox" ? "RUNNING…" : "SYNC INBOX"}
        </button>
      </div>
      <div className="grid md:grid-cols-2 gap-4 text-sm">
        <div className="rounded-xl border border-border p-3">
          <div className="mono-accent mb-2">Draft jobs</div>
          {drafts.data ? <pre className="text-xs text-soft whitespace-pre-wrap">{JSON.stringify(drafts.data, null, 2)}</pre> : <div className="text-soft">Aucune donnée.</div>}
        </div>
        <div className="rounded-xl border border-border p-3">
          <div className="mono-accent mb-2">Ops / failures</div>
          {ops.data ? (
            <dl className="space-y-1">
              <div className="flex justify-between gap-2"><dt className="text-soft">Scraping running</dt><dd>{ops.data.scraping_running ?? "—"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-soft">Email queued/failed</dt><dd>{ops.data.email_queue?.queued ?? 0} / {ops.data.email_queue?.failed ?? 0}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-soft">WhatsApp queued/failed</dt><dd>{ops.data.whatsapp_queue?.queued ?? 0} / {ops.data.whatsapp_queue?.failed ?? 0}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-soft">Failed jobs (24h)</dt><dd>{ops.data.failed_jobs_24h ?? 0}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-soft">Last webhook</dt><dd className="truncate">{ops.data.last_webhook_at || "—"}</dd></div>
            </dl>
          ) : <div className="text-soft">Aucune donnée.</div>}
        </div>
      </div>
      {!decide && <p className="text-xs text-soft">Seul un owner/admin peut déclencher ces actions.</p>}
    </section>
  );
}

// « Automatisations » : le mandat borné (Automatisation max) et les agents sur une seule page. L'interrupteur serveur
// (FEATURE_AUTOMATION_MAX) et l'autorisation d'un propriétaire restent les seules façons de faire agir un mandat.
export default function AutomationsHub({ tab = "max" }) {
  const overview = useAsync(() => mandatesApi.overview(), [], { key: "mandates:overview", intervalMs: 30000 });
  const mandates = overview.data && Array.isArray(overview.data.mandates) ? overview.data.mandates.length : undefined;
  const tabs = [
    { to: "/app/automation-max", label: "Mandat", testId: "hub-tab-max", icon: <ShieldCheck size={15} aria-hidden="true" />, count: mandates,
      hint: "Une autorisation explicite et bornée : le système envoie dans ces limites et s'arrête de lui-même." },
    { to: "/app/agents", label: "Agents", testId: "hub-tab-agents", icon: <Robot size={15} aria-hidden="true" />,
      hint: "Les tâches de fond supervisées par un opérateur." },
  ];
  return (
    <PageShell testId="automations-hub" kicker="Pilotage" title="Automatisations"
      lead="Le pilote automatique trouve, ajoute, qualifie et prépare ; le mandat envoie, dans ses plafonds. Tout s'active à votre demande et s'arrête à tout instant.">
      <AutopilotPanel />
      <OpsControls />
      <HubTabs tabs={tabs} label="Automatisations" />
      {tab === "agents" ? <Agents embedded /> : <AutomationMax embedded />}
    </PageShell>
  );
}
