"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { betterOf, PUBLISHED_COUNT_KEYS, type BusinessFunction, type MeasureBetter, type OverviewMeasure, type ProgressMeasure } from "@hindsight-os/shared";
import { SectionLabel, Skeleton, Tabs, TabsList, TabsTrigger, cn } from "@hindsight-os/ui";
import { progressQuery } from "@/lib/api/business-functions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useSolutionsByKey } from "@/lib/api/solutions";
import { formatCalendarDay, formatCalendarMonthDay, formatDate, formatDay, formatMeasureChange, formatMeasureValue } from "@/lib/format";
import { isBetter } from "@/lib/measure-better";
import { useCompany } from "@/components/company-context";

/*
 * The chart geometry. One viewBox unit is one pixel: the chart reads its own width, so its labels stay 11px on a
 * phone and on a wide screen. The plot is 150px tall. The chart supports the figure above it, so it stays short.
 */
const W = 720;
const LEFT = 44;
/** The space right of the plot, so the last dot and the last day label fit. */
const RIGHT_GAP = 8;
const TOP = 8;
const BOTTOM = 158;
/** The height of the whole chart: the plot and the day labels under it. */
export const CHART_HEIGHT = 182;
/** About five day labels on the axis, or two on a narrow chart. */
const AXIS_LABELS = 5;
const NARROW_AXIS_LABELS = 2;
/** Below this width the axis carries two day labels, and only the first and the last reading get a dot. */
const NARROW = 480;
/** A reading older than this many days before the end of the window gets a line that says so. */
const STALE_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A round step at or above `rough`: 1, 2, 2.5 or 5 times a power of ten. */
function niceStep(rough: number): number {
  if (rough <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((candidate) => candidate >= rough) ?? 10 * power;
}

/**
 * The y axis: its lowest value, its highest value, and a tick at each round step between them.
 *
 * The axis fits the values with a margin, so a change of a few percent shows as a slope. A line chart need not start
 * at zero; the tick labels give the scale. The axis never goes below zero for values that are all zero or more.
 */
export function axisOf(values: readonly number[]): {
  low: number;
  high: number;
  ticks: number[];
} {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || Math.abs(max) * 0.2 || 1;
  const pad = span * 0.15;
  const step = niceStep((span + 2 * pad) / 4);
  let low = Math.floor((min - pad) / step) * step;
  if (min >= 0 && low < 0) low = 0;
  const high = Math.ceil((max + pad) / step) * step;
  const count = Math.max(1, Math.round((high - low) / step));
  // Round each tick to the step's precision, so 0.1 + 0.2 never prints as 0.30000000000000004.
  const ticks = Array.from({ length: count + 1 }, (_, index) => Number((low + index * step).toPrecision(12)));
  return { low, high, ticks };
}

/** A tick of the y axis. A count with a step below one shows every tick with the same decimals: 6.5, 7.0, 7.5. */
function tickLabel(tick: number, ticks: readonly number[], unit: ProgressMeasure["unit"]): string {
  if (unit !== "count" || ticks.every(Number.isInteger)) return formatMeasureValue(tick, unit);
  const digits = Math.max(...ticks.map((value) => (String(value).split(".")[1] ?? "").length));
  return tick.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** One measure of one function, with what the panel says about it. */
export interface MeasureItem {
  fn: BusinessFunction;
  measure: ProgressMeasure;
  /** The newest value, its day in words, and its calendar day. Null while nothing read the measure. */
  latest: { value: number; readOn: string; day: string } | null;
  /** The first reading of the period on the chart. Null when the latest reading is the only one. */
  first: { value: number; day: string } | null;
  /** The value before `latest`. Null when there is one reading or none. */
  previous: number | null;
  better: MeasureBetter;
  /** The active goal on this measure, drawn as a line across the chart. Set only where the caller asks for it. */
  goal?: { target: number; endOn: string } | null;
}

/**
 * Every measure of the team, one item each, in the order of the functions and then of the server.
 *
 * The values come from the progress of each function. The main measure takes the overview's latest reading, so
 * this panel and the organization overview name the same number. A count of published work that nothing reads is
 * left out: the work block under this panel shows the published work itself.
 */
export function measureItems(
  functions: readonly BusinessFunction[],
  progress: readonly ({ measures: ProgressMeasure[] } | undefined)[],
  main: OverviewMeasure | null,
  betterOfMeasure: (fn: BusinessFunction, key: string) => MeasureBetter,
): MeasureItem[] {
  const items = functions.flatMap((fn, index) =>
    (progress[index]?.measures ?? []).map((measure): MeasureItem => {
      const valued = measure.points.filter((point) => point.value !== null);
      const last = valued.at(-1);
      const before = valued.at(-2);
      const start = valued.length >= 2 ? { value: valued[0]!.value!, day: valued[0]!.day } : null;
      const better = betterOfMeasure(fn, measure.key);
      if (main && main.id === measure.measureId && main.latest) {
        return {
          fn,
          measure,
          latest: { value: main.latest.value, readOn: formatDay(main.latest.readAt), day: last?.day ?? main.latest.readAt.slice(0, 10) },
          first: start,
          previous: main.previous?.value ?? null,
          better,
        };
      }
      if (last) {
        return { fn, measure, latest: { value: last.value!, readOn: formatDate(last.day), day: last.day }, first: start, previous: before?.value ?? null, better };
      }
      return { fn, measure, latest: null, first: null, previous: null, better };
    }),
  );
  const unreadCount = (item: MeasureItem) => item.latest === null && PUBLISHED_COUNT_KEYS.includes(item.measure.key);
  const kept = items.filter((item) => !unreadCount(item));
  const listed = kept.length > 0 ? kept : items;
  // The main measure leads the tabs. The others keep their order, so a tab never moves when the person presses one.
  const lead = listed.findIndex((item) => item.measure.measureId === main?.id);
  return lead <= 0 ? listed : [listed[lead]!, ...listed.slice(0, lead), ...listed.slice(lead + 1)];
}

/** The verdict over the period on the chart: true when better, false when worse, null when there is nothing to compare. */
export const verdictOf = (item: MeasureItem): boolean | null => (item.latest && item.first ? isBetter(item.better, item.latest.value, item.first.value) : null);

/**
 * UX spec section 5.9 block 2: "Is this team getting better?"
 *
 * One panel. A tab per measure runs across its top, in a fixed order. Each tab says the measure's latest value,
 * Better or Worse, and the change since the first reading of the period. The panel under the tabs draws the chart
 * of the pressed measure. The panel opens on the main measure, which the organization overview shows.
 */
export function TeamProgress({ functions, main = null, goalLines = false }: { functions: readonly BusinessFunction[]; main?: OverviewMeasure | null; goalLines?: boolean }) {
  const company = useCompany();
  const t = useTranslations("progress");
  const errorMessage = useApiErrorMessage();
  const [picked, setPicked] = useState<string | null>(null);
  // With two functions or more, a selector shows one function's measures at a time. The function of the main
  // measure is shown first.
  const [pickedFn, setPickedFn] = useState<string | null>(null);
  const shownFn = functions.find((fn) => fn.id === pickedFn) ?? functions.find((fn) => fn.id === main?.businessFunctionId) ?? functions[0] ?? null;
  const progress = useQueries({
    queries: functions.map((fn) => progressQuery(company.id, fn.id)),
  });
  const keys = [...new Set(functions.map((fn) => fn.solutionKey).filter((key) => key !== ""))];
  const solutions = useSolutionsByKey(keys);
  const solutionOf = new Map(keys.map((key, index) => [key, solutions[index]?.data]));
  const several = functions.length > 1;
  const shownIndex = shownFn ? functions.indexOf(shownFn) : -1;

  let body: React.ReactNode;
  if (progress.some((query) => query.isPending && query.fetchStatus !== "idle")) {
    body = <Skeleton aria-busy="true" className="h-72 w-full rounded-lg" />;
  } else {
    const items = measureItems(
      shownIndex >= 0 ? [functions[shownIndex]!] : functions,
      shownIndex >= 0 ? [progress[shownIndex]?.data] : progress.map((query) => query.data),
      main,
      (fn, key) => betterOf(solutionOf.get(fn.solutionKey), key),
    );
    // The active goal of each measure, as a line across its chart, in place of the goal's own tile.
    if (goalLines) {
      for (const item of items) {
        const goal = progress[functions.indexOf(item.fn)]?.data?.goals.find((row) => row.status === "active" && row.measureKey === item.measure.key);
        item.goal = goal ? { target: goal.target, endOn: goal.endOn } : null;
      }
    }
    const failed = progress.find((query) => query.error)?.error ?? null;
    if (items.length === 0) {
      body = (
        <div className="rounded-lg border border-border bg-card p-5">
          {failed ? (
            <p role="alert" className="text-[13px] text-danger-text">
              {errorMessage(failed)}
            </p>
          ) : (
            <p className="text-[13px] text-muted-foreground">{t("noMeasure")}</p>
          )}
        </div>
      );
    } else {
      const read = (item: MeasureItem) => item.latest !== null;
      const shown =
        items.find((item) => item.measure.measureId === picked) ??
        items.find((item) => item.measure.measureId === main?.id) ??
        items.find(read) ??
        items[0]!;
      body = <MeasurePanel items={items} shown={shown} several={false} onPick={setPicked} />;
    }
  }

  return (
    <section id="progress" aria-labelledby="team-progress-title" className="flex scroll-mt-4 flex-col gap-3" data-testid="team-progress">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel id="team-progress-title">{t("title")}</SectionLabel>
        {several && shownFn ? (
          <Tabs
            value={shownFn.id}
            onValueChange={(id) => {
              setPickedFn(id);
              setPicked(null);
            }}
          >
            <TabsList aria-label={t("functionPicker")}>
              {functions.map((fn) => (
                <TabsTrigger key={fn.id} value={fn.id}>
                  {fn.name}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : null}
      </div>
      {body}
    </section>
  );
}

/** The card: the tabs across the top and the panel of the pressed measure under them. */
function MeasurePanel({ items, shown, several, onPick }: { items: readonly MeasureItem[]; shown: MeasureItem; several: boolean; onPick: (id: string) => void }) {
  const t = useTranslations("progress");
  const id = useId();
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const at = items.indexOf(shown);
  // Left and right move between the tabs and press the one they reach. WAI-ARIA tabs pattern.
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const to = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : step === 0 ? -1 : (at + step + items.length) % items.length;
    if (to < 0) return;
    event.preventDefault();
    onPick(items[to]!.measure.measureId);
    tabs.current[to]?.focus();
  };
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div
        role="tablist"
        aria-label={t("measures")}
        onKeyDown={onKeyDown}
        className="grid auto-cols-[minmax(8.5rem,1fr)] grid-flow-col divide-x divide-border overflow-x-auto border-b border-border"
      >
        {items.map((item, index) => (
          <MeasureTab
            key={item.measure.measureId}
            ref={(element) => {
              tabs.current[index] = element;
            }}
            item={item}
            several={several}
            selected={item === shown}
            panelId={`${id}-panel`}
            onPress={() => onPick(item.measure.measureId)}
          />
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-label={t("panelLabel", { name: shown.measure.name })} className="flex flex-col gap-3 px-5 pb-4 pt-4">
        <MeasureDetail item={shown} />
        <MeasureView key={shown.measure.measureId} item={shown} />
      </div>
    </div>
  );
}

/** The name of an item. With two functions or more, the name of the function follows it. */
function useItemName(item: MeasureItem, several: boolean): string {
  const t = useTranslations("progress");
  return several ? t("nameOf", { name: item.measure.name, fn: item.fn.name }) : item.measure.name;
}

type ProgressT = ReturnType<typeof useTranslations<"progress">>;

/** The change since the first reading of the period, in words: "Down 217 since 12 Oct". */
export function periodText(t: ProgressT, item: MeasureItem): string | null {
  const { latest, first, measure } = item;
  if (latest === null) return null;
  if (first === null) return t("first", { date: formatCalendarMonthDay(latest.day) });
  const date = formatCalendarMonthDay(first.day);
  if (latest.value === first.value) return t("sameSince", { date });
  return t(latest.value > first.value ? "upSince" : "downSince", { change: formatMeasureChange(Math.abs(latest.value - first.value), measure.unit), date });
}

/** The change since the reading before, in words: "Up 16 since the last reading". Null with one reading. */
function lastText(t: ProgressT, item: MeasureItem): string | null {
  const { latest, previous, measure } = item;
  if (latest === null || previous === null) return null;
  if (latest.value === previous) return t("sameLast");
  return t(latest.value > previous ? "upLast" : "downLast", { change: formatMeasureChange(Math.abs(latest.value - previous), measure.unit) });
}

/** Better in the success colour, Worse in the danger colour. The word carries the meaning, so the colour only repeats it. */
function Verdict({ verdict, className }: { verdict: boolean | null; className?: string }) {
  const t = useTranslations("progress");
  if (verdict === null) return null;
  return <span className={cn("font-medium", verdict ? "text-success-text" : "text-danger-text", className)}>{verdict ? t("better") : t("worse")}</span>;
}

/**
 * One measure as a tab: its name, its latest value, Better or Worse over the period, and the change since the first
 * reading. The pressed tab is white and carries a bar in the primary colour. The others sit on the muted surface.
 */
function MeasureTab({
  ref,
  item,
  several,
  selected,
  panelId,
  onPress,
}: {
  ref: React.Ref<HTMLButtonElement>;
  item: MeasureItem;
  several: boolean;
  selected: boolean;
  panelId: string;
  onPress: () => void;
}) {
  const t = useTranslations("progress");
  const name = useItemName(item, several);
  const change = periodText(t, item);
  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      aria-selected={selected}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      onClick={onPress}
      data-testid="measure-button"
      data-measure={item.measure.key}
      className={cn(
        "relative flex min-w-0 flex-col items-start gap-1 px-4 py-3.5 text-left sm:px-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selected ? "bg-card" : "bg-muted/60 hover:bg-muted/30",
      )}
    >
      {selected ? <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-primary" /> : null}
      <span className={cn("max-w-full text-[12px] leading-4", selected ? "font-medium text-foreground" : "text-muted-foreground")}>{name}</span>
      {item.latest === null ? (
        <span className="text-[15px] font-medium leading-7 text-muted-foreground">{t("noReading")}</span>
      ) : (
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span title={t("readOn", { date: item.latest.readOn })} className="text-[24px] font-semibold leading-7 tracking-tight tabular-nums text-foreground">
            {formatMeasureValue(item.latest.value, item.measure.unit)}
          </span>
          <Verdict verdict={verdictOf(item)} className="text-[12px]" />
        </span>
      )}
      <span data-testid="measure-change" className="max-w-full text-[12px] leading-4 text-muted-foreground">
        {change ?? t("noReadingDetail")}
      </span>
    </button>
  );
}

/** What the line over the chart says of the target. It says only what the lead set. */
function targetLine(t: ReturnType<typeof useTranslations>, measure: ProgressMeasure, format: (value: number) => string): string {
  if (measure.target == null) return t("noTarget");
  const target = format(measure.target);
  if (measure.targetBy == null) return t("targetOnly", { target });
  const date = formatCalendarDay(measure.targetBy);
  if (measure.baseline == null || measure.baselineAt == null) return t("targetByOnly", { target, date });
  return t("targetBy", { target, date, baseline: format(measure.baseline), baselineDate: formatCalendarMonthDay(measure.baselineAt) });
}

/**
 * The quiet line over the chart: the change since the reading before, the direction of a lower-is-better measure,
 * and the target. The lead sets the target with `set_target`. The person reads it here, and the line links nowhere.
 */
function MeasureDetail({ item }: { item: MeasureItem }) {
  const t = useTranslations("progress");
  const last = lastText(t, item);
  const { measure } = item;
  return (
    <div data-testid="measure-figure" data-measure={item.measure.key} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-[12px] text-muted-foreground">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {last ? <span data-testid="since-last">{last}</span> : null}
        {item.better === "lower" ? (
          <span data-testid="lower-is-better" className="text-foreground">
            {t("lowerIsBetterChart")}
          </span>
        ) : null}
      </p>
      <p data-testid="target-line">
        {item.goal && measure.target == null
          ? t("goalLine", { target: formatMeasureValue(item.goal.target, measure.unit), date: formatCalendarDay(item.goal.endOn) })
          : targetLine(t, measure, (value) => formatMeasureValue(value, measure.unit))}
      </p>
    </div>
  );
}

/**
 * The chart of the measure on screen, when it has two readings or more. With fewer, one quiet line takes the same
 * height, so the card does not jump when the person presses another tab.
 */
function MeasureView({ item }: { item: MeasureItem }) {
  const t = useTranslations("progress");
  const { measure } = item;
  // The plot runs from the first reading to the last. The days outside them held nothing to draw.
  const firstIndex = measure.points.findIndex((point) => point.value !== null);
  const lastIndex = measure.points.findLastIndex((point) => point.value !== null);
  const points = firstIndex < 0 ? [] : measure.points.slice(firstIndex, lastIndex + 1);
  const count = points.filter((point) => point.value !== null).length;
  if (count < 2) {
    return (
      <div data-testid="no-chart" className="flex items-center justify-center rounded-md bg-muted/40 text-[12px] text-muted-foreground" style={{ height: CHART_HEIGHT + 28 }}>
        {count === 0 ? t("noChart") : t("oneReading")}
      </div>
    );
  }
  const end = measure.points.at(-1)!.day;
  const stale = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${points.at(-1)!.day}T00:00:00Z`)) / DAY_MS > STALE_DAYS;
  return <MeasureChart measure={measure} points={points} better={item.better} stale={stale} goal={item.goal ?? null} />;
}

/** The chart of one measure, from its first reading to its last. A lower-is-better measure turns its axis over. */
function MeasureChart({ measure, points, better, stale, goal }: { measure: ProgressMeasure; points: ProgressMeasure["points"]; better: MeasureBetter; stale: boolean; goal: { target: number; endOn: string } | null }) {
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
  const narrow = width < NARROW;

  const n = points.length;
  const xOf = (index: number) => (n <= 1 ? (LEFT + right) / 2 : LEFT + (index * (right - LEFT)) / (n - 1));
  const valued = points.map((point, index) => ({ point, index })).filter((entry) => entry.point.value !== null);
  // The axis reaches the goal, so its line is on the chart.
  const { low, high, ticks } = axisOf([...valued.map(({ point }) => point.value!), ...(goal ? [goal.target] : [])]);
  // Up is better. A lower-is-better measure puts its low values at the top.
  const share = (value: number) => (value - low) / (high - low);
  const yOf = (value: number) => (better === "lower" ? TOP + share(value) * (BOTTOM - TOP) : BOTTOM - share(value) * (BOTTOM - TOP));
  const line = valued.map(({ point, index }) => `${xOf(index).toFixed(1)},${yOf(point.value!).toFixed(1)}`).join(" ");
  const labelEvery = Math.max(1, Math.ceil((n - 1) / ((narrow ? NARROW_AXIS_LABELS : AXIS_LABELS) - 1)));
  // Every few days, and the last day. A last label too close to the one before it takes that one's place.
  const regular = points.map((_, index) => index).filter((index) => index % labelEvery === 0);
  const axisIndexes =
    regular.at(-1) === n - 1 ? regular : n - 1 - regular.at(-1)! >= labelEvery / 2 ? [...regular, n - 1] : [...regular.slice(0, -1), n - 1];
  // The pointer snaps to the nearest reading. A day with no reading has nothing to say.
  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const bounds = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!bounds || bounds.width === 0) return;
    const x = ((event.clientX - bounds.left) / bounds.width) * width;
    let nearest = valued[0]!.index;
    for (const { index } of valued) if (Math.abs(xOf(index) - x) < Math.abs(xOf(nearest) - x)) nearest = index;
    setHover(nearest);
  };
  const hovered = hover === null ? null : points[hover];
  const firstReading = valued[0]!.index;
  const lastReading = valued.at(-1)!.index;
  const dotted = valued.filter(({ index }) => !narrow || index === firstReading || index === lastReading);

  return (
    <div className="flex flex-col gap-2">
      <div ref={box} className="relative">
        <svg
          viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
          role="group"
          aria-label={t("chartLabel", {
            name: measure.name,
            from: formatDate(points[0]!.day),
            to: formatDate(points.at(-1)!.day),
          })}
          data-testid="progress-chart"
          data-measure={measure.key}
          data-axis={better === "lower" ? "inverted" : "upright"}
          className="w-full"
          style={{ height: CHART_HEIGHT }}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={LEFT} x2={right} y1={yOf(tick)} y2={yOf(tick)} className="stroke-border" strokeWidth={1} />
              <text x={LEFT - 8} y={yOf(tick) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {tickLabel(tick, ticks, measure.unit)}
              </text>
            </g>
          ))}
          {axisIndexes.map((index) => (
            <text key={index} x={xOf(index)} y={CHART_HEIGHT - 4} textAnchor={index === n - 1 ? "end" : index === 0 ? "start" : "middle"} className="fill-muted-foreground text-[11px]">
              {formatCalendarMonthDay(points[index]!.day)}
            </text>
          ))}
          {goal ? (
            <g data-testid="goal-line">
              <line x1={LEFT} x2={right} y1={yOf(goal.target)} y2={yOf(goal.target)} className="stroke-success" strokeWidth={1.5} strokeDasharray="6 4" />
              <text x={right} y={yOf(goal.target) - 6} textAnchor="end" className="fill-success-text text-[11px] font-medium">
                {t("goalLine", { target: formatMeasureValue(goal.target, measure.unit), date: formatCalendarDay(goal.endOn) })}
              </text>
            </g>
          ) : null}
          {hovered && hover !== null ? <line x1={xOf(hover)} x2={xOf(hover)} y1={TOP} y2={BOTTOM} className="stroke-muted-foreground/50" strokeWidth={1} /> : null}
          <polyline points={line} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {dotted.map(({ point, index }) => (
            <circle
              key={point.day}
              data-testid="chart-dot"
              cx={xOf(index)}
              cy={yOf(point.value!)}
              r={index === lastReading || index === hover ? 4 : 3}
              className="fill-primary stroke-card"
              strokeWidth={2}
            />
          ))}
          <rect x={LEFT} y={0} width={right - LEFT} height={BOTTOM} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
        </svg>
        {hovered && hover !== null ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-[11.5px] shadow-sm"
            style={{
              left: `${(xOf(hover) / width) * 100}%`,
              transform: hover === lastReading ? "translateX(calc(-100% - 8px))" : hover === firstReading ? "translateX(8px)" : "translateX(-50%)",
            }}
          >
            <div className="text-muted-foreground">{formatDate(hovered.day)}</div>
            <div className="font-semibold tabular-nums text-foreground">{formatMeasureValue(hovered.value!, measure.unit)}</div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[12px]">
        <details className="min-w-0">
          <summary className="cursor-pointer text-info-text">{t("showNumbers")}</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-6 font-medium">{t("day")}</th>
                  <th className="py-1 pr-6 font-medium">{t("value")}</th>
                  <th className="py-1 font-medium">{t("readingsColumn")}</th>
                </tr>
              </thead>
              <tbody>
                {points
                  .filter((point) => point.readings > 0)
                  .map((point) => (
                    <tr key={point.day} className="border-t border-border">
                      <td className="py-1 pr-6">{formatDate(point.day)}</td>
                      <td className="py-1 pr-6 tabular-nums">{point.value === null ? t("noValue") : formatMeasureValue(point.value, measure.unit)}</td>
                      <td className="py-1 tabular-nums">{point.readings}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
        {stale ? (
          <span data-testid="stale-reading" className="text-muted-foreground">
            {t("noReadingSince", { date: formatCalendarMonthDay(points.at(-1)!.day) })}
          </span>
        ) : null}
      </div>
    </div>
  );
}
