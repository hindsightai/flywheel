import { and, asc, desc, eq, getTableColumns, inArray, isNull, notInArray } from "drizzle-orm";
import { taskBlockers, tasks, type Executor } from "@hindsight-os/db";
import type { BlockedReasonCode, BlockedReasonParams, TaskBlocker } from "@hindsight-os/shared";

export type BlockerRow = typeof taskBlockers.$inferSelect;

export function toTaskBlocker(row: BlockerRow): TaskBlocker {
  return {
    id: row.id,
    companyId: row.companyId,
    taskId: row.taskId,
    cause: row.cause as BlockedReasonCode,
    params: row.params,
    runId: row.runId,
    wakeId: row.wakeId,
    since: row.since.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    resolvedBy: row.resolvedBy,
  };
}

export async function findOpenBlocker(db: Executor, companyId: string, taskId: string): Promise<BlockerRow | null> {
  const [row] = await db
    .select()
    .from(taskBlockers)
    .where(and(eq(taskBlockers.companyId, companyId), eq(taskBlockers.taskId, taskId), isNull(taskBlockers.resolvedAt)))
    .limit(1);
  return row ?? null;
}

export async function insertBlocker(db: Executor, row: typeof taskBlockers.$inferInsert): Promise<BlockerRow> {
  const [inserted] = await db.insert(taskBlockers).values(row).returning();
  if (!inserted) throw new Error("insert into task_blockers returned no row");
  return inserted;
}

export async function updateBlockerParams(db: Executor, id: string, params: BlockedReasonParams): Promise<void> {
  await db.update(taskBlockers).set({ params }).where(eq(taskBlockers.id, id));
}

export async function resolveBlocker(db: Executor, id: string, resolvedBy: BlockerRow["resolvedBy"]): Promise<void> {
  await db.update(taskBlockers).set({ resolvedAt: new Date(), resolvedBy }).where(eq(taskBlockers.id, id));
}

export async function resolveOpenBlockers(db: Executor, companyId: string, taskId: string, resolvedBy: NonNullable<BlockerRow["resolvedBy"]>) {
  return db.update(taskBlockers).set({ resolvedAt: new Date(), resolvedBy })
    .where(and(eq(taskBlockers.companyId, companyId), eq(taskBlockers.taskId, taskId), isNull(taskBlockers.resolvedAt)))
    .returning({ cause: taskBlockers.cause });
}

/**
 * Open blockers across every company whose `cause` is one of `causes`, oldest first: the supervisor's one pass.
 * Named `…ByCause` and not `listOpenBlockers` on purpose — `repos/task-relations.ts` already exports
 * `listOpenBlockersForTask`, which is about *tasks that block a task*, and two readers a letter apart with
 * unrelated meanings is how the wrong one gets imported.
 */
export async function listOpenBlockersByCause(db: Executor, causes: readonly BlockedReasonCode[], limit: number): Promise<BlockerRow[]> {
  if (causes.length === 0) return [];
  return db
    .select(getTableColumns(taskBlockers))
    .from(taskBlockers)
    .innerJoin(tasks, eq(tasks.id, taskBlockers.taskId))
    .where(and(isNull(taskBlockers.resolvedAt), inArray(taskBlockers.cause, [...causes]), notInArray(tasks.status, ["done", "cancelled"])))
    .orderBy(asc(taskBlockers.since), asc(taskBlockers.id))
    .limit(limit);
}

/** Newest first; the task page's "Why is this blocked" history and P7's learning input. */
export async function listBlockersForTask(db: Executor, companyId: string, taskId: string, limit = 50): Promise<BlockerRow[]> {
  return db
    .select()
    .from(taskBlockers)
    .where(and(eq(taskBlockers.companyId, companyId), eq(taskBlockers.taskId, taskId)))
    .orderBy(desc(taskBlockers.since), desc(taskBlockers.id))
    .limit(limit);
}
