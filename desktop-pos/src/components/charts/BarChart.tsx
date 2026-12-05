import { useMemo, useRef, useState } from "react";
import { money } from "@/lib/format";

export interface ChartSeries {
  name: string;
  /** CSS colour, e.g. "var(--ck-chart-1)" */
  color: string;
}

export interface ChartDatum {
  label: string;
  /** Longer label for the tooltip */
  detail?: string;
  values: number[];
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

function compact(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1)}k`;
  return String(Math.round(n));
}

/** Grouped vertical bars: one y-axis, rounded data ends, 2px gaps, hover tooltip per group. */
export function BarChart({ data, series, height = 220, format = (v) => money(v) }: {
  data: ChartDatum[];
  series: ChartSeries[];
  height?: number;
  format?: (v: number) => string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const width = 640;
  const pad = { top: 12, right: 8, bottom: 26, left: 44 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = useMemo(() => niceMax(Math.max(0, ...data.flatMap((d) => d.values))), [data]);
  const ticks = [0, 0.5, 1].map((t) => t * max);
  const band = innerW / Math.max(1, data.length);
  const groupW = Math.min(band * 0.72, 18 * series.length + 2 * (series.length - 1));
  const barW = (groupW - 2 * (series.length - 1)) / series.length;
  const y = (v: number) => pad.top + innerH - (Math.max(0, v) / max) * innerH;
  const labelEvery = Math.ceil(data.length / 10);

  const barPath = (x: number, top: number, w: number) => {
    const bottom = pad.top + innerH;
    const h = bottom - top;
    if (h <= 0) return "";
    const r = Math.min(4, w / 2, h);
    return `M${x},${bottom} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${bottom} Z`;
  };

  return (
    <div ref={wrap} className="relative">
      {series.length > 1 && (
        <div className="mb-2 flex gap-4 text-xs text-muted">
          {series.map((s) => (
            <span key={s.name} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: s.color }} /> {s.name}
            </span>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label={series.map((s) => s.name).join(" and ") + " chart"} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="var(--ck-line)" strokeWidth={1} strokeDasharray={t === 0 ? undefined : "3 4"} />
            <text x={pad.left - 8} y={y(t) + 4} textAnchor="end" fontSize={10} fill="var(--ck-subtle)">{compact(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const gx = pad.left + band * i + (band - groupW) / 2;
          return (
            <g key={d.label + i}>
              {hover === i && <rect x={pad.left + band * i} y={pad.top} width={band} height={innerH} fill="var(--ck-card-2)" />}
              {d.values.map((v, si) => (
                <path key={si} d={barPath(gx + si * (barW + 2), y(v), barW)} fill={series[si]?.color} />
              ))}
              {i % labelEvery === 0 && (
                <text x={pad.left + band * i + band / 2} y={height - 8} textAnchor="middle" fontSize={10} fill="var(--ck-subtle)">{d.label}</text>
              )}
              <rect x={pad.left + band * i} y={pad.top} width={band} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
      </svg>
      {hover !== null && data[hover] && (
        <div
          className="pointer-events-none absolute top-6 z-10 min-w-40 rounded-lg border border-line bg-card px-3 py-2 text-xs shadow-lg"
          style={{ left: `${Math.min(78, Math.max(2, ((pad.left + band * hover + band / 2) / width) * 100 - 10))}%` }}
        >
          <div className="mb-1 font-semibold text-ink">{data[hover]!.detail ?? data[hover]!.label}</div>
          {series.map((s, si) => (
            <div key={s.name} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted"><span className="size-2 rounded-sm" style={{ background: s.color }} />{s.name}</span>
              <span className="tabular font-medium text-ink">{format(data[hover]!.values[si] ?? 0)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
