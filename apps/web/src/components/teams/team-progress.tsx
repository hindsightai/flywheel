"use client";

import { useEffect, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { betterOf, PUBLISHED_COUNT_KEYS, type BusinessFunction, type MeasureBetter, type OverviewMeasure, type ProgressMeasure } from "@hindsight-os/shared";
import { SectionLabel, Skeleton, cn } from "@hindsight-os/ui";
import { progressQuery } from "@/lib/api/business-functions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useSolutionsByKey } from "@/lib/api/solutions";
import { formatDate, formatDay, formatMeasureValue, formatMonthDay } from "@/lib/format";
import { isBetter } from "@/lib/measure-better";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { planHref } from "@/components/nav-items";

/*
 * The chart geometry. One viewBox unit is one pixel: the chart reads its own width, so its labels stay 11px on a
 * phone and on a wide screen. The mock (`steady-state.html`, "Is this team getting better?") draws 720 by 212: the
 * day labels sit below the plot. 720 is the width before the chart reads its own.
 */
const W = 720;
const H = 212;
const LEFT = 50;
/** The space right of the plot, so the last day label fits. */
const RIGHT_GAP = 20;
const TOP = 30;
const BOTTOM = 180;
/** About six day labels on the axis, or three on a narrow chart. */
const AXIS_LABELS = 6;
const NARROW_AXIS_LABELS = 3;
/** Below this width the axis carries three day labels. */
const NARROW = 480;

/** A short day for the axis: "17 Oct". */
const shortDay = (day: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  }).format(new Date(`${day}T00:00:00Z`));

/** The top of the y axis: a round number at or above the largest value, in three equal steps. */
export function niceTop(max: number): number {
  if (max <= 0) return 1;
  const rough = max / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 2.5, 5, 10]
      .map((m) => m * power)
      .find((candidate) => candidate >= rough) ?? 10 * power;
  return step * 3;
}

/**
 * The y axis: its lowest value, its highest value, and a tick at each round step between them.
 *
 * The axis starts at zero, or below zero when a value is negative.
 */
export function axisOf(values: readonly number[]): {
  low: number;
  high: number;
  ticks: number[];
} {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  if (min >= 0) {
    const high = niceTop(max);
    return {
      low: 0,
      high,
      ticks: [0, 1, 2, 3].map((step) => (high * step) / 3),
    };
  }
  const step = niceTop(max - min) / 3;
  const low = Math.floor(min / step) * step;
  const count = Math.max(1, Math.ceil((max - low) / step));
  const ticks = Array.from(
    { length: count + 1 },
    (_, index) => low + index * step,
  );
  return { low, high: ticks.at(-1)!, ticks };
}

/** One measure of one function, with what the panel says about it. */
export interface MeasureItem {
  fn: BusinessFunction;
  measure: ProgressMeasure;
  /** The newest value, with its day in words. Null while nothing read the measure. */
  latest: { value: number; readOn: string; firstOn: string } | null;
  /** The value before `latest`. Null when there is one reading or none. */
  previous: number | null;
  /** True when the value is the published count of the function, and no reading is behind it. */
  counted: boolean;
  better: MeasureBetter;
}

/**
 * Every measure of the team, one item each, in the order of the functions and then of the server.
 *
 * The values come from the progress of each function: the newest day with a value and the day before it. The
 * main measure takes the overview's two readings, so this panel and the organization overview name the same
 * number. A published count with no reading shows the count of published work, as the function page does.
 */
export function measureItems(
  functions: readonly BusinessFunction[],
  progress: readonly ({ measures: ProgressMeasure[] } | undefined)[],
  main: OverviewMeasure | null,
  published: ReadonlyMap<string, number>,
  betterOfMeasure: (fn: BusinessFunction, key: string) => MeasureBetter,
): MeasureItem[] {
  return functions.flatMap((fn, index) =>
    (progress[index]?.measures ?? []).map((measure): MeasureItem => {
      const valued = measure.points.filter((point) => point.value !== null);
      const last = valued.at(-1);
      const before = valued.at(-2);
      const better = betterOfMeasure(fn, measure.key);
      if (main && main.id === measure.measureId && main.latest) {
        return {
          fn,
          measure,
          latest: { value: main.latest.value, readOn: formatDay(main.latest.readAt), firstOn: formatMonthDay(main.latest.readAt) },
          previous: main.previous?.value ?? null,
          counted: false,
          better,
        };
      }
      if (last) {
        return { fn, measure, latest: { value: last.value!, readOn: formatDate(last.day), firstOn: shortDay(last.day) }, previous: before?.value ?? null, counted: false, better };
      }
      const count = published.get(fn.id);
      if (count !== undefined && count > 0 && PUBLISHED_COUNT_KEYS.includes(measure.key)) {
        return { fn, measure, latest: { value: count, readOn: "", firstOn: "" }, previous: null, counted: true, better };
      }
      return { fn, measure, latest: null, previous: null, counted: false, better };
    }),
  );
}

/** The verdict of an item: true when better, false when worse, null when there is nothing to compare. */
const verdictOf = (item: MeasureItem): boolean | null =>
  item.latest && item.previous !== null && !item.counted ? isBetter(item.better, item.latest.value, item.previous) : null;

/**
 * UX spec section 5.9 block 3: "Is this team getting better?"
 *
 * One panel. The main measure leads in large figures: the latest value, the change from the value before, and
 * Better or Worse. The chart of that measure is under it. The other measures of the team sit in one row under the
 * chart, each with its value and its verdict. A press on one puts it in the large figures and on the chart.
 *
 * `main` is the team's main measure, which the organization overview shows. The panel opens on it.
 * `published` is the count of published work of each function, by function id.
 */
export function TeamProgress({
  functions,
  main = null,
  published = new Map(),
}: {
  functions: readonly BusinessFunction[];
  main?: OverviewMeasure | null;
  published?: ReadonlyMap<string, number>;
}) {
  const company = useCompany();
  const t = useTranslations("progress");
  const errorMessage = useApiErrorMessage();
  const [picked, setPicked] = useState<string | null>(null);
  const progress = useQueries({
    queries: functions.map((fn) => progressQuery(company.id, fn.id)),
  });
  const keys = [...new Set(functions.map((fn) => fn.solutionKey).filter((key) => key !== ""))];
  const solutions = useSolutionsByKey(keys);
  const solutionOf = new Map(keys.map((key, index) => [key, solutions[index]?.data]));
  const several = functions.length > 1;

  let body: React.ReactNode;
  if (progress.some((query) => query.isPending && query.fetchStatus !== "idle")) {
    body = <Skeleton aria-busy="true" className="h-56 w-full rounded-md" />;
  } else {
    const items = measureItems(
      functions,
      progress.map((query) => query.data),
      main,
      published,
      (fn, key) => betterOf(solutionOf.get(fn.solutionKey), key),
    );
    const failed = progress.find((query) => query.error)?.error ?? null;
    if (items.length === 0) {
      body = failed ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {errorMessage(failed)}
        </p>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t("noMeasure")}</p>
      );
    } else {
      const read = (item: MeasureItem) => item.latest !== null;
      const shown =
        items.find((item) => item.measure.measureId === picked) ??
        items.find((item) => item.measure.measureId === main?.id) ??
        items.find(read) ??
        items[0]!;
      const others = items.filter((item) => item !== shown);
      body = (
        <>
          <MeasureFigure item={shown} several={several} />
          <MeasureView key={shown.measure.measureId} item={shown} />
          {others.length > 0 ? (
            <div className="border-t border-border pt-3">
              <div role="group" aria-label={t("otherMeasures")} className="-mx-3 flex flex-wrap gap-x-2 gap-y-1">
                {others.map((item) => (
                  <MeasureButton key={item.measure.measureId} item={item} several={several} onPress={() => setPicked(item.measure.measureId)} />
                ))}
              </div>
            </div>
          ) : null}
        </>
      );
    }
  }

  return (
    <section id="progress" aria-labelledby="team-progress-title" className="flex scroll-mt-4 flex-col gap-3" data-testid="team-progress">
      <SectionLabel id="team-progress-title">{t("title")}</SectionLabel>
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5">{body}</div>
    </section>
  );
}

/** The name of an item. With two functions or more, the name of the function follows it. */
function useItemName(item: MeasureItem, several: boolean): string {
  const t = useTranslations("progress");
  return several ? t("nameOf", { name: item.measure.name, fn: item.fn.name }) : item.measure.name;
}

/** The change from the value before, in words: "Up 16 from 594". */
function changeText(t: ReturnType<typeof useTranslations<"progress">>, item: MeasureItem): string | null {
  const { latest, previous, counted, measure } = item;
  if (latest === null) return null;
  if (counted) return t("counted");
  if (previous === null) return t("first", { date: latest.firstOn });
  if (latest.value === previous) return t("same");
  return t(latest.value > previous ? "up" : "down", {
    change: formatMeasureValue(Math.abs(latest.value - previous), measure.unit),
    previous: formatMeasureValue(previous, measure.unit),
  });
}

/** Better in the success colour, Worse in the danger colour. The word carries the meaning, so the colour only repeats it. */
function Verdict({ verdict, className }: { verdict: boolean | null; className?: string }) {
  const t = useTranslations("progress");
  if (verdict === null) return null;
  return <span className={cn("font-medium", verdict ? "text-success-text" : "text-danger-text", className)}>{verdict ? t("better") : t("worse")}</span>;
}

/**
 * The measure on the chart, in large figures.
 *
 * A measure has no target yet, so a quiet line says so and links to the plan of its function, where the target goes.
 */
function MeasureFigure({ item, several }: { item: MeasureItem; several: boolean }) {
  const t = useTranslations("progress");
  const company = useCompany();
  const name = useItemName(item, several);
  const change = changeText(t, item);
  return (
    <div data-testid="measure-figure" data-measure={item.measure.key} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="text-[13px] font-medium text-muted-foreground">{name}</h3>
        {item.better === "lower" ? (
          <span data-testid="lower-is-better" className="text-[12px] text-muted-foreground">
            {t("lowerIsBetter")}
          </span>
        ) : null}
      </div>
      {item.latest === null ? (
        <p className="text-[15px] font-medium text-muted-foreground">{t("noReading")}</p>
      ) : (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span title={item.latest.readOn ? t("readOn", { date: item.latest.readOn }) : undefined} className="text-[28px] font-semibold leading-none tracking-tight tabular-nums text-foreground">
            {formatMeasureValue(item.latest.value, item.measure.unit)}
          </span>
          {change ? <span className="text-[13px] text-muted-foreground">{change}</span> : null}
          <Verdict verdict={verdictOf(item)} className="text-[13px]" />
        </div>
      )}
      <p data-testid="no-target" className="text-[12px] text-muted-foreground">
        {t("noTarget")}
        <span aria-hidden> · </span>
        <Link href={planHref(company.slug, item.fn.slug)} className="text-info-text hover:underline">
          {t("setTarget")}
        </Link>
      </p>
    </div>
  );
}

/** One other measure: its name, its value and its verdict. A press puts it on the chart. */
function MeasureButton({ item, several, onPress }: { item: MeasureItem; several: boolean; onPress: () => void }) {
  const t = useTranslations("progress");
  const name = useItemName(item, several);
  return (
    <button
      type="button"
      onClick={onPress}
      data-testid="measure-button"
      className="flex min-w-0 flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="max-w-full truncate text-[12px] text-muted-foreground">{name}</span>
      <span className="flex flex-wrap items-baseline gap-x-2">
        {item.latest === null ? (
          <span className="text-[13px] text-muted-foreground">{t("noReading")}</span>
        ) : (
          <span className="text-[15px] font-semibold tabular-nums text-foreground">{formatMeasureValue(item.latest.value, item.measure.unit)}</span>
        )}
        <Verdict verdict={verdictOf(item)} className="text-[12px]" />
        {item.better === "lower" ? <span className="text-[12px] text-muted-foreground">{t("lowerIsBetter")}</span> : null}
      </span>
    </button>
  );
}

/** The chart of the measure on screen, when it has two values or more. One value is already in the large figures. */
function MeasureView({ item }: { item: MeasureItem }) {
  const { measure } = item;
  // The axis starts at the first reading. The days before it held nothing to draw.
  const firstIndex = measure.points.findIndex((point) => point.value !== null);
  const points = firstIndex < 0 ? [] : measure.points.slice(firstIndex);
  if (points.filter((point) => point.value !== null).length < 2) return null;
  return <MeasureChart measure={measure} points={points} />;
}

/** The chart of one measure, from its first reading to the end of the window. */
function MeasureChart({
  measure,
  points,
}: {
  measure: ProgressMeasure;
  points: ProgressMeasure["points"];
}) {
  const t = useTranslations("progress");
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(W);
  useEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const measured = Math.round(entry?.contentRect.width ?? 0);
      if (measured > 0) setWidth(measured);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const right = width - RIGHT_GAP;

  const n = points.length;
  const xOf = (index: number) =>
    n <= 1 ? (LEFT + right) / 2 : LEFT + (index * (right - LEFT)) / (n - 1);
  const valued = points
    .map((point, index) => ({ point, index }))
    .filter((entry) => entry.point.value !== null);
  const { low, high, ticks } = axisOf(valued.map(({ point }) => point.value!));
  const yOf = (value: number) =>
    BOTTOM - ((value - low) / (high - low)) * (BOTTOM - TOP);
  const line = valued
    .map(
      ({ point, index }) =>
        `${xOf(index).toFixed(1)},${yOf(point.value!).toFixed(1)}`,
    )
    .join(" ");
  // The area fills down to zero, which is the bottom of the plot unless a value is negative.
  const base = yOf(0).toFixed(1);
  const area =
    valued.length > 1
      ? `M${xOf(valued[0]!.index).toFixed(1)},${base} L${line.split(" ").join(" L")} L${xOf(valued.at(-1)!.index).toFixed(1)},${base} Z`
      : null;
  const labelEvery = Math.max(1, Math.ceil((n - 1) / ((width < NARROW ? NARROW_AXIS_LABELS : AXIS_LABELS) - 1)));
  // Every few days, and the last day. A last label too close to the one before it takes that one's place.
  const regular = points
    .map((_, index) => index)
    .filter((index) => index % labelEvery === 0);
  const axisIndexes =
    n === 0 || regular.at(-1) === n - 1
      ? regular
      : n - 1 - regular.at(-1)! >= labelEvery / 2
        ? [...regular, n - 1]
        : [...regular.slice(0, -1), n - 1];
  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const bounds = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!bounds || bounds.width === 0 || n === 0) return;
    const x = ((event.clientX - bounds.left) / bounds.width) * width;
    setHover(
      n <= 1
        ? 0
        : Math.min(
            n - 1,
            Math.max(0, Math.round(((x - LEFT) / (right - LEFT)) * (n - 1))),
          ),
    );
  };
  const hovered = hover === null ? null : points[hover];

  return (
    <div className="flex flex-col gap-2">
      <div ref={box} className="relative">
        <svg
          viewBox={`0 0 ${width} ${H}`}
          role="group"
          aria-label={t("chartLabel", {
            name: measure.name,
            from: formatDate(points[0]!.day),
            to: formatDate(points.at(-1)!.day),
          })}
          data-testid="progress-chart"
          data-measure={measure.key}
          className="w-full"
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={LEFT}
                x2={right}
                y1={yOf(tick)}
                y2={yOf(tick)}
                className="stroke-border"
                strokeWidth={1}
              />
              <text
                x={LEFT - 8}
                y={yOf(tick) + 4}
                textAnchor="end"
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {formatMeasureValue(tick, measure.unit)}
              </text>
            </g>
          ))}
          {axisIndexes.map((index) => (
            <text
              key={index}
              x={xOf(index)}
              y={202}
              textAnchor={
                index === n - 1 && n > 1
                  ? "end"
                  : index === 0
                    ? "start"
                    : "middle"
              }
              className="fill-muted-foreground text-[11px]"
            >
              {shortDay(points[index]!.day)}
            </text>
          ))}
          {area ? <path d={area} className="fill-primary/10" /> : null}
          {valued.length > 1 ? (
            <polyline
              points={line}
              fill="none"
              className="stroke-primary"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : null}
          {valued.map(({ point, index }) => (
            <circle
              key={point.day}
              cx={xOf(index)}
              cy={yOf(point.value!)}
              r={4}
              className="fill-primary stroke-card"
              strokeWidth={2}
            />
          ))}
          {hovered && hover !== null ? (
            <line
              x1={xOf(hover)}
              x2={xOf(hover)}
              y1={TOP - 6}
              y2={BOTTOM}
              className="stroke-muted-foreground"
              strokeWidth={1}
            />
          ) : null}
          <rect
            x={LEFT}
            y={TOP - 6}
            width={right - LEFT}
            height={BOTTOM - TOP + 6}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {hovered && hover !== null ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-6 z-10 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-[11.5px] shadow-sm"
            style={{ left: `${(xOf(hover) / width) * 100}%` }}
          >
            <div className="text-muted-foreground">
              {formatDate(hovered.day)}
            </div>
            <div className="font-semibold tabular-nums text-foreground">
              {hovered.value === null
                ? t("noValue")
                : formatMeasureValue(hovered.value, measure.unit)}
            </div>
            <div className="text-muted-foreground">
              {t("readings", { count: hovered.readings })}
            </div>
          </div>
        ) : null}
      </div>

      <details className="text-[12px]">
        <summary className="cursor-pointer text-primary">
          {t("showNumbers")}
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">{t("day")}</th>
                <th className="py-1 font-medium">{t("value")}</th>
                <th className="py-1 font-medium">{t("readingsColumn")}</th>
              </tr>
            </thead>
            <tbody>
              {points
                .filter((point) => point.readings > 0)
                .map((point) => (
                  <tr key={point.day} className="border-t border-border">
                    <td className="py-1">{formatDate(point.day)}</td>
                    <td className="py-1 tabular-nums">
                      {point.value === null
                        ? t("noValue")
                        : formatMeasureValue(point.value, measure.unit)}
                    </td>
                    <td className="py-1 tabular-nums">{point.readings}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
