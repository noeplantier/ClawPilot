import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { toast } from "sonner";
import {
  Plus, MagnifyingGlass, Envelope, Phone, Trash, Table, Sparkle, X, UploadSimple, PaperPlaneTilt, MapTrifold, Kanban,
} from "@phosphor-icons/react";
import PipelineBoard from "@/components/crm/PipelineBoard";
import { PIPELINE, moveLead, stageMeta } from "@/lib/crmFormat";
import AIComposerModal from "@/components/AIComposerModal";
import BulkLeadsModal from "@/components/BulkLeadsModal";
import BatchComposerModal from "@/components/BatchComposerModal";
import LeadsBulkBar from "@/components/LeadsBulkBar";
import LeadDetailDrawer from "@/components/LeadDetailDrawer";
import HeatBadge from "@/components/outreach/HeatBadge";
import EmptyToggle from "@/components/outreach/EmptyToggle";
import { LANES, LANE_LABEL, inLane, laneCounts, splitEmpty } from "@/lib/heat";
import { LIVE_MS, useLive } from "@/lib/live";
import { useAsync } from "@/lib/outreach";
import { readPref, writePref } from "@/lib/uiPrefs";

// Where a prospect from discovery (map, sources, import) stands in the human review; a CRM lead has none.
const REVIEW_LABEL = { pending: "à relire", approved: "approuvé", rejected: "rejeté" };
const PRIORITY_LABEL = { high: "Haute", medium: "Moyenne", low: "Basse" };
const SCORING_STATUS = { queued: "en attente", running: "en cours", succeeded: "terminé", partial: "partiel", failed: "en échec" };
const REVIEW_CHIP = { pending: "chip-warn", approved: "chip-success", rejected: "chip-danger" };
// The views of the CRM, drawn like the review tabs of Prospects: the list, the sales pipeline (an old « ?view=kanban » link
// opens it too) and the one map.
const VIEWS = [
  { key: "table", label: "CRM", Icon: Table },
  { key: "pipeline", label: "Pipeline", Icon: Kanban },
  { key: "map", label: "Carte", Icon: MapTrifold },
];

export default function Leads() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawView = searchParams.get("view");
  const view = rawView === "map" ? "map" : rawView === "pipeline" || rawView === "kanban" ? "pipeline" : "table";
  const [search, setSearch] = useState("");
  const [lane, setLane] = useState("all"); // heat filter: all | top | hot | warm | cold
  const [showEmpty, setShowEmpty] = useState(() => readPref("leads.showEmpty", false)); // leads with no e-mail, phone or website
  const [showCreate, setShowCreate] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [showBatch, setShowBatch] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiDefaults, setAiDefaults] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [detailLeadId, setDetailLeadId] = useState(null);
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [fitSort, setFitSort] = useState(false);
  const [scoringJob, setScoringJob] = useState(null);
  const [scoringError, setScoringError] = useState(null);

  // Only the approved ones (?review=approved, the link shown after an approval), or every lead.
  const review = searchParams.get("review") === "approved" ? "approved" : "";
  // Real leads, hottest first (real information + score), refreshed in the background. The list is capped by the server:
  // its real total is asked for separately, so a cut list says so instead of hiding the rest.
  const live = useLive(() => api.get("/leads", { params: { search, sort: "heat", ...(review ? { review_status: review } : {}) } }).then((r) => r.data), [search, review], { key: `leads:${search || ""}:${review}` });
  const total = useAsync(() => api.get("/leads/count", { params: { search, ...(review ? { review_status: review } : {}) } }).then((r) => r.data.total), [search, review], { key: `leads:count:${search || ""}:${review}`, intervalMs: LIVE_MS });
  const cut = typeof total.data === "number" && live.data ? Math.max(0, total.data - live.data.length) : 0;
  // A lead named in the address (?lead=<id>, the link « Voir dans le CRM ») opens at once, wherever it ranks in the list.
  const leadParam = searchParams.get("lead");
  useEffect(() => { if (leadParam) setDetailLeadId(leadParam); }, [leadParam]);
  const liveReload = live.reload;
  const everyLead = useMemo(() => live.data || [], [live.data]);
  const { shown: reachable, empty } = useMemo(() => splitEmpty(everyLead, showEmpty), [everyLead, showEmpty]);
  const counts = useMemo(() => laneCounts(reachable), [reachable]);
  const leads = useMemo(() => {
    let result = inLane(reachable, lane);
    if (priorityFilter !== "all") result = result.filter((lead) => lead.priority === priorityFilter);
    if (fitSort) result = [...result].sort((a, b) => (b.fit_score ?? -1) - (a.fit_score ?? -1));
    return result;
  }, [reachable, lane, priorityFilter, fitSort]);
  // An approved lead with no reachable contact is still a real CRM object: count it so it cannot vanish silently.
  const hiddenApprovedEmpty = useMemo(
    () => everyLead.filter((l) => l.review_status === "approved" && l.heat && l.heat.has_contact === false).length,
    [everyLead]
  );
  const toggleEmpty = () => setShowEmpty((v) => { writePref("leads.showEmpty", !v); return !v; });
  const navigate = useNavigate();
  const setCrmView = (next) => {
    if (next === "map") { navigate("/app/map"); return; } // one map only: Prospection › Carte
    const params = next === "table" ? {} : { view: next };
    if (review) params.review = review;
    setSearchParams(params, { replace: true });
  };
  const setReview = (next) => {
    const params = view === "table" ? {} : { view };
    if (next) params.review = next;
    setSearchParams(params, { replace: true });
  };
  const closeDetail = () => {
    setDetailLeadId(null);
    if (leadParam) {
      const params = new URLSearchParams(searchParams);
      params.delete("lead");
      setSearchParams(params, { replace: true });
    }
  };

  const allVisible = leads.map((l) => l.id);
  const toggleOne = (id) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const toggleAll = () =>
    setSelected((s) => (s.size === allVisible.length ? new Set() : new Set(allVisible)));

  const load = () => live.reload();

  const startScoring = async () => {
    if (!selected.size || selected.size > 200 || scoringJob) return;
    setScoringError(null);
    try {
      const { data } = await api.post("/leads/score", { lead_ids: Array.from(selected) });
      setScoringJob({ id: data.job_id, status: data.status, total_items: data.lead_count, processed_items: 0, failed_items: 0 });
    } catch (error) {
      setScoringError(error?.response?.data?.detail || "Impossible de démarrer le scoring.");
    }
  };

  const activeJobId = scoringJob && !["succeeded", "partial", "failed"].includes(scoringJob.status) ? scoringJob.id : null;
  const scoringActive = !!activeJobId;
  useEffect(() => {
    if (!activeJobId) return undefined;
    let stopped = false;
    let timer;
    const poll = async () => {
      try {
        const { data } = await api.get(`/jobs/${activeJobId}`);
        if (stopped) return;
        setScoringJob(data);
        if (["succeeded", "partial", "failed"].includes(data.status)) {
          setSelected(new Set());
          liveReload();
          if (data.status === "succeeded") toast.success("Scoring terminé");
          else if (data.status === "partial") toast.warning(data.error || "Scoring partiel");
          else toast.error(data.error || "Le job de scoring a échoué");
        } else {
          timer = setTimeout(poll, 2500);
        }
      } catch (error) {
        if (stopped) return;
        setScoringError(error?.response?.data?.detail || "Le suivi du job est momentanément indisponible.");
        timer = setTimeout(poll, 5000);
      }
    };
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [activeJobId, liveReload]);

  const [moved, setMoved] = useState({}); // optimistic stages, until the server's list replaces them
  const updateStage = async (id, stage) => {
    setMoved((m) => ({ ...m, [id]: stage }));
    try {
      await api.patch(`/leads/${id}`, { stage });
      toast.success(`Étape : ${stageMeta(stage).label}`);
    } catch {
      toast.error("L'étape n'a pas pu être enregistrée : le lead reste où il était.");
    } finally {
      setMoved((m) => { const n = { ...m }; delete n[id]; return n; });
      load();
    }
  };

  const remove = async (id) => {
    if (!window.confirm("Supprimer ce lead ?")) return;
    await api.delete(`/leads/${id}`);
    toast.success("Lead supprimé");
    load();
  };

  const enrich = async () => {
    const { data } = await api.post("/leads/enrich");
    toast.success(`${data.enriched} lead${data.enriched === 1 ? "" : "s"} enrichi${data.enriched === 1 ? "" : "s"}`);
    load();
  };

  const writeFor = (l) => {
    // The lead travels with its id and e-mail: the composer can then send to this one recipient, through the server's gates.
    setAiDefaults({ recipient_name: l.full_name, company: l.company || "", language: l.language || "fr", lead: { id: l.id, email: l.email || "" } });
    setAiOpen(true);
  };

  if (view === "map") return <Navigate to="/app/map" replace />;
  return (
    <div className="p-6 md:p-10 space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <div className="eyebrow">Leads › CRM</div>
          <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15]">Leads</h1>
          <p className="text-soft mt-1">
            {leads.length} contact{leads.length === 1 ? "" : "s"}{lane !== "all" ? ` « ${LANE_LABEL[lane]} »` : ""} dans le CRM, les plus chauds d&apos;abord.
          </p>
          <p className="text-xs mt-1 inline-flex items-center gap-2 text-brand-lilac" role="status" aria-live="polite" data-testid="leads-live">
            <span className="pos-live-dot" aria-hidden="true" />
            {live.stale ? "Actualisation impossible : dernières données affichées. " : ""}
            {live.updatedAt ? `En direct · mis à jour à ${live.updatedAt.toLocaleTimeString("fr-FR")} · toutes les ${LIVE_MS / 1000} s` : "Chargement…"}
          </p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          <button onClick={() => setShowBulk(true)} className="btn-ghost" data-testid="open-bulk-import"><UploadSimple size={14} /> IMPORTER UNE LISTE</button>
          {view !== "map" && <button onClick={enrich} className="btn-ghost" data-testid="enrich-leads-button"><Sparkle size={14} /> ENRICHIR</button>}
          {view !== "map" && <button onClick={() => setShowBatch(true)} className="btn-ghost" data-testid="open-batch-send"><PaperPlaneTilt size={14} /> ENVOI GROUPÉ</button>}
          <Link to="/app/map" className="btn-ghost" data-testid="open-map-search"><MapTrifold size={14} /> TROUVER SUR LA CARTE</Link>
          <button onClick={() => setShowCreate(true)} className="btn-primary" data-testid="add-lead-button"><Plus size={14} weight="bold" /> AJOUTER UN LEAD</button>
        </div>
      </div>

      {/* The same tab bar as Prospects: one row of views, the search on the right. */}
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="flex gap-1 flex-wrap" role="tablist" aria-label="Vues" data-testid="leads-views">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              role="tab"
              aria-selected={view === v.key}
              onClick={() => setCrmView(v.key)}
              className={`px-3 py-1.5 rounded-md text-sm border font-display inline-flex items-center gap-1.5 ${
                view === v.key ? "bg-brand-violet text-white border-white/20" : "bg-card text-soft border-border hover:border-white/20"
              }`}
              data-testid={`view-${v.key}`}
            >
              <v.Icon size={14} aria-hidden="true" /> {v.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1" role="group" aria-label="Revue" data-testid="leads-review-filter">
          {[["", "Tous"], ["approved", "Approuvés"]].map(([key, label]) => (
            <button key={key || "all"} type="button" onClick={() => setReview(key)} aria-pressed={review === key} data-testid={`review-filter-${key || "all"}`}
              className={`px-3 py-1.5 rounded-md text-sm border font-display ${review === key ? "bg-brand-violet text-white border-white/20" : "bg-card text-soft border-border hover:border-white/20"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 px-3 py-1.5 border border-border rounded-md bg-card">
          <MagnifyingGlass size={14} className="text-faint" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nom, e-mail, entreprise" className="bg-transparent outline-none text-sm w-40 sm:w-56 font-mono" data-testid="leads-search" />
        </div>
      </div>

      {cut > 0 && (
        <p role="status" className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-sm" data-testid="leads-cut">
          {live.data.length} leads affichés sur {total.data} (les plus chauds d&apos;abord) : {cut} ne sont pas dans cette liste. Cherchez un nom
          {review ? "" : " ou filtrez « Approuvés »"} pour les retrouver.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrer par chaleur" data-testid="leads-lanes">
        {LANES.map((k) => [k, `${LANE_LABEL[k]} ${k === "all" ? counts.total : counts[k]}`]).map(([key, label]) => (
          <button key={key} onClick={() => setLane(key)} aria-pressed={lane === key} data-testid={`lane-${key}`}
            className={`px-3 py-1 rounded-full text-xs border transition-colors ${lane === key ? "bg-brand-violet text-white border-brand-violet" : "bg-card border-border hover:bg-white/[0.04]"}`}>
            {label}
          </button>
        ))}
        <span className="text-xs text-soft">Chaleur = informations réelles connues + score ; TOP = 80 ou plus. Survolez un badge pour voir ce qui manque.</span>
        <EmptyToggle empty={empty} showEmpty={showEmpty} onToggle={toggleEmpty} testId="leads-empty-toggle" />
      </div>

      <div className="flex flex-wrap items-center gap-3" data-testid="qualification-controls">
        <label className="text-xs flex items-center gap-2">Priorité
          <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)} data-testid="priority-filter" className="border rounded px-2 py-1">
            <option value="all">Toutes</option><option value="high">Haute</option><option value="medium">Moyenne</option><option value="low">Basse</option>
          </select>
        </label>
        <button type="button" onClick={() => setFitSort((value) => !value)} aria-pressed={fitSort} data-testid="fit-sort" className="btn-ghost !py-1 !px-2">
          {fitSort ? "ADÉQUATION ↓" : "TRIER PAR ADÉQUATION"}
        </button>
        <button type="button" onClick={startScoring} disabled={!selected.size || selected.size > 200 || scoringActive} className="btn-primary !py-1 !px-3" data-testid="score-selected">
          {scoringActive ? "SCORING EN COURS…" : `SCORER LA SÉLECTION${selected.size ? ` (${selected.size})` : ""}`}
        </button>
        {selected.size > 200 && <span className="text-xs text-red-300" role="alert">Sélectionnez au plus 200 leads.</span>}
      </div>

      {scoringError && <div role="alert" className="text-sm text-red-300" data-testid="scoring-error">{scoringError}</div>}
      {scoringJob && <section className="surface p-4 space-y-2" role="status" aria-live="polite" data-testid="scoring-job">
        <div className="flex justify-between text-sm"><strong>{`Scoring ${SCORING_STATUS[scoringJob.status] || scoringJob.status}`}</strong>
          <span>{scoringJob.processed_items || 0} / {scoringJob.total_items} · {scoringJob.failed_items || 0} en échec</span></div>
        <progress className="w-full" max={scoringJob.total_items || 1} value={(scoringJob.processed_items || 0) + (scoringJob.failed_items || 0)} aria-label="Progression du scoring" />
        {scoringJob.error && <p className="text-sm text-red-300">{scoringJob.error}</p>}
      </section>}

      {live.error && <div role="alert" className="text-sm text-red-300" data-testid="leads-error">{live.error}</div>}

      {hiddenApprovedEmpty > 0 && !showEmpty && (
        <div role="status" className="surface flex flex-wrap items-center justify-between gap-3 border border-amber-500/40 p-3 text-sm" data-testid="leads-approved-hidden">
          <span>
            {hiddenApprovedEmpty} lead{hiddenApprovedEmpty === 1 ? "" : "s"} approuvé{hiddenApprovedEmpty === 1 ? "" : "s"} sans e-mail, téléphone ni site {hiddenApprovedEmpty === 1 ? "est masqué" : "sont masqués"} de cette liste. Aucun lead n&apos;a été perdu.
          </span>
          <button type="button" className="btn-ghost !py-1 !px-2" onClick={toggleEmpty} data-testid="leads-approved-show">AFFICHER LES LEADS SANS CONTACT</button>
        </div>
      )}

        {view === "pipeline" ? (
          <PipelineBoard leads={Object.entries(moved).reduce((list, [id, stage]) => moveLead(list, id, stage), leads)} onMove={updateStage} onOpen={setDetailLeadId} />
        ) : (
        <div className="surface overflow-hidden overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-white/[0.04] border-b border-border">
              <tr className="text-left mono-accent">
                <th className="p-3 w-10">
                  <input
                    type="checkbox"
                    checked={selected.size > 0 && selected.size === allVisible.length}
                    onChange={toggleAll}
                    className="accent-brand-violet"
                    aria-label="Sélectionner tous les leads visibles"
                    data-testid="leads-select-all"
                  />
                </th>
                <th className="p-3">Nom</th>
                <th className="p-3">Entreprise</th>
                <th className="p-3">Contact</th>
                <th className="p-3">Pays</th>
                <th className="p-3">Étape</th>
                <th className="p-3">Chaleur</th>
                <th className="p-3">Score</th>
                <th className="p-3">Qualification</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr
                  key={l.id}
                  onClick={() => setDetailLeadId(l.id)}
                  className={`border-b border-border hover:bg-white/[0.04] transition-colors cursor-pointer ${selected.has(l.id) ? "bg-white/10" : live.fresh.has(l.id) ? "bg-brand-violet/10" : ""}`}
                  data-testid={`lead-row-${l.id}`}
                >
                  <td className="p-3" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.has(l.id)}
                      onChange={() => toggleOne(l.id)}
                      className="accent-brand-violet"
                      aria-label={`Select ${l.full_name}`}
                      data-testid={`lead-check-${l.id}`}
                    />
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-gradient-to-br from-brand-violet/30 to-void-surface/30 flex items-center justify-center text-xs font-bold">
                        {(l.full_name || "?").charAt(0)}
                      </div>
                      <div>
                        <div className="font-medium">
                          {l.full_name}
                          {live.fresh.has(l.id) && <span className="chip chip-cyan ml-2" data-testid="lead-new">nouveau</span>}
                          {l.review_status && (
                            <Link to={`/app/prospects/${l.id}`} className={`chip ml-2 ${REVIEW_CHIP[l.review_status]}`} data-testid={`lead-review-${l.id}`} title="Ouvrir le prospect : ses sources, ses signaux et sa relecture">
                              {REVIEW_LABEL[l.review_status]}
                            </Link>
                          )}
                        </div>
                        <div className="mono-accent text-faint text-[10px]">{l.title || "—"}</div>
                      </div>
                    </div>
                  </td>
                  <td className="p-3 text-soft">{l.company}</td>
                  <td className="p-3 font-mono text-xs text-soft">
                    <div>{l.email || <span className="text-faint">e-mail inconnu</span>}</div>
                    <div>{l.phone || <span className="text-faint">téléphone inconnu</span>}</div>
                  </td>
                  <td className="p-3 font-mono text-xs">{l.country}</td>
                  <td className="p-3" onClick={(e) => e.stopPropagation()}>
                    <select
                      value={l.stage}
                      onChange={(e) => updateStage(l.id, e.target.value)}
                      className="bg-transparent border border-border rounded px-2 py-1 text-xs"
                      aria-label={`Étape de ${l.full_name}`}
                      data-testid={`stage-select-${l.id}`}
                    >
                      {PIPELINE.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  </td>
                  <td className="p-3"><HeatBadge heat={l.heat} /></td>
                  <td className="p-3">
                    {l.heat && !l.heat.scored ? (
                      <span className="text-xs text-faint" data-testid="lead-not-scored">non noté</span>
                    ) : (
                      <div className="flex items-center gap-2">
                        <div className="w-16 h-1 bg-white/[0.04] rounded overflow-hidden">
                          <div className="h-full bg-gradient-to-r from-brand-violet to-void-surface" style={{ width: `${l.score}%` }} />
                        </div>
                        <span className="font-mono text-xs w-6 text-right">{l.score}</span>
                      </div>
                    )}
                  </td>
                  <td className="p-3 min-w-48" data-testid={`qualification-${l.id}`}>
                    {l.enrichment_status !== "completed" ? <span className="text-xs text-amber-300">Enrichissement requis</span> : l.fit_score == null ? <span className="text-xs text-faint">Scoring requis</span> : (
                      <div className="space-y-1">
                        <div className="flex items-center gap-2"><span className={`chip ${l.priority === "high" ? "chip-purple" : l.priority === "medium" ? "chip-warn" : "chip-ink"}`}>{l.priority ? PRIORITY_LABEL[l.priority] || l.priority : "Inconnue"}</span><span className="font-mono text-xs">Adéquation {l.fit_score}</span></div>
                        <div className="text-[10px] text-soft">Site {l.website_quality ?? "inconnu"} · Maturité numérique {l.digital_maturity ?? "inconnue"}</div>
                      </div>
                    )}
                  </td>
                  <td className="p-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex justify-end gap-1">
                      <button onClick={() => writeFor(l)} className="btn-ghost !py-1 !px-2" title="Écrire avec l'IA" aria-label={`Écrire à ${l.full_name} avec l'IA`} data-testid={`ai-${l.id}`}><Sparkle size={12} /></button>
                      {l.email && <a href={`mailto:${l.email}`} className="btn-ghost !py-1 !px-2" aria-label={`E-mail ${l.full_name}`}><Envelope size={12} /></a>}
                      {l.phone && <a href={`tel:${l.phone}`} className="btn-ghost !py-1 !px-2" aria-label={`Appeler ${l.full_name}`}><Phone size={12} /></a>}
                      <button onClick={() => remove(l.id)} className="btn-danger !py-1 !px-2" aria-label={`Supprimer ${l.full_name}`} data-testid={`delete-lead-${l.id}`}><Trash size={12} /></button>
                    </div>
                  </td>
                </tr>
              ))}
              {leads.length === 0 && (
                <tr><td colSpan="10" className="p-10 text-center text-soft" data-testid="leads-none">
                  {everyLead.length === 0 ? "Aucun lead. Ajoutez le premier ou importez une liste." : reachable.length === 0 ? "Tous les leads sont vides (ni e-mail, ni téléphone, ni site web) : ils sont masqués. Affichez-les ci-dessus ou ajoutez des coordonnées." : "Aucun lead dans ce niveau de chaleur."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        )}

      {showCreate && <CreateLead onClose={() => setShowCreate(false)} onSaved={() => { setShowCreate(false); load(); }} />}
      <BulkLeadsModal open={showBulk} onClose={() => setShowBulk(false)} onDone={load} />
      <BatchComposerModal open={showBatch} onClose={() => setShowBatch(false)} />
      <AIComposerModal open={aiOpen} onClose={() => setAiOpen(false)} defaults={aiDefaults} />
      <LeadDetailDrawer open={!!detailLeadId} leadId={detailLeadId} onClose={closeDetail} onUpdate={load} />
      <LeadsBulkBar
        selectedIds={Array.from(selected)}
        onCleared={() => setSelected(new Set())}
        onDone={() => { setSelected(new Set()); load(); }}
      />
    </div>
  );
}

function CreateLead({ onClose, onSaved }) {
  const [f, setF] = useState({ full_name: "", email: "", phone: "", company: "", title: "", country: "", language: "en" });
  const [saving, setSaving] = useState(false);
  const u = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    if (!f.full_name) { toast.error("Le nom est obligatoire"); return; }
    setSaving(true);
    try {
      const payload = { ...f };
      ["email", "phone", "company", "title", "country"].forEach((key) => {
        payload[key] = f[key].trim() || null;
      });
      await api.post("/leads", payload);
      toast.success("Lead ajouté");
      onSaved();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Échec de l'ajout");
    } finally { setSaving(false); }
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <motion.div initial={{ y: 10 }} animate={{ y: 0 }} className="surface w-full max-w-xl p-8 relative" onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} className="absolute top-4 right-4 text-soft hover:text-foreground" data-testid="close-create-lead"><X size={20} /></button>
        <div className="mono-accent">nouveau lead</div>
        <h2 className="text-2xl font-black tracking-tighter mt-1">Ajouter un lead</h2>

        <div className="grid md:grid-cols-2 gap-3 mt-6">
          {[
            ["full_name", "Nom complet", "Camille Martin"],
            ["email", "E-mail", "camille@exemple.fr"],
            ["phone", "Téléphone", "+33 6 00 00 00 00"],
            ["company", "Entreprise", "Atelier Exemple"],
            ["title", "Fonction", "Gérante"],
            ["country", "Pays", "FR"],
          ].map(([k, l, p]) => (
            <div key={k} className={k === "full_name" ? "md:col-span-2" : ""}>
              <label className="mono-accent block mb-1.5">{l}</label>
              <input className="neo-input" value={f[k]} onChange={u(k)} placeholder={p} data-testid={`lead-${k}`} />
            </div>
          ))}
        </div>
        <div className="flex gap-3 mt-6">
          <button onClick={save} disabled={saving} className="btn-primary" data-testid="save-lead-button">
            {saving ? "ENREGISTREMENT…" : "AJOUTER LE LEAD"}
          </button>
          <button onClick={onClose} className="btn-ghost">ANNULER</button>
        </div>
      </motion.div>
    </motion.div>
  );
}
