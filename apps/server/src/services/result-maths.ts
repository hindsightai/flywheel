import { and, eq, gte, lte, ne } from "drizzle-orm";
import { deliverableTypes, facts, workProducts, type Executor } from "@hindsight-os/db";

/**
 * Task G2: the server does the arithmetic of a result. An agent reads a number. The server compares it with the same
 * number of the type's earlier deliverables at the same offset, so no agent guesses a median.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** An offset in words: `day 7` for a whole day, else `30 hours`. */
export const offsetWords = (hours: number): string => (hours % 24 === 0 ? `day ${hours / 24}` : `${hours} hours`);

/**
 * Task G1: the offsets at which a type's result is read, in hours after one goes out, smallest first. A type with no
 * offsets reads once, at `resultAfterHours`. A type with neither reads never.
 */
export function readOffsetsOf(type: { resultAfterHours: number | null; resultReadsAtHours?: readonly number[] | null }): number[] {
  const offsets = type.resultReadsAtHours && type.resultReadsAtHours.length > 0 ? type.resultReadsAtHours : type.resultAfterHours === null ? [] : [type.resultAfterHours];
  return [...new Set(offsets)].sort((a, b) => a - b);
}

/** The days back from a reading in which a peer must have gone out. */
export const PEER_WINDOW_DAYS = 90;
/** Under this many peers, a reading gets the verdict `too_few`. */
export const MIN_PEERS = 5;

export interface Comparison {
  baseline: number | null;
  n: number;
  low: number | null;
  high: number | null;
  verdict: "above" | "within" | "below" | "too_few";
}

/** The value at fraction `p` of sorted values, between the two nearest ranks. */
function quantile(sorted: readonly number[], p: number): number {
  const at = (sorted.length - 1) * p;
  const below = Math.floor(at);
  const above = Math.ceil(at);
  return sorted[below]! + (sorted[above]! - sorted[below]!) * (at - below);
}

/** The median, the 25th and the 75th percentile of the same measure, at the same offset, of the type's earlier deliverables in the last 90 days. */
export function compare(value: number, peers: readonly number[]): Comparison {
  const n = peers.length;
  if (n < MIN_PEERS) return { baseline: null, n, low: null, high: null, verdict: "too_few" };
  const sorted = [...peers].sort((a, b) => a - b);
  const low = quantile(sorted, 0.25);
  const high = quantile(sorted, 0.75);
  const verdict = value > high ? "above" : value < low ? "below" : "within";
  return { baseline: quantile(sorted, 0.5), n, low, high, verdict };
}

/**
 * The offset a reading belongs to, from the hours between the send-out and the reading. That is the nearest offset,
 * when the reading is at most half the gap from it. The gap is the one to the next offset on the reading's side. At
 * either end it is the gap to the one neighbour. A type that reads once takes the offset itself as the gap. A reading
 * before the send-out, or a type with no offsets, gets null.
 */
export function bucketOf(hoursSinceSentOut: number, offsets: readonly number[]): number | null {
  if (hoursSinceSentOut < 0 || offsets.length === 0) return null;
  const sorted = [...new Set(offsets)].sort((a, b) => a - b);
  let index = 0;
  for (let i = 1; i < sorted.length; i++) if (Math.abs(sorted[i]! - hoursSinceSentOut) < Math.abs(sorted[index]! - hoursSinceSentOut)) index = i;
  const nearest = sorted[index]!;
  const before = index > 0 ? nearest - sorted[index - 1]! : null;
  const after = index < sorted.length - 1 ? sorted[index + 1]! - nearest : null;
  const sideGap = hoursSinceSentOut >= nearest ? after : before;
  const gap = sideGap ?? after ?? before ?? nearest;
  return Math.abs(hoursSinceSentOut - nearest) <= gap / 2 ? nearest : null;
}

/** The mark a value of this unit takes in a sentence. A count takes none. */
export function unitSuffix(unit: string | null): string {
  if (unit === "percent") return "%";
  if (unit === "seconds") return " seconds";
  if (unit === "money_cents") return " cents";
  return "";
}

const oneDecimal = (value: number): string => value.toFixed(1);
const short = (value: number): string => String(Math.round(value * 10) / 10);

/** The sentence a retained reading carries about its comparison. */
export function comparisonText(comparison: Comparison, unit: string | null): string {
  if (comparison.verdict === "too_few" || comparison.baseline === null || comparison.low === null || comparison.high === null) {
    return `Too few earlier deliverables to compare (n=${comparison.n}). A comparison needs ${MIN_PEERS}.`;
  }
  const verdict = { above: "Above", within: "Within", below: "Below" }[comparison.verdict];
  return `Baseline ${short(comparison.baseline)}${unitSuffix(unit)} (n=${comparison.n}, middle half ${oneDecimal(comparison.low)} to ${oneDecimal(comparison.high)}). ${verdict}.`;
}

/**
 * The offset and the comparison of one reading of a work product. Peers are the readings of the same measure, in the
 * same offset bucket, of the other work products of the same type that went out in the 90 days before the reading.
 * A peer reading is read at or before this reading.
 * The server reads them from the `facts` table. A peer with several readings in the bucket gives the one nearest the
 * offset. A work product that has not gone out, a type with no offsets, and a reading outside every bucket get null.
 */
export async function compareReading(db: Executor, companyId: string, reading: { measureId: string; workProductId: string; value: number; readAt: Date }): Promise<{ offsetHours: number; comparison: Comparison } | null> {
  const [own] = await db
    .select({ typeId: workProducts.typeId, sentOutAt: workProducts.sentOutAt, resultAfterHours: deliverableTypes.resultAfterHours, resultReadsAtHours: deliverableTypes.resultReadsAtHours })
    .from(workProducts)
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, reading.workProductId)));
  if (!own?.sentOutAt) return null;
  const offsets = readOffsetsOf(own);
  const offsetHours = bucketOf((reading.readAt.getTime() - own.sentOutAt.getTime()) / HOUR_MS, offsets);
  if (offsetHours === null) return null;
  const rows = await db
    .select({ workProductId: facts.workProductId, value: facts.value, readAt: facts.readAt, sentOutAt: workProducts.sentOutAt })
    .from(facts)
    .innerJoin(workProducts, eq(workProducts.id, facts.workProductId))
    .where(
      and(
        eq(facts.companyId, companyId),
        eq(facts.measureId, reading.measureId),
        eq(workProducts.typeId, own.typeId),
        ne(workProducts.id, reading.workProductId),
        gte(workProducts.sentOutAt, new Date(reading.readAt.getTime() - PEER_WINDOW_DAYS * DAY_MS)),
        lte(workProducts.sentOutAt, reading.readAt),
        // A peer is a reading the team had when this one was read.
        lte(facts.readAt, reading.readAt),
      ),
    );
  const nearest = new Map<string, { distance: number; value: number }>();
  for (const row of rows) {
    if (!row.workProductId || !row.sentOutAt) continue;
    const hours = (row.readAt.getTime() - row.sentOutAt.getTime()) / HOUR_MS;
    if (bucketOf(hours, offsets) !== offsetHours) continue;
    const value = Number(row.value);
    if (!Number.isFinite(value)) continue;
    const distance = Math.abs(hours - offsetHours);
    const kept = nearest.get(row.workProductId);
    if (!kept || distance < kept.distance) nearest.set(row.workProductId, { distance, value });
  }
  return { offsetHours, comparison: compare(reading.value, [...nearest.values()].map((peer) => peer.value)) };
}
