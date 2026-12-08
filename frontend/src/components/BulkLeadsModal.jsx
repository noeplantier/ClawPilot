import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { X, UploadSimple, CheckCircle, Warning, Info } from "@phosphor-icons/react";

// Parses lines like "Name, email@x.com, Company, Title, Country"
// Flexible: fields in order, comma-separated. First field (name) is required.
const FIELDS = ["full_name", "email", "company", "title", "country"];

function parseRows(text) {
  const rows = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const parts = line.split(",").map((s) => s.trim());
    if (!parts[0]) continue;
    const row = {};
    FIELDS.forEach((f, i) => {
      if (parts[i] && parts[i].length > 0) row[f] = parts[i];
    });
    rows.push(row);
  }
  return rows;
}

export default function BulkLeadsModal({ open, onClose, onDone }) {
  const [text, setText] = useState(
    "Priya Shah, priya@example.com, Acme Labs, VP Growth, IN\nLucas Moreau, lucas@vivelab.fr, ViveLab, CEO, FR\nHana Kobayashi, hana@kaze.jp, Kaze, Head of Sales, JP"
  );
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);

  const parsed = parseRows(text);

  const submit = async () => {
    if (!parsed.length) {
      toast.error("Ajoutez au moins un lead");
      return;
    }
    setLoading(true);
    try {
      const { data } = await api.post("/leads/bulk", { leads: parsed });
      setResult(data);
      toast.success(`${data.created} lead(s) importé(s) (${data.skipped} doublon(s) écarté(s))`);
      onDone?.();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "L'import a échoué");
    } finally {
      setLoading(false);
    }
  };

  const closeReset = () => {
    setResult(null);
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={closeReset}
        >
          <motion.div
            initial={{ y: 10 }}
            animate={{ y: 0 }}
            className="surface w-full max-w-3xl p-8 relative max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
            data-testid="bulk-leads-modal"
          >
            <button onClick={closeReset} className="absolute top-4 right-4 text-soft hover:text-brand-lilac" data-testid="close-bulk-leads">
              <X size={20} />
            </button>
            <div className="mono-accent">/// import en lot</div>
            <h2 className="text-2xl font-black tracking-tighter mt-1 flex items-center gap-2">
              <UploadSimple size={22} weight="duotone" className="text-brand-lilac" />
              Importer des leads en lot
            </h2>
            <p className="text-soft mt-1 text-sm">
              Un lead par ligne, champs séparés par des virgules : <span className="font-mono text-foreground">nom, e-mail, entreprise, fonction, pays</span>
            </p>

            <div className="mt-6 grid md:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="mono-accent">données collées</span>
                  <span className="chip chip-red font-mono">{parsed.length} détecté{parsed.length > 1 ? "s" : ""}</span>
                </div>
                <textarea
                  rows={14}
                  className="neo-input font-mono text-sm"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  data-testid="bulk-leads-textarea"
                />
              </div>
              <div>
                <span className="mono-accent block mb-2">aperçu</span>
                <div className="surface bg-white/[0.04] max-h-[300px] overflow-y-auto divide-y divide-border">
                  {parsed.length === 0 && (
                    <div className="p-4 text-faint text-sm italic">Aucune ligne valide pour l&apos;instant.</div>
                  )}
                  {parsed.slice(0, 50).map((r, i) => (
                    <div key={i} className="p-2.5 text-xs font-mono">
                      <div className="text-foreground font-semibold">{r.full_name}</div>
                      <div className="text-soft truncate">
                        {r.email && <span>{r.email} · </span>}
                        {r.company || ""}
                      </div>
                    </div>
                  ))}
                </div>
                {parsed.length > 50 && (
                  <div className="mono-accent text-faint mt-2">+ {parsed.length - 50} de plus…</div>
                )}
              </div>
            </div>

            {result && (
              <div className="surface bg-emerald-500/10 border-emerald-400/40 p-4 mt-4 flex gap-3" data-testid="bulk-result">
                <CheckCircle size={22} weight="fill" className="text-emerald-400 flex-shrink-0 mt-0.5" />
                <div className="text-sm">
                  <div className="font-display font-bold">Import terminé</div>
                  <div className="text-soft mt-1 font-mono">
                    {result.created} créé(s) · {result.skipped} écarté(s) (e-mails en double)
                    {result.errors?.length > 0 && ` · ${result.errors.length} erreur(s)`}
                  </div>
                  {result.errors?.length > 0 && (
                    <ul className="mt-2 text-xs text-red-300 list-disc pl-4">
                      {result.errors.slice(0, 3).map((e, i) => <li key={i}>{e}</li>)}
                    </ul>
                  )}
                </div>
              </div>
            )}

            <div className="flex gap-3 mt-6 items-center">
              <button onClick={submit} disabled={loading || parsed.length === 0} className="btn-primary" data-testid="bulk-import-submit">
                {loading ? "IMPORT…" : <><UploadSimple size={14} weight="bold" /> IMPORTER {parsed.length} LEAD{parsed.length > 1 ? "S" : ""}</>}
              </button>
              <button onClick={closeReset} className="btn-ghost">FERMER</button>
              <div className="ml-auto flex items-center gap-1.5 text-xs font-mono text-soft">
                <Info size={12} /> les doublons (même e-mail) sont écartés automatiquement
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
