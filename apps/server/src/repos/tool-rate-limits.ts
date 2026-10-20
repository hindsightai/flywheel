import { and, eq, or, sql } from "drizzle-orm";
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
 * What these windows have already spent, keyed `${policyId}:${counterKey}`. A read, never a write: the invocation
 * path decides on these counts and only spends a window once the decision came back `allow`, which is why reading
 * and consuming are two separate statements rather than one.
 */
export async function readCounts(
  db: Executor,
  companyId: string,
  targets: ReadonlyArray<{ policyId: string; counterKey: string; windowKind: ToolRateWindowKind; windowStartAt: Date }>,
): Promise<Record<string, number>> {
  if (targets.length === 0) return {};
  const rows = await db
    .select({ policyId: toolRateLimitCounters.policyId, counterKey: toolRateLimitCounters.counterKey, count: toolRateLimitCounters.count })
    .from(toolRateLimitCounters)
    .where(
      and(
        eq(toolRateLimitCounters.companyId, companyId),
        or(
          ...targets.map((t) =>
            and(
              eq(toolRateLimitCounters.policyId, t.policyId),
              eq(toolRateLimitCounters.counterKey, t.counterKey),
              eq(toolRateLimitCounters.windowKind, t.windowKind),
              eq(toolRateLimitCounters.windowStartAt, t.windowStartAt),
            ),
          ),
        ),
      ),
    );
  const counts: Record<string, number> = {};
  for (const row of rows) counts[`${row.policyId}:${row.counterKey}`] = row.count;
  return counts;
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
