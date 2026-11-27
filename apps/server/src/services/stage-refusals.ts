import { artifacts, tasks as taskTable, type Executor } from "@hindsight-os/db";
import { and, eq, inArray, or } from "drizzle-orm";
import type { RequestActor } from "../auth/current-actor";
import { writtenTaskRefusal } from "../repos/function-of-task";
import type { TaskRow } from "../repos/tasks";
import * as repo from "../repos/work-products";
import { graphOf, isOut, nextAfterDone, typeOf, waitsForStage } from "./stage-graph";

/** Each reason to refuse a done, and each sentence that says so. This file writes no row. */

const { forwardOf, isTerminal } = repo;

/** What the server says when a stage with an owner has no task: the stage, and the 2 values that `create_task` needs. */
export const noTaskYet = (workProduct: repo.WorkProductRow, stage: repo.StageRow) => `${stage.name} has no task yet. Write it with create_task: workProductId ${workProduct.id}, stageKey ${JSON.stringify(stage.key)}.`;

/** What a person reads when no agent can write the task of the next stage. The stage has no open task, or no agent holds one. */
export const noOpenTask = (from: repo.StageRow, next: repo.StageRow, open: number) =>
  open === 0
    ? `${from.name} has no open task, and ${next.name} has no task. Reopen the last task of ${from.name}, or stop the work product.`
    : `No agent holds an open task of ${from.name}, and ${next.name} has no task. Give a task of ${from.name} to an agent, or stop the work product.`;

/**
 * Why a done on this task must wait, or null. The done would move the work product into a stage that has an owner
 * and no task. The agent that finishes a stage writes the task of the next stage. `create_task` gives the same
 * sentence for a stage with no owner.
 */
export async function nextTaskRefusal(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId"> & Partial<Pick<TaskRow, "workProductStageId">>): Promise<{ sentence: string; workProductId: string; stageKey: string; stageName: string; owned: boolean } | null> {
  const step = await nextAfterDone(tx, task);
  if (!step) return null;
  const { workProduct, graph, next } = step;
  // The work goes out when it enters a last stage with no owner. That stage needs no task.
  if (!next.ownerAgentId && isTerminal(graph, next)) return null;
  const about = { workProductId: workProduct.id, stageKey: next.key, stageName: next.name, owned: next.ownerAgentId !== null };
  const noOwner = writtenTaskRefusal("", 1, { name: next.name, owned: next.ownerAgentId !== null });
  if (noOwner) return { ...about, sentence: noOwner };
  const written = (await repo.openTasksOf(tx, task.companyId, workProduct.id)).some((open) => open.workProductStageId === next.id && waitsForStage(open));
  if (written) return null;
  return { ...about, sentence: noTaskYet(workProduct, next) };
}

/**
 * Why the stage owner's done must wait for a handed-over file, or null. It applies to a type with a file field, in
 * the stage just before the last stage: that stage makes the file. On 2026-11-19 the Editor built a Short in Build
 * and left it in a shared folder. The person saw no video on any page, and was asked to approve it unseen.
 */
export async function fileRefusal(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId" | "workProductStageId" | "assigneeId">, by: RequestActor): Promise<string | null> {
  if (by.kind !== "agent" || !task.workProductId || !task.workProductStageId) return null;
  const workProduct = await repo.findWorkProduct(tx, task.companyId, task.workProductId);
  if (!workProduct || isOut(workProduct) || workProduct.stageId !== task.workProductStageId) return null;
  const type = await typeOf(tx, task.companyId, workProduct.typeId);
  if (!type.fields.some((field) => field.kind === "file")) return null;
  const graph = await graphOf(tx, type);
  const stage = graph?.stages.find((candidate) => candidate.id === workProduct.stageId);
  if (!graph || !stage || stage.ownerAgentId !== task.assigneeId) return null;
  if (!forwardOf(graph, stage.id).some((next) => isTerminal(graph, next))) return null;
  const [shown] = await tx
    .select({ id: artifacts.id })
    .from(artifacts)
    .where(and(eq(artifacts.companyId, task.companyId), or(eq(artifacts.workProductId, workProduct.id), inArray(artifacts.taskId, tx.select({ id: taskTable.id }).from(taskTable).where(eq(taskTable.workProductId, workProduct.id))))))
    .limit(1);
  if (shown) return null;
  return `Hand over the ${type.label.toLowerCase()} before you mark this task done. Call hand_over with the path of the file you built and workProductId ${workProduct.id}. The person sees the work product only through what was handed over. Hand over each new build the same way.`;
}
