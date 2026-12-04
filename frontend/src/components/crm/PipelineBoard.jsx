import { useState } from "react";
import { Envelope, Globe, Phone } from "@phosphor-icons/react";
import { PIPELINE, groupByStage, nextStep, scoreText, stageMeta } from "@/lib/crmFormat";

// The sales pipeline: one column per stage, one card per lead. A card moves by drag and drop or, for the keyboard and
// touch screens, with its « Déplacer vers » menu. The move is saved on the server (onMove); nothing else changes.
export default function PipelineBoard({ leads, onMove, onOpen }) {
  const [over, setOver] = useState(null);
  const columns = groupByStage(leads);
  const drop = (e, stage) => {
    e.preventDefault();
    setOver(null);
    const id = e.dataTransfer.getData("text/lead-id");
    const lead = (leads || []).find((l) => l.id === id);
    if (lead && lead.stage !== stage) onMove(id, stage);
  };
  return (
    <div className="flex gap-3 overflow-x-auto pb-2" data-testid="pipeline-board" aria-label="Pipeline commercial">
      {PIPELINE.map((stage) => (
        <section key={stage.key} aria-label={stage.label} data-testid={`pipeline-col-${stage.key}`}
          onDragOver={(e) => { e.preventDefault(); setOver(stage.key); }} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e, stage.key)}
          className={`flex w-64 shrink-0 flex-col rounded-xl border bg-card/60 ${over === stage.key ? "border-brand-400" : "border-border"}`}>
          <header className="flex items-center justify-between border-b border-border px-3 py-2">
            <span className={`chip ${stage.tone}`}>{stage.label}</span>
            <span className="font-mono text-xs text-faint" data-testid={`pipeline-count-${stage.key}`}>{columns[stage.key].length}</span>
          </header>
          <ul className="min-h-24 space-y-2 p-2">
            {columns[stage.key].map((l) => (
              <li key={l.id} draggable onDragStart={(e) => e.dataTransfer.setData("text/lead-id", l.id)}
                className="cursor-grab rounded-lg border border-border bg-card p-3 text-sm active:cursor-grabbing" data-testid={`pipeline-card-${l.id}`}>
                <button type="button" className="block w-full text-left font-semibold hover:underline" onClick={() => onOpen(l.id)}>{l.company || l.full_name}</button>
                <div className="mt-0.5 text-xs text-faint">{[l.city, l.vertical].filter(Boolean).join(" · ") || "—"}</div>
                <div className="mt-2 flex items-center gap-2 text-faint">
                  <span title={l.email ? "E-mail connu" : "E-mail inconnu"} className={l.email ? "text-soft" : "opacity-40"}><Envelope size={14} aria-label={l.email ? "e-mail connu" : "e-mail inconnu"} /></span>
                  <span title={l.phone ? "Téléphone connu" : "Téléphone inconnu"} className={l.phone ? "text-soft" : "opacity-40"}><Phone size={14} aria-label={l.phone ? "téléphone connu" : "téléphone inconnu"} /></span>
                  <span title={l.website ? "Site connu" : "Site inconnu"} className={l.website ? "text-soft" : "opacity-40"}><Globe size={14} aria-label={l.website ? "site connu" : "site inconnu"} /></span>
                  <span className="ml-auto font-mono text-xs" data-testid={`pipeline-score-${l.id}`}>{scoreText(l)}</span>
                </div>
                {nextStep(l) && <div className="mt-2 text-xs text-soft">→ {nextStep(l)}</div>}
                <label className="mt-2 block text-xs text-faint">
                  <span className="sr-only">Déplacer {l.company || l.full_name} vers</span>
                  <select value={l.stage} onChange={(e) => onMove(l.id, e.target.value)} className="w-full rounded border border-border bg-transparent px-1 py-0.5" data-testid={`pipeline-move-${l.id}`}>
                    {PIPELINE.map((s) => <option key={s.key} value={s.key}>{s.key === l.stage ? `Étape : ${s.label}` : `Déplacer vers ${s.label}`}</option>)}
                  </select>
                </label>
              </li>
            ))}
            {columns[stage.key].length === 0 && <li className="px-1 py-3 text-xs text-faint">Aucun lead à cette étape.</li>}
          </ul>
        </section>
      ))}
      {Object.keys(columns).filter((k) => !PIPELINE.some((s) => s.key === k) && columns[k].length).map((k) => (
        <p key={k} className="text-xs text-faint">{columns[k].length} lead(s) à l&apos;étape « {stageMeta(k).label} »</p>
      ))}
    </div>
  );
}
