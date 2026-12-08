import { detailSummary, formatDateTime } from "@/lib/outreachFormat";

export default function HistoryTimeline({ items }) {
  if (!items || items.length === 0) {
    return <p className="text-sm text-soft" data-testid="history-empty">Rien ne s&apos;est encore passé pour ce prospect.</p>;
  }
  return (
    <ol className="space-y-2" data-testid="history-list">
      {items.map((e) => (
        <li key={e.key} className="flex gap-3 text-sm border-l-2 border-border pl-3" data-testid="history-item">
          <div className="min-w-0">
            <div className="font-medium">{e.label}</div>
            <div className="mono-accent text-soft">
              {formatDateTime(e.at)} · {e.actor}
            </div>
            {detailSummary(e.detail) && <div className="text-xs text-soft mt-0.5 break-words">{detailSummary(e.detail)}</div>}
            {e.detail && e.detail.excerpt && (
              <blockquote className="text-xs text-soft mt-1 pl-2 border-l border-border whitespace-pre-wrap">{e.detail.excerpt}</blockquote>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
