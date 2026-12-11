import { asc, inArray, gt } from "drizzle-orm";
import { functionMilestones, type Executor } from "@hindsight-os/db";
import { MILESTONE_KEYS, type FunctionMilestone, type MilestoneKey } from "@hindsight-os/shared";
import type { Logger } from "../log";

/**
 * Part 1: the first time a function reaches each milestone. Spec section 7: the time to each one is how setup is
 * judged.
 *
 * `reach` writes a row the first time and does nothing later. It runs inside the act that reached the milestone,
 * in a savepoint of its own. So a failed write rolls back only itself. It is logged, and the act goes on.
 */
export async function reach(executor: Executor, log: Logger, companyId: string, businessFunctionId: string, key: MilestoneKey, detail: Record<string, unknown> = {}): Promise<boolean> {
  try {
    const written = await executor.transaction((inner) =>
      inner.insert(functionMilestones).values({ companyId, businessFunctionId, key, reachedAt: new Date(), detail }).onConflictDoNothing().returning({ key: functionMilestones.key }),
    );
    if (written.length > 0) log.info("a function reached a milestone", { companyId, businessFunctionId, key });
    return written.length > 0;
  } catch (err) {
    // The act that reached the milestone matters more than the record of it.
    log.warn("milestone not recorded", { companyId, businessFunctionId, key, error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

/** A late confirmation can establish an earlier first publication. Concurrent confirmations keep the earliest observed time. */
export async function recordFirstPublicationWithin(tx: Executor, work: { id: string; companyId: string; businessFunctionId: string }, at: Date, source: Record<string, unknown>) {
  const detail = { ...source, workProductId: work.id };
  await tx.insert(functionMilestones).values({ companyId: work.companyId, businessFunctionId: work.businessFunctionId,
    key: "first_published", reachedAt: at, detail }).onConflictDoUpdate({
      target: [functionMilestones.businessFunctionId, functionMilestones.key],
      set: { reachedAt: at, detail },
      setWhere: gt(functionMilestones.reachedAt, at),
    });
}

/** The milestones of each function, oldest first. */
export async function milestonesOf(executor: Executor, businessFunctionIds: string[]): Promise<Map<string, FunctionMilestone[]>> {
  const byFunction = new Map<string, FunctionMilestone[]>();
  if (businessFunctionIds.length === 0) return byFunction;
  const rows = await executor.select().from(functionMilestones).where(inArray(functionMilestones.businessFunctionId, businessFunctionIds)).orderBy(asc(functionMilestones.reachedAt));
  for (const row of rows) {
    if (!(MILESTONE_KEYS as readonly string[]).includes(row.key)) continue;
    const list = byFunction.get(row.businessFunctionId) ?? [];
    list.push({ key: row.key as MilestoneKey, reachedAt: row.reachedAt.toISOString() });
    byFunction.set(row.businessFunctionId, list);
  }
  return byFunction;
}
