import { motion, AnimatePresence } from "framer-motion";
import { useState } from "react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Trash, Tag, Funnel, X, Check } from "@phosphor-icons/react";

import { PIPELINE, stageMeta } from "@/lib/crmFormat";

export default function LeadsBulkBar({ selectedIds, onCleared, onDone }) {
  const [stageOpen, setStageOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [tagInput, setTagInput] = useState("");

  const count = selectedIds.length;
  if (count === 0) return null;

  const bulkDelete = async () => {
    if (!window.confirm(`Supprimer ${count} lead(s) ? Cette action est définitive.`)) return;
    try {
      const { data } = await api.post("/leads/bulk-delete", { lead_ids: selectedIds });
      toast.success(`${data.deleted} lead(s) supprimé(s)`);
      onCleared();
      onDone();
    } catch (e) {
      toast.error("La suppression en lot a échoué");
    }
  };

  const bulkStage = async (stage) => {
    try {
      await api.post("/leads/bulk-stage", { lead_ids: selectedIds, stage });
      toast.success(`${count} lead(s) déplacé(s) vers « ${stageMeta(stage).label} »`);
      setStageOpen(false);
      onDone();
    } catch (e) {
      toast.error("Le changement d'étape en lot a échoué");
    }
  };

  const bulkTag = async () => {
    const tags = tagInput.split(",").map((t) => t.trim()).filter(Boolean);
    if (!tags.length) {
      toast.error("Indiquez au moins une étiquette");
      return;
    }
    try {
      await api.post("/leads/bulk-tag", { lead_ids: selectedIds, tags, mode: "add" });
      toast.success(`${tags.length} étiquette(s) ajoutée(s) à ${count} lead(s)`);
      setTagOpen(false);
      setTagInput("");
      onDone();
    } catch (e) {
      toast.error("L'ajout d'étiquettes en lot a échoué");
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 20, opacity: 0 }}
        className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 surface bg-brand-violet border-white/20 px-4 py-3 flex items-center gap-3 text-white glow-red"
        data-testid="bulk-toolbar"
      >
        <span className="mono-accent !text-brand-lilac">{count} sélectionné{count > 1 ? "s" : ""}</span>
        <div className="h-5 w-px bg-white/20" />
        <button onClick={() => setStageOpen(!stageOpen)} className="flex items-center gap-1.5 text-sm hover:text-brand-lilac relative" data-testid="bulk-stage-button">
          <Funnel size={14} /> Étape
          {stageOpen && (
            <div className="absolute bottom-full left-0 mb-2 surface bg-card text-foreground py-1 min-w-[140px] flex flex-col">
              {PIPELINE.map(({ key: s, label }) => (
                <button key={s} onClick={() => bulkStage(s)} className="px-3 py-1.5 hover:bg-red-500/10 hover:text-brand-lilac text-left text-xs" data-testid={`bulk-stage-${s}`}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </button>
        <button onClick={() => setTagOpen(!tagOpen)} className="flex items-center gap-1.5 text-sm hover:text-brand-lilac relative" data-testid="bulk-tag-button">
          <Tag size={14} /> Étiquettes
          {tagOpen && (
            <div className="absolute bottom-full left-0 mb-2 surface bg-card text-foreground p-3 w-[260px]" onClick={(e) => e.stopPropagation()}>
              <label className="mono-accent block mb-1.5">étiquettes à ajouter (séparées par des virgules)</label>
              <input
                autoFocus
                className="neo-input text-sm"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                placeholder="à rappeler, salon, partenaire"
                onKeyDown={(e) => e.key === "Enter" && bulkTag()}
                data-testid="bulk-tag-input"
              />
              <button onClick={bulkTag} className="btn-primary !py-1.5 mt-2 w-full justify-center" data-testid="bulk-tag-apply">
                <Check size={12} weight="bold" /> APPLIQUER
              </button>
            </div>
          )}
        </button>
        <button onClick={bulkDelete} className="flex items-center gap-1.5 text-sm hover:text-brand-lilac" data-testid="bulk-delete-button">
          <Trash size={14} /> Supprimer
        </button>
        <div className="h-5 w-px bg-white/20" />
        <button onClick={onCleared} className="text-white/50 hover:text-white" data-testid="bulk-clear-button">
          <X size={14} />
        </button>
      </motion.div>
    </AnimatePresence>
  );
}
