import { Link } from "react-router-dom";
import { CheckCircle, X } from "@phosphor-icons/react";
import { describeAdded } from "@/lib/mapQuickAdd";

// What really happened after "add to CRM", kept on screen until it is closed (the pin and its popup are rebuilt as soon as the
// business becomes one of my prospects, so the answer cannot live inside the popup).
export default function AddedCard({ out, siteAsked, onClose, className = "" }) {
  return (
    <div className={`rounded-2xl border border-emerald-500/40 bg-void-surface/95 backdrop-blur-xl shadow-xl p-3 text-xs space-y-1 max-w-sm ${className}`} role="status" data-testid="place-added">
      <div className="flex items-start justify-between gap-2">
        <span className="font-display font-bold text-sm inline-flex items-center gap-1.5"><CheckCircle size={16} weight="fill" className="text-emerald-300" /> {out.in_crm ? "Dans votre CRM" : "En attente de relecture"}</span>
        <button className="btn-ghost !px-1.5 !py-0.5" onClick={onClose} aria-label="Fermer" data-testid="place-added-close"><X size={12} /></button>
      </div>
      {describeAdded(out, { siteAsked }).map((line) => <p key={line}>{line}</p>)}
      <div className="flex gap-3 pt-1">
        <Link to={out.in_crm ? `/app/leads?lead=${encodeURIComponent(out.lead_id)}` : "/app/prospects/review"} className="underline font-semibold" data-testid="place-open-crm">{out.in_crm ? "Ouvrir dans le CRM" : "Ouvrir la relecture"}</Link>
        <Link to={`/app/prospects/${out.lead_id}`} className="underline" data-testid="place-open-prospect">Fiche prospect</Link>
      </div>
    </div>
  );
}
