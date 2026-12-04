import { ArrowsClockwise } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/outreach";
import { durationText, stateOf, summaryLine, whenText } from "@/lib/agentsFormat";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/outreach/States";

export const RUNS_MS = 10000;

// The execution console: the four agents that really execute work (lead scoring, map search, AI drafts, autopilot) and
// their latest runs, exactly as the server recorded them (GET /agents/runs), refreshed every 10 s while the tab is
// visible. No simulated activity: an agent that never ran says « Au repos », a failure shows its recorded reason.
export default function Agents({ embedded = false }) {
  const page = useAsync(() => api.get("/agents/runs").then((r) => r.data), [], { key: "agents:runs", intervalMs: RUNS_MS });
  const d = page.data;
  return (
    <div className={embedded ? "space-y-6" : "mx-auto max-w-5xl space-y-6 px-4 py-6 md:px-8 md:py-8"} data-testid="agents-console">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {!embedded && <h1 className="text-3xl font-bold tracking-tight md:text-4xl">Agents</h1>}
          <p className="text-sm text-soft" data-testid="agents-summary">{d ? summaryLine(d.agents) : "Chargement…"}</p>
        </div>
        <button className="btn-ghost" onClick={page.reload} data-testid="agents-refresh"><ArrowsClockwise size={14} /> ACTUALISER</button>
      </div>
      {page.error && !d && <ErrorBlock message={page.error} onRetry={page.reload} />}
      {!d && !page.error && <LoadingBlock label="Chargement des exécutions…" />}
      {d && (
        <>
          <ul className="grid gap-2 sm:grid-cols-2" aria-label="État des agents">
            {d.agents.map((a) => (
              <li key={a.agent} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3" data-testid={`agent-${a.agent}`}>
                <div className="min-w-0">
                  <div className="font-semibold">{a.name}</div>
                  <div className="text-xs text-faint">Dernière exécution : {whenText(a.last_run_at)}</div>
                </div>
                <span className={`chip ${stateOf(a.state).tone}`} data-testid={`agent-${a.agent}-state`}>{stateOf(a.state).label}</span>
              </li>
            ))}
          </ul>
          {d.runs.length === 0 ? (
            <EmptyBlock title="Aucune exécution enregistrée" testId="agents-runs-empty">
              <p>Les exécutions apparaissent ici dès qu&apos;un agent travaille : une recherche sur la carte, une notation de leads, un brouillon IA ou un passage du pilote automatique.</p>
            </EmptyBlock>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm" data-testid="agents-runs">
                <thead className="border-b border-border bg-card text-left text-xs text-faint">
                  <tr><th className="p-3">Agent</th><th className="p-3">Tâche</th><th className="p-3">Statut</th><th className="p-3">Début</th><th className="p-3">Durée</th><th className="p-3">Résultat</th></tr>
                </thead>
                <tbody>
                  {d.runs.map((r) => (
                    <tr key={`${r.agent}-${r.id}`} className="border-b border-border align-top" data-testid="agents-run">
                      <td className="p-3 font-medium">{r.agent_name}</td>
                      <td className="p-3 text-soft">{r.task}</td>
                      <td className="p-3"><span className={`chip ${stateOf(r.status).tone}`}>{stateOf(r.status).label}</span></td>
                      <td className="p-3 whitespace-nowrap font-mono text-xs">{whenText(r.started_at)}</td>
                      <td className="p-3 whitespace-nowrap font-mono text-xs">{durationText(r.duration_ms)}</td>
                      <td className="p-3">{r.error ? <span className="text-soft" data-testid="agents-run-error">{r.error}</span> : r.output || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
