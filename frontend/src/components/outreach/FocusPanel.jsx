import { Link } from "react-router-dom";
import { Compass, Fire, MapPin, Target } from "@phosphor-icons/react";
import { focusApi } from "@/lib/outreach";
import { LIVE_MS, useLive } from "@/lib/live";
import { EMPTY_FOCUS, leadLine, leadLink, mapLink, zoneLine } from "@/lib/focus";

// Next best moves, recomputed from your own leads every few seconds: the towns holding the most hot leads that can be called and
// e-mailed, and the hottest of those leads, website first. Nothing is estimated: with nothing qualifying, the lists stay empty.
export default function FocusPanel() {
  const live = useLive(() => focusApi.get(), [], { itemsOf: (d) => d.leads, key: "suggestions:focus" });
  const d = live.data;
  const empty = d && d.zones.length === 0 && d.leads.length === 0;
  return (
    <section className="surface p-5 space-y-4" data-testid="focus-panel" aria-label="Où prospecter maintenant">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="mono-accent inline-flex items-center gap-2"><Compass size={14} weight="fill" /> en direct</div>
          <h2 className="font-display text-xl font-bold">Où prospecter maintenant</h2>
          <p className="text-xs text-muted-foreground">Prospects qualifiés (e-mail, téléphone, adresse), les plus chauds d&apos;abord ; « Hot » seulement avec une intention observée. <Link to="/app/campaigns" className="underline">Campagnes suggérées</Link></p>
        </div>
        <p className="text-xs inline-flex items-center gap-2" role="status" aria-live="polite" data-testid="focus-live">
          <span className="pos-live-dot" aria-hidden="true" />
          {live.stale ? "Actualisation impossible : dernières données affichées. " : ""}
          {live.updatedAt ? `En direct · mis à jour à ${live.updatedAt.toLocaleTimeString("fr-FR")} · toutes les ${LIVE_MS / 1000} s` : "Chargement…"}
        </p>
      </div>
      {live.error && <div role="alert" className="text-sm text-red-300" data-testid="focus-error">{live.error}</div>}
      {empty && <p className="text-sm text-muted-foreground" data-testid="focus-empty">{EMPTY_FOCUS}</p>}
      {d && !empty && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div>
            <h3 className="mono-accent mb-2">villes</h3>
            {d.zones.length === 0 && <p className="text-sm text-muted-foreground">Aucune ville ne compte encore de lead chaud joignable par téléphone et e-mail.</p>}
            <ul className="space-y-2">
              {d.zones.map((z) => (
                <li key={z.key}>
                  <Link to={mapLink(z)} className="flex items-center gap-3 rounded-lg border border-border p-3 hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-violet" data-testid="focus-zone">
                    <MapPin size={18} weight="duotone" aria-hidden="true" />
                    <span className="min-w-0 flex-1"><strong className="block truncate">{z.city}</strong><span className="block text-xs text-muted-foreground">{zoneLine(z)}</span></span>
                    <span className="text-xs underline shrink-0">OUVRIR SUR LA CARTE</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mono-accent mb-2">à contacter d&apos;abord</h3>
            {d.leads.length === 0 && <p className="text-sm text-muted-foreground">Aucun lead chaud n&apos;est encore joignable par téléphone et e-mail.</p>}
            <ul className="space-y-2">
              {d.leads.map((l) => (
                <li key={l.id}>
                  <Link to={leadLink(l)} className="flex items-center gap-3 rounded-lg border border-border p-3 hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-violet" data-testid="focus-lead">
                    <Target size={18} weight="duotone" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate">{l.name}</strong>
                      <span className="block text-xs text-muted-foreground truncate">{leadLine(l)}</span>
                      <span className="block font-mono text-xs truncate">{l.phone} · {l.email}{l.website ? ` · ${l.website.replace(/^https?:\/\//i, "")}` : ""}</span>
                    </span>
                    <span className="chip chip-hot shrink-0"><Fire size={12} weight="fill" aria-hidden="true" /> {l.heat.value}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
