import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/outreach";
import { LIVE_MS } from "@/lib/live";
import { toast } from "sonner";
import { sendErrorText } from "@/lib/campaignLaunch";
import { describeApiError } from "@/lib/outreachFormat";
import { Envelope, WhatsappLogo, PaperPlaneTilt, Sparkle, Users } from "@phosphor-icons/react";
import BatchComposerModal from "@/components/BatchComposerModal";
import { addressOf, matchLead, sendBlock, suggestLeads } from "@/lib/recipient";

const STATUS_CHIP = {
  sent: "chip-success", delivered: "chip-success", opened: "chip-cyan",
  replied: "chip-purple", failed: "chip-danger", queued: "chip-warn", mock: "chip-danger", // "mock" = legacy rows from before sends were real
};
// "sent" is what the provider accepted, never a proof of delivery; "mock" rows were never sent.
const MESSAGE_STATUS = {
  sent: "accepté", delivered: "livré", opened: "ouvert", replied: "répondu", failed: "échec", queued: "en file", mock: "non envoyé",
};
const REVIEW_WORD = { pending: "à relire", approved: "approuvé", rejected: "rejeté" };

export default function Messages() {
  const [filter, setFilter] = useState("all");
  const [composer, setComposer] = useState({ open: false, channel: "email" });
  const [batchChannel, setBatchChannel] = useState(null);
  // Live: the last answer at once, refreshed every few seconds while the tab is visible.
  const messages = useAsync(
    () => api.get("/messages", { params: filter === "all" ? {} : { channel: filter } }).then((r) => r.data),
    [filter], { key: `messages:${filter}`, intervalMs: LIVE_MS },
  );
  const list = messages.data || [];
  const { loading, error } = messages;
  const load = messages.reload;

  return (
    <div className="p-6 md:p-10 space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <div className="eyebrow">boîte de réception</div>
          <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15]">Messages</h1>
          <p className="text-soft mt-1">{list.length} message{list.length > 1 ? "s" : ""} enregistré{list.length > 1 ? "s" : ""}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={() => setBatchChannel("email")} className="btn-ink" data-testid="batch-email-button"><Users size={14} /> LOT E-MAIL</button>
          <button onClick={() => setBatchChannel("whatsapp")} className="btn-ink" data-testid="batch-whatsapp-button"><Users size={14} /> LOT WHATSAPP</button>
          <button onClick={() => setComposer({ open: true, channel: "email" })} className="btn-ghost" data-testid="new-email-button"><Envelope size={14} /> E-MAIL</button>
          <button onClick={() => setComposer({ open: true, channel: "whatsapp" })} className="btn-primary" data-testid="new-whatsapp-button"><WhatsappLogo size={14} weight="fill" /> WHATSAPP</button>
        </div>
      </div>

      <div className="flex gap-2">
        {[["all", "tous"], ["email", "e-mail"], ["whatsapp", "whatsapp"]].map(([f, label]) => (
          <button key={f} onClick={() => setFilter(f)} className={`chip ${filter === f ? "chip-cyan" : ""}`} data-testid={`filter-${f}`}>{label}</button>
        ))}
      </div>

      <div className="surface overflow-hidden">
        {error && <div role="alert" className="p-4 text-sm" data-testid="messages-error"><p>{error}</p><button onClick={load} className="btn-ghost mt-2">RÉESSAYER</button></div>}
        {loading && list.length === 0 && <p role="status" className="p-4 text-sm">Chargement des messages…</p>}
        <div className="overflow-x-auto">
        <table className="w-full min-w-[42rem] text-sm">
          <thead className="bg-white/[0.04] border-b border-border">
            <tr className="text-left mono-accent">
              <th className="p-3">Canal</th>
              <th className="p-3">Destinataire</th>
              <th className="p-3">Objet / aperçu</th>
              <th className="p-3">Statut</th>
              <th className="p-3">Date</th>
            </tr>
          </thead>
          <tbody>
            {list.map((m) => (
              <tr key={m.id}
                className="border-b border-border hover:bg-white/[0.04]">
                <td className="p-3">
                  {m.channel === "email"
                    ? <span className="inline-flex items-center gap-1.5 text-brand-lilac"><Envelope size={14} /> e-mail</span>
                    : <span className="inline-flex items-center gap-1.5 text-[#25D366]"><WhatsappLogo size={14} weight="fill" /> whatsapp</span>
                  }
                </td>
                <td className="p-3 font-mono text-xs text-foreground">{m.to}</td>
                <td className="p-3 text-soft truncate max-w-sm">
                  {m.subject && <div className="text-foreground">{m.subject}</div>}
                  <div className="truncate">{m.body}</div>
                </td>
                <td className="p-3"><span className={`chip ${STATUS_CHIP[m.status]}`}>{MESSAGE_STATUS[m.status] || m.status}</span></td>
                <td className="p-3 font-mono text-xs text-faint">{new Date(m.created_at).toLocaleString("fr-FR")}</td>
              </tr>
            ))}
            {!loading && !error && list.length === 0 && <tr><td colSpan="5" className="p-10 text-center text-soft">Aucun message sur ce canal pour l&apos;instant.</td></tr>}
          </tbody>
        </table>
        </div>
      </div>

      {composer.open && <Composer channel={composer.channel} onClose={() => setComposer({ ...composer, open: false })} onSent={() => { setComposer({ ...composer, open: false }); load(); }} />}
      <BatchComposerModal
        open={batchChannel !== null}
        onClose={() => { setBatchChannel(null); load(); }}
        defaultChannel={batchChannel || "email"}
      />
    </div>
  );
}

function Composer({ channel, onClose, onSent }) {
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [leads, setLeads] = useState(null); // null = loading
  const [leadsError, setLeadsError] = useState(false);
  const [focused, setFocused] = useState(false);
  const blurTimer = useRef(null); // the list closes a moment after the field loses focus (a click on a suggestion comes first)
  useEffect(() => () => clearTimeout(blurTimer.current), []);

  // A real e-mail belongs to a lead record (its footer carries that lead's unsubscribe link): the recipient is picked from,
  // or matched to, the organisation's leads, hottest first.
  useEffect(() => {
    let alive = true;
    api.get("/leads", { params: { limit: 500 } })
      .then((r) => { if (alive) setLeads(r.data); })
      .catch(() => { if (alive) { setLeads([]); setLeadsError(true); } });
    return () => { alive = false; };
  }, []);

  const lead = useMemo(() => matchLead(leads, to, channel), [leads, to, channel]);
  const suggestions = useMemo(() => (focused && !lead ? suggestLeads(leads, to, channel) : []), [focused, lead, leads, to, channel]);
  const block = leadsError && channel === "email" ? "load-error" : sendBlock(channel, to, lead, leads !== null);

  const aiWrite = async () => {
    if (!to) { toast.error("Indiquez d'abord le destinataire."); return; }
    setGenerating(true);
    try {
      const { data } = await api.post("/ai/generate", {
        recipient_name: lead ? lead.full_name : to.split("@")[0] || to,
        ...(lead && lead.company ? { company: lead.company } : {}),
        product: "Plantiers - OutreachOS lead generation platform",
        language: "en",
        tone: "professional",
        channel,
        goal: "book a 15-min discovery call",
      });
      if (data.subject) setSubject(data.subject);
      setBody(data.body);
    } catch (e) { toast.error(describeApiError(e)); }
    finally { setGenerating(false); }
  };

  const send = async () => {
    if (!to || !body) { toast.error("Le destinataire et le message sont nécessaires."); return; }
    setSending(true);
    try {
      const path = channel === "email" ? "/messages/email" : "/messages/whatsapp";
      const link = lead ? { lead_id: lead.id } : {};
      const payload = channel === "email" ? { to: to.trim(), subject, body, ...link } : { to, body, ...link };
      const { data } = await api.post(path, payload);
      const status = data.result.status;
      if (status === "sent") toast.success("Accepté par le fournisseur (pas encore une preuve de réception).");
      else toast.error(data.result.error || `Non envoyé (${status})`);
      onSent();
    } catch (e) { toast.error(sendErrorText(e)); }
    finally { setSending(false); }
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <motion.div initial={{ y: 10 }} animate={{ y: 0 }} className="surface w-full max-w-2xl p-8" onClick={(e) => e.stopPropagation()}>
        <div className="mono-accent">/// nouveau message</div>
        <h2 className="text-2xl font-black tracking-tighter mt-1">Nouveau {channel === "email" ? "e-mail" : "message WhatsApp"}</h2>

        <div className="space-y-3 mt-6">
          <div className="relative">
            <label className="mono-accent block mb-1.5">{channel === "email" ? "e-mail du destinataire (un de vos leads)" : "téléphone (+indicatif pays)"}</label>
            <input className="neo-input font-mono" value={to} onChange={(e) => setTo(e.target.value)}
              onFocus={() => { clearTimeout(blurTimer.current); setFocused(true); }}
              onBlur={() => { blurTimer.current = setTimeout(() => setFocused(false), 120); }} autoComplete="off"
              placeholder={channel === "email" ? "un nom ou une adresse" : "+33612345678"} data-testid="compose-to" />
            {suggestions.length > 0 && (
              <ul className="absolute left-0 right-0 mt-1 z-10 max-h-56 overflow-auto rounded-lg py-1 bg-card border border-white/10 shadow-lg" role="listbox" data-testid="compose-suggestions">
                {suggestions.map((l, i) => (
                  <li key={l.id}>
                    <button type="button" role="option" aria-selected="false" className="w-full text-left px-3 py-2 text-sm hover:bg-white/10"
                      onMouseDown={(e) => e.preventDefault()} onClick={() => { setTo(addressOf(channel, l)); setFocused(false); }} data-testid={`compose-suggest-${i}`}>
                      <span className="font-semibold">{l.full_name}</span>
                      {l.company ? <span className="text-soft"> · {l.company}</span> : null}
                      <span className="block font-mono text-xs text-faint">{addressOf(channel, l)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {lead && (
              <p className="text-xs mt-1.5 text-emerald-300" data-testid="compose-lead">
                Lié à <b>{lead.full_name}</b>{lead.review_status ? ` (prospect : ${REVIEW_WORD[lead.review_status] || lead.review_status})` : ""} : l&apos;e-mail porte son lien de désinscription.
              </p>
            )}
            {block === "not-a-lead" && (
              <p className="text-xs mt-1.5 text-amber-300" role="alert" data-testid="compose-no-lead">
                Cette adresse n&apos;est pas celle d&apos;un de vos leads. Un e-mail réel doit être lié à un lead pour porter un lien de désinscription qui fonctionne :{" "}
                <Link to="/app/leads" className="underline" onClick={onClose}>ajoutez-le d&apos;abord dans Leads</Link>.
              </p>
            )}
            {block === "load-error" && (
              <p className="text-xs mt-1.5 text-red-300" role="alert" data-testid="compose-leads-error">Vos leads n&apos;ont pas pu être chargés : le destinataire ne peut pas être vérifié. Rechargez la page.</p>
            )}
          </div>
          {channel === "email" && (
            <div>
              <label className="mono-accent block mb-1.5">objet</label>
              <input className="neo-input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Une question sur votre site" data-testid="compose-subject" />
            </div>
          )}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="mono-accent">message</label>
              <button onClick={aiWrite} disabled={generating} className="btn-purple !py-1 !px-2 text-xs" data-testid="compose-ai-button">
                <Sparkle size={10} weight="fill" /> {generating ? "RÉDACTION…" : "RÉDIGER AVEC L'IA"}
              </button>
            </div>
            <textarea rows={8} className="neo-input" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Bonjour …" data-testid="compose-body" />
          </div>
        </div>

        <div className="flex gap-3 mt-6">
          <button onClick={send} disabled={sending || Boolean(block)} className="btn-primary" data-testid="send-message-button"
            title={block ? "Choisissez un de vos leads comme destinataire" : undefined}>
            {sending ? "ENVOI…" : <><PaperPlaneTilt size={14} weight="fill" /> ENVOYER</>}
          </button>
          <button onClick={onClose} className="btn-ghost">ANNULER</button>
        </div>
      </motion.div>
    </motion.div>
  );
}
