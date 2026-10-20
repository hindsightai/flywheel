import { sql } from "drizzle-orm";
import { newId, toolRateLimitCounters, type Executor } from "@hindsight-os/db";
import { utcWindow, type ToolRateWindowKind } from "@hindsight-os/shared";

export type ToolRateLimitCounterRow = typeof toolRateLimitCounters.$inferSelect;

/**
 * Consume one unit of a window and answer the count *after* the increment. One statement, so two concurrent calls
 * cannot both read the last slot: Postgres serializes them on the unique index and the loser sees `count + 1`.
 */
export async function consumeCounter(
  tx: Executor,
  input: { companyId: string; policyId: string; counterKey: string; windowKind: ToolRateWindowKind; windowStartAt: Date; resetAt: Date },
): Promise<number> {
  const [row] = await tx
    .insert(toolRateLimitCounters)
    .values({ id: newId(), ...input, count: 1 })
    .onConflictDoUpdate({
      target: [toolRateLimitCounters.companyId, toolRateLimitCounters.policyId, toolRateLimitCounters.counterKey, toolRateLimitCounters.windowKind, toolRateLimitCounters.windowStartAt],
      set: { count: sql`${toolRateLimitCounters.count} + 1`, updatedAt: new Date() },
    })
    .returning({ count: toolRateLimitCounters.count });
  return row?.count ?? 1;
}

/**
 * The window a moment falls in, half-open [start, reset). The day reuses `utcWindow` so a daily tool limit and a
 * daily budget agree on where a day begins; the minute and the hour are truncation, which is the same thing one
 * level down.
 */
export function rateWindow(kind: ToolRateWindowKind, now: Date): { start: Date; reset: Date } {
  if (kind === "day") {
    const { start, end } = utcWindow("day", now);
    return { start, reset: end };
  }
  const ms = kind === "minute" ? 60_000 : 3_600_000;
  const start = new Date(Math.floor(now.getTime() / ms) * ms);
  return { start, reset: new Date(start.getTime() + ms) };
}
