import { createHash } from "node:crypto";
import { artifacts, documentRevisions, toolInvocations, workProducts, type Tx } from "@hindsight-os/db";
import { and, eq } from "drizzle-orm";
import { ConflictError } from "../errors";
import { currentCompletionEvidence, policyFor } from "../repos/completion-evidence";
import { currentDeliverableRevisionId } from "../repos/work-product-reads";
import { findTask } from "../repos/tasks";
import { findWorkProduct, isTerminal } from "../repos/work-products";
import type { TaskHoldSeam } from "./tasks";
import { deliveryAuthorization } from "./rule-holds";
import { graphOf, typeOf } from "./stage-graph";

interface Target {
  companyId: string;
  taskId: string | null;
  connectionId: string;
  invocationId: string;
  name: string;
}

/** Persist the dispatch before calling the destination. A process crash leaves an uncertain claim for reconciliation. */
export async function claimDeliveryCall(tx: Tx, target: Target, args: Record<string, unknown>, holds?: TaskHoldSeam, publishes = false) {
  if (!target.taskId) return null;
  const task = await findTask(tx, target.companyId, target.taskId);
  if (!task?.workProductId) return null;
  const work = await findWorkProduct(tx, target.companyId, task.workProductId, { lock: true });
  if (!work) return null;
  const policy = await policyFor(tx, target.companyId, work);
  const declared = policy?.definition.deliveryTool;
  const binding = declared?.connectionId === target.connectionId && declared.name === target.name ? declared : null;
  if (!binding && !publishes) return null;
  const type = await typeOf(tx, work.companyId, work.typeId);
  if (!binding && !type.isDeliverable) return null;
  const [prior] = await tx.select().from(toolInvocations).where(and(eq(toolInvocations.deliveryWorkProductId, work.id),
    eq(toolInvocations.connectionId, target.connectionId), eq(toolInvocations.toolName, target.name))).limit(1);
  if (!prior) {
    if (work.closedAt || work.sentOutAt) throw new ConflictError("This delivery is already closed.");
    const graph = await graphOf(tx, type);
    const stage = graph?.stages.find(stage => stage.id === work.stageId);
    if (!graph || !stage || !isTerminal(graph, stage) || task.workProductStageId !== stage.id)
      throw new ConflictError("Send the deliverable from its delivery stage.");
    const held = holds && await holds.guardTaskWithin(tx, work.companyId, task, null, undefined, undefined, true);
    if (held) return { dispatch: false as const, invocationId: target.invocationId, revisionId: null, reconciled: false, held };
  }
  const revisionId = await currentDeliverableRevisionId(tx, work.companyId, work.id);
  if (prior && prior.deliveryRevisionId !== revisionId)
    throw new ConflictError("A previous delivery attempt belongs to a different revision.", { revisionId, deliveryRevisionId: prior.deliveryRevisionId });
  if (!revisionId) throw new ConflictError("Write the delivery revision before sending it.");
  const [version] = await tx.select({ body: documentRevisions.body, assetId: artifacts.assetId }).from(documentRevisions)
    .leftJoin(artifacts, eq(artifacts.id, documentRevisions.mediaArtifactId)).where(eq(documentRevisions.id, revisionId));
  // Older destinations can expose a conventional body or asset parameter. An ambiguous connector needs an explicit binding.
  const conventional = ["body", "text", "content", "assetId"].filter(key => Object.hasOwn(args, key));
  const materialArgument = binding?.bodyArgument ?? binding?.assetArgument ?? (conventional.length === 1 ? conventional[0] : null);
  if (!materialArgument) throw new ConflictError("Configure the connector argument for this delivery revision.");
  const useAsset = binding ? !!binding.assetArgument : materialArgument === "assetId";
  const material = useAsset ? version?.assetId : version?.body;
  if (material == null || args[materialArgument] !== material)
    throw new ConflictError("Send the exact material of the authorized revision.", { revisionId, materialArgument });
  if (prior) {
    const [retry] = await tx.select({ argumentsHash: toolInvocations.argumentsHash }).from(toolInvocations)
      .where(and(eq(toolInvocations.id, target.invocationId), eq(toolInvocations.companyId, work.companyId)));
    if (!retry || retry.argumentsHash !== prior.argumentsHash) throw new ConflictError("A previous delivery attempt used different destination arguments.");
    const evidence = await currentCompletionEvidence(tx, work.companyId, work);
    const reconciled = prior.status === "succeeded" || !!(evidence?.accepted && evidence.observation?.revisionId === prior.deliveryRevisionId);
    return { dispatch: false as const, invocationId: prior.id, revisionId: prior.deliveryRevisionId, reconciled };
  }
  const selected = await deliveryAuthorization(tx, work);
  if (!selected.revisionId) throw new ConflictError("Write the delivery revision before sending it.");
  const key = createHash("sha256").update([work.id, selected.revisionId, target.connectionId, target.name].join("/")).digest("hex");
  const outgoing = { ...args, [materialArgument]: material, ...(binding?.operationKeyArgument ? { [binding.operationKeyArgument]: key } : {}) };
  await tx.update(workProducts).set({ approvedRevisionId: selected.revisionId, deliveryAuthorization: selected }).where(eq(workProducts.id, work.id));
  const [claimed] = await tx.update(toolInvocations).set({ deliveryWorkProductId: work.id, deliveryRevisionId: selected.revisionId })
    .where(and(eq(toolInvocations.companyId, work.companyId), eq(toolInvocations.id, target.invocationId))).returning({ id: toolInvocations.id });
  if (!claimed) throw new ConflictError("The outbound invocation no longer exists.");
  return { dispatch: true as const, revisionId: selected.revisionId, outgoing };
}
