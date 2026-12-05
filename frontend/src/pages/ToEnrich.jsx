import { Link, useSearchParams } from "react-router-dom";
import { CaretLeft, CaretRight, MapTrifold } from "@phosphor-icons/react";
import { LIVE_MS } from "@/lib/live";
import { prospectsApi, useAsync } from "@/lib/outreach";
import { REVIEW_META, gapLine } from "@/lib/outreachFormat";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/outreach/States";

const PAGE_SIZE = 25;

// Prospects that are not qualified yet: they stay here with what is missing, never contactable by default, and never on the
// commercial map until an e-mail, a phone, an address and a position from a fresh source are all known.
export default function ToEnrich({ embedded = false }) {
  const [params, setParams] = useSearchParams();
  const page = Math.max(0, parseInt(params.get("page") || "0", 10) || 0);
  const list = useAsync(() => prospectsApi.toEnrich({ limit: PAGE_SIZE, offset: page * PAGE_SIZE }), [page], {
    key: `prospects:to-enrich:${page}`,
    intervalMs: LIVE_MS,
  });
  const items = list.data ? list.data.items : [];
  const total = list.data ? list.data.total : 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const go = (n) => setParams(n > 0 ? { page: String(n) } : {}, { replace: true });
  return (
    <div className={embedded ? "space-y-6" : "p-6 md:p-10 space-y-6"} data-testid="to-enrich-page">
      <div className={`flex items-start flex-wrap gap-4 ${embedded ? "justify-end" : "justify-between"}`}>
        {!embedded && <div>
          <div className="eyebrow">Leads › À traiter</div>
          <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15]">À traiter</h1>
          <p className="text-soft mt-1 max-w-2xl">
            Les prospects auxquels il manque quelque chose pour être qualifiés. Ils sont conservés, non contactables, et rejoignent la carte dès qu&apos;ils ont un e-mail,
            un téléphone, une adresse et une position venant d&apos;une source récente.
          </p>
        </div>}
        <Link to="/app/map" className="btn-primary"><MapTrifold size={14} weight="bold" /> OUVRIR LA CARTE</Link>
      </div>
      {list.error && !list.data && <ErrorBlock message={list.error} />}
      {list.loading && !list.data && <LoadingBlock />}
      {list.data && items.length === 0 && (
        <EmptyBlock title="Rien n'attend d'être complété">Chaque prospect trouvé est qualifié, ou a été exclu (opposition, rejet).</EmptyBlock>
      )}
      {items.length > 0 && (
        <div className="surface divide-y divide-border" data-testid="to-enrich-list">
          {items.map((p) => (
            <Link key={p.id} to={`/app/prospects/${p.id}`} className="flex flex-wrap items-center gap-3 p-4 hover:bg-white/[0.03]" data-testid="to-enrich-row">
              <div className="min-w-0 flex-1">
                <div className="font-display font-semibold truncate">{p.name}</div>
                <div className="text-xs text-faint">{[p.city, p.email, p.phone].filter(Boolean).join(" · ") || "Aucune coordonnée connue"}</div>
              </div>
              <span className="chip chip-warn" data-testid="to-enrich-gaps">{gapLine(p.missing_fields)}</span>
              {p.review_status && <span className={`chip ${REVIEW_META[p.review_status].chip}`}>{REVIEW_META[p.review_status].label}</span>}
            </Link>
          ))}
        </div>
      )}
      {total > PAGE_SIZE && (
        <div className="flex items-center gap-3 text-sm" role="navigation" aria-label="Pages">
          <button className="btn-ghost" disabled={page === 0} onClick={() => go(page - 1)}><CaretLeft size={14} /> PRÉCÉDENT</button>
          <span>Page {page + 1} / {pages} · {total} prospects</span>
          <button className="btn-ghost" disabled={page + 1 >= pages} onClick={() => go(page + 1)}>SUIVANT <CaretRight size={14} /></button>
        </div>
      )}
    </div>
  );
}
