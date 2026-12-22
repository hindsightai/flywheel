"use client";

import { useTranslations } from "next-intl";
import type { DashboardWidget } from "@hindsightai/shared";
import { formatCalendarMonthDay as day, formatMeasureValue } from "@/lib/format";
import type { MeasureItem } from "./team-progress";

type Trend = Extract<DashboardWidget, { kind: "trend" }>;

export function TrendChart({
  item,
  widget,
  days: windowDays,
  onDays,
}: {
  item: MeasureItem;
  widget: Trend;
  days: number;
  onDays: (days: number) => void;
}) {
  const t = useTranslations("progress");
  const format = (value: number) => formatMeasureValue(value, item.measure.unit, item.measure.metric?.currency);
  const points = item.measure.points.slice(-windowDays);
  const observations = points.filter((p) => p.value !== null);
  const headline = item.measure.metric?.headline;
  const latest =
    headline && points.length && headline.day >= points[0]!.day && headline.day <= points.at(-1)!.day ? headline : observations.at(-1);
  const previous = latest && observations.findLast((point) => point.day < latest.day);
  const delta = latest?.value != null && previous?.value != null ? latest.value - previous.value : null;
  const target = item.goal?.target ?? item.measure.target;
  const peak = Math.max(1, target ?? 0, ...observations.map((p) => p.value!));
  const low = Math.min(0, target ?? 0, ...observations.map((point) => point.value!));
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  const max = Math.max(2, Math.ceil(peak / magnitude) * magnitude);
  return (
    <article className="min-w-0 p-5 sm:p-7">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-balance break-words text-lg font-semibold">{widget.title}</h3>
        <select
          aria-label={t("chartPeriod")}
          value={windowDays}
          onChange={(e) => onDays(Number(e.target.value))}
          className="rounded-md border border-border bg-card px-2 py-1.5 text-xs"
        >
          {widget.periodOptions.map((n) => (
            <option key={n} value={n}>
              {t("lastDays", { days: n })}
            </option>
          ))}
        </select>
      </div>
      <p className="mt-4 text-4xl font-semibold tracking-tight tabular-nums">{latest ? format(latest.value!) : "—"}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {latest ? day(latest.day) : t("noReading")}
        {previous && delta !== null && (
          <>
            {" "}
            ·{" "}
            {t(delta < 0 ? "downSince" : delta > 0 ? "upSince" : "sameSince", { change: format(Math.abs(delta)), date: day(previous.day) })}
          </>
        )}
      </p>
      {widget.chart === "line" ? (
        <SeriesPlot items={[item]} days={windowDays} chart="line" />
      ) : (
        observations.length > 0 && (
          <figure aria-label={widget.title} className="my-5">
            <div className="relative ml-12 h-40 border-b border-border">
              {[low, (max + low) / 2, max].map((v) => (
                <div
                  key={v}
                  style={{ bottom: `${(100 * (v - low)) / (max - low)}%` }}
                  className="absolute inset-x-0 border-t border-border"
                >
                  <span className="absolute right-full mr-2 -translate-y-1/2 text-[11px] text-muted-foreground">
                    {item.measure.unit === "count" ? v.toLocaleString() : format(v)}
                  </span>
                </div>
              ))}
              <div className="absolute inset-0 flex items-end">
                {points.map((p) => (
                  <div
                    key={p.day}
                    className="flex h-full flex-1 items-end justify-center"
                    title={`${day(p.day)} · ${p.value ?? t("noReading")}`}
                  >
                    {p.value !== null && (
                      <div
                        className={p.day === latest?.day ? "w-2/3 rounded-t-sm bg-primary" : "w-2/3 rounded-t-sm bg-primary/60"}
                        style={{
                          height: `${(100 * Math.abs(p.value)) / (max - low)}%`,
                          position: low < 0 ? "relative" : undefined,
                          bottom: low < 0 ? `${(100 * (Math.min(0, p.value) - low)) / (max - low)}%` : undefined,
                          minHeight: p.value !== 0 ? 1 : 0,
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>
              {target !== null && (
                <div
                  className="absolute inset-x-0 border-t border-dashed border-foreground/60"
                  style={{ bottom: `${(100 * (target - low)) / (max - low)}%` }}
                />
              )}
            </div>
            <figcaption className="ml-12 mt-1 flex justify-between text-[11px] text-muted-foreground">
              {[points[0], points[Math.floor(points.length / 2)], points.at(-1)].map((p, i) => (
                <span key={i}>{p && day(p.day)}</span>
              ))}
            </figcaption>
          </figure>
        )
      )}
      {target !== null && <p className="text-xs">{t("channelTarget", { value: format(target) })}</p>}
      {latest && latest.day !== points.at(-1)?.day && (
        <p className="text-xs text-muted-foreground">{t("noReadingSince", { date: day(latest.day) })}</p>
      )}
      {item.measure.metric?.reason && <p className="text-xs text-muted-foreground">{item.measure.metric.reason}</p>}
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <details>
          <summary className="cursor-pointer text-primary">{t("dailyReadings")}</summary>
          <table className="mt-2 tabular-nums">
            <tbody>
              {[...points].reverse().map((p) => (
                <tr key={p.day}>
                  <th className="pr-6 text-left font-normal">{day(p.day)}</th>
                  <td className="text-right">{p.value == null ? t("noReading") : format(p.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        {item.measure.metric?.timezone && <span>{item.measure.metric.timezone.replaceAll("_", " ")}</span>}
      </div>
    </article>
  );
}

export const seriesColors = [
  "var(--primary)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
  "var(--destructive)",
  "var(--muted-foreground)",
];

/** Plot aligned calendar days on one scale. A missing observation breaks a line. */
export function SeriesPlot({ items, days, chart }: { items: MeasureItem[]; days: number; chart: Trend["chart"] }) {
  const t = useTranslations("progress");
  const series = items.map((item) => new Map(item.measure.points.slice(-days).map((point) => [point.day, point.value])));
  const dates = [...new Set(series.flatMap((values) => [...values.keys()]))].sort();
  const targets = items.map((item) => item.goal?.target ?? item.measure.target);
  const values = series.flatMap((points) => [...points.values()].filter((v): v is number => v !== null));
  if (!values.length) return <p className="my-4 text-sm text-muted-foreground">{t("noReading")}</p>;
  const min = Math.min(0, ...values, ...targets.map((v) => v ?? 0));
  const max = Math.max(min + 1, ...values, ...targets.map((v) => v ?? 0));
  const y = (value: number) => 140 - (136 * (value - min)) / (max - min);
  const slot = 600 / Math.max(1, dates.length);
  const x = (index: number) => slot * (index + 0.5);
  return (
    <figure className="my-5" aria-label={items.map((item) => item.measure.name).join(", ")}>
      <svg
        role="img"
        aria-label={t("dailyReadings")}
        viewBox="0 0 600 144"
        className="h-40 w-full overflow-visible"
        preserveAspectRatio="none"
      >
        {series.map((points, index) => {
          let path = "";
          let connected = false;
          const color = seriesColors[index % seriesColors.length];
          return (
            <g key={index} stroke={color} fill={color}>
              {dates.map((date, i) => {
                const value = points.get(date);
                if (value == null) {
                  connected = false;
                  return null;
                }
                path += `${connected ? "L" : "M"} ${x(i)} ${y(value)} `;
                connected = true;
                return chart === "line" ? (
                  <circle key={date} cx={x(i)} cy={y(value)} r="2" />
                ) : (
                  <rect
                    key={date}
                    x={i * slot + (slot * (index + 0.1)) / series.length}
                    y={Math.min(y(value), y(0))}
                    width={(slot * 0.8) / series.length}
                    height={Math.abs(y(value) - y(0))}
                  />
                );
              })}
              {chart === "line" && <path d={path} fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
              {targets[index] != null && <line x1="0" x2="600" y1={y(targets[index])} y2={y(targets[index])} strokeDasharray="5 4" />}
            </g>
          );
        })}
      </svg>
      <figcaption className="flex justify-between text-xs text-muted-foreground">
        <span>{dates[0] && day(dates[0])}</span>
        <span>{dates.at(-1) && day(dates.at(-1)!)}</span>
      </figcaption>
    </figure>
  );
}
