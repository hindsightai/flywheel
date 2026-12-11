import { and, asc, eq, notInArray, sql } from "drizzle-orm";
import { newId, pipelineStages, pipelineTransitions, tasks, workProductActivity, workProducts, type Executor } from "@hindsight-os/db";
import type { Actor, TaskStatus } from "@hindsight-os/shared";
import { notifyOrganization } from "./organization-notify";

export type WorkProductRow = typeof workProducts.$inferSelect;
export type NewWorkProductRow = typeof workProducts.$inferInsert;
export type WorkProductActivityRow = typeof workProductActivity.$inferSelect;
export type StageRow = typeof pipelineStages.$inferSelect;

export type WorkProductActivityKind = "created" | "moved" | "sent_back" | "sent_out" | "closed" | "fields_changed" | "outcome_corrected" | "outcome_confirmed";

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface WorkProductChanges {
  finalPolicyId?: string | null;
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
  row: { companyId: string; workProductId: string; kind: WorkProductActivityKind; fromStageId?: string | null; toStageId?: string | null; actor: Actor | null; taskId?: string | null; observationId?: string | null; note?: string | null },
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
      observationId: row.observationId ?? null,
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

/** The stages of one type, first stage first, and the transitions between them. */
export interface StageGraph {
  stages: StageRow[];
  edges: Array<{ fromStageId: string; toStageId: string }>;
}

/** The stages and the transitions of a pipeline. Null for a pipeline with no stage. */
export async function graphOfPipeline(db: Executor, pipelineId: string): Promise<StageGraph | null> {
  const [stages, edges] = await Promise.all([stagesOfPipeline(db, pipelineId), transitionsOfPipeline(db, pipelineId)]);
  return stages.length === 0 ? null : { stages, edges };
}

/** The stages that follow `stageId` along a transition, later in the order. An edge to an earlier stage is a send-back. */
export function forwardOf(graph: StageGraph, stageId: string): StageRow[] {
  const at = graph.stages.findIndex((stage) => stage.id === stageId);
  const targets = new Set(graph.edges.filter((edge) => edge.fromStageId === stageId).map((edge) => edge.toStageId));
  return graph.stages.filter((stage, index) => index > at && targets.has(stage.id));
}

/**
 * Rule 6: a stage with no forward transition is terminal.
 *
 * A pipeline with no transitions at all says nothing about its order, so the stage's own `isTerminal` flag decides.
 */
export function isTerminal(graph: StageGraph, stage: StageRow): boolean {
  if (graph.edges.length === 0) return stage.isTerminal;
  return forwardOf(graph, stage.id).length === 0;
}

/** The database equivalent of isTerminal for queries over pipelineStages, including pipelines with no edges. */
export function terminalStagePredicate() {
  return sql<boolean>`case when exists (
    select 1 from ${pipelineTransitions} edge where edge.pipeline_id = ${pipelineStages.pipelineId}
  ) then not exists (
    select 1 from ${pipelineTransitions} edge
    join ${pipelineStages} later on later.id = edge.to_stage_id and later.pipeline_id = edge.pipeline_id
    where edge.pipeline_id = ${pipelineStages.pipelineId} and edge.from_stage_id = ${pipelineStages.id}
      and (later.position, later.key) > (${pipelineStages.position}, ${pipelineStages.key})
  ) else ${pipelineStages.isTerminal} end`;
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
