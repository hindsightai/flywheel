import * as React from "react";
import { cn } from "../lib/utils";

export interface SparkbarSeries {
  key: string;
  label: string;
  /** A colour utility class for the legend dot and a CSS colour for the bar: `text-status-done` / `var(--status-done)`. */
  className: string;
  color: string;
}

export interface SparkbarBucket {
  /** The x label for the first, middle and last bucket. */
  label: string;
  /** Null is a bucket with nothing to measure, such as a day with no finished run. It draws a gap. */
  values: Record<string, number | null>;
}

export interface SparkbarProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  subtitle?: string | undefined;
  series: SparkbarSeries[];
  buckets: SparkbarBucket[];
  /** For a ratio chart: bars are this tall at most and the single series is a percentage. */
  max?: number | undefined;
  /** What to say when every bucket is zero. */
  empty: string;
  /** What a bucket's tooltip says when its value is null. */
  gap?: string | undefined;
}

/**
 * P9 D4: a stacked bar chart over N buckets, drawn in SVG, no dependency. Each bucket is one bar; each series a
 * segment, bottom to top in the order given; the x axis names the first, the middle and the last bucket. The
 * numbers are in the `title` of each bar for anybody who wants them, and the whole chart is one accessible image.
 */
export function Sparkbar({ title, subtitle, series, buckets, max, empty, gap: gapText, className, ...props }: SparkbarProps) {
  const totals = buckets.map((b) => series.reduce((sum, s) => sum + (b.values[s.key] ?? 0), 0));
  // A ratio reads as a percentage. A count reads as itself.
  const say = (v: number) => (max === 1 ? `${Math.round(v * 100)}%` : String(v));
  const top = max ?? Math.max(1, ...totals);
  // A ratio chart is empty when nothing was measured. A 0% day was measured.
  const allZero = max !== undefined ? buckets.every((b) => series.every((s) => b.values[s.key] === null || b.values[s.key] === undefined)) : totals.every((t) => t === 0);
  const W = 100;
  const H = 40;
  const gap = 1.2;
  const bw = (W - gap * (buckets.length - 1)) / Math.max(1, buckets.length);
  /*
   * The x axis names the first, the middle and the last bucket. On a company one day old there is one bucket,
   * so the same date was printed three times across the foot of every chart. Name each bucket once.
   */
  const mid = Math.floor((buckets.length - 1) / 2);
  const ticks = [...new Set([0, mid, buckets.length - 1])].filter((i) => i >= 0);
  return (
    <div className={cn("flex flex-col gap-3 rounded-lg border border-border bg-card p-4", className)} {...props}>
      <div className="flex flex-col">
        <div className="text-[13px] font-medium text-foreground">{title}</div>
        {subtitle ? <div className="text-[11px] text-muted-foreground">{subtitle}</div> : null}
      </div>
      {allZero ? (
        <div className="flex h-[88px] items-center justify-center text-[12px] text-muted-foreground">{empty}</div>
      ) : (
        <svg role="img" aria-label={title} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[88px] w-full">
          {buckets.map((bucket, i) => {
            let y = H;
            const x = i * (bw + gap);
            return (
              <g key={i}>
                <title>{`${bucket.label}: ${series.map((s) => (bucket.values[s.key] === null ? (gapText ?? "") : `${s.label} ${say(bucket.values[s.key] ?? 0)}`)).join(", ")}`}</title>
                {series.map((s) => {
                  const raw = bucket.values[s.key];
                  // A null value is a gap: nothing drawn.
                  if (raw === null) return null;
                  const v = raw ?? 0;
                  // On a ratio chart a real zero draws a thin line, so 0% and "nothing to measure" look different.
                  const h = max !== undefined && v === 0 && raw !== undefined ? 0.8 : (v / top) * H;
                  y -= h;
                  return h > 0 ? <rect key={s.key} x={x} y={y} width={bw} height={h} fill={s.color} rx={0.6} /> : null;
                })}
              </g>
            );
          })}
        </svg>
      )}
      <div className={cn("flex items-center text-[10px] text-muted-foreground", ticks.length > 1 ? "justify-between" : "justify-center")}>
        {ticks.map((i) => (
          <span key={i}>{buckets[i]?.label}</span>
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-1.5 rounded-full bg-current", s.className)} />
            {s.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
