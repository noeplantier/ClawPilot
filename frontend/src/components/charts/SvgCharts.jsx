import { linePoints, niceScale } from "@/lib/chartMath";

const AXIS = "#8B8A94";

// Horizontal bars with the exact value printed at the end of each bar (no hover needed to read a number).
export function HBarChart({ items, label }) {
  const { end } = niceScale(Math.max(...items.map((i) => i.value), 0));
  return (
    <ul className="space-y-3" aria-label={label}>
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-3">
          <span className="mono-accent w-28 shrink-0">{i.name}</span>
          <span className="flex-1 h-6 bg-white/[0.04] rounded-sm overflow-hidden relative">
            <span className="block h-full rounded-r" style={{ width: `${(i.value / end) * 100}%`, background: i.fill }} />
            <span className="absolute inset-0 flex items-center justify-end pr-2 font-mono text-xs text-foreground">{i.value}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

// Vertical bars with integer axis. A long series labels one bar in N (every bar keeps its hover title).
export function VBarChart({ rows, labelKey, valueKey, label, color = "#8B5CF6", tickLabel = (v) => v }) {
  const W = 600, H = 240, left = 32, bottom = 22, top = 10;
  const { end, ticks } = niceScale(Math.max(...rows.map((r) => Number(r[valueKey]) || 0), 0));
  const y = (v) => top + (1 - v / end) * (H - top - bottom);
  const slot = (W - left - 8) / Math.max(rows.length, 1);
  const every = Math.max(1, Math.ceil(rows.length / 10));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="w-full h-[260px]">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} x2={W - 8} y1={y(t)} y2={y(t)} stroke="rgba(255,255,255,0.08)" />
          <text x={left - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill={AXIS}>{t}</text>
        </g>
      ))}
      {rows.map((r, i) => {
        const v = Number(r[valueKey]) || 0;
        const x = left + i * slot + slot * 0.2;
        return (
          <g key={r[labelKey]}>
            <rect x={x} y={y(v)} width={slot * 0.6} height={y(0) - y(v)} rx="3" fill={color}><title>{`${tickLabel(r[labelKey])}: ${v}`}</title></rect>
            {i % every === 0 && <text x={x + slot * 0.3} y={H - 6} textAnchor="middle" fontSize="11" fill={AXIS}>{tickLabel(r[labelKey])}</text>}
          </g>
        );
      })}
    </svg>
  );
}

// An area (first key) and a line (second key) over the days of the series.
export function AreaLineChart({ rows, areaKey, lineKey, label, areaColor = "#C4B5FD", lineColor = "#9B74FA", tickLabel = (d) => String(d).slice(5) }) {
  const W = 600, H = 240, left = 32, bottom = 22;
  const { end, ticks } = niceScale(Math.max(...rows.flatMap((r) => [Number(r[areaKey]) || 0, Number(r[lineKey]) || 0]), 0));
  const area = linePoints(rows, areaKey, end);
  const line = linePoints(rows, lineKey, end);
  const base = area.y(0);
  const step = Math.max(1, Math.ceil(rows.length / 6));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="w-full h-[260px]">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} x2={W - 8} y1={area.y(t)} y2={area.y(t)} stroke="rgba(255,255,255,0.08)" />
          <text x={left - 6} y={area.y(t) + 4} textAnchor="end" fontSize="11" fill={AXIS}>{t}</text>
        </g>
      ))}
      {rows.length > 0 && <polygon points={`${area.x(0)},${base} ${area.points.join(" ")} ${area.x(rows.length - 1)},${base}`} fill={areaColor} fillOpacity="0.15" />}
      <polyline points={area.points.join(" ")} fill="none" stroke={areaColor} strokeWidth="2" />
      <polyline points={line.points.join(" ")} fill="none" stroke={lineColor} strokeWidth="2" />
      {rows.map((r, i) => (
        <g key={r.date || i}>
          <circle cx={area.x(i)} cy={area.y(r[areaKey])} r="3" fill={areaColor}><title>{`${tickLabel(r.date)} : ${r[areaKey] || 0} / ${r[lineKey] || 0}`}</title></circle>
          {i % step === 0 && <text x={area.x(i)} y={H - 6 + (bottom - 22)} textAnchor="middle" fontSize="11" fill={AXIS}>{tickLabel(r.date)}</text>}
        </g>
      ))}
    </svg>
  );
}
