import { tasks as taskTable, type Executor } from "@hindsightai/db";
import { and, eq, notInArray } from "drizzle-orm";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import { findDeliverableType, type DeliverableTypeRow } from "../repos/business-functions";
import { writtenTaskRefusal } from "../repos/function-of-task";
import type { TaskRow } from "../repos/tasks";
import * as reads from "../repos/work-product-reads";
import * as repo from "../repos/work-products";
import { policyFor } from "../repos/completion-evidence";

/** The reads of the stage order: the stages of a type, where a work product is, and where a done task moves it. This file writes no row. */

const { forwardOf, isTerminal } = repo;

export type Graph = repo.StageGraph;

export const isOut = (row: repo.WorkProductRow) => row.sentOutAt !== null || row.closedAt !== null;

/**
 * True when an agent wrote this open task for the next stage, and the task waits until the work product
 * enters that stage. Only the mark counts. A `backlog` task without the mark does not wait.
 */
export const waitsForStage = (task: Pick<TaskRow, "status" | "waitsForStage">): boolean => reads.isOpen(task.status) && task.waitsForStage;

/**
 * The refusal for a start of a task that waits for its stage, or null when the task does not wait. Checkout
 * and a status change to todo or in_progress give it. The stage starts the task on entry.
 */
export async function waitsForStageRefusal(db: Executor, task: Pick<TaskRow, "companyId" | "status" | "waitsForStage" | "workProductStageId">): Promise<string | null> {
  if (!waitsForStage(task)) return null;
  const stage = task.workProductStageId ? await repo.findStage(db, task.companyId, task.workProductStageId) : null;
  return `This task waits until the work product reaches ${stage?.name ?? "its next stage"}.`;
}

/** The stages before `stageId` in the order, nearest first. Empty for the first stage and for a stage that the graph does not have. */
export function earlierStagesOf(graph: Graph, stageId: string): repo.StageRow[] {
  const at = graph.stages.findIndex((stage) => stage.id === stageId);
  return at < 0 ? [] : graph.stages.slice(0, at).reverse();
}

/**
 * The stage that a change request goes back to: the nearest earlier stage that the reworker owns, else the stage
 * before. Null when no stage is earlier.
 */
export function changeGoesBackTo(graph: Graph, stageId: string, reworkerAgentId: string | null): repo.StageRow | null {
  const earlier = earlierStagesOf(graph, stageId);
  return earlier.find((stage) => reworkerAgentId !== null && stage.ownerAgentId === reworkerAgentId) ?? earlier[0] ?? null;
}

export async function typeOf(tx: Executor, companyId: string, typeId: string): Promise<DeliverableTypeRow> {
  const type = await findDeliverableType(tx, companyId, typeId);
  if (!type) throw new NotFoundError("Work product type not found in this organization", { field: "typeId", typeId });
  return type;
}

export async function graphOf(tx: Executor, type: DeliverableTypeRow): Promise<Graph | null> {
  return type.pipelineId ? repo.graphOfPipeline(tx, type.pipelineId) : null;
}

/**
 * Where the work stands after a done task: the work product, its type and graph, and the forward stages of its stage.
 * Null when the task has no work product, the work product is out or has no stage, or another task of it is open.
 */
export async function afterDone(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId"> & Partial<Pick<TaskRow, "workProductStageId">>, lock = true): Promise<{ workProduct: repo.WorkProductRow; type: DeliverableTypeRow; graph: Graph; stage: repo.StageRow; forward: repo.StageRow[] } | null> {
  if (!task.workProductId) return null;
  const workProduct = await repo.findWorkProduct(tx, task.companyId, task.workProductId, { lock });
  if (!workProduct || isOut(workProduct) || !workProduct.stageId) return null;
  /*
   * A task of another stage does not move the work product. On 2026-11-25 the Producer sent Short 8 back from Script
   * from its own review task. A done of that task, after the work went back, would have moved the work on from Fact sheet.
   */
  if (task.workProductStageId && task.workProductStageId !== workProduct.stageId) return null;
  // A task written for the next stage waits for that stage. It does not hold the move.
  if ((await repo.openTasksOf(tx, task.companyId, workProduct.id, task.id)).some((other) => !waitsForStage(other))) return null;
  const type = await typeOf(tx, task.companyId, workProduct.typeId);
  const graph = await graphOf(tx, type);
  const stage = graph?.stages.find((candidate) => candidate.id === workProduct.stageId);
  if (!graph || !stage) return null;
  return { workProduct, type, graph, stage, forward: forwardOf(graph, stage.id) };
}

/** The one forward stage a done task moves the work product to, or null when the done moves nothing. */
export async function nextAfterDone(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId"> & Partial<Pick<TaskRow, "workProductStageId">>, lock = true): Promise<{ workProduct: repo.WorkProductRow; type: DeliverableTypeRow; graph: Graph; next: repo.StageRow } | null> {
  const step = await afterDone(tx, task, lock);
  // Two or more forward transitions are a choice, and the stage owner makes it.
  if (!step || step.forward.length !== 1) return null;
  return { workProduct: step.workProduct, type: step.type, graph: step.graph, next: step.forward[0]! };
}

/**
 * The stage an agent writes the task of with `create_task` and `stageKey`, with its owner and the work product.
 *
 * It locks the work product row, as `afterDone` does. Without the lock, a done can move the work product into that
 * stage between this check and the insert. The task would then wait in the current stage, and nothing would start it.
 * The server accepts only the one next stage, with an owner. One written task
 * for each stage is enough.
 */
export async function nextStageFor(tx: Executor, companyId: string, workProductId: string, stageKey: string): Promise<{ workProduct: repo.WorkProductRow; stage: repo.StageRow; ownerAgentId: string }> {
  const workProduct = await repo.findWorkProduct(tx, companyId, workProductId, { lock: true });
  if (!workProduct) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId });
  if (isOut(workProduct)) throw new ValidationError("That work product is out. It has no next stage.", { field: "stageKey", workProductId });
  const graph = await graphOf(tx, await typeOf(tx, companyId, workProduct.typeId));
  const stages = graph?.stages ?? [];
  const wanted = stageKey.trim().toLowerCase();
  const stage = stages.find((candidate) => candidate.key.toLowerCase() === wanted || candidate.name.trim().toLowerCase() === wanted);
  if (!graph || !stage) throw new ValidationError(`That work product has no stage ${stageKey}. Its stages: ${stages.map((candidate) => candidate.key).join(", ")}.`, { field: "stageKey", stageKeys: stages.map((candidate) => candidate.key) });
  const current = graph.stages.find((candidate) => candidate.id === workProduct.stageId);
  const forward = current ? forwardOf(graph, current.id) : [];
  if (!current || !forward.some((candidate) => candidate.id === stage.id)) {
    throw new ValidationError(`${stage.name} is not the next stage of ${current?.name ?? "this work product"}. To send the work back, use move_work_product.`, { field: "stageKey" });
  }
  // The prompt reads the same rules, so it asks for the task only when the server accepts it.
  const refusal = writtenTaskRefusal(current.name, forward.length, { name: stage.name, owned: stage.ownerAgentId !== null });
  if (refusal) throw new ValidationError(refusal, { field: "stageKey" });
  const [written] = await tx
    .select({ identifier: taskTable.identifier })
    .from(taskTable)
    .where(and(eq(taskTable.companyId, companyId), eq(taskTable.workProductId, workProduct.id), eq(taskTable.workProductStageId, stage.id), eq(taskTable.waitsForStage, true), notInArray(taskTable.status, ["done", "cancelled"])))
    .limit(1);
  if (written) throw new ConflictError(`The task of ${stage.name} is written: ${written.identifier}. Change it with update_task.`, { field: "stageKey", identifier: written.identifier });
  return { workProduct, stage, ownerAgentId: stage.ownerAgentId! };
}

/**
 * The last task of the stage is done, and the stage has two or more forward transitions. Answers the
 * work product, its stage and the stages it can go to, so the stage owner is asked to choose. Null otherwise.
 */
export async function choiceAfterDoneWithin(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<{ workProduct: repo.WorkProductRow; stage: repo.StageRow; options: repo.StageRow[] } | null> {
  const step = await afterDone(tx, task);
  if (!step || step.forward.length < 2) return null;
  return { workProduct: step.workProduct, stage: step.stage, options: step.forward };
}

/**
 * Where this task's done moves the work product: the next stage, its owner and its description. The approval that
 * holds the done says this, so the person knows what an approval starts. Null when the done moves nothing.
 */
export async function nextStageOf(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId"> & Partial<Pick<TaskRow, "workProductStageId">>, lock = true): Promise<{ name: string; owner: string | null; description: string | null } | null> {
  const step = await nextAfterDone(tx, task, lock);
  if (!step) return null;
  const owner = step.next.ownerAgentId ? ((await findAgent(tx, task.companyId, step.next.ownerAgentId))?.name ?? null) : null;
  return { name: step.next.name, owner, description: step.next.description.trim() || null };
}

/** A result can close inside Flywheel even when the function also publishes other types.
 * Check the destination policy before entry, when it has not yet been pinned to the work. */
export async function closesInternally(tx: Executor, work: repo.WorkProductRow, type: DeliverableTypeRow, terminal: repo.StageRow) {
  return type.completedBy === "internal_assignment" && !terminal.ownerAgentId && !work.finalPolicyId &&
    !(await policyFor(tx, work.companyId, { ...work, stageId: terminal.id }));
}

/**
 * True when this task's done would move a PRODUCES work product into its terminal stage. The
 * `send_out_deliverable` hold reads it.
 */
export async function wouldSendOut(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<boolean> {
  const step = await afterDone(tx, task);
  if (!step?.type.isDeliverable) return false;
  const target = isTerminal(step.graph, step.stage) ? step.stage : step.forward.length === 1 ? step.forward[0] : null;
  return !!target && isTerminal(step.graph, target) && !(await closesInternally(tx, step.workProduct, step.type, target));
}
