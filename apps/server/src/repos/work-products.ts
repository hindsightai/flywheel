import { and, asc, eq, isNotNull, notInArray, sql } from "drizzle-orm";
import { agents, functionDeliveries, newId, pipelineStages, pipelineTransitions, pullRequests, repositories, tasks, workProductActivity, workProducts, type Executor } from "@hindsight-os/db";
import type { Actor, TaskStatus } from "@hindsight-os/shared";
import { notifyOrganization } from "./organization-notify";

export type WorkProductRow = typeof workProducts.$inferSelect;
export type NewWorkProductRow = typeof workProducts.$inferInsert;
export type WorkProductActivityRow = typeof workProductActivity.$inferSelect;
export type StageRow = typeof pipelineStages.$inferSelect;
export type PullRequestRow = typeof pullRequests.$inferSelect;

export type WorkProductActivityKind = "created" | "moved" | "sent_back" | "sent_out" | "closed" | "fields_changed";

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface WorkProductChanges {
  title?: string;
  fields?: Record<string, unknown>;
  stageId?: string | null;
  enteredStageAt?: Date | null;
  sentOutAt?: Date | null;
  closedAt?: Date | null;
  stopReason?: string | null;
}

/** A task in one of these is not open. */
const CLOSED: TaskStatus[] = ["done", "cancelled"];

export async function insertWorkProduct(db: Executor, row: NewWorkProductRow): Promise<WorkProductRow> {
  const [inserted] = await db.insert(workProducts).values(row).returning();
  if (!inserted) throw new Error("insert into work_products returned no row");
  return inserted;
}

/** `lock` takes the row for update, so two done tasks of one work product move it one at a time. */
export async function findWorkProduct(db: Executor, companyId: string, id: string, options: { lock?: boolean } = {}): Promise<WorkProductRow | null> {
  const query = db.select().from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, id))).limit(1);
  const [row] = options.lock ? await query.for("update") : await query;
  return row ?? null;
}

export async function updateWorkProduct(db: Executor, companyId: string, id: string, changes: WorkProductChanges): Promise<WorkProductRow | null> {
  const [row] = await db
    .update(workProducts)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, id)))
    .returning();
  return row ?? null;
}

export async function insertWorkProductActivity(
  db: Executor,
  row: { companyId: string; workProductId: string; kind: WorkProductActivityKind; fromStageId?: string | null; toStageId?: string | null; actor: Actor | null; taskId?: string | null; note?: string | null },
): Promise<WorkProductActivityRow> {
  const [inserted] = await db
    .insert(workProductActivity)
    .values({
      id: newId(),
      companyId: row.companyId,
      workProductId: row.workProductId,
      kind: row.kind,
      fromStageId: row.fromStageId ?? null,
      toStageId: row.toStageId ?? null,
      actorKind: row.actor?.kind ?? null,
      actorId: row.actor?.id ?? null,
      taskId: row.taskId ?? null,
      note: row.note ?? null,
    })
    .returning();
  if (!inserted) throw new Error("insert into work_product_activity returned no row");
  // Every stage change writes a row here, so this is the one place that tells the live stream about it.
  await notifyOrganization(db, { source: "work_product", id: inserted.id, companyId: inserted.companyId });
  return inserted;
}

export async function listWorkProductActivity(db: Executor, workProductId: string): Promise<WorkProductActivityRow[]> {
  return db.select().from(workProductActivity).where(eq(workProductActivity.workProductId, workProductId)).orderBy(asc(workProductActivity.createdAt), asc(workProductActivity.id));
}

/**
 * The open tasks of a work product. `exceptTaskId` leaves one out, such as the task that is being marked done.
 * Part E: a task written for the next stage is open. A caller that counts the work of this stage leaves it out with `waitsForStage`.
 */
export async function openTasksOf(db: Executor, companyId: string, workProductId: string, exceptTaskId: string | null = null): Promise<Array<{ id: string; identifier: string; workProductStageId: string | null; status: TaskStatus; waitsForStage: boolean }>> {
  const rows = await db
    .select({ id: tasks.id, identifier: tasks.identifier, workProductStageId: tasks.workProductStageId, status: tasks.status, waitsForStage: tasks.waitsForStage })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId), notInArray(tasks.status, CLOSED)));
  return exceptTaskId ? rows.filter((row) => row.id !== exceptTaskId) : rows;
}

/** The pull request of a work product, or null. */
export async function pullRequestOfWorkProduct(db: Executor, companyId: string, workProductId: string): Promise<PullRequestRow | null> {
  const [row] = await db
    .select()
    .from(pullRequests)
    .where(and(eq(pullRequests.companyId, companyId), eq(pullRequests.workProductId, workProductId)));
  return row ?? null;
}

/** The commit a person approved. */
export async function setApprovedCommit(db: Executor, companyId: string, workProductId: string, commit: string): Promise<void> {
  await db.update(pullRequests).set({ approvedSha: commit }).where(and(eq(pullRequests.companyId, companyId), eq(pullRequests.workProductId, workProductId)));
}

/** The repository a pull request is on. */
export async function repositoryOfPullRequest(db: Executor, pull: Pick<PullRequestRow, "companyId" | "repositoryId">): Promise<{ owner: string; name: string } | null> {
  const [row] = await db
    .select({ owner: repositories.owner, name: repositories.name })
    .from(repositories)
    .where(and(eq(repositories.companyId, pull.companyId), eq(repositories.id, pull.repositoryId)));
  return row ?? null;
}

/** The repository a function delivers to, when this agent can change code. Null otherwise. */
export async function repositoryForStageOwner(db: Executor, companyId: string, businessFunctionId: string, agentId: string): Promise<string | null> {
  const [agent] = await db
    .select({ harness: agents.harness })
    .from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
  if (agent?.harness?.config.codeAccess !== true) return null;
  const [delivery] = await db
    .select({ repositoryId: functionDeliveries.repositoryId })
    .from(functionDeliveries)
    .where(and(eq(functionDeliveries.companyId, companyId), eq(functionDeliveries.businessFunctionId, businessFunctionId), isNotNull(functionDeliveries.repositoryId)));
  return delivery?.repositoryId ?? null;
}

/** One stage, by its id. */
export async function findStage(db: Executor, companyId: string, stageId: string): Promise<StageRow | null> {
  const [row] = await db
    .select()
    .from(pipelineStages)
    .where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.id, stageId)));
  return row ?? null;
}

/** A pipeline's stages, first stage first. */
export async function stagesOfPipeline(db: Executor, pipelineId: string): Promise<StageRow[]> {
  return db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId)).orderBy(asc(pipelineStages.position), asc(pipelineStages.key));
}

/** Every edge of a pipeline, as from and to stage ids. */
export async function transitionsOfPipeline(db: Executor, pipelineId: string): Promise<Array<{ fromStageId: string; toStageId: string }>> {
  return db.select({ fromStageId: pipelineTransitions.fromStageId, toStageId: pipelineTransitions.toStageId }).from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, pipelineId));
}
