"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, FunctionProgress, ProgressChange, ProgressMeasure } from "@hindsight-os/shared";
import { SectionLabel, cn } from "@hindsight-os/ui";
import { useProgress } from "@/lib/api/business-functions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { formatDate, formatDateTime, formatMeasureValue } from "@/lib/format";
import { useActorLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";

/*
 * The chart geometry, in viewBox units. The mock (`steady-state.html`, "Is this team getting better?") draws
 * 720 by 212: the change markers sit above the plot, the day labels below it.
 */
const W = 720;
const H = 212;
const LEFT = 50;
const RIGHT = 700;
const TOP = 30;
const BOTTOM = 180;
const MARKER_Y = 14;
const MARKER_R = 9;
const DAY_MS = 24 * 60 * 60 * 1000;
/** About six day labels on the axis, whatever the window. */
const AXIS_LABELS = 6;

/** A short day for the axis: "17 Oct". */
const shortDay = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${day}T00:00:00Z`));

/** The top of the y axis: a round number at or above the largest value, in three equal steps. */
export function niceTop(max: number): number {
  if (max <= 0) return 1;
  const rough = max / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((candidate) => candidate >= rough) ?? 10 * power;
  return step * 3;
}

/**
 * The y axis: its lowest value, its highest value, and a tick at each round step between them.
 *
 * The axis starts at zero, or below zero when a value is negative.
 */
export function axisOf(values: readonly number[]): { low: number; high: number; ticks: number[] } {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  if (min >= 0) {
    const high = niceTop(max);
    return { low: 0, high, ticks: [0, 1, 2, 3].map((step) => (high * step) / 3) };
  }
  const step = niceTop(max - min) / 3;
  const low = Math.floor(min / step) * step;
  const count = Math.max(1, Math.ceil((max - low) / step));
  const ticks = Array.from({ length: count + 1 }, (_, index) => low + index * step);
  return { low, high: ticks.at(-1)!, ticks };
}

/** True when no measure of the function has a reading in the window. */
const hasNoReadings = (progress: FunctionProgress) => progress.measures.every((measure) => measure.points.every((point) => point.readings === 0));

/**
 * UX spec section 5.9 block 3: "Is this team getting better?"
 *
 * One chart per measure, on one timeline with a marker per change the team made. The person picks the measure
 * and the function with the pills. Each function has its own chart, so numbers from different platforms are
 * never added together. A marker opens the change: its title, its reason and its author.
 */
export function TeamProgress({ functions }: { functions: readonly BusinessFunction[] }) {
  const t = useTranslations("progress");
  const [picked, setPicked] = useState<string | null>(null);
  if (functions.length === 0) return null;
  const fn = functions.find((candidate) => candidate.id === picked) ?? functions[0]!;
  return (
    <section id="progress" className="flex scroll-mt-4 flex-col gap-3" data-testid="team-progress">
      <SectionLabel>{t("title")}</SectionLabel>
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        {functions.length > 1 ? (
          <div role="group" aria-label={t("pickFunction")} className="flex flex-wrap gap-2">
            {functions.map((candidate) => (
              <Pill key={candidate.id} active={candidate.id === fn.id} onClick={() => setPicked(candidate.id)}>
                {candidate.name}
              </Pill>
            ))}
          </div>
        ) : null}
        <FunctionProgressView key={fn.id} fn={fn} />
        <p className="text-[11.5px] text-muted-foreground">{t("note")}</p>
      </div>
    </section>
  );
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn("rounded-full border px-3 py-1 text-[12px] transition-colors", active ? "border-primary/40 bg-primary/10 text-foreground" : "border-border/60 text-muted-foreground hover:text-foreground")}
    >
      {children}
    </button>
  );
}

function FunctionProgressView({ fn }: { fn: BusinessFunction }) {
  const company = useCompany();
  const t = useTranslations("progress");
  const errorMessage = useApiErrorMessage();
  const progress = useProgress(company.id, fn.id);
  const [pickedKey, setPickedKey] = useState<string | null>(null);

  if (progress.isPending) return <p className="text-[13px] text-muted-foreground">{t("loading")}</p>;
  if (progress.error) {
    return (
      <p role="alert" className="text-[13px] text-danger">
        {errorMessage(progress.error)}
      </p>
    );
  }
  const data = progress.data;
  if (data.measures.length === 0) return <p className="text-[13px] text-muted-foreground">{t("noMeasures")}</p>;
  if (hasNoReadings(data)) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-muted-foreground">{t("empty")}</p>
        {data.changes.length > 0 ? <ChangesWithDetail changes={data.changes} /> : null}
      </div>
    );
  }
  // The chart opens on the first number that has readings in the window. A number with none draws an empty chart.
  const firstRead = data.measures.find((candidate) => candidate.points.some((point) => point.readings > 0)) ?? data.measures[0]!;
  const measure = data.measures.find((candidate) => candidate.key === pickedKey) ?? firstRead;

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label={t("pickMeasure")} className="flex flex-wrap gap-2">
        {data.measures.map((candidate) => (
          <Pill key={candidate.key} active={candidate.key === measure.key} onClick={() => setPickedKey(candidate.key)}>
            {candidate.name}
          </Pill>
        ))}
      </div>
      <p className="text-[11.5px] text-muted-foreground">{measure.lastReadAt ? t("readFrom", { fn: fn.name, from: measure.from, time: formatDateTime(measure.lastReadAt) }) : t("notRead", { fn: fn.name })}</p>
      <Headline measure={measure} />
      <MeasureChart key={measure.key} measure={measure} changes={data.changes} from={data.from} to={data.to} />
    </div>
  );
}

/** One sentence: where the number started in the window and where it is now. */
function Headline({ measure }: { measure: ProgressMeasure }) {
  const t = useTranslations("progress");
  const valued = measure.points.filter((point) => point.value !== null);
  const first = valued[0];
  const last = valued.at(-1);
  if (!first || !last) return null;
  const text =
    first === last
      ? t("oneReading", { name: measure.name, value: formatMeasureValue(first.value!, measure.unit), day: formatDate(first.day) })
      : t("moved", { name: measure.name, first: formatMeasureValue(first.value!, measure.unit), firstDay: formatDate(first.day), last: formatMeasureValue(last.value!, measure.unit), lastDay: formatDate(last.day) });
  return <p className="text-[13.5px] font-semibold text-foreground">{text}</p>;
}

/** The sentence that names one change, with its author. */
function useChangeText() {
  const company = useCompany();
  const t = useTranslations("progress");
  const tm = useTranslations("mission");
  const actorLabel = useActorLabel(company.id);
  const titleOf = (change: ProgressChange): string => {
    if (change.kind === "mission") return t("missionTitle", { n: change.revisionNumber ?? 0 });
    if (change.kind === "charter") return t("charterTitle", { agent: change.agent?.name ?? t("anAgent"), n: change.revisionNumber ?? 0 });
    return change.title ?? "";
  };
  return (change: ProgressChange) => {
    const author = actorLabel(change.author) ?? tm("someone");
    return { author, text: t(`kind.${change.kind}`, { author, title: titleOf(change) }) };
  };
}

function MeasureChart({ measure, changes, from, to }: { measure: ProgressMeasure; changes: ProgressChange[]; from: string; to: string }) {
  const t = useTranslations("progress");
  const [open, setOpen] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  const points = measure.points;
  const n = points.length;
  const xOf = (index: number) => (n <= 1 ? (LEFT + RIGHT) / 2 : LEFT + (index * (RIGHT - LEFT)) / (n - 1));
  const valued = points.map((point, index) => ({ point, index })).filter((entry) => entry.point.value !== null);
  const { low, high, ticks } = axisOf(valued.map(({ point }) => point.value!));
  const yOf = (value: number) => BOTTOM - ((value - low) / (high - low)) * (BOTTOM - TOP);
  const line = valued.map(({ point, index }) => `${xOf(index).toFixed(1)},${yOf(point.value!).toFixed(1)}`).join(" ");
  // The area fills down to zero, which is the bottom of the plot unless a value is negative.
  const base = yOf(0).toFixed(1);
  const area = valued.length > 1 ? `M${xOf(valued[0]!.index).toFixed(1)},${base} L${line.split(" ").join(" L")} L${xOf(valued.at(-1)!.index).toFixed(1)},${base} Z` : null;
  const labelEvery = Math.max(1, Math.ceil((n - 1) / (AXIS_LABELS - 1)));
  // Every few days, and the last day. A last label too close to the one before it takes that one's place.
  const regular = points.map((_, index) => index).filter((index) => index % labelEvery === 0);
  const axisIndexes = n === 0 || regular.at(-1) === n - 1 ? regular : n - 1 - regular.at(-1)! >= labelEvery / 2 ? [...regular, n - 1] : [...regular.slice(0, -1), n - 1];
  const start = new Date(`${from}T00:00:00Z`).getTime();

  // A change sits on the day it happened, at its time of day. A marker too close to the one before it moves
  // right by one marker width, so the numbers never cover each other. Its hairline stays on the true time.
  let lastCircle = -Infinity;
  const markers = changes.map((change, i) => {
    const x = Math.min(RIGHT, Math.max(LEFT, n <= 1 ? (LEFT + RIGHT) / 2 : LEFT + (((new Date(change.at).getTime() - start) / DAY_MS) * (RIGHT - LEFT)) / (n - 1)));
    const circle = Math.max(x, lastCircle + MARKER_R * 2 + 2);
    lastCircle = circle;
    return { change, n: i + 1, x, circle: Math.min(circle, W - MARKER_R) };
  });
  const opened = open === null ? null : markers[open - 1];

  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box || box.width === 0 || n === 0) return;
    const x = ((event.clientX - box.left) / box.width) * W;
    setHover(n <= 1 ? 0 : Math.min(n - 1, Math.max(0, Math.round(((x - LEFT) / (RIGHT - LEFT)) * (n - 1)))));
  };
  const hovered = hover === null ? null : points[hover];

  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={t("chartLabel", { name: measure.name, from: formatDate(from), to: formatDate(to), count: changes.length })}
          data-testid="progress-chart"
          data-measure={measure.key}
          className="w-full min-w-[480px]"
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={LEFT} x2={RIGHT} y1={yOf(tick)} y2={yOf(tick)} className="stroke-border" strokeWidth={1} />
              <text x={LEFT - 8} y={yOf(tick) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatMeasureValue(tick, measure.unit)}
              </text>
            </g>
          ))}
          {axisIndexes.map((index) => (
            <text key={index} x={xOf(index)} y={202} textAnchor={index === n - 1 && n > 1 ? "end" : index === 0 ? "start" : "middle"} className="fill-muted-foreground text-[11px]">
              {shortDay(points[index]!.day)}
            </text>
          ))}
          {area ? <path d={area} className="fill-primary/10" /> : null}
          {valued.length > 1 ? <polyline points={line} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /> : null}
          {valued.map(({ point, index }) => (
            <circle key={point.day} cx={xOf(index)} cy={yOf(point.value!)} r={4} className="fill-primary stroke-card" strokeWidth={2} />
          ))}
          {hovered && hover !== null ? <line x1={xOf(hover)} x2={xOf(hover)} y1={TOP - 6} y2={BOTTOM} className="stroke-muted-foreground" strokeWidth={1} /> : null}
          <rect x={LEFT} y={TOP - 6} width={RIGHT - LEFT} height={BOTTOM - TOP + 6} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
          {/* The markers are for the pointer. The list below the chart gives the same changes to the keyboard and to a screen reader. */}
          {markers.map((marker) => (
            <g key={marker.n} aria-hidden="true" tabIndex={-1} data-testid="progress-marker" className="cursor-pointer outline-none" onClick={() => setOpen(open === marker.n ? null : marker.n)}>
              <line x1={marker.x} x2={marker.x} y1={MARKER_Y + MARKER_R} y2={BOTTOM} className="stroke-foreground/40" strokeWidth={1} />
              {/* The hit target is wider than the mark. */}
              <circle cx={marker.circle} cy={MARKER_Y} r={MARKER_R + 4} fill="transparent" />
              <circle cx={marker.circle} cy={MARKER_Y} r={MARKER_R} className={cn("stroke-card", open === marker.n ? "fill-primary" : "fill-foreground")} strokeWidth={2} />
              <text x={marker.circle} y={MARKER_Y + 3.6} textAnchor="middle" className="pointer-events-none fill-background text-[10px] font-semibold">
                {marker.n}
              </text>
            </g>
          ))}
        </svg>
        {hovered && hover !== null ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-6 z-10 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-[11.5px] shadow-sm"
            style={{ left: `${(xOf(hover) / W) * 100}%` }}
          >
            <div className="text-muted-foreground">{formatDate(hovered.day)}</div>
            <div className="font-semibold tabular-nums text-foreground">{hovered.value === null ? t("noValue") : formatMeasureValue(hovered.value, measure.unit)}</div>
            <div className="text-muted-foreground">{t("readings", { count: hovered.readings })}</div>
          </div>
        ) : null}
      </div>

      {opened ? <ChangeDetail change={opened.change} n={opened.n} onClose={() => setOpen(null)} /> : null}

      {markers.length === 0 ? <p className="text-[12px] text-muted-foreground">{t("noChanges")}</p> : <ChangeList changes={changes} open={open} onPick={(n) => setOpen(open === n ? null : n)} />}

      <details className="text-[12px]">
        <summary className="cursor-pointer text-primary">{t("showNumbers")}</summary>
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
                    <td className="py-1 tabular-nums">{point.value === null ? t("noValue") : formatMeasureValue(point.value, measure.unit)}</td>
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

/** The changes, numbered as the markers are. Each one opens its detail. */
function ChangeList({ changes, open, onPick }: { changes: readonly ProgressChange[]; open: number | null; onPick: (n: number) => void }) {
  const t = useTranslations("progress");
  const changeText = useChangeText();
  return (
    <ol className="flex flex-col">
      {changes.map((change, index) => {
        const n = index + 1;
        const { text } = changeText(change);
        return (
          <li key={n} className="flex items-start gap-2 border-t border-border py-1.5 first:border-t-0">
            <button type="button" aria-label={t("marker", { n, text })} aria-expanded={open === n} onClick={() => onPick(n)} className="flex min-w-0 flex-1 items-start gap-2 text-left">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground text-[10px] font-semibold text-background">{n}</span>
              <span className="min-w-0 text-[12.5px] text-foreground">{text}</span>
            </button>
            <span className="shrink-0 text-[11.5px] text-muted-foreground">{formatDate(change.at.slice(0, 10))}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** The changes with no chart above them, on a function with no readings yet. */
function ChangesWithDetail({ changes }: { changes: readonly ProgressChange[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const opened = open === null ? null : changes[open - 1];
  return (
    <div className="flex flex-col gap-2">
      {opened && open !== null ? <ChangeDetail change={opened} n={open} onClose={() => setOpen(null)} /> : null}
      <ChangeList changes={changes} open={open} onPick={(n) => setOpen(open === n ? null : n)} />
    </div>
  );
}

/** What a marker opens: the change, its reason, who made it and when. */
function ChangeDetail({ change, n, onClose }: { change: ProgressChange; n: number; onClose: () => void }) {
  const t = useTranslations("progress");
  const changeText = useChangeText();
  const { author, text } = changeText(change);
  return (
    <div data-testid="progress-change" className="flex items-start justify-between gap-3 rounded-md border border-border bg-muted/40 p-3">
      <div className="min-w-0">
        <div className="text-[12.5px] font-semibold text-foreground">
          {n}. {text}
        </div>
        <div className="text-[12px] text-muted-foreground">{change.reason ? t("reason", { reason: change.reason }) : t("noReason")}</div>
        <div className="text-[11.5px] text-muted-foreground">{t("by", { author, time: formatDateTime(change.at) })}</div>
      </div>
      <button type="button" onClick={onClose} className="shrink-0 text-[12px] text-primary hover:underline">
        {t("close")}
      </button>
    </div>
  );
}
