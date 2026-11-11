import { and, asc, eq, notInArray, sql } from "drizzle-orm";
import { experiments, tasks, type Executor } from "@hindsight-os/db";
import type { Experiment } from "@hindsight-os/shared";

export type ExperimentRow = typeof experiments.$inferSelect;
export type NewExperimentRow = typeof experiments.$inferInsert;

export function toExperiment(row: ExperimentRow): Experiment {
  return {
    id: row.id,
    companyId: row.companyId,
    businessFunctionId: row.businessFunctionId,
    question: row.question,
    choiceField: row.choiceField,
    values: row.values,
    measureId: row.measureId,
    expected: row.expected,
    startedAt: row.startedAt,
    reviewOn: row.reviewOn,
    status: row.status,
    result: row.result,
    reviewTaskId: row.reviewTaskId,
    createdByAgentId: row.createdByAgentId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function insertExperiment(db: Executor, row: NewExperimentRow): Promise<ExperimentRow> {
  const [inserted] = await db.insert(experiments).values(row).returning();
  if (!inserted) throw new Error("insert into experiments returned no row");
  return inserted;
}

export async function findExperiment(db: Executor, companyId: string, id: string): Promise<ExperimentRow | null> {
  const [row] = await db.select().from(experiments).where(and(eq(experiments.companyId, companyId), eq(experiments.id, id))).limit(1);
  return row ?? null;
}

/** The tests of one function, the oldest first. */
export async function listExperiments(db: Executor, companyId: string, functionId: string): Promise<ExperimentRow[]> {
  return db
    .select()
    .from(experiments)
    .where(and(eq(experiments.companyId, companyId), eq(experiments.businessFunctionId, functionId)))
    .orderBy(asc(experiments.startedAt), asc(experiments.id));
}

export async function findRunningOnChoice(db: Executor, companyId: string, functionId: string, choiceField: string): Promise<ExperimentRow | null> {
  const [row] = await db
    .select()
    .from(experiments)
    .where(and(eq(experiments.companyId, companyId), eq(experiments.businessFunctionId, functionId), eq(experiments.choiceField, choiceField), eq(experiments.status, "running")))
    .limit(1);
  return row ?? null;
}

export async function updateExperiment(
  db: Executor,
  id: string,
  set: Partial<Pick<NewExperimentRow, "status" | "result" | "reviewOn" | "reviewTaskId">>,
): Promise<ExperimentRow> {
  const [row] = await db.update(experiments).set({ ...set, updatedAt: new Date() }).where(eq(experiments.id, id)).returning();
  if (!row) throw new Error("update of experiments returned no row");
  return row;
}

/** Closes a task that is still open. A task already done or cancelled stays as it is. */
export async function closeOpenTask(db: Executor, companyId: string, taskId: string, resolution: string): Promise<void> {
  await db
    .update(tasks)
    .set({ status: "done", completedAt: new Date(), resolution, waitingOn: null, waitingSince: null, updatedAt: sql`now()` })
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId), notInArray(tasks.status, ["done", "cancelled"])));
}

