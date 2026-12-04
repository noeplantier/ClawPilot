import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Check, X, PaperPlaneTilt, NotePencil, PencilSimple } from "@phosphor-icons/react";
import { outboundApi, prospectsApi } from "@/lib/outreach";
import { MESSAGE_STATUS_CHIP, MESSAGE_STATUS_LABEL, describeApiError, failureText, formatDateTime } from "@/lib/outreachFormat";

const DRAFT_CHIP = { draft: "chip-warn", approved: "chip-success", rejected: "chip-danger" };
const DRAFT_LABEL = { draft: "à relire", approved: "approuvé", rejected: "rejeté" };

// Drafts of one prospect: prepare, approve or reject (a human decision), then dispatch. Nothing leaves the
// system while dry-run is on, and the page says so.
export default function DraftPanel({ prospect, drafts, messages, canDecide, dryRun, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // { id, subject, message } while a draft is being changed
  const approved = prospect.review_status === "approved";
  const messageOf = (draftId) => (messages || []).find((m) => m.draft_id === draftId);

  const act = async (key, fn, success) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      toast.success(success);
      await onChanged();
    } catch (e) {
      setError(describeApiError(e));
    } finally {
      setBusy(null);
    }
  };

  const save = () => act(`e-${editing.id}`, async () => {
    await prospectsApi.editDraft(editing.id, { subject: editing.subject, message: editing.message });
    setEditing(null);
  }, "Brouillon enregistré");

  let createHint = null;
  if (!approved) createHint = "Approuvez d'abord le prospect : les brouillons ne sont préparés que pour les prospects approuvés.";
  else if (!prospect.contact_email) createHint = "Ce prospect n'a pas d'adresse e-mail publique : aucun brouillon d'e-mail ne peut être préparé.";

  return (
    <div className="space-y-4" data-testid="draft-panel">
      {dryRun && (
        <p className="text-xs text-soft border border-border bg-white/[0.04] rounded-md p-2" data-testid="dry-run-note">
          Mode essai actif : l&apos;envoi enregistre le message et applique toutes les limites, mais rien ne sort du système.
        </p>
      )}
      {error && (
        <div role="alert" className="text-sm text-red-300 bg-red-500/10 border border-red-400/40 rounded-md p-3" data-testid="draft-error">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          className="btn-ink"
          disabled={!canDecide || !!createHint || busy === "create"}
          onClick={() => act("create", () => prospectsApi.createDraft(prospect.id), "Brouillon préparé")}
          data-testid="create-draft"
        >
          <NotePencil size={14} /> PRÉPARER UN BROUILLON
        </button>
        {!canDecide && <span className="mono-accent text-faint">réservé au propriétaire ou à un administrateur</span>}
        {canDecide && createHint && <span className="text-xs text-soft" data-testid="create-hint">{createHint}</span>}
      </div>

      {(!drafts || drafts.length === 0) && (
        <p className="text-sm text-soft" data-testid="drafts-empty">Aucun brouillon préparé pour ce prospect.</p>
      )}

      {(drafts || []).map((d) => {
        const msg = messageOf(d.id);
        const editable = canDecide && !msg && d.status !== "rejected";
        const isEditing = editing && editing.id === d.id;
        return (
          <article key={d.id} className="border border-border rounded-md bg-card" data-testid="draft-item">
            <header className="flex flex-wrap items-center gap-2 p-3 border-b border-border">
              <span className="font-display font-semibold text-sm flex-1 min-w-0 truncate">{d.subject}</span>
              <span className={`chip ${DRAFT_CHIP[d.status] || "chip"}`} data-testid="draft-status">{DRAFT_LABEL[d.status] || d.status}</span>
              {d.edited_at && <span className="chip" data-testid="draft-edited">modifié</span>}
              {d.dry_run && <span className="chip chip-ink">essai</span>}
              <span className="mono-accent text-faint">{d.template_version}</span>
            </header>
            <div className="p-3 space-y-3">
              {d.facts.length > 0 ? (
                <div>
                  <div className="mono-accent mb-1">faits affirmés · chacun appuyé par un signal détecté</div>
                  <ul className="list-disc ml-5 text-sm text-soft">
                    {d.facts.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-xs text-soft">Aucun signal n&apos;appuie une affirmation précise : le brouillon reste neutre.</p>
              )}
              {isEditing ? (
                <div className="space-y-2" data-testid="draft-editor">
                  <label className="block">
                    <span className="mono-accent block mb-1">objet</span>
                    <input className="neo-input w-full" value={editing.subject} maxLength={300} onChange={(e) => setEditing({ ...editing, subject: e.target.value })} data-testid="draft-edit-subject" />
                  </label>
                  <label className="block">
                    <span className="mono-accent block mb-1">message</span>
                    <textarea className="neo-input w-full font-sans" rows={12} maxLength={8000} value={editing.message} onChange={(e) => setEditing({ ...editing, message: e.target.value })} data-testid="draft-edit-message" />
                  </label>
                  <div>
                    <span className="mono-accent block mb-1">pied de message · ajouté automatiquement, non modifiable</span>
                    <pre className="whitespace-pre-wrap text-xs font-sans bg-white/[0.04] border border-border rounded-md p-3 text-soft" data-testid="draft-edit-footer">{d.footer}</pre>
                  </div>
                  {d.status === "approved" && <p className="text-xs text-amber-300" data-testid="draft-edit-rereview">Ce brouillon est approuvé : l&apos;enregistrer le renvoie en relecture.</p>}
                  <div className="flex flex-wrap gap-2">
                    <button className="btn-primary" disabled={busy === `e-${d.id}` || !editing.message.trim() || !editing.subject.trim()} onClick={save} data-testid="draft-edit-save">
                      <Check size={14} weight="bold" /> ENREGISTRER
                    </button>
                    <button className="btn-ghost" onClick={() => setEditing(null)} data-testid="draft-edit-cancel"><X size={14} /> ANNULER</button>
                  </div>
                </div>
              ) : (
                <pre className="whitespace-pre-wrap text-sm font-sans bg-white/[0.04] border border-border rounded-md p-3" data-testid="draft-body">
                  {d.body}
                </pre>
              )}
              {msg && (
                <p className="text-sm" data-testid="draft-message">
                  <span className={`chip ${MESSAGE_STATUS_CHIP[msg.status] || "chip"} mr-2`}>{MESSAGE_STATUS_LABEL[msg.status] || msg.status}</span>
                  Envoyé {msg.dry_run ? "en simulation (rien n'est parti) " : ""}le {formatDateTime(msg.dispatched_at)} ·{" "}
                  <Link to="/app/sending" className="underline">voir les envois</Link>
                  {msg.error && <span className="mt-1 block text-soft" data-testid="draft-message-failure">{failureText(msg.error)}</span>}
                </p>
              )}
              {canDecide && !isEditing && (
                <div className="flex flex-wrap gap-2">
                  {editable && (
                    <button className="btn-ghost" onClick={() => setEditing({ id: d.id, subject: d.subject, message: d.message || d.body })} data-testid="edit-draft">
                      <PencilSimple size={14} /> MODIFIER
                    </button>
                  )}
                  {d.status === "draft" && (
                    <>
                      <button
                        className="btn-primary"
                        disabled={busy === `a-${d.id}`}
                        onClick={() => act(`a-${d.id}`, () => prospectsApi.reviewDraft(d.id, "approve"), "Brouillon approuvé")}
                        data-testid="approve-draft"
                      >
                        <Check size={14} weight="bold" /> APPROUVER LE BROUILLON
                      </button>
                      <button
                        className="btn-ghost"
                        disabled={busy === `r-${d.id}`}
                        onClick={() => act(`r-${d.id}`, () => prospectsApi.reviewDraft(d.id, "reject"), "Brouillon rejeté")}
                        data-testid="reject-draft"
                      >
                        <X size={14} /> REJETER
                      </button>
                    </>
                  )}
                  {d.status === "approved" && !msg && (
                    <button
                      className="btn-ink"
                      disabled={busy === `d-${d.id}`}
                      onClick={() => act(`d-${d.id}`, () => outboundApi.dispatch(d.id), dryRun ? "Envoyé en mode essai (rien n'est parti)" : "Message remis au fournisseur d'envoi")}
                      data-testid="dispatch-draft"
                    >
                      <PaperPlaneTilt size={14} weight="fill" /> ENVOYER{dryRun ? " (ESSAI)" : ""}
                    </button>
                  )}
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
