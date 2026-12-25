import type { Executor } from "@hindsightai/db";
import type { AgentPrincipal } from "../auth/current-actor";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { findDeliverableType } from "../repos/business-functions";
import { assignmentPhase, findRunById } from "../repos/runs";
import { findTask } from "../repos/tasks";
import { producerOf, resultForWrite } from "../repos/task-results";
import { findWorkProduct, type WorkProductRow } from "../repos/work-products";
import { taskResults } from "./assignment-delivery";
import type { WorkProductService } from "./work-products";

type Writer = AgentPrincipal & { runId: string };

export async function workProductOfCall(db: Executor, p: AgentPrincipal, workProductId: string | undefined) {
  const task = !workProductId && p.taskId ? await findTask(db, p.companyId, p.taskId) : null;
  const results = task && !task.workProductId && !task.conversationAgentId ? await taskResults(db, task) : [];
  if (results.length > 1) throw new ValidationError("This task has several results. Name one with workProductId.", { results });
  const id = workProductId ?? task?.workProductId ?? results[0]?.id;
  if (!id) throw new ValidationError("Your task is not part of a work product. Name the work product with workProductId.", { fields: [{ path: "workProductId", message: "required when the task has no work product" }] });
  const workProduct = await findWorkProduct(db, p.companyId, id);
  if (!workProduct) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId: id });
  return workProduct;
}

// Called with the producer task locked. Operation IDs are the keys for undeclared items.
export async function resolveProducer(tx: Executor, products: Pick<WorkProductService, "createWithin">, p: Writer,
  taskId: string, functionId: string, typeId: string, key: string, title: string) {
  const prior = await resultForWrite(tx, p.companyId, taskId, key);
  if (prior) {
    if (prior.typeId !== typeId || prior.businessFunctionId !== functionId || prior.stopReason || prior.finalPolicyId ||
        (prior.closedAt && prior.title !== title)) throw new ConflictError("This work product is no longer editable here.");
    return prior;
  }
  return (await products.createWithin(tx, { companyId: p.companyId, functionId, typeId, title,
    source: "agent", by: { kind: "agent", id: p.agentId, runId: p.runId },
    createdByTaskId: taskId, resultKey: key, task: null, scheduled: null })).workProduct;
}

export async function validateResultWrite(tx: Executor, p: Writer, locked: WorkProductRow, key: string | undefined, textOnly: boolean) {
  const binding = await producerOf(tx, p.companyId, locked.id);
  const correction = !!locked.closedAt && binding?.mode === "assignment";
  if (binding?.mode === "assignment") {
    if (binding.taskId !== locked.createdByTaskId || (key && key !== binding.key) ||
        !!key !== !!(await assignmentPhase(tx, p.companyId, binding.taskId)))
      throw new ConflictError("Use the original assignment and its delivery workflow.");
    const producer = p.taskId && locked.createdByTaskId === p.taskId && await findTask(tx, p.companyId, p.taskId);
    if (!producer || producer.assigneeId !== p.agentId || producer.assigneeKind !== "agent" ||
        producer.businessFunctionId !== locked.businessFunctionId || producer.status !== "in_progress" ||
        locked.sentOutAt || locked.finalPolicyId || locked.deliveryAuthorization)
      throw new ConflictError("Edit this result from its original assignment. Reopen that task for corrections.", { producerTaskId: locked.createdByTaskId });
    if (locked.closedAt) {
      // A follow-up task cannot bypass a release or a reviewed delivery.
      // Only a new run on the reopened producer can correct internal text.
      const run = await findRunById(tx, p.runId);
      const type = await findDeliverableType(tx, p.companyId, locked.typeId);
      if (run?.taskId !== producer.id || run.createdAt < locked.closedAt ||
          type?.completedBy !== "internal_assignment" || type.deliverableMedia ||
          !textOnly)
        throw new ConflictError("This finished revision requires its original delivery workflow.");
    }
  }
  return { binding, correction };
}
