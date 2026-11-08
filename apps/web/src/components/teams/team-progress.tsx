"use client";

import { Fragment, useEffect, useId, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { betterOf, PUBLISHED_COUNT_KEYS, type BusinessFunction, type MeasureBetter, type OverviewMeasure, type ProgressMeasure } from "@hindsight-os/shared";
import { SectionLabel, Skeleton, cn } from "@hindsight-os/ui";
import { progressQuery } from "@/lib/api/business-functions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useSolutionsByKey } from "@/lib/api/solutions";
import { formatDate, formatDay, formatMeasureValue } from "@/lib/format";
import { isBetter } from "@/lib/measure-better";
import { useCompany } from "@/components/company-context";
import { nounOf } from "@/components/teams/team-week";

/*
 * The chart geometry. One viewBox unit is one pixel: the chart reads its own width, so its labels stay 11px on a
 * phone and on a wide screen. The plot is 150px tall. The chart supports the rows above it, so it stays short.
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
/** A reading older than this many days before the end of the window gets a note that says so. */
const STALE_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A short name for a measure whose name stays too long after the generic rule in `shortName`. The value is a key
 * in the `progress` messages.
 */
const SHORT_NAMES: Record<string, "nameDaysToPublish" | "nameSearchPosition"> = {
  "days-from-a-change-to-a-published-card": "nameDaysToPublish",
  "average-position-in-search": "nameSearchPosition",
};

/** A short day for the axis and the change: "17 Oct". */
export const shortDay = (day: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  }).format(new Date(`${day}T00:00:00Z`));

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
  better: MeasureBetter;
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
      const start = valued.length >= 2 ? { value: valued[0]!.value!, day: valued[0]!.day } : null;
      const better = betterOfMeasure(fn, measure.key);
      if (main && main.id === measure.measureId && main.latest) {
        return {
          fn,
          measure,
          latest: { value: main.latest.value, readOn: formatDay(main.latest.readAt), day: last?.day ?? main.latest.readAt.slice(0, 10) },
          first: start,
          better,
        };
      }
      if (last) {
        return { fn, measure, latest: { value: last.value!, readOn: formatDate(last.day), day: last.day }, first: start, better };
      }
      return { fn, measure, latest: null, first: null, better };
    }),
  );
  const unreadCount = (item: MeasureItem) => item.latest === null && PUBLISHED_COUNT_KEYS.includes(item.measure.key);
  const kept = items.filter((item) => !unreadCount(item));
  const listed = kept.length > 0 ? kept : items;
  // The main measure leads. The others keep their order, so a row never moves when the person presses one.
  const lead = listed.findIndex((item) => item.measure.measureId === main?.id);
  return lead <= 0 ? listed : [listed[lead]!, ...listed.slice(0, lead), ...listed.slice(lead + 1)];
}

/** The measures of one function, in the order of `measureItems`. */
export interface FunctionGroup {
  fn: BusinessFunction;
  items: MeasureItem[];
}

/**
 * The items grouped by function, in the order each function first appears. `measureItems` puts the main measure
 * first, so the function of the main measure comes first and the main measure leads its group.
 */
export function groupItems(items: readonly MeasureItem[]): FunctionGroup[] {
  const groups = new Map<string, FunctionGroup>();
  for (const item of items) {
    const group = groups.get(item.fn.id) ?? { fn: item.fn, items: [] };
    group.items.push(item);
    groups.set(item.fn.id, group);
  }
  return [...groups.values()];
}

/**
 * The name of a measure under the header of its function. A leading repeat of the function name or of a type
 * label goes: "Battlecards approved with no change" under Battlecards gives "Approved with no change".
 */
export function shortName(name: string, fn: BusinessFunction): string {
  const heads = [fn.name, ...fn.deliverableTypes.flatMap((type) => [type.label, nounOf(type.label, 2)])]
    .map((head) => head.toLowerCase())
    .sort((a, b) => b.length - a.length);
  const lower = name.toLowerCase();
  const head = heads.find((candidate) => candidate !== "" && lower.startsWith(`${candidate} `));
  if (!head) return name;
  const rest = name.slice(head.length + 1);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** A count measure whose key starts with "days" counts days. Its value carries the unit: "3 days". */
const countsDays = (measure: ProgressMeasure) => measure.unit === "count" && /^days-/.test(measure.key);

/** The verdict over the period on the chart: true when better, false when worse, null when there is nothing to compare. */
export const verdictOf = (item: MeasureItem): boolean | null => (item.latest && item.first ? isBetter(item.better, item.latest.value, item.first.value) : null);

/** True when the measure has two readings or more, so it has a chart and a change. */
const trended = (item: MeasureItem) => item.latest !== null && item.first !== null;

/** True when the latest reading is more than two days older than the end of the window. */
export function isStale(item: MeasureItem): boolean {
  const end = item.measure.points.at(-1)?.day;
  if (!item.latest || !end) return false;
  return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${item.latest.day}T00:00:00Z`)) / DAY_MS > STALE_DAYS;
}

/** The first day of the period of a group: the earliest first reading of its measures with a trend. Null with none. */
function sinceOf(items: readonly MeasureItem[]): string | null {
  const days = items.flatMap((item) => (trended(item) ? [item.first!.day] : [])).sort();
  return days[0] ?? null;
}

type ProgressT = ReturnType<typeof useTranslations<"progress">>;

/** A value in words, with the unit of the measure: "610", "7.7", "0%", "3 days". */
export function valueText(t: ProgressT, measure: ProgressMeasure, value: number): string {
  return countsDays(measure) ? t("days", { count: value }) : formatMeasureValue(value, measure.unit);
}

/** The change since the first reading of the period, in words: "Down 217 since 12 Oct". Used over the chart. */
export function periodText(t: ProgressT, item: MeasureItem): string | null {
  const { latest, first, measure } = item;
  if (latest === null) return null;
  if (first === null) return t("first", { date: shortDay(latest.day) });
  const date = shortDay(first.day);
  if (latest.value === first.value) return t("sameSince", { date });
  return t(latest.value > first.value ? "upSince" : "downSince", { change: valueText(t, measure, Math.abs(latest.value - first.value)), date });
}

/** The change of a row, with its verdict: "Down 217, worse". The header of the column holds the date. */
export function rowChangeText(t: ProgressT, item: MeasureItem): string {
  const { latest, first, measure } = item;
  if (latest === null) return t("noReading");
  if (first === null) return t("first", { date: shortDay(latest.day) });
  if (latest.value === first.value) return t("rowSame");
  const verdict = verdictOf(item) ? "better" : "worse";
  return t(latest.value > first.value ? "rowUp" : "rowDown", { change: valueText(t, measure, Math.abs(latest.value - first.value)), verdict });
}

/**
 * The verdict of one function, one sentence per part. It counts the measures with a trend that got better and
 * worse since the first reading of the period. Then it names the measures with one reading and with none.
 */
export function verdictParts(t: ProgressT, items: readonly MeasureItem[]): string[] {
  const withTrend = items.filter(trended);
  const oneReading = items.filter((item) => item.latest !== null && item.first === null).length;
  const unread = items.filter((item) => item.latest === null).length;
  const parts: string[] = [];
  if (withTrend.length === 0) {
    const days = items.flatMap((item) => (item.latest ? [item.latest.day] : [])).sort();
    if (days.length > 0) parts.push(t("verdictFirstOnly", { count: days.length, date: shortDay(days.at(-1)!) }));
  } else {
    const count = withTrend.length;
    const date = shortDay(sinceOf(withTrend)!);
    const verdicts = withTrend.map((item) => (item.latest!.value === item.first!.value ? null : verdictOf(item)));
    const better = verdicts.filter((verdict) => verdict === true).length;
    const worse = verdicts.filter((verdict) => verdict === false).length;
    if (better === count) parts.push(t("verdictAllBetter", { count, date }));
    else if (worse === count) parts.push(t("verdictAllWorse", { count, date }));
    else if (worse > 0) parts.push(t("verdictSomeWorse", { worse, count, date }));
    else if (better > 0) parts.push(t("verdictSomeBetter", { better, count, date }));
    else parts.push(t("verdictSame", { count, date }));
    if (oneReading > 0) parts.push(t("verdictOneReading", { count: oneReading }));
  }
  if (unread > 0) parts.push(withTrend.length === 0 && oneReading === 0 ? t("verdictNoReading") : t("verdictUnread", { count: unread }));
  return parts;
}

/**
 * UX spec section 5.9 block 2: "Is this team getting better?"
 *
 * One card. A column per function holds its name, the date the change counts from, one verdict sentence and one row
 * per measure. A measure with two readings or more is a tab. The chart under the columns draws the pressed measure.
 * The card opens on the main measure, which the organization overview shows.
 */
export function TeamProgress({ functions, main = null }: { functions: readonly BusinessFunction[]; main?: OverviewMeasure | null }) {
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

  let body: React.ReactNode;
  if (progress.some((query) => query.isPending && query.fetchStatus !== "idle")) {
    body = <Skeleton aria-busy="true" className="h-72 w-full rounded-lg" />;
  } else {
    const items = measureItems(
      functions,
      progress.map((query) => query.data),
      main,
      (fn, key) => betterOf(solutionOf.get(fn.solutionKey), key),
    );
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
      const selectable = items.filter(trended);
      const shown =
        selectable.find((item) => item.measure.measureId === picked) ?? selectable.find((item) => item.measure.measureId === main?.id) ?? selectable[0] ?? null;
      body = <MeasurePanel groups={groupItems(items)} shown={shown} onPick={setPicked} />;
    }
  }

  return (
    <section id="progress" aria-labelledby="team-progress-title" className="flex scroll-mt-4 flex-col gap-3" data-testid="team-progress">
      <SectionLabel id="team-progress-title">{t("title")}</SectionLabel>
      {body}
    </section>
  );
}

/** The display name of an item under its function: a short name from the messages, or the generic short name. */
function useDisplayName(item: MeasureItem): string {
  const t = useTranslations("progress");
  const override = SHORT_NAMES[item.measure.key];
  return override ? t(override) : shortName(item.measure.name, item.fn);
}

/**
 * The card: a column per function, then the chart of the pressed measure under them. Two functions sit side by side.
 * Three or more wrap in a grid of two columns. On a narrow screen the columns stack.
 */
function MeasurePanel({ groups, shown, onPick }: { groups: readonly FunctionGroup[]; shown: MeasureItem | null; onPick: (id: string) => void }) {
  const t = useTranslations("progress");
  const id = useId();
  const tabs = useRef(new Map<string, HTMLButtonElement>());
  // The tabs run in the order of the columns. The arrow keys move between them and press the one they reach,
  // across the columns too. Home and End go to the first and the last. WAI-ARIA tabs pattern.
  const order = groups.flatMap((group) => group.items.filter(trended));
  const at = shown ? order.indexOf(shown) : -1;
  const onKeyDown = (event: React.KeyboardEvent) => {
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
    const to = event.key === "Home" ? 0 : event.key === "End" ? order.length - 1 : forward ? (at + 1) % order.length : back ? (at - 1 + order.length) % order.length : -1;
    if (to < 0) return;
    event.preventDefault();
    const target = order[to]!.measure.measureId;
    onPick(target);
    tabs.current.get(target)?.focus();
  };
  const panelId = `${id}-panel`;
  const tablist = order.length > 0 ? { role: "tablist", "aria-label": t("measures"), "aria-orientation": "vertical" as const, onKeyDown } : {};
  return (
    <div className="@container overflow-hidden rounded-lg border border-border bg-card">
      <div {...tablist} data-testid="measure-columns" className={cn("grid grid-cols-1 gap-x-8 gap-y-6 px-4 py-4 @md:px-5", groups.length > 1 && "@2xl:grid-cols-2")}>
        {groups.map((group) => (
          <FunctionColumn
            key={group.fn.id}
            group={group}
            shown={shown}
            panelId={panelId}
            onPick={onPick}
            tabRef={(measureId, element) => {
              if (element) tabs.current.set(measureId, element);
              else tabs.current.delete(measureId);
            }}
          />
        ))}
      </div>
      <div className="flex flex-col gap-3 border-t border-border px-4 py-4 @md:px-5">
        {shown ? (
          <div role="tabpanel" id={panelId} aria-label={t("panelLabel", { name: shown.measure.name })} className="flex flex-col gap-3">
            <MeasureChart key={shown.measure.measureId} item={shown} />
          </div>
        ) : (
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
            <p data-testid="no-chart">{t("noTrend")}</p>
            <p data-testid="no-target">{t("noTarget")}</p>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One function: its name in bold, the date the change counts from, one verdict sentence, and a row per measure.
 * The header has no heading role: the column sits in a tablist, and a tablist holds only tabs and plain text.
 */
function FunctionColumn({
  group,
  shown,
  panelId,
  onPick,
  tabRef,
}: {
  group: FunctionGroup;
  shown: MeasureItem | null;
  panelId: string;
  onPick: (id: string) => void;
  tabRef: (measureId: string, element: HTMLButtonElement | null) => void;
}) {
  const t = useTranslations("progress");
  const since = sinceOf(group.items);
  return (
    <div data-testid="function-measures" data-function={group.fn.slug} className="@container flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-baseline justify-between gap-3">
          <p data-testid="function-name" className="truncate text-[15px] font-semibold text-foreground">
            {group.fn.name}
          </p>
          {since ? (
            <p data-testid="change-since" className="shrink-0 text-[12px] text-muted-foreground">
              {t("changeSince", { date: shortDay(since) })}
            </p>
          ) : null}
        </div>
        {/* Each sentence wraps as a block, so a narrow column never splits "12 Oct" or leaves a number alone. */}
        <p data-testid="function-verdict" className="text-[13px] text-muted-foreground">
          {verdictParts(t, group.items).map((part, index) => (
            <Fragment key={part}>
              {index > 0 ? " " : null}
              <span className="inline-block">{part}</span>
            </Fragment>
          ))}
        </p>
      </div>
      <div className="-mx-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 @sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
        {group.items.map((item) => (
          <MeasureRow
            key={item.measure.measureId}
            item={item}
            selected={item === shown}
            panelId={panelId}
            onPress={() => onPick(item.measure.measureId)}
            buttonRef={(element) => tabRef(item.measure.measureId, element)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * One measure on one line: its name, its latest value, and the change with its verdict. A measure with two readings
 * or more is a tab. The pressed tab sits on a tinted surface. A stale reading says its day next to the value.
 *
 * The rows share the columns of their function through a subgrid, so the values and the changes line up. In a
 * column below 24rem, a row takes two lines: the name and the value, then the change and the stale note.
 */
function MeasureRow({
  item,
  selected,
  panelId,
  onPress,
  buttonRef,
}: {
  item: MeasureItem;
  selected: boolean;
  panelId: string;
  onPress: () => void;
  buttonRef: (element: HTMLButtonElement | null) => void;
}) {
  const t = useTranslations("progress");
  const name = useDisplayName(item);
  const verdict = verdictOf(item);
  const changed = trended(item) && item.latest!.value !== item.first!.value;
  const cells = (
    <>
      <span title={name} className={cn("col-start-1 row-start-1 min-w-0 truncate text-[13px] text-foreground", selected && "font-medium")}>
        {name}
      </span>
      {item.latest && isStale(item) ? (
        <span data-testid="stale-reading" className="col-start-2 row-start-2 whitespace-nowrap text-right text-[12px] text-muted-foreground @sm:row-start-1 @sm:text-left">
          {t("lastRead", { date: shortDay(item.latest.day) })}
        </span>
      ) : null}
      <span
        data-testid="measure-value"
        title={item.latest ? t("readOn", { date: item.latest.readOn }) : undefined}
        className="col-start-2 row-start-1 whitespace-nowrap text-right text-[15px] font-semibold tabular-nums text-foreground @sm:col-start-3"
      >
        {item.latest ? valueText(t, item.measure, item.latest.value) : null}
      </span>
      <span
        data-testid="measure-change"
        className={cn(
          "col-start-1 row-start-2 truncate whitespace-nowrap text-[12px] @sm:col-start-4 @sm:row-start-1",
          changed && verdict !== null ? (verdict ? "text-success-text" : "text-danger-text") : "text-muted-foreground",
        )}
      >
        {rowChangeText(t, item)}
      </span>
    </>
  );
  const grid = "col-span-full grid grid-cols-subgrid items-baseline gap-y-0.5 rounded-md px-2 py-1.5 text-left";
  if (!trended(item)) {
    return (
      <div data-testid="measure-row" data-measure={item.measure.key} className={grid}>
        {cells}
      </div>
    );
  }
  return (
    <button
      ref={buttonRef}
      type="button"
      role="tab"
      aria-selected={selected}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      onClick={onPress}
      data-testid="measure-button"
      data-measure={item.measure.key}
      className={cn(
        grid,
        "cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selected ? "bg-primary/10 hover:bg-primary/15 dark:bg-primary/20 dark:hover:bg-primary/25" : "hover:bg-muted",
      )}
    >
      {cells}
    </button>
  );
}

/**
 * The chart of the pressed measure, from its first reading to its last, with its title and the change over the
 * period. A lower-is-better measure turns its axis over. The footer holds "Show the numbers" and the one line that
 * says no target is set.
 */
function MeasureChart({ item }: { item: MeasureItem }) {
  const t = useTranslations("progress");
  const { measure, better } = item;
  const name = useDisplayName(item);
  // The plot runs from the first reading to the last. The days outside them held nothing to draw.
  const firstIndex = measure.points.findIndex((point) => point.value !== null);
  const lastIndex = measure.points.findLastIndex((point) => point.value !== null);
  const points = measure.points.slice(firstIndex, lastIndex + 1);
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
  const { low, high, ticks } = axisOf(valued.map(({ point }) => point.value!));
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
    <>
      <div data-testid="measure-figure" data-measure={measure.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p data-testid="chart-title" className="min-w-0 text-[13px] font-medium text-foreground">
          {t("chartTitle", { name, fn: item.fn.name })}
        </p>
        <p data-testid="chart-change" className="text-[12px] text-muted-foreground">
          {periodText(t, item)}
        </p>
      </div>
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
              {shortDay(points[index]!.day)}
            </text>
          ))}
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
            <div className="font-semibold tabular-nums text-foreground">{valueText(t, measure, hovered.value!)}</div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 text-[12px]">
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
                      <td className="py-1 pr-6 tabular-nums">{point.value === null ? t("noValue") : valueText(t, measure, point.value)}</td>
                      <td className="py-1 tabular-nums">{point.readings}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
          {better === "lower" ? <span data-testid="lower-is-better">{t("lowerIsBetterChart")}</span> : null}
          <span data-testid="no-target">{t("noTarget")}</span>
        </p>
      </div>
    </>
  );
}
