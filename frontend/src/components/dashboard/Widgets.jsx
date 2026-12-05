import { Link } from "react-router-dom";
import { ArrowRight, ChatCircleDots, Pause, Play, ShieldCheck } from "@phosphor-icons/react";
import { DASH, ago, channelOf, chartGeometry, kpiCards, modeOf, pct, quotaShare, seriesHasData, seriesSummary, shortDay } from "@/lib/dashboardFormat";
import { EmptyBlock } from "@/components/outreach/States";
import { evidenceText } from "@/lib/evidenceText";

export function Widget({ title, kicker, testId, action, children }) {
  return (
    <section className="surface p-5 space-y-3" data-testid={testId} aria-label={title}>
      <header className="flex items-start justify-between gap-3">
        <div>
          {kicker && <div className="eyebrow">{String(kicker).replace(/^\/\/\s*/, "")}</div>}
          <h2 className="font-display text-lg font-bold tracking-tight">{title}</h2>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

export function KpiStrip({ kpis, limits }) {
  const signals = kpiCards(kpis, limits);
  return (
    <section className="surface kpi-strip" data-testid="kpi-strip" aria-label="Indicateurs">
      <div className="mono-accent">// Signaux</div>
      <div className="kpi-strip-grid">
        {signals.map((signal) => (
          <div key={signal.key} className="kpi-strip-item" data-testid={`kpi-${signal.key}`}>
            <div className="text-[10px] uppercase tracking-[0.2em] text-soft">{signal.label}</div>
            <div className="font-display tabular text-xl font-bold text-foreground" data-testid={`kpi-${signal.key}-value`}>
              {signal.value}
            </div>
            <div className="truncate text-xs text-soft" data-testid={`kpi-${signal.key}-hint`}>
              {signal.hint}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ActivityChart({ series }) {
  if (!seriesHasData(series)) {
    return (
      <EmptyBlock title="Aucun message envoyé sur la période" testId="chart-empty">
        <p>Envoyez un brouillon approuvé : il apparaîtra ici, avec les réponses reçues.</p>
      </EmptyBlock>
    );
  }
  const g = chartGeometry(series);
  return (
    <div data-testid="activity-chart" className="w-full">
      <svg viewBox={`0 0 ${g.width} ${g.height}`} role="img" aria-label={seriesSummary(series)} className="w-full h-56">
        {g.ticks.map((v) => (
          <g key={v}>
            <line x1="32" x2={g.width - 8} y1={g.y(v)} y2={g.y(v)} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
            <text x="26" y={g.y(v) + 4} textAnchor="end" fontSize="11" fill="#9CA3AF">{v}</text>
          </g>
        ))}
        {/* Sends area */}
        <polygon points={g.area("sent")} fill="var(--chart-sent)" fillOpacity="0.15" />
        {/* Replies area */}
        <polygon points={g.area("replied")} fill="#7C3AED" fillOpacity="0.25" />
        {/* Acquisitions line (if present) */}
        {series.some((p) => p.acquired > 0) && (
          <polyline points={g.line("acquired")} fill="none" stroke="#4ADE80" strokeWidth="2" strokeDasharray="4 2" />
        )}
        <polyline points={g.line("sent")} fill="none" stroke="var(--chart-sent)" strokeWidth="2" />
        <polyline points={g.line("replied")} fill="none" stroke="#7C3AED" strokeWidth="2.5" />
        {series.map((p, i) => (
          <g key={p.date || i}>
            <circle cx={g.x(i)} cy={g.y(p.sent)} r="3" fill="var(--chart-sent)">
              <title>{`${shortDay(p.date)} : ${p.sent} envoyé(s), ${p.replied} réponse(s)${p.acquired ? `, ${p.acquired} nouveau(x) lead(s)` : ""}`}</title>
            </circle>
            {i % Math.max(1, Math.floor(series.length / 7)) === 0 && (
              <text x={g.x(i)} y={g.height - 6} textAnchor="middle" fontSize="11" fill="#9CA3AF">
                {shortDay(p.date)}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs mt-2 pt-2 border-t border-white/5">
        <div className="mono-accent flex gap-4">
          <span className="text-[color:var(--chart-sent)] inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[color:var(--chart-sent)]" /> Envoyés</span>
          <span className="text-brand-lilac inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-brand-500" /> Réponses</span>
          {series.some((p) => p.acquired > 0) && (
            <span className="text-leaf-400 inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-leaf-400" /> Nouveaux leads</span>
          )}
        </div>
        <span className="text-soft text-[11px]">{seriesSummary(series)}</span>
      </div>
    </div>
  );
}

// The pipeline as the database records it: each stage is a count of its own, read from the API (never added up).
export function ConversionFunnel({ kpis }) {
  const total = kpis?.prospects || 0;
  const stages = [
    { label: "Prospects découverts", count: kpis?.prospects },
    { label: "Scorés (preuves)", count: kpis?.scored },
    { label: "Approuvés par vous", count: kpis?.approved },
    { label: "Messages envoyés", count: kpis?.messages },
    { label: "Réponses", count: kpis?.replies },
  ];
  return (
    <div className="space-y-3" data-testid="conversion-funnel">
      <div className="space-y-2">
        {stages.map((st) => {
          const pctOf = total && typeof st.count === "number" ? Math.round((st.count / total) * 100) : 0;
          return (
            <div key={st.label} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-soft">{st.label}</span>
                <span className="font-mono font-medium">{typeof st.count === "number" ? st.count : DASH}{total ? <span className="text-soft"> ({pctOf} %)</span> : null}</span>
              </div>
              <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                <div className="h-full rounded-full bg-brand-violet transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${Math.min(100, pctOf)}%` }} />
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-soft" data-testid="funnel-score">
        Score moyen : {kpis?.avg_score === null || kpis?.avg_score === undefined ? `${DASH} (rien de scoré)` : `${kpis.avg_score} sur ${kpis.scored} prospect(s) scoré(s)`}
      </p>
    </div>
  );
}

// Where the review stands: each prospect is in one status only; "Hot" is a subset, said apart (never stacked on top).
export function QualificationBreakdown({ kpis }) {
  const approved = kpis?.approved || 0;
  const pending = kpis?.pending_review || 0;
  const rejected = Math.max(0, (kpis?.prospects || 0) - approved - pending);
  const total = approved + pending + rejected || 1;
  const parts = [
    { key: "approved", label: "Approuvés", count: approved, cls: "bg-leaf-500" },
    { key: "pending", label: "À relire", count: pending, cls: "bg-white/30" },
    { key: "rejected", label: "Rejetés", count: rejected, cls: "bg-white/10" },
  ];
  return (
    <div className="space-y-3" data-testid="qualification-breakdown">
      <div className="flex h-2 overflow-hidden rounded-full bg-white/5">
        {parts.map((p) => <div key={p.key} style={{ width: `${(p.count / total) * 100}%` }} className={p.cls} title={`${p.label} : ${p.count}`} />)}
      </div>
      <ul className="grid grid-cols-3 gap-2 text-center text-xs">
        {parts.map((p) => (
          <li key={p.key}><span className="block font-mono text-lg font-bold">{p.count}</span><span className="text-soft">{p.label}</span></li>
        ))}
      </ul>
      <p className="text-[11px] text-soft" data-testid="qualification-hot">Dont {kpis?.hot_leads ?? DASH} hot : intention commerciale observée et sourcée (jamais un score).</p>
    </div>
  );
}

export function LiveSignals({ prospects, signals }) {
  if ((!prospects || prospects.length === 0) && (!signals || signals.length === 0)) {
    return (
      <EmptyBlock title="Aucun prospect découvert pour l'instant" testId="signals-empty">
        <p>Lancez une découverte ou importez une liste : les nouveaux prospects et leurs signaux détectés apparaîtront ici.</p>
        <Link to="/app/prospects" className="btn-ink inline-flex mt-2">VOIR LES PROSPECTS</Link>
      </EmptyBlock>
    );
  }
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <ul className="space-y-2" data-testid="latest-prospects">
        {(prospects || []).map((p) => (
          <li key={p.id}>
            <Link to={`/app/prospects/${p.id}`} className="flex items-center justify-between gap-2 text-sm hover:underline">
              <span className="truncate">{p.name}{p.city ? <span className="text-soft"> · {p.city}</span> : null}</span>
              <span className="chip chip-ink shrink-0">{p.score === null ? "non noté" : p.score}</span>
            </Link>
          </li>
        ))}
      </ul>
      <ul className="space-y-2" data-testid="latest-signals">
        {(signals || []).map((s, i) => (
          <li key={`${s.lead_id}-${s.key}-${i}`} className="pos-signal-chip" style={{ animationDelay: `${i * 40}ms` }}>
            <span className="chip chip-warn">{s.label}</span>
            <div className="text-xs text-soft mt-1"><Link to={`/app/prospects/${s.lead_id}`} className="font-semibold hover:underline">{s.name}</Link> — {evidenceText(s.evidence)}</div>
          </li>
        ))}
        {(!signals || signals.length === 0) && <li className="text-sm text-soft" data-testid="signals-none">Aucun signal détecté pour l&apos;instant (un signal inconnu n&apos;est pas un constat).</li>}
      </ul>
    </div>
  );
}

export function CampaignHealth({ campaigns }) {
  if (!campaigns || campaigns.length === 0) {
    return (
      <EmptyBlock title="Aucune campagne pour l'instant" testId="campaigns-empty">
        <p>Créez une campagne pour suivre ses envois, ses taux d&apos;ouverture et de réponse.</p>
        <Link to="/app/campaigns" className="btn-ink inline-flex mt-2">VOIR LES CAMPAGNES</Link>
      </EmptyBlock>
    );
  }
  return (
    <table className="w-full text-sm" data-testid="campaign-health">
      <thead><tr className="text-left mono-accent"><th className="py-1">campagne</th><th>envoyés</th><th>ouverture</th><th>réponse</th></tr></thead>
      <tbody>
        {campaigns.map((c) => (
          <tr key={c.id} className="border-t border-border" data-testid="campaign-row">
            <td className="py-1.5 pr-2"><span className="font-medium">{c.name}</span> <span className="chip chip-ink ml-1">{c.status}</span></td>
            <td>{c.sent}</td>
            <td data-testid="campaign-open-rate">{pct(c.open_rate)}</td>
            <td data-testid="campaign-reply-rate">{pct(c.reply_rate)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function LimitsCompliance({ limits, canEdit, busy, onTogglePause }) {
  const mode = modeOf(limits);
  const share = quotaShare(limits);
  return (
    <div className="space-y-3" data-testid="limits-widget">
      <div className="flex items-center gap-2 flex-wrap">
        <span className={`chip chip-${mode.tone}`} data-testid="limits-mode">{mode.label}</span>
        {limits.blocked_by && !limits.kill_switch && !limits.paused && <span className="chip chip-warn" data-testid="limits-blocked">bloqué : {limits.blocked_by}</span>}
      </div>
      <div>
        <div className="flex justify-between text-xs text-soft"><span>Aujourd&apos;hui</span><span data-testid="limits-quota">{limits.sent_today} / {limits.max_per_day}</span></div>
        <div className="h-2 rounded-full bg-white/10 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={limits.max_per_day} aria-valuenow={limits.sent_today} aria-label="Quota d'envoi du jour">
          <div className="h-full rounded-full" style={{ width: `${share * 100}%`, background: share >= 1 ? "#DC2626" : "linear-gradient(90deg,#2563EB,#7C3AED)" }} />
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-soft">dernière heure</dt><dd data-testid="limits-hour">{limits.sent_last_hour} / {limits.max_per_hour}</dd>
        <dt className="text-soft">délai minimum</dt><dd>{limits.min_delay_seconds}s</dd>
        <dt className="text-soft">arrêt d&apos;urgence</dt><dd data-testid="limits-kill">{limits.kill_switch ? "ACTIVÉ" : "non"}</dd>
        <dt className="text-soft">organisation</dt><dd data-testid="limits-paused">{limits.paused ? "en pause" : "active"}</dd>
        <dt className="text-soft">liste du bac à sable</dt><dd>{limits.sandbox ? `${limits.allowlist_size} adresse(s)` : "bac à sable désactivé"}</dd>
        <dt className="text-soft">canal e-mail</dt><dd data-testid="limits-channel">{channelOf(limits) || "non configuré"}</dd>
      </dl>
      <div className="flex gap-2 flex-wrap">
        {canEdit && (
          <button className="btn-ghost" disabled={busy} onClick={onTogglePause} data-testid="limits-toggle-pause">
            {limits.paused ? <><Play size={14} /> REPRENDRE LES ENVOIS</> : <><Pause size={14} /> METTRE EN PAUSE</>}
          </button>
        )}
        <Link to="/app/sending" className="btn-ghost" data-testid="limits-open-sending"><ShieldCheck size={14} /> LIMITES ET TEST</Link>
      </div>
    </div>
  );
}

export function Inbox({ items }) {
  if (!items || items.length === 0) {
    return (
      <EmptyBlock title="Aucune réponse pour l'instant" testId="inbox-empty">
        <p>Les réponses apparaissent ici. Les vraies réponses et les rebonds ne sont pas encore lus dans votre boîte : enregistrez-les à la main si besoin.</p>
      </EmptyBlock>
    );
  }
  return (
    <ul className="space-y-3" data-testid="inbox-list">
      {items.map((m) => (
        <li key={m.message_id} className="text-sm" data-testid="inbox-item">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium inline-flex items-center gap-1"><ChatCircleDots size={14} /> {m.name}</span>
            <span className="text-xs text-soft">{ago(m.at)}{m.simulated ? " · simulée" : ""}</span>
          </div>
          <p className="text-soft mt-0.5">{m.excerpt || DASH}</p>
          <Link to={`/app/prospects/${m.lead_id}`} className="text-xs font-semibold inline-flex items-center gap-1 mt-1 hover:underline" data-testid="inbox-follow-up">
            OUVRIR LE PROSPECT POUR RELANCER <ArrowRight size={12} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const Bar = ({ label, n, max }) => (
  <li className="text-sm">
    <div className="flex justify-between gap-2"><span className="truncate">{label}</span><span className="font-mono text-xs">{n}</span></div>
    <div className="h-1.5 bg-white/[0.04] rounded-full" aria-hidden="true"><div className="h-1.5 rounded-full bg-brand-violet" style={{ width: `${Math.max(4, Math.round((n / max) * 100))}%` }} /></div>
  </li>
);

export function TopSignals({ items }) {
  if (!items || items.length === 0) {
    return <EmptyBlock title="Aucun signal détecté pour l'instant" testId="top-signals-empty"><p>Les compteurs apparaissent dès qu&apos;une découverte a trouvé un signal. Un signal inconnu n&apos;est pas un constat.</p></EmptyBlock>;
  }
  const max = Math.max(...items.map((t) => t.prospects));
  return <ul className="space-y-2" data-testid="top-signals">{items.map((t) => <Bar key={t.key} label={t.label} n={t.prospects} max={max} />)}</ul>;
}

export function GeoDistribution({ geo }) {
  if (!geo || geo.total === 0) {
    return <EmptyBlock title="Aucun prospect pour l'instant" testId="geo-empty"><p>La répartition apparaît dès que des prospects sont découverts ou importés.</p></EmptyBlock>;
  }
  const max = Math.max(1, ...geo.countries.map((c) => c.prospects), ...geo.cities.map((c) => c.prospects));
  return (
    <div className="space-y-3" data-testid="geo">
      <div>
        <div className="eyebrow">pays</div>
        <ul className="space-y-2 mt-1" data-testid="geo-countries">{geo.countries.map((c) => <Bar key={c.name} label={c.name} n={c.prospects} max={max} />)}</ul>
        {geo.unknown_country > 0 && <p className="text-xs text-soft mt-1" data-testid="geo-unknown">{geo.unknown_country} sans pays</p>}
      </div>
      <div>
        <div className="eyebrow">villes</div>
        <ul className="space-y-2 mt-1" data-testid="geo-cities">{geo.cities.map((c) => <Bar key={c.name} label={c.name} n={c.prospects} max={max} />)}</ul>
        {geo.unknown_city > 0 && <p className="text-xs text-soft mt-1">{geo.unknown_city} sans ville</p>}
      </div>
      <Link to="/app/map" className="btn-ghost inline-flex" data-testid="geo-open-map">OUVRIR LA CARTE</Link>
    </div>
  );
}
