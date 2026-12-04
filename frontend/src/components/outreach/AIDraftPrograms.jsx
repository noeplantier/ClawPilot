import { useState } from "react";
import { Sparkle } from "@phosphor-icons/react";
import { draftJobsApi } from "@/lib/outreach";
import { PROGRAMS, describeApiError } from "@/lib/outreachFormat";

// « Brouillon IA » : ask the AI for a new draft of this prospect with one of the four programs. The draft is written in
// the background by the real AI provider and appears in the list below to be read, edited and approved: nothing is sent.
// A refusal (not approved, no e-mail, AI not configured, too many requests) is shown with its reason, never a pretend draft.
export default function AIDraftPrograms({ prospectId, approved, canDecide, onRequested }) {
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  if (!canDecide) return null;
  const ask = async (program) => {
    setBusy(program);
    setNote(null);
    try {
      const job = await draftJobsApi.request(prospectId, program);
      setNote({ tone: "ok", text: job.status === "offer_required" ? "Rédigez d'abord cette offre (Outreach › Offres) : le brouillon attend." : "Demande envoyée : le brouillon s'écrit et apparaîtra ci-dessous, à relire avant tout envoi." });
      if (onRequested) onRequested(job);
    } catch (e) {
      setNote({ tone: "error", text: describeApiError(e) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-2" data-testid="ai-draft-programs">
      <div className="flex items-center gap-2 text-sm font-semibold"><Sparkle size={16} weight="fill" aria-hidden="true" /> Brouillon IA par programme</div>
      {!approved && <p className="text-sm text-soft" data-testid="ai-draft-not-approved">Approuvez d&apos;abord ce prospect pour lui préparer un brouillon.</p>}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Programmes">
        {PROGRAMS.map((p) => (
          <button key={p.kind} type="button" className="btn-ghost" disabled={!approved || busy !== null} title={p.hint} onClick={() => ask(p.kind)} data-testid={`ai-draft-${p.kind}`}>
            {busy === p.kind ? "DEMANDE…" : p.label.toUpperCase()}
          </button>
        ))}
      </div>
      {note && <p role={note.tone === "error" ? "alert" : "status"} className="text-sm text-soft" data-testid="ai-draft-note">{note.text}</p>}
    </div>
  );
}
