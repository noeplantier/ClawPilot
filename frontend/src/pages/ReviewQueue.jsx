import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ArrowRight, Check, SkipForward, X } from "@phosphor-icons/react";
import { useAuth } from "@/contexts/AuthContext";
import { canDecide, prospectsApi, useAsync } from "@/lib/outreach";
import { LIVE_MS, useLive } from "@/lib/live";
import { FIELD_LABEL, LANES, LANE_LABEL, inLane, laneCounts } from "@/lib/heat";
import { readPref, writePref } from "@/lib/uiPrefs";
import HeatBadge from "@/components/outreach/HeatBadge";
import EmptyToggle from "@/components/outreach/EmptyToggle";
import { describeApiError, domainOf } from "@/lib/outreachFormat";
import ScoreBadge from "@/components/outreach/ScoreBadge";
import ScoreBreakdown from "@/components/outreach/ScoreBreakdown";
import SourceList from "@/components/outreach/SourceList";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/outreach/States";

// One pending prospect at a time, hottest first (real information + score), with the evidence needed to decide.
// The queue refreshes in the background; the card you are reading stays put, new arrivals join the lanes.
// Approve/reject records a human decision (audited); skip just moves on without deciding.
export default function ReviewQueue({ embedded = false }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [skipped, setSkipped] = useState([]);
  const [lane, setLane] = useState("all"); // all | top | hot | warm | cold
  const [showEmpty, setShowEmpty] = useState(() => readPref("review.showEmpty", false)); // prospects with no e-mail, phone or website
  const [pinned, setPinned] = useState(null); // the prospect being reviewed: a refresh never swaps it under your eyes
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const queue = useLive(
    () => prospectsApi.list({ review_status: "pending", order: "heat", limit: 100, ...(showEmpty ? {} : { hide_empty: true }) }),
    [showEmpty], { itemsOf: (d) => d.items, key: `review:queue:${showEmpty}` },
  );
  const counts = useLive(() => prospectsApi.queues("pending", { hideEmpty: !showEmpty }), [showEmpty], { idOf: () => "counts", itemsOf: (d) => [d], key: `review:counts:${showEmpty}` });
  const toggleEmpty = () => setShowEmpty((v) => { writePref("review.showEmpty", !v); return !v; });
  const everyPending = useMemo(() => (queue.data ? queue.data.items.filter((p) => !skipped.includes(p.id)) : []), [queue.data, skipped]);
  const pending = useMemo(() => inLane(everyPending, lane), [everyPending, lane]);
  const loaded = laneCounts(everyPending);
  const server = counts.data || null; // counted by the server over the whole queue (the list holds the first 100)
  const current = pending.find((p) => p.id === pinned) || pending[0];
  useEffect(() => { setPinned(pending[0] ? pending[0].id : null); }, [lane]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!pinned || !pending.some((p) => p.id === pinned)) setPinned(pending[0] ? pending[0].id : null); }, [pending, pinned]);
  const detail = useAsync(() => (current ? prospectsApi.get(current.id) : Promise.resolve(null)), [current && current.id]);

  const decide = async (decision) => {
    setBusy(true);
    setError(null);
    try {
      await prospectsApi.review(current.id, decision, note);
      if (decision === "approve") {
        const id = current.id;
        toast.success(`${current.name} approuvé : il est dans votre CRM.`, { action: { label: "Voir dans le CRM", onClick: () => navigate(`/app/leads?lead=${id}`) } });
      } else {
        toast.success(`${current.name} rejeté.`);
      }
      setNote("");
      queue.reload();
      counts.reload();
    } catch (e) {
      setError(describeApiError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={embedded ? "space-y-6" : "p-6 md:p-10 space-y-6 max-w-5xl"} data-testid="review-queue">
      {!embedded && <div>
        <div className="eyebrow">Leads › Relecture</div>
        <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15]">File de relecture</h1>
        <p className="text-soft mt-1">
          Décidez de chaque prospect à partir de ses preuves. Une approbation le rend éligible à un brouillon ; elle n&apos;envoie rien.
        </p>
      </div>}

      {queue.loading && !queue.data && <LoadingBlock label="Chargement de la file…" />}
      {queue.error && <ErrorBlock message={queue.error} onRetry={queue.reload} />}

      {queue.data && (
        <div className="space-y-2" data-testid="queue-lanes-bar">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Files par chaleur">
            {LANES.map((k) => [k, `${LANE_LABEL[k]} ${k === "all" ? (server ? server.total : loaded.total) : (server ? server[k] : loaded[k])}`]).map(([key, label]) => (
              <button key={key} onClick={() => setLane(key)} aria-pressed={lane === key} data-testid={`queue-lane-${key}`}
                className={`px-3 py-1 rounded-full text-xs border transition-colors ${lane === key ? "bg-brand-violet text-white border-brand-violet" : "bg-card border-border hover:bg-white/[0.04]"}`}>
                {label}
              </button>
            ))}
            <span className="text-xs inline-flex items-center gap-2 text-brand-lilac" role="status" aria-live="polite" data-testid="queue-live">
              <span className="pos-live-dot" aria-hidden="true" />
              {queue.stale ? "Actualisation impossible : dernières données affichées. " : ""}
              {queue.updatedAt ? `En direct · mis à jour à ${queue.updatedAt.toLocaleTimeString("fr-FR")} · toutes les ${LIVE_MS / 1000} s` : ""}
            </span>
            {server && <EmptyToggle empty={server.empty} showEmpty={showEmpty} onToggle={toggleEmpty} testId="queue-empty-toggle" />}
          </div>
          {queue.fresh.size > 0 && (
            <p className="text-xs text-brand-lilac" data-testid="queue-new">{queue.fresh.size} nouveau{queue.fresh.size === 1 ? "" : "x"} prospect{queue.fresh.size === 1 ? "" : "s"} dans la file (les plus chauds d&apos;abord).</p>
          )}
        </div>
      )}

      {queue.data && !current && (
        <EmptyBlock title={queue.data.total === 0 ? (!showEmpty && server && server.empty > 0 ? "Tous les prospects en attente sont vides" : "La file de relecture est vide") : lane !== "all" && everyPending.length > 0 ? `Aucun prospect « ${LANE_LABEL[lane]} » en attente` : "Vous avez passé tous les prospects en attente"} testId="queue-empty">
          {queue.data.total === 0 ? (
            !showEmpty && server && server.empty > 0
              ? <p>{server.empty} prospect{server.empty === 1 ? " en attente n'a" : "s en attente n'ont"} ni e-mail, ni téléphone, ni site web : {server.empty === 1 ? "il est masqué" : "ils sont masqués"}. Affichez-les ci-dessus pour en décider quand même.</p>
              : <p>Aucun prospect n&apos;attend de décision. Cherchez-en d&apos;autres sur la carte.</p>
          ) : (
            <button className="btn-ghost" onClick={() => setSkipped([])}>
              RÉAFFICHER LES PROSPECTS PASSÉS
            </button>
          )}
          <Link to="/app/prospects" className="btn-ink inline-flex">
            RETOUR AUX PROSPECTS
          </Link>
        </EmptyBlock>
      )}

      {current && (
        <>
          <div className="flex items-center justify-between text-sm text-soft" data-testid="queue-position">
            <span>
              {pending.length} sur {queue.data.total} prospect{queue.data.total === 1 ? "" : "s"} en attente restant{pending.length === 1 ? "" : "s"} dans cette session
            </span>
            <Link to={`/app/prospects/${current.id}`} className="underline inline-flex items-center gap-1">
              ouvrir la fiche complète <ArrowRight size={12} />
            </Link>
          </div>

          <section className="surface p-5 space-y-4" data-testid="queue-card">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <h2 className="font-display text-2xl font-bold" data-testid="queue-name">{current.name}</h2>
                <p className="text-sm text-soft">
                  {[current.city, domainOf(current.website) || "aucun site propre indiqué"].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="flex flex-col items-end gap-2">
                <HeatBadge heat={current.heat} />
                <ScoreBadge score={current.score} coverage={current.coverage} showCoverage />
              </div>
            </div>
            {current.heat && (
              <p className="text-xs text-soft" data-testid="queue-known">
                Connu : {current.heat.known.map((k) => FIELD_LABEL[k]).join(", ") || "rien pour l'instant"}
                {current.heat.missing.length > 0 && <> · <span className="text-faint">inconnu : {current.heat.missing.map((k) => FIELD_LABEL[k]).join(", ")}</span></>}
              </p>
            )}

            {detail.loading && <LoadingBlock label="Chargement des preuves…" />}
            {detail.error && <ErrorBlock message={detail.error} onRetry={detail.reload} />}
            {detail.data && (
              <>
                <ScoreBreakdown detail={detail.data.score_detail} />
                <div>
                  <h3 className="font-display font-bold mb-2">D&apos;où viennent les données</h3>
                  <SourceList sources={detail.data.sources} />
                </div>
              </>
            )}

            {error && (
              <div role="alert" className="text-sm text-red-300 bg-red-500/10 border border-red-400/40 rounded-md p-3" data-testid="queue-error">
                {error}
              </div>
            )}
            <div className="space-y-2 pt-2 border-t border-border">
              <label className="mono-accent block" htmlFor="review-note">
                note (facultative, gardée sur le prospect, hors du journal d&apos;audit)
              </label>
              <textarea id="review-note" className="neo-input" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="review-note" />
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" disabled={!canDecide(user) || busy} onClick={() => decide("approve")} data-testid="queue-approve">
                  <Check size={14} weight="bold" /> APPROUVER
                </button>
                <button className="btn-ghost" disabled={!canDecide(user) || busy} onClick={() => decide("reject")} data-testid="queue-reject">
                  <X size={14} /> REJETER
                </button>
                <button className="btn-ghost" disabled={busy} onClick={() => setSkipped((s) => [...s, current.id])} data-testid="queue-skip">
                  <SkipForward size={14} /> PASSER
                </button>
                {!canDecide(user) && <span className="mono-accent self-center text-faint">décider demande un rôle propriétaire ou administrateur</span>}
              </div>
            </div>
          </section>
          {pending.length > 1 && (
            <section className="surface p-4" data-testid="queue-next">
              <h3 className="font-display font-bold mb-2">Ensuite</h3>
              <ul className="divide-y divide-border">
                {pending.filter((p) => p.id !== current.id).slice(0, 6).map((p) => (
                  <li key={p.id} className={`py-2 flex items-center justify-between gap-3 ${queue.fresh.has(p.id) ? "bg-brand-violet/10" : ""}`} data-testid="queue-next-row">
                    <span className="min-w-0">
                      <span className="font-medium block truncate">{p.name}{queue.fresh.has(p.id) && <span className="chip chip-cyan ml-2">nouveau</span>}</span>
                      <span className="text-xs text-soft">{[p.city, domainOf(p.website) || "aucun site propre indiqué"].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <HeatBadge heat={p.heat} compact />
                      <button className="btn-ghost !py-1 !px-2 text-xs" onClick={() => setPinned(p.id)} data-testid="queue-open-next">RELIRE MAINTENANT</button>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
