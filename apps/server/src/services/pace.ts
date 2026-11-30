import type { GoalShape, MeasureUnit, PacingSettings, PaceRate, PaceStatus } from "@hindsight-os/shared";

/**
 * The pace of a goal, PRD 4.3. The functions here are pure. The caller passes the settled points of the last
 * `trendDays`, or since `startOn` when that is shorter, and the settings from `pacingOf`.
 *
 * Far behind compares the projection with the gap from `startValue` to `target` (decision 7 of the plan).
 */

export type GoalLine = { startValue: number; target: number; startOn: string; endOn: string; shape: GoalShape };
export type Point = { day: string; value: number };
/** Linear: the change per day. Compound: the growth per day as a fraction. */
export type Rate = PaceRate;
export type Pace = { current: number | null; expectedNow: number; neededRate: Rate | null; actualRate: Rate | null; projected: number | null; status: PaceStatus };

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
/** A compound line needs two values over 0. Through 0 or a negative value, the line is linear. */
const compoundOk = (from: number, to: number) => from > 0 && to > 0;

/** The value the goal's line expects on `day`. Before `startOn` it is the start value, after `endOn` the target. */
export function expectedAt(g: GoalLine, day: string): number {
  const span = daysBetween(g.startOn, g.endOn);
  const f = span <= 0 ? 1 : Math.min(1, Math.max(0, daysBetween(g.startOn, day) / span));
  if (g.shape === "compound" && compoundOk(g.startValue, g.target)) return g.startValue * (g.target / g.startValue) ** f;
  return g.startValue + (g.target - g.startValue) * f;
}

/** The rate from one value to another over `days`, in the goal's shape. It falls back to linear when compound cannot hold. */
function rateBetween(shape: GoalShape, from: number, to: number, days: number): Rate {
  if (days <= 0) return { kind: "linear", rate: 0 };
  if (shape === "compound" && compoundOk(from, to)) return { kind: "compound", rate: (to / from) ** (1 / days) - 1 };
  return { kind: "linear", rate: (to - from) / days };
}

function carry(from: number, rate: Rate, days: number): number {
  return rate.kind === "compound" ? from * (1 + rate.rate) ** days : from + rate.rate * days;
}

/** The values of PRD 4.3 on `today`. With fewer than `minReadingsForPace` points the status is `no-data` and no rate is guessed. */
export function paceOf(g: GoalLine, points: readonly Point[], today: string, s: Pick<PacingSettings, "minReadingsForPace" | "farBehindShare">): Pace {
  const expectedNow = expectedAt(g, today);
  if (points.length < s.minReadingsForPace) return { current: points.at(-1)?.value ?? null, expectedNow, neededRate: null, actualRate: null, projected: null, status: "no-data" };
  const first = points[0]!;
  const last = points.at(-1)!;
  const current = last.value;
  // At least one day is left, so the needed rate on the end day is finite.
  const left = Math.max(1, daysBetween(today, g.endOn));
  const neededRate = rateBetween(g.shape, current, g.target, left);
  const actualRate = rateBetween(g.shape, first.value, last.value, daysBetween(first.day, last.day));
  const projected = carry(current, actualRate, left);
  const up = g.target >= g.startValue;
  const onLine = up ? current >= expectedNow : current <= expectedNow;
  const gap = g.target - g.startValue;
  // The share of the gap that the projection covers. A goal with no gap is on pace once it is on its line.
  const covered = gap === 0 ? 1 : (projected - g.startValue) / gap;
  const status: PaceStatus = onLine ? "on-pace" : covered < s.farBehindShare ? "far-behind" : "behind";
  return { current, expectedNow, neededRate, actualRate, projected, status };
}

/** A number as a person or an agent reads it: at most two decimals. */
export const numberWords = (value: number): string => String(Number(value.toFixed(2)));

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/** A value of a measure with its unit, as a person reads it: "50%", "$10.00", "90 seconds", "yes" or "22,140". A count has no unit. */
export const valueWords = (value: number, unit: MeasureUnit): string =>
  unit === "yes_no" && (value === 0 || value === 1) ? (value === 1 ? "yes" : "no") : unit === "percent" ? `${amount.format(value)}%` : unit === "money_cents" ? money.format(value / 100) : unit === "seconds" ? `${amount.format(value)} ${value === 1 ? "second" : "seconds"}` : amount.format(value);

/** True when the line of the goal is the fixed-rate curve. A compound goal through 0 or a negative value has a linear line. */
export const hasCompoundLine = (g: Pick<GoalLine, "startValue" | "target" | "shape">): boolean => g.shape === "compound" && compoundOk(g.startValue, g.target);

/** A rate in words. Linear: the change a day. Compound: the growth a day in percent. */
export const rateWords = (rate: Rate | null): string => (rate === null ? "not known" : rate.kind === "compound" ? `${numberWords(rate.rate * 100)}% growth a day` : `${numberWords(rate.rate)} a day`);

/** The values of PRD 4.3 in one line. */
export const paceWords = (p: Pace): string =>
  `Current: ${p.current === null ? "no settled reading yet" : numberWords(p.current)}. Expected now: ${numberWords(p.expectedNow)}. Needed rate: ${rateWords(p.neededRate)}. Actual rate: ${rateWords(p.actualRate)}. Projected: ${p.projected === null ? "not known" : numberWords(p.projected)}. Status: ${p.status}.`;
