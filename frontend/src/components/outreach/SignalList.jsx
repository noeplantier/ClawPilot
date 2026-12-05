import { useState } from "react";
import { toast } from "sonner";
import StateChip from "@/components/outreach/StateChip";
import { prospectsApi } from "@/lib/outreach";
import { STATE_META, describeApiError, formatDateTime } from "@/lib/outreachFormat";
import { evidenceText } from "@/lib/evidenceText";

export const MIN_REASON = 5;

function DismissBox({ signal, prospectId, onChanged }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const ok = reason.trim().length >= MIN_REASON;
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await prospectsApi.dismissSignal(prospectId, signal.key, reason.trim());
      toast.success("Signal écarté : il compte désormais comme inconnu et le score a été recalculé");
      setOpen(false);
      setReason("");
      onChanged();
    } catch (e) {
      setError(describeApiError(e));
    } finally {
      setBusy(false);
    }
  };
  if (!open) return <button className="btn-ghost mt-2" onClick={() => setOpen(true)} data-testid={`dismiss-${signal.key}`}>C&apos;EST FAUX</button>;
  return (
    <div className="mt-2 space-y-2" data-testid={`dismiss-box-${signal.key}`}>
      <label className="block text-xs text-soft">Pourquoi est-ce faux ? (gardé avec la décision, au moins {MIN_REASON} caractères)
        <input className="neo-input w-full mt-1" value={reason} onChange={(e) => setReason(e.target.value)} data-testid={`dismiss-reason-${signal.key}`} />
      </label>
      {error && <div role="alert" className="text-xs text-red-300">{error}</div>}
      <div className="flex gap-2">
        <button className="btn-ink" disabled={busy || !ok} onClick={send} data-testid={`dismiss-confirm-${signal.key}`}>{busy ? "…" : "ÉCARTER LE SIGNAL"}</button>
        <button className="btn-ghost" onClick={() => setOpen(false)}>ANNULER</button>
      </div>
    </div>
  );
}

function RestoreButton({ signal, prospectId, onChanged }) {
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    setBusy(true);
    try {
      await prospectsApi.restoreSignal(prospectId, signal.key);
      toast.success("Signal rétabli");
      onChanged();
    } catch (e) {
      toast.error(describeApiError(e));
    } finally {
      setBusy(false);
    }
  };
  return <button className="btn-ghost mt-2" disabled={busy} onClick={restore} data-testid={`restore-${signal.key}`}>RÉTABLIR</button>;
}

export default function SignalList({ signals, prospectId, canReview = false, onChanged = () => {} }) {
  if (!signals || signals.length === 0) {
    return <p className="text-sm text-soft">Aucun signal enregistré pour ce prospect.</p>;
  }
  return (
    <ul className="grid md:grid-cols-2 gap-3" data-testid="signal-list">
      {signals.map((s) => (
        <li key={s.key} className="border border-border rounded-md p-3 bg-card" data-testid={`signal-${s.key}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-display font-semibold text-sm">{s.label}</span>
            <StateChip state={s.state} />
          </div>
          <p className="text-sm text-soft mt-2">{evidenceText(s.evidence)}</p>
          {s.dismissed && (
            <p className="text-sm mt-2 text-amber-300" data-testid={`dismissed-${s.key}`}>
              Écarté à la relecture ({s.dismissed_reason || "sans raison donnée"}). Observé : {STATE_META[s.observed_state] ? STATE_META[s.observed_state].label.toLowerCase() : s.observed_state}. Compte comme inconnu.
            </p>
          )}
          <p className="mono-accent text-faint mt-2">observé le {formatDateTime(s.observed_at)}</p>
          {canReview && prospectId && s.dismissed && <RestoreButton signal={s} prospectId={prospectId} onChanged={onChanged} />}
          {canReview && prospectId && !s.dismissed && s.state !== "unknown" && <DismissBox signal={s} prospectId={prospectId} onChanged={onChanged} />}
        </li>
      ))}
    </ul>
  );
}
