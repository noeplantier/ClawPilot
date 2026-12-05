import { Link } from "react-router-dom";
import { Database, FileArrowUp, MapTrifold } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { LIVE_MS, useMandateLive } from "@/lib/live";
import { importsApi, mapApi, prospectsApi, useAsync } from "@/lib/outreach";
import { mergeHistory } from "@/lib/batchHistory";
import { formatDateTime } from "@/lib/outreachFormat";
import DraftJobsStrip from "@/components/outreach/DraftJobsStrip";
import { EmptyBlock } from "@/components/outreach/States";

const LAUNCH = [
  { to: "/app/map", icon: MapTrifold, title: "Chercher sur la carte", text: "Tracez une zone, choisissez une activité : les lieux publiés sur OpenStreetMap, puis ajoutez-les." },
  { to: "/app/prospects/import", icon: FileArrowUp, title: "Importer une liste", text: "Un CSV ou un JSON que vous avez le droit d'utiliser, avec son origine et sa base légale enregistrées." },
  { to: "/app/sources", icon: Database, title: "Lancer une source", text: "Annuaires autorisés et sources publiques, une exécution à la fois." },
];
const TONE = { success: "chip-success", danger: "chip-danger", warn: "chip-warn" };
const DRAFT_STREAM_LABEL = { queued: "En file", generating: "En rédaction", ready: "Prêts", failed: "En échec", unavailable: "En attente de l'IA" };
// "accepted" = accepted by the provider, never a proof of delivery.
const SEND_STREAM_LABEL = { planned: "Planifiés", processing: "En cours", accepted: "Acceptés", failed: "En échec", bounced: "Rebonds", reply: "Réponses" };

function Metric({ label, value, testId }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <dt className="text-xs text-faint">{label}</dt>
      <dd className="font-display text-xl font-bold" data-testid={testId}>{value}</dd>
    </div>
  );
}

// What was launched and how it is going, from what the server stored. Launching happens on each screen (a search is
// drawn on the map, an import has its form); this page only gathers the progress. Nothing here is simulated.
export default function Batches() {
  const searches = useAsync(() => mapApi.recent(20).catch(() => []), [], { key: "batches:searches", intervalMs: LIVE_MS });
  const imports = useAsync(() => importsApi.list().catch(() => []), [], { key: "batches:imports", intervalMs: LIVE_MS });
  const queue = useAsync(() => prospectsApi.toEnrich({ limit: 1 }).catch(() => null), [], { key: "batches:queue", intervalMs: LIVE_MS });
  const mandates = useAsync(() => api.get("/outreach-mandates").then((r) => r.data).catch(() => []), [], { key: "mandates:list", intervalMs: LIVE_MS });
  const mandate = (mandates.data || []).find((m) => m.status === "active") || (mandates.data || [])[0] || null;
  const live = useMandateLive(
    (since, signal) => api.get(`/outreach-mandates/${mandate.id}/live`, { params: since ? { since } : {}, signal }).then((r) => r.data),
    mandate?.id,
    { enabled: !!mandate }
  );
  const history = mergeHistory(searches.data, imports.data);
  const counts = live.data?.counts;
  const events = live.data?.events || [];
  const num = (value) => (counts ? value : "—"); // never show a invented zero for a stream we have not read
  return (
    <div className="p-6 md:p-10 space-y-8" data-testid="batches-page">
      <div>
        <div className="eyebrow">lancements et historique</div>
        <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15]">Lots</h1>
        <p className="text-soft mt-1 max-w-2xl">Lancez une recherche ou un import, suivez ce qui se prépare et retrouvez ce qui a déjà tourné.</p>
      </div>

      <section className="grid gap-3 md:grid-cols-3" aria-label="Lancer">
        {LAUNCH.map(({ to, icon: Icon, title, text }) => (
          <Link key={to} to={to} className="surface p-5 space-y-2 hover:border-brand-violet/60 transition-colors" data-testid={`launch-${to.split("/").pop()}`}>
            <Icon size={22} weight="duotone" className="text-brand-lilac" />
            <div className="font-display font-semibold">{title}</div>
            <p className="text-sm text-soft">{text}</p>
          </Link>
        ))}
      </section>

      <section className="surface p-5 space-y-3" aria-label="Mandat" data-testid="mandate-live">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold">Mandat en direct</h2>
          <span className="chip" data-testid="mandate-live-status">
            {live.data?.status || (mandates.loading ? "…" : "aucun mandat")}
          </span>
        </div>
        {!mandate ? (
          <p className="text-sm text-soft">Aucun mandat : créez-en un pour démarrer la découverte automatique.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2 text-xs" data-testid="mandate-live-flags">
              <span className="chip">{counts?.discovery_in_progress ? "Découverte en cours" : "Découverte au repos"}</span>
              {live.data?.paused && <span className="chip chip-warn">En pause</span>}
              {live.data?.stopped && <span className="chip chip-danger">Arrêté</span>}
              {live.reconnecting && <span className="chip chip-warn" data-testid="mandate-live-reconnecting">Reconnexion…</span>}
            </div>
            <dl className="grid grid-cols-2 md:grid-cols-4 gap-2" data-testid="mandate-live-counts">
              <Metric label="Leads découverts" value={num(counts?.leads_discovered)} testId="mandate-live-discovered" />
              <Metric label="Doublons exclus" value={num(counts?.duplicates_excluded)} testId="mandate-live-duplicates" />
              <Metric label="Leads qualifiés" value={num(counts?.leads_qualified)} testId="mandate-live-qualified" />
              <Metric label="Leads prioritaires" value={num(counts?.hot_leads)} testId="mandate-live-hot" />
            </dl>
            {live.data?.streams?.drafts?.available && (
              <dl className="grid grid-cols-3 md:grid-cols-5 gap-2" data-testid="mandate-live-drafts">
                {["queued", "generating", "ready", "failed", "unavailable"].map((key) => (
                  <Metric key={key} label={DRAFT_STREAM_LABEL[key]} value={live.data.streams.drafts[key]} testId={`mandate-live-draft-${key}`} />
                ))}
              </dl>
            )}
            {live.data?.streams?.send_queue?.available && (
              <dl className="grid grid-cols-3 md:grid-cols-6 gap-2" data-testid="mandate-live-send-queue">
                {["planned", "processing", "accepted", "failed", "bounced", "reply"].map((key) => (
                  <Metric key={key} label={SEND_STREAM_LABEL[key]} value={live.data.streams.send_queue[key]} testId={`mandate-live-send-${key}`} />
                ))}
              </dl>
            )}
            {(live.data?.streams?.replies || live.data?.streams?.oppositions) && (
              <p className="text-xs text-soft" data-testid="mandate-live-replies">
                Réponses : {live.data.streams.replies?.available ? live.data.streams.replies.count : "—"} ·
                Oppositions : {live.data.streams.oppositions?.available ? live.data.streams.oppositions.count : "—"}
              </p>
            )}
            {live.data?.streams?.reply_collection?.available === false && (
              <p className="text-xs text-faint" data-testid="mandate-live-reply-collection">
                Collecte des réponses non configurée : aucun envoi automatique ne démarrera tant qu’une boîte IMAP n’est pas renseignée.
              </p>
            )}
            {live.data?.streams?.stop_reason && (
              <p className="text-xs text-amber-300" data-testid="mandate-live-stop-reason">
                Arrêt automatique : {live.data.streams.stop_reason}
              </p>
            )}
            {live.data?.latest_batch?.error_summary && (
              <p className="text-xs text-red-300" data-testid="mandate-live-error">{live.data.latest_batch.error_summary}</p>
            )}
            {events.length > 0 && (
              <ul className="text-xs text-soft divide-y divide-border" data-testid="mandate-live-events">
                {events.map((e) => (
                  <li key={e.id} className="py-1 flex gap-2 justify-between">
                    <span>{e.action}</span>
                    <time className="text-faint" dateTime={e.at}>{formatDateTime(e.at)}</time>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section className="surface p-5 space-y-3" aria-label="En cours" data-testid="batches-progress">
        <h2 className="font-display text-lg font-bold">En cours</h2>
        <DraftJobsStrip />
        <div className="text-xs" data-testid="batches-queue">
          {queue.data ? (
            <>
              <b>À enrichir</b> · {queue.data.total} prospect{queue.data.total > 1 ? "s attendent" : " attend"} un e-mail, un téléphone, une adresse ou une position.{" "}
              <Link to="/app/prospects/to-enrich" className="underline">Ouvrir la file</Link>
            </>
          ) : "…"}
        </div>
      </section>

      <section className="space-y-3" aria-label="Historique">
        <h2 className="font-display text-lg font-bold">Historique</h2>
        {history.length === 0 && !searches.loading && !imports.loading ? (
          <EmptyBlock title="Rien n'a encore été lancé">Lancez une recherche sur la carte ou importez une liste : elle apparaîtra ici avec son résultat.</EmptyBlock>
        ) : (
          <div className="surface divide-y divide-border" data-testid="batches-history">
            {history.map((e) => (
              <Link key={e.key} to={e.to} className="flex flex-wrap items-center gap-3 p-4 hover:bg-white/[0.03]" data-testid="batches-row">
                <span className="mono-accent w-28 shrink-0">{e.kind}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{e.title}</span>
                <span className="text-sm text-soft">{e.detail}</span>
                <span className={`chip ${TONE[e.tone]}`}>{e.status}</span>
                <time className="text-xs text-faint w-36 text-right" dateTime={e.at || undefined}>{e.at ? formatDateTime(e.at) : "—"}</time>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
