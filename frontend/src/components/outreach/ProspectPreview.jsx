import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ArrowRight, Envelope, Globe, Phone } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { PIPELINE } from "@/lib/crmFormat";
import { describeApiError } from "@/lib/outreachFormat";
import { classifyProspect } from "@/lib/mapSearch";
import { previewOf } from "@/lib/mapPreview";

// The preview of a qualified prospect's marker: the server's facts about this lead and the ways into the CRM (its card,
// its sheet, and moving it to another pipeline stage). Nothing is sent from here.
export default function ProspectPreview({ prospect, onMoved }) {
  const v = previewOf(prospect);
  const cls = classifyProspect(prospect);
  const [stage, setStage] = useState(prospect.stage || "");
  const [busy, setBusy] = useState(false);

  const move = async (next) => {
    const before = stage;
    setStage(next);
    setBusy(true);
    try {
      await api.patch(`/leads/${prospect.id}`, { stage: next });
      toast.success(`${v.title} : étape « ${PIPELINE.find((s) => s.key === next)?.label || next} ».`);
      if (onMoved) onMoved(prospect.id, next);
    } catch (e) {
      setStage(before);
      toast.error(describeApiError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 text-[13px] leading-snug" data-testid="prospect-preview">
      <div>
        <strong className="block text-sm" data-testid="preview-name">{v.title}</strong>
        <span className="block text-soft text-xs">{v.where}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span style={{ background: cls.bg, color: cls.color, border: `1px solid ${cls.border}` }} className="text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold" data-testid="preview-priority">
          {v.priority}
        </span>
        {v.stage ? (
          <span className={`chip ${v.stage.tone}`} data-testid="preview-stage">{v.stage.label}</span>
        ) : (
          <span className="chip chip-ink" data-testid="preview-stage">Étape inconnue</span>
        )}
        <span className="text-xs text-soft" data-testid="preview-review">{v.review}</span>
      </div>
      <p className="text-xs text-soft" data-testid="preview-scores">{v.heat} · {v.fit}</p>
      {v.why && <p className="text-xs" data-testid="preview-why-hot"><b>Pourquoi Hot :</b> {v.why}</p>}
      <ul className="space-y-0.5 text-xs">
        {v.phone && <li className="flex items-center gap-1.5"><Phone size={12} aria-hidden="true" /><a href={`tel:${v.phone}`} className="hover:underline">{v.phone}</a></li>}
        {v.email && <li className="flex items-center gap-1.5"><Envelope size={12} aria-hidden="true" /><a href={`mailto:${v.email}`} className="hover:underline break-all">{v.email}</a></li>}
        <li className="flex items-center gap-1.5">
          <Globe size={12} aria-hidden="true" />
          {v.website ? <a href={v.website} target="_blank" rel="noopener noreferrer" className="text-brand-lilac hover:underline break-all">{v.websiteText}</a> : <span className="text-soft">Site web inconnu</span>}
        </li>
      </ul>
      {v.next && <p className="text-xs" data-testid="preview-next"><b>Prochaine étape suggérée :</b> {v.next}</p>}
      {v.canMove && (
        <label className="flex items-center gap-2 text-xs">
          <span className="text-soft shrink-0">Déplacer vers</span>
          <select className="neo-input !py-1 text-xs" value={stage} disabled={busy} onChange={(e) => move(e.target.value)} aria-label={`Étape CRM de ${v.title}`} data-testid="preview-move">
            {!stage && <option value="">—</option>}
            {PIPELINE.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <Link to={v.crm} className="btn-primary !px-3 !py-1 text-xs" data-testid="preview-open-crm">Ouvrir dans le CRM <ArrowRight size={12} /></Link>
        <Link to={v.sheet} className="btn-ghost !px-3 !py-1 text-xs" data-testid="preview-open-sheet">Fiche prospect</Link>
      </div>
    </div>
  );
}
