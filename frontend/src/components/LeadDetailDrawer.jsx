import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "@/lib/api";
import { toast } from "sonner";
import {
  X, Envelope, Phone, Buildings, Globe, NotePencil, CheckSquare, Tag as TagIcon,
  ClockCounterClockwise, Plus, Trash, Check, CircleNotch, WhatsappLogo, PaperPlaneTilt,
} from "@phosphor-icons/react";

import { stageMeta } from "@/lib/crmFormat";
import { MESSAGE_STATUS } from "@/lib/outreachFormat";
const CONSENT_CHIP = {
  opted_in: "chip-success", opted_out: "chip-danger", unknown: "chip",
};
// "unknown" is never read as a consent nor as a refusal: it is said as it is.
const CONSENT_WORD = { opted_in: "consentement donné", opted_out: "désinscrit", unknown: "inconnu" };
const TABS = [
  { key: "info", label: "Fiche", icon: Globe },
  { key: "notes", label: "Notes", icon: NotePencil },
  { key: "tasks", label: "Tâches", icon: CheckSquare },
  { key: "tags", label: "Étiquettes", icon: TagIcon },
  { key: "history", label: "Historique", icon: ClockCounterClockwise },
];

export default function LeadDetailDrawer({ open, leadId, onClose, onUpdate }) {
  const [lead, setLead] = useState(null);
  const [tab, setTab] = useState("info");

  const load = async () => {
    if (!leadId) return;
    const { data } = await api.get(`/leads/${leadId}`);
    setLead(data);
  };

  useEffect(() => {
    if (open) {
      setTab("info");
      load();
    }
  }, [open, leadId]); // eslint-disable-line

  const notifyChanged = () => {
    load();
    onUpdate?.();
  };

  if (!open || !lead) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      >
        <motion.div
          initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40 }}
          transition={{ duration: 0.22 }}
          className="absolute right-0 top-0 h-full w-full max-w-2xl bg-card border-l-2 border-white/20 overflow-y-auto"
          onClick={(e) => e.stopPropagation()}
          data-testid="lead-detail-drawer"
        >
          <div className="sticky top-0 bg-card border-b border-border px-6 py-4 flex items-center justify-between z-10">
            <div>
              <div className="mono-accent">/// lead · {stageMeta(lead.stage).label}</div>
              <h2 className="text-2xl font-black tracking-tighter text-foreground">{lead.full_name}</h2>
            </div>
            <button onClick={onClose} className="text-soft hover:text-brand-lilac" data-testid="close-lead-drawer">
              <X size={22} />
            </button>
          </div>

          <div className="px-6 pt-4 flex items-center gap-1.5 border-b border-border overflow-x-auto">
            {TABS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex items-center gap-1.5 px-3 py-2 text-xs font-mono uppercase border-b-2 transition-colors whitespace-nowrap ${
                  tab === key ? "border-brand-violet text-brand-lilac" : "border-transparent text-faint hover:text-foreground"
                }`}
                data-testid={`lead-tab-${key}`}
              >
                <Icon size={13} weight={tab === key ? "bold" : "regular"} /> {label}
              </button>
            ))}
          </div>

          <div className="p-6">
            {tab === "info" && <InfoTab lead={lead} />}
            {tab === "notes" && <NotesTab leadId={lead.id} />}
            {tab === "tasks" && <TasksTab leadId={lead.id} />}
            {tab === "tags" && <TagsTab lead={lead} onChanged={notifyChanged} />}
            {tab === "history" && <HistoryTab leadId={lead.id} />}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

function InfoTab({ lead }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        {[
          [Envelope, "E-mail", lead.email],
          [Phone, "Téléphone", lead.phone],
          [Buildings, "Entreprise", lead.company],
          [Globe, "Pays", lead.country],
        ].map(([Icon, label, value]) => (
          <div key={label} className="surface p-3">
            <div className="mono-accent flex items-center gap-1"><Icon size={11} /> {label}</div>
            <div className="text-sm font-medium text-foreground mt-1 truncate">{value || "—"}</div>
          </div>
        ))}
      </div>

      <div className="surface p-4">
        <div className="mono-accent mb-2">/// score</div>
        <div className="flex items-center gap-3">
          <div className="flex-1 h-2 bg-white/[0.04] rounded overflow-hidden">
            <div className="h-full bg-gradient-to-r from-brand-violet to-void-surface" style={{ width: `${lead.score}%` }} />
          </div>
          <span className="font-mono text-sm font-bold">{lead.score}</span>
        </div>
      </div>

      <div className="surface p-4">
        <div className="mono-accent mb-2">/// consentement</div>
        <div className="flex gap-2">
          <span className={`chip ${CONSENT_CHIP[lead.email_consent]}`}><Envelope size={11} /> e-mail · {CONSENT_WORD[lead.email_consent] || lead.email_consent}</span>
          <span className={`chip ${CONSENT_CHIP[lead.whatsapp_consent]}`}><WhatsappLogo size={11} /> whatsapp · {CONSENT_WORD[lead.whatsapp_consent] || lead.whatsapp_consent}</span>
        </div>
      </div>

      {lead.tags?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {lead.tags.map((t) => <span key={t} className="chip chip-ink">{t}</span>)}
        </div>
      )}
    </div>
  );
}

function NotesTab({ leadId }) {
  const [notes, setNotes] = useState([]);
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const { data } = await api.get("/notes", { params: { lead_id: leadId } });
    setNotes(data);
  };
  useEffect(() => { load(); }, [leadId]); // eslint-disable-line

  const add = async () => {
    if (!body.trim()) return;
    setSaving(true);
    try {
      await api.post("/notes", { lead_id: leadId, body: body.trim() });
      setBody("");
      load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "La note n'a pas pu être ajoutée");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id) => {
    await api.delete(`/notes/${id}`);
    load();
  };

  return (
    <div className="space-y-4">
      <div className="surface p-4">
        <textarea
          className="neo-input w-full min-h-[80px] resize-none"
          placeholder="Une note : issue d'un appel, objection, prochaine étape…"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          data-testid="note-body-input"
        />
        <button onClick={add} disabled={saving || !body.trim()} className="btn-primary mt-2 !py-1.5 !px-3" data-testid="add-note-button">
          {saving ? <CircleNotch size={12} className="spin-slow" /> : <Plus size={12} weight="bold" />} AJOUTER LA NOTE
        </button>
      </div>

      <div className="space-y-2">
        {notes.map((n) => (
          <motion.div key={n.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="surface p-3" data-testid={`note-${n.id}`}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm text-foreground whitespace-pre-wrap flex-1">{n.body}</p>
              <button onClick={() => remove(n.id)} className="text-faint hover:text-brand-lilac shrink-0"><Trash size={13} /></button>
            </div>
            <div className="mono-accent mt-2 text-[9px]">{new Date(n.created_at).toLocaleString("fr-FR")}</div>
          </motion.div>
        ))}
        {notes.length === 0 && (
          <div className="text-sm text-faint italic py-4 text-center">Aucune note pour l&apos;instant.</div>
        )}
      </div>
    </div>
  );
}

function TasksTab({ leadId }) {
  const [tasks, setTasks] = useState([]);
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const { data } = await api.get("/tasks", { params: { lead_id: leadId } });
    setTasks(data);
  };
  useEffect(() => { load(); }, [leadId]); // eslint-disable-line

  const add = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      await api.post("/tasks", { lead_id: leadId, title: title.trim() });
      setTitle("");
      load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "La tâche n'a pas pu être ajoutée");
    } finally {
      setSaving(false);
    }
  };

  const toggleDone = async (t) => {
    await api.patch(`/tasks/${t.id}`, { status: t.status === "done" ? "open" : "done" });
    load();
  };

  const remove = async (id) => {
    await api.delete(`/tasks/${id}`);
    load();
  };

  return (
    <div className="space-y-4">
      <div className="surface p-4 flex gap-2">
        <input
          className="neo-input flex-1"
          placeholder="Relancer mardi prochain…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          data-testid="task-title-input"
        />
        <button onClick={add} disabled={saving || !title.trim()} className="btn-primary !py-1.5 !px-3" data-testid="add-task-button">
          {saving ? <CircleNotch size={12} className="spin-slow" /> : <Plus size={12} weight="bold" />}
        </button>
      </div>

      <div className="space-y-2">
        {tasks.map((t) => (
          <motion.div
            key={t.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
            className="surface p-3 flex items-center gap-3" data-testid={`task-${t.id}`}
          >
            <button onClick={() => toggleDone(t)} data-testid={`task-toggle-${t.id}`}>
              <CheckSquare
                size={18}
                weight={t.status === "done" ? "fill" : "regular"}
                className={t.status === "done" ? "text-emerald-400" : "text-faint"}
              />
            </button>
            <span className={`text-sm flex-1 ${t.status === "done" ? "line-through text-faint" : "text-foreground"}`}>
              {t.title}
            </span>
            {t.due_at && <span className="mono-accent text-[9px]">{new Date(t.due_at).toLocaleDateString("fr-FR")}</span>}
            <button onClick={() => remove(t.id)} className="text-faint hover:text-brand-lilac"><Trash size={13} /></button>
          </motion.div>
        ))}
        {tasks.length === 0 && (
          <div className="text-sm text-faint italic py-4 text-center">Aucune tâche pour l&apos;instant.</div>
        )}
      </div>
    </div>
  );
}

const TAG_COLORS = ["#9B74FA", "#C4B5FD", "#10B981", "#F59E0B", "#94A3B8", "#7C3AED"];

function TagsTab({ lead, onChanged }) {
  const [allTags, setAllTags] = useState([]);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(TAG_COLORS[0]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const { data } = await api.get("/tags");
    setAllTags(data);
  };
  useEffect(() => { load(); }, []);

  const attached = allTags.filter((t) => lead.tags?.includes(t.name));
  const available = allTags.filter((t) => !lead.tags?.includes(t.name));

  const attach = async (tagId) => {
    setBusy(true);
    try {
      await api.post(`/leads/${lead.id}/tags/${tagId}`);
      onChanged();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "L'étiquette n'a pas pu être ajoutée");
    } finally {
      setBusy(false);
    }
  };

  const detach = async (tagId) => {
    setBusy(true);
    try {
      await api.delete(`/leads/${lead.id}/tags/${tagId}`);
      onChanged();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "L'étiquette n'a pas pu être retirée");
    } finally {
      setBusy(false);
    }
  };

  const createAndAttach = async () => {
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const { data: tag } = await api.post("/tags", { name: newName.trim(), color: newColor });
      await api.post(`/leads/${lead.id}/tags/${tag.id}`);
      setNewName("");
      await load();
      onChanged();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "L'étiquette n'a pas pu être créée");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <div className="mono-accent mb-2">/// sur ce lead</div>
        <div className="flex flex-wrap gap-1.5 min-h-[28px]">
          {attached.map((t) => (
            <span
              key={t.id}
              className="chip flex items-center gap-1.5"
              style={{ color: t.color || "#F5F5F7", borderColor: `${t.color || "#F5F5F7"}66` }}
              data-testid={`attached-tag-${t.id}`}
            >
              {t.name}
              <button onClick={() => detach(t.id)} disabled={busy}><X size={10} /></button>
            </span>
          ))}
          {attached.length === 0 && <span className="text-sm text-faint italic">Aucune étiquette.</span>}
        </div>
      </div>

      {available.length > 0 && (
        <div>
          <div className="mono-accent mb-2">/// disponibles</div>
          <div className="flex flex-wrap gap-1.5">
            {available.map((t) => (
              <button
                key={t.id}
                onClick={() => attach(t.id)}
                disabled={busy}
                className="chip flex items-center gap-1.5 hover:opacity-70"
                style={{ color: t.color || "#F5F5F7", borderColor: `${t.color || "#F5F5F7"}66` }}
                data-testid={`available-tag-${t.id}`}
              >
                <Plus size={10} weight="bold" /> {t.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="surface p-4">
        <div className="mono-accent mb-2">/// nouvelle étiquette</div>
        <div className="flex gap-2">
          <input
            className="neo-input flex-1"
            placeholder="ex. : à rappeler"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && createAndAttach()}
            data-testid="new-tag-name-input"
          />
          <div className="flex gap-1 items-center">
            {TAG_COLORS.map((c) => (
              <button
                key={c}
                onClick={() => setNewColor(c)}
                className="w-6 h-6 rounded-full border-2"
                style={{ background: c, borderColor: newColor === c ? "#F5F5F7" : "transparent" }}
                data-testid={`tag-color-${c}`}
              />
            ))}
          </div>
          <button onClick={createAndAttach} disabled={busy || !newName.trim()} className="btn-primary !py-1.5 !px-3" data-testid="create-tag-button">
            {busy ? <CircleNotch size={12} className="spin-slow" /> : <Check size={12} weight="bold" />}
          </button>
        </div>
      </div>
    </div>
  );
}

const CHANNEL_ICON = { email: <Envelope size={13} />, whatsapp: <WhatsappLogo size={13} weight="fill" /> };

function HistoryTab({ leadId }) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get("/messages", { params: { lead_id: leadId } }).then((r) => setMessages(r.data)).finally(() => setLoading(false));
  }, [leadId]);

  if (loading) return <div className="text-sm text-faint italic py-4 text-center">Chargement…</div>;

  return (
    <div className="space-y-2">
      {messages.map((m) => (
        <div key={m.id} className="surface p-3" data-testid={`history-${m.id}`}>
          <div className="flex items-center justify-between">
            <span className="chip flex items-center gap-1.5">
              <PaperPlaneTilt size={11} /> {CHANNEL_ICON[m.channel]} {m.channel}
            </span>
            <span className="mono-accent text-[9px]">{new Date(m.created_at).toLocaleString("fr-FR")}</span>
          </div>
          {m.subject && <div className="text-sm font-semibold text-foreground mt-2">{m.subject}</div>}
          {m.body && <div className="text-xs font-mono text-soft mt-1 whitespace-pre-wrap line-clamp-3">{m.body}</div>}
          <div className="mono-accent mt-2 text-[9px]">statut · {MESSAGE_STATUS[m.status] || m.status}</div>
        </div>
      ))}
      {messages.length === 0 && (
        <div className="text-sm text-faint italic py-4 text-center">Aucun message envoyé à ce lead pour l&apos;instant.</div>
      )}
    </div>
  );
}
