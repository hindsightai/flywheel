import { usesDelivery } from "../repos/assignment-origin";
import { deliveryInputs } from "@hindsightai/shared";
import { taskResults as bindings, type Executor } from "@hindsightai/db";
import { and, eq } from "drizzle-orm";
import type { AgentPrincipal } from "../auth/current-actor";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { findDeliverableType } from "../repos/business-functions";
import { functionsOfItsTeam } from "../repos/function-of-task";
import { findRunById } from "../repos/runs";
import { findTask } from "../repos/tasks";
import { producerOf, resultForWrite } from "../repos/task-results";
import { findWorkProduct, type WorkProductRow } from "../repos/work-products";
import { deliveryInventory, taskResults } from "./assignment-delivery";
import type { WorkProductService } from "./work-products";

type Writer = AgentPrincipal & { runId: string };

async function scopedProducer(db: Executor, p: AgentPrincipal, product: WorkProductRow) {
  const producer = await producerOf(db, p.companyId, product.id);
  if (producer?.conversation && (producer.conversation !== p.agentId || producer.taskId !== p.taskId))
    throw new NotFoundError("Work product not found");
  if (producer && producer.taskId !== product.createdByTaskId)
    throw new ConflictError("This work product no longer matches its producer.");
  return producer;
}

export async function workProductOfCall(db: Executor, p: AgentPrincipal, workProductId: string | undefined) {
  const task = p.taskId ? await findTask(db, p.companyId, p.taskId) : null;
  const results = !workProductId && task && !task.workProductId && !task.conversationAgentId ? await taskResults(db, task) : [];
  if (results.length > 1) throw new ValidationError("This task has several results. Name one with workProductId.", { results });
  const id = workProductId ?? task?.workProductId ?? results[0]?.id;
  if (!id) throw new ValidationError("Your task is not part of a work product. Name the work product with workProductId.", { fields: [{ path: "workProductId", message: "required when the task has no work product" }] });
  const workProduct = await findWorkProduct(db, p.companyId, id);
  if (!workProduct) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId: id });
  const producer = await scopedProducer(db, p, workProduct);
  if (producer && !(await functionsOfItsTeam(db, p.companyId, p.agentId)).includes(workProduct.businessFunctionId))
    throw new NotFoundError("Work product not found");
  // An explicit ID must resolve to the same release as an implicit reference.
  if (task && task.id !== producer?.taskId && !task.workProductId && !task.conversationAgentId) {
    const [reference] = await db.select({ id: bindings.referencedRevisionId }).from(bindings).where(and(
      eq(bindings.companyId, p.companyId), eq(bindings.taskId, task.id),
      eq(bindings.workProductId, id), eq(bindings.bindingKind, "reference")));
    if (reference) {
      const item = (await deliveryInventory(db, task)).items.find(item => item.workProductId === id);
      if (producer?.mode !== "assignment" || !item?.reference || !item.revisionId || item.revisionId !== reference.id)
        throw new ConflictError("Referenced result changed. Refresh the delivery.");
      return { workProduct, pin: item.revisionId };
    }
  }
  return { workProduct, pin: null };
}

// Called with the producer task locked. Operation IDs are the keys for undeclared items.
export async function resolveProducer(tx: Executor, products: Pick<WorkProductService, "createWithin">, p: Writer,
  taskId: string, functionId: string, typeId: string, key: string, title: string) {
  const prior = await resultForWrite(tx, p.companyId, taskId, key);
  if (prior) {
    if (prior.typeId !== typeId || prior.businessFunctionId !== functionId || prior.stopReason || prior.finalPolicyId) throw new ConflictError("This work product is no longer editable here.");
    return prior;
  }
  return (await products.createWithin(tx, { companyId: p.companyId, functionId, typeId, title,
    source: "agent", by: { kind: "agent", id: p.agentId, runId: p.runId },
    createdByTaskId: taskId, resultKey: key, task: null, scheduled: null })).workProduct;
}

export async function validateResultWrite(tx: Executor, p: Writer, locked: WorkProductRow,
  { key, title, textOnly }: { key: string | undefined; title: string | undefined; textOnly: boolean }) {
  const binding = await scopedProducer(tx, p, locked);
  const correction = !!locked.closedAt && binding?.mode === "assignment";
  if (binding?.mode === "stage") {
    const task = p.taskId === binding.taskId && await findTask(tx, p.companyId, binding.taskId);
    const primary = task && task.workProductId && await findWorkProduct(tx, p.companyId, task.workProductId, { lock: true });
    if (!task || task.assigneeKind !== "agent" || task.assigneeId !== p.agentId || task.status !== "in_progress" ||
        task.waitsForStage || !primary || primary.closedAt || primary.sentOutAt || primary.stopReason || primary.finalPolicyId ||
        !task.workProductStageId || task.workProductStageId !== primary.stageId ||
        primary.businessFunctionId !== locked.businessFunctionId || primary.typeId !== locked.typeId)
      throw new ConflictError("Edit this result from its active stage task.");
  }
  if (binding?.mode === "assignment") {
    if ((key && key !== binding.key) ||
        !!key !== !!(await usesDelivery(tx, p.companyId, binding.taskId)))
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
  // Only an authorized assignment revision can change a result name with its content.
  const rename = binding?.mode === "assignment" && title && title !== locked.title ? title : undefined;
  return { binding, correction, rename };
}

// A workspace path describes transport. A correction cannot replace an
// existing text document with a downloadable file or change its media policy.
export function correctionText(filename: string, bytes: Uint8Array) {
  if (!/\.(md|markdown|txt)$/i.test(filename))
    throw new ConflictError("Correct the original text using body or a UTF-8 Markdown or plain text file.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ValidationError("The correction must be UTF-8 text.");
  }
  const body = deliveryInputs.save_work_product.body.safeParse(text);
  if (!body.success || !body.data || text.includes("\0"))
    throw new ValidationError("Use nonempty text within the document size limit.");
  return body.data;
}
