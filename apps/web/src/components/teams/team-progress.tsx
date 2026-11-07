"use client";

import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type {
  BusinessFunction,
  FunctionProgress,
  ProgressMeasure,
} from "@hindsight-os/shared";
import { SectionLabel, cn } from "@hindsight-os/ui";
import { progressQuery, useProgress } from "@/lib/api/business-functions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { formatDate, formatMeasureValue } from "@/lib/format";
import { useBetter } from "@/lib/measure-better";
import { useCompany } from "@/components/company-context";

/*
 * The chart geometry, in viewBox units. The mock (`steady-state.html`, "Is this team getting better?") draws
 * 720 by 212: the day labels sit below the plot.
 */
const W = 720;
const H = 212;
const LEFT = 50;
const RIGHT = 700;
const TOP = 30;
const BOTTOM = 180;
/** About six day labels on the axis, whatever the window. */
const AXIS_LABELS = 6;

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

/** True when no measure of the function has a reading in the window. */
const hasNoReadings = (progress: FunctionProgress) =>
  progress.measures.every((measure) =>
    measure.points.every((point) => point.readings === 0),
  );

/** True when a measure of the function has two readings or more in the window: enough to draw a line. */
export const hasChart = (progress: FunctionProgress): boolean =>
  progress.measures.some((measure) => measure.points.filter((point) => point.value !== null).length >= 2);

/**
 * UX spec section 5.9 block 3: "Is this team getting better?"
 *
 * One chart per measure. The person picks the measure and the function with the pills. Task 9: the chart draws
 * no change markers, because the changes are internal records. The x axis starts at the first reading.
 *
 * The section shows only when a function has a line to draw. A new team has no readings, and a box that says
 * so tells the person nothing. A function with nothing to draw gets no pill.
 *
 * `main` is the team's main measure, which the dashboard names in one line above. The chart opens on it.
 */
export function TeamProgress({
  functions,
  main = null,
}: {
  functions: readonly BusinessFunction[];
  main?: { functionId: string; measureId: string } | null;
}) {
  const company = useCompany();
  const t = useTranslations("progress");
  const [picked, setPicked] = useState<string | null>(null);
  const progress = useQueries({
    queries: functions.map((fn) => progressQuery(company.id, fn.id)),
  });
  const charted = functions.filter((_, index) => {
    const data = progress[index]?.data;
    return data !== undefined && hasChart(data);
  });
  if (charted.length === 0) return null;
  const fn =
    charted.find((candidate) => candidate.id === (picked ?? main?.functionId)) ?? charted[0]!;
  return (
    <section
      id="progress"
      className="flex scroll-mt-4 flex-col gap-3"
      data-testid="team-progress"
    >
      <SectionLabel>{t("title")}</SectionLabel>
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
        {charted.length > 1 ? (
          <div
            role="group"
            aria-label={t("pickFunction")}
            className="flex flex-wrap gap-2"
          >
            {charted.map((candidate) => (
              <Pill
                key={candidate.id}
                active={candidate.id === fn.id}
                onClick={() => setPicked(candidate.id)}
              >
                {candidate.name}
              </Pill>
            ))}
          </div>
        ) : null}
        <FunctionProgressView key={fn.id} fn={fn} mainMeasureId={fn.id === main?.functionId ? main.measureId : null} />
      </div>
    </section>
  );
}

function Pill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-full border px-3 py-1 text-[12px] transition-colors",
        active
          ? "border-primary/40 bg-primary/10 text-foreground"
          : "border-border/60 text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function FunctionProgressView({ fn, mainMeasureId }: { fn: BusinessFunction; mainMeasureId: string | null }) {
  const company = useCompany();
  const t = useTranslations("progress");
  const errorMessage = useApiErrorMessage();
  const progress = useProgress(company.id, fn.id);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  // The key of the measure on screen, so the direction is read before any early return.
  const shownKey = progress.data ? (shownMeasure(progress.data, pickedKey, mainMeasureId)?.key ?? null) : null;
  const better = useBetter(fn, shownKey);

  if (progress.isPending)
    return <p className="text-[13px] text-muted-foreground">{t("loading")}</p>;
  if (progress.error) {
    return (
      <p role="alert" className="text-[13px] text-danger-text">
        {errorMessage(progress.error)}
      </p>
    );
  }
  const data = progress.data;
  if (data.measures.length === 0)
    return (
      <p className="text-[13px] text-muted-foreground">{t("noMeasures")}</p>
    );
  if (hasNoReadings(data))
    return <p className="text-[13px] text-muted-foreground">{t("empty")}</p>;
  const measure = shownMeasure(data, pickedKey, mainMeasureId)!;
  // The axis starts at the first reading. The days before it held nothing to draw.
  const firstIndex = measure.points.findIndex((point) => point.value !== null);
  const points = firstIndex < 0 ? [] : measure.points.slice(firstIndex);
  const valued = points.filter((point) => point.value !== null);

  return (
    <div className="flex flex-col gap-3">
      {data.measures.length > 1 ? (
        <div
          role="group"
          aria-label={t("pickMeasure")}
          className="flex flex-wrap gap-2"
        >
          {data.measures.map((candidate) => (
            <Pill
              key={candidate.key}
              active={candidate.key === measure.key}
              onClick={() => setPickedKey(candidate.key)}
            >
              {candidate.name}
            </Pill>
          ))}
        </div>
      ) : null}
      {/* A position in search gets better as it falls. The chart draws it upright, so a line says which way is better. */}
      {better === "lower" ? <p data-testid="lower-is-better" className="text-[12px] text-muted-foreground">{t("lowerIsBetter")}</p> : null}
      {valued.length === 0 ? (
        <p className="text-[13.5px] font-semibold text-foreground">
          {t("noReading", { name: measure.name })}
        </p>
      ) : valued.length === 1 ? (
        <p className="text-[13.5px] font-semibold text-foreground">
          {t("oneReading", {
            name: measure.name,
            value: formatMeasureValue(valued[0]!.value!, measure.unit),
            day: shortDay(valued[0]!.day),
          })}
        </p>
      ) : (
        <>
          <Headline measure={measure} />
          <MeasureChart key={measure.key} measure={measure} points={points} />
        </>
      )}
    </div>
  );
}

/**
 * The measure the view shows: the one the person picked, else the team's main measure when it has a reading in
 * the window, else the first measure with a reading. Null when the function has no measure.
 */
function shownMeasure(data: FunctionProgress, pickedKey: string | null, mainMeasureId: string | null): ProgressMeasure | null {
  const read = (candidate: ProgressMeasure) => candidate.points.some((point) => point.readings > 0);
  return (
    data.measures.find((candidate) => candidate.key === pickedKey) ??
    data.measures.find((candidate) => candidate.measureId === mainMeasureId && read(candidate)) ??
    data.measures.find(read) ??
    data.measures[0] ??
    null
  );
}

/** One sentence: where the number started in the window and where it is now. */
function Headline({ measure }: { measure: ProgressMeasure }) {
  const t = useTranslations("progress");
  const valued = measure.points.filter((point) => point.value !== null);
  const first = valued[0];
  const last = valued.at(-1);
  if (!first || !last) return null;
  return (
    <p className="text-[13.5px] font-semibold text-foreground">
      {t("moved", {
        name: measure.name,
        first: formatMeasureValue(first.value!, measure.unit),
        firstDay: formatDate(first.day),
        last: formatMeasureValue(last.value!, measure.unit),
        lastDay: formatDate(last.day),
      })}
    </p>
  );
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

  const n = points.length;
  const xOf = (index: number) =>
    n <= 1 ? (LEFT + RIGHT) / 2 : LEFT + (index * (RIGHT - LEFT)) / (n - 1);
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
  const labelEvery = Math.max(1, Math.ceil((n - 1) / (AXIS_LABELS - 1)));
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
    const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box || box.width === 0 || n === 0) return;
    const x = ((event.clientX - box.left) / box.width) * W;
    setHover(
      n <= 1
        ? 0
        : Math.min(
            n - 1,
            Math.max(0, Math.round(((x - LEFT) / (RIGHT - LEFT)) * (n - 1))),
          ),
    );
  };
  const hovered = hover === null ? null : points[hover];

  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="group"
          aria-label={t("chartLabel", {
            name: measure.name,
            from: formatDate(points[0]!.day),
            to: formatDate(points.at(-1)!.day),
          })}
          data-testid="progress-chart"
          data-measure={measure.key}
          className="w-full min-w-[480px]"
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={LEFT}
                x2={RIGHT}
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
            width={RIGHT - LEFT}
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
            style={{ left: `${(xOf(hover) / W) * 100}%` }}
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
