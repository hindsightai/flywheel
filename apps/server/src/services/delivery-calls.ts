import type { DeliveryScope, EvidenceDefinition } from "@hindsightai/shared";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { deliveryScopeForProduct } from "./delivery-scope";
import type { StageMoves } from "./stage-moves";
import { recordDeliveryEvidence } from "./work-evidence";
import { createHash } from "node:crypto";
import { artifacts, assets, browserSessions, evidenceTypeVersions, pipelineStages, tasks, type Executor, documentRevisions, toolInvocations, workProducts, type Tx } from "@hindsightai/db";
import { and, eq, isNull, isNotNull, notInArray, sql } from "drizzle-orm";
import { ConflictError } from "../errors";
import { currentCompletionEvidence, policyFor } from "../repos/completion-evidence";
import { currentDeliverableRevisionId } from "../repos/work-product-reads";
import { findTask } from "../repos/tasks";
import { findWorkProduct, isTerminal } from "../repos/work-products";
import type { TaskService, TaskHoldSeam } from "./tasks";
import { deliveryAuthorization, type TaskHold } from "./rule-holds";
import { graphOf, typeOf } from "./stage-graph";

interface DeliveryProof {
  companyId: string; workProductId: string;
  key: string; hash: string | null; scope: DeliveryScope; invocationId: string; revisionId: string;
}
type Claim = {
  proof?: DeliveryProof;
  browserDelivery?: BrowserDelivery | undefined;
} & ({ dispatch: true; outgoing: Record<string, unknown>; revisionId: string } |
  { dispatch: false; invocationId: string; revisionId: string | null; reconciled: boolean; held?: TaskHold;
    lookup?: { name: string; arguments: Record<string, unknown> } | undefined });
interface Target {
  agentId?: string | null;
  upstreamToolName?: string;
  companyId: string;
  taskId: string | null;
  connectionId: string;
  invocationId: string;
  name: string;
}

/** Persist the dispatch before calling the destination. A process crash leaves an uncertain claim for reconciliation. */
export async function claimDeliveryCall(tx: Tx, target: Target, args: Record<string, unknown>, holds?: TaskHoldSeam, publishes = false): Promise<Claim | null> {
  async function declaredForDelivery() {
    const [row] = await tx.select({ id: evidenceTypeVersions.id }).from(evidenceTypeVersions).where(and(eq(evidenceTypeVersions.companyId, target.companyId),
      sql`${evidenceTypeVersions.definition} #>> '{deliveryTool,connectionId}' = ${target.connectionId}`,
      sql`${evidenceTypeVersions.definition} #>> '{deliveryTool,name}' = ${target.name}`)).limit(1);
    return !!row;
  }
  const task = target.taskId ? await findTask(tx, target.companyId, target.taskId) : null;
  if (!task?.workProductId) {
    if (publishes || target.upstreamToolName === "browser_deliver_revision" || await declaredForDelivery()) throw new ConflictError("Identify the work product and its assigned delivery task.");
    return null;
  }
  const work = await findWorkProduct(tx, target.companyId, task.workProductId, { lock: true });
  if (!work) return null;
  const policy = await policyFor(tx, target.companyId, work);
  const declared = policy?.definition.deliveryTool;
  const binding = declared?.connectionId === target.connectionId && declared.name === target.name ? declared : null;
  const browser = target.upstreamToolName === "browser_deliver_revision";
  const scope = await deliveryScopeForProduct(tx, work);
  if (scope && (target.upstreamToolName === "browser_continue" || (target.upstreamToolName === "browser_start" && Object.hasOwn(args, "task"))))
    throw new ConflictError("Use the scoped delivery operation to change the destination on this product.");
  if (!binding && !publishes && !browser) {
    if (await declaredForDelivery()) throw new ConflictError("Use the operation and work product authorized for this destination.");
    return null;
  }
  if (scope && policy) return scopedClaim(tx, target, args, work, task, scope, policy, holds);
  if (browser || (publishes && !binding)) throw new ConflictError("Declare the operation and destination before dispatch.");
  const type = await typeOf(tx, work.companyId, work.typeId);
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
/** Run a conversation's delivery under the same stage assignment and tool permissions as its normal task. */
export async function resolveDeliveryExecutionTask(tx: Executor, companyId: string, agentId: string, workProductId: string,
  create?: { tasks: Pick<TaskService, "createWithin">; name: string }) {
  const work = await findWorkProduct(tx, companyId, workProductId, { lock: !!create });
  if (!work?.stageId || work.stopReason || work.closedAt || work.sentOutAt) throw new ConflictError("Choose an open product at its delivery stage.");
  const [task, second] = await tx.select({ id: tasks.id, assigneeKind: tasks.assigneeKind, assigneeId: tasks.assigneeId }).from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, work.id), eq(tasks.workProductStageId, work.stageId),
      eq(tasks.waitsForStage, false), notInArray(tasks.status, ["done", "cancelled"]))).limit(2);
  if (!second && task?.assigneeKind === "agent" && task.assigneeId === agentId) return task.id;
  if (!task && create && work.deliveryAuthorization?.scope && work.deliveryAuthorization.revisionId) {
    const [stage] = await tx.select().from(pipelineStages).where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.id, work.stageId)));
    const policy = await policyFor(tx, companyId, work);
    const scope = await deliveryScopeForProduct(tx, work);
    if (stage?.ownerAgentId === agentId && scope?.actor === "stage_owner" && isDeepStrictEqual(work.deliveryAuthorization.scope, scope) &&
      (scope.method === "browser" ? create.name.endsWith("__browser_deliver_revision") : policy?.definition.deliveryTool?.name === create.name) &&
      work.deliveryAuthorization.revisionId === await currentDeliverableRevisionId(tx, companyId, work.id)) {
      const execution = await create.tasks.createWithin(tx, companyId, {
        title: `Deliver ${work.title}`.slice(0, 200), description: `Deliver the approved revision to ${scope.destination} (${scope.account}).`,
        status: "todo", priority: 0, assignee: { kind: "agent", id: agentId }, parentTaskId: null, dueDate: null,
        businessFunctionId: work.businessFunctionId,
      }, { kind: "agent", id: agentId }, { workProduct: { id: work.id, stageId: work.stageId }, silentAssign: true });
      return execution.id;
    }
  }
  throw new ConflictError("Delivery requires one active product-linked stage task assigned to you.");
}

export interface BrowserDelivery {
  sessionId: string; identityId: string; knownRemoteUrl?: string; body: string; operationKey: string; scope: DeliveryScope;
  form: NonNullable<NonNullable<EvidenceDefinition["delivery"]>["browser"]>;
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

async function scopedClaim(tx: Tx, target: Target, args: Record<string, unknown>, work: typeof workProducts.$inferSelect,
  task: NonNullable<Awaited<ReturnType<typeof findTask>>>, scope: DeliveryScope, policy: NonNullable<Awaited<ReturnType<typeof policyFor>>>,
  holds?: TaskHoldSeam) {
  if (!target.agentId || task.assigneeKind !== "agent" || task.assigneeId !== target.agentId ||
    await resolveDeliveryExecutionTask(tx, work.companyId, target.agentId, work.id) !== task.id)
    throw new ConflictError("The assigned delivery actor must execute this operation.");
  if (scope.method === "blocked") throw new ConflictError(scope.blocker!, { deliveryAccess: true, scope, taskId: task.id });
  const binding = policy.definition.deliveryTool;
  const browser = target.upstreamToolName === "browser_deliver_revision";
  if (scope.connectionId !== target.connectionId || (browser ? scope.method !== "browser" :
    scope.method !== "connector" || binding?.name !== target.name)) throw new ConflictError("This delivery method or operation is outside the authorized scope.");
  const revisionId = await currentDeliverableRevisionId(tx, work.companyId, work.id);
  if (!revisionId) throw new ConflictError("Write the delivery revision first.");
  if (!work.stageId || task.workProductStageId !== work.stageId || task.waitsForStage || work.closedAt || work.sentOutAt)
    throw new ConflictError("The current delivery stage must be open.");
  const held = holds && await holds.guardTaskWithin(tx, work.companyId, task, null, undefined, undefined, true);
  if (held) return { dispatch: false as const, invocationId: target.invocationId, revisionId, reconciled: false, held };
  const selected = await deliveryAuthorization(tx, work);
  if (selected.revisionId !== revisionId || !isDeepStrictEqual(selected.scope, scope)) throw new ConflictError("The delivery authorization changed.");
  const [version] = await tx.select({ body: documentRevisions.body, assetId: artifacts.assetId, assetHash: assets.sha256 })
    .from(documentRevisions).leftJoin(artifacts, eq(artifacts.id, documentRevisions.mediaArtifactId))
    .leftJoin(assets, eq(assets.id, artifacts.assetId)).where(eq(documentRevisions.id, revisionId));
  if (!version) throw new ConflictError("The approved material is missing.");
  const material = binding?.assetArgument && !browser ? version.assetId : version.body;
  if (material === null) throw new ConflictError("The approved file is missing.");
  const key = sha256(JSON.stringify([work.id, revisionId, scope.planRevisionId, scope.policyId, scope.destination, scope.account, scope.operation]));
  const hash = binding?.assetArgument && !browser ? version.assetHash : sha256(material);
  const proof = { companyId: work.companyId, workProductId: work.id, key, hash, scope, invocationId: target.invocationId, revisionId };
  const outgoing: Record<string, unknown> = {};
  let browserDelivery: BrowserDelivery | undefined;
  if (browser) {
    if (Object.keys(args).some(k => k !== "sessionId") || typeof args.sessionId !== "string" || !scope.identityId || !policy.definition.delivery?.browser)
      throw new ConflictError("Give the signed-in session for this delivery.");
    const [session] = await tx.select({ id: browserSessions.id }).from(browserSessions).where(and(
      eq(browserSessions.id, args.sessionId), eq(browserSessions.companyId, work.companyId), eq(browserSessions.agentId, target.agentId),
      eq(browserSessions.taskId, task.id), eq(browserSessions.connectionId, target.connectionId), eq(browserSessions.identityId, scope.identityId),
      eq(browserSessions.profileQuarantined, false), eq(browserSessions.status, "running")));
    if (!session) throw new ConflictError("Open the assigned browser account for this product's delivery task.", { deliveryAccess: true });
    const form = policy.definition.delivery.browser;
    const recordId = form.recordIdField ? work.fields[form.recordIdField] : null;
    if (form.recordIdField && (typeof recordId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(recordId)))
      throw new ConflictError("Set the configured stable record identifier on this work product before delivery.");
    const knownRemoteUrl = typeof recordId === "string" ? new URL(form.receiptPathPrefix + recordId, form.formUrl).href : null;
    browserDelivery = { ...(knownRemoteUrl ? { knownRemoteUrl } : {}), sessionId: session.id, identityId: scope.identityId, body: material, operationKey: key, scope, form: policy.definition.delivery.browser };
  } else {
    const materialArgument = binding?.assetArgument ?? binding?.bodyArgument;
    if (!binding || !materialArgument || !binding.destinationArgument || !binding.accountArgument) throw new ConflictError("Bind the outgoing material, destination and account.");
    Object.assign(outgoing, { [materialArgument]: material, [binding.destinationArgument]: scope.destination, [binding.accountArgument]: scope.account });
    if (binding.operationKeyArgument) outgoing[binding.operationKeyArgument] = key;
    if (Object.entries(args).some(([k, v]) => !Object.hasOwn(outgoing, k) || outgoing[k] !== v))
      throw new ConflictError("Send only the material and arguments bound to this operation.");
  }
  const [prior] = await tx.select().from(toolInvocations).where(eq(toolInvocations.deliveryKey, key));
  if (prior && browserDelivery && (prior.argumentsSummary?.deliveryRemoteReference ?? null) !== (browserDelivery.knownRemoteUrl ?? null))
    throw new ConflictError("The remote identity changed after the previous attempt. Inspect the original destination before retrying.");
  if (prior) return { dispatch: false as const, invocationId: prior.id, revisionId, reconciled: !!prior.deliveryVerification,
    proof: { ...proof, invocationId: prior.id }, browserDelivery, lookup: binding?.lookupTool && binding.operationKeyArgument
      ? { name: binding.lookupTool, arguments: { [binding.operationKeyArgument]: key } } : undefined };
  const [uncertain] = await tx.select({ id: toolInvocations.id }).from(toolInvocations)
    .where(and(eq(toolInvocations.deliveryWorkProductId, work.id), isNotNull(toolInvocations.deliveryScope), isNull(toolInvocations.deliveryVerification))).limit(1);
  if (uncertain) throw new ConflictError("Resolve the earlier uncertain delivery before starting another operation.", { invocationId: uncertain.id });
  await tx.update(workProducts).set({ deliveryAuthorization: selected, approvedRevisionId: revisionId, finalPolicyId: policy.policyId }).where(eq(workProducts.id, work.id));
  const [claimed] = await tx.update(toolInvocations).set({ ...(browserDelivery?.knownRemoteUrl ? {
      argumentsSummary: sql`coalesce(${toolInvocations.argumentsSummary}, '{"keys":[],"bytes":0}'::jsonb) || jsonb_build_object('deliveryRemoteReference', ${browserDelivery.knownRemoteUrl}::text)`,
    } : {}), deliveryScope: scope, deliveryKey: key, deliveryRevisionId: revisionId, deliveryWorkProductId: work.id })
    .where(and(eq(toolInvocations.companyId, work.companyId), eq(toolInvocations.id, target.invocationId), eq(toolInvocations.agentId, target.agentId),
      eq(toolInvocations.taskId, task.id), eq(toolInvocations.connectionId, target.connectionId), isNull(toolInvocations.deliveryWorkProductId))).returning({ id: toolInvocations.id });
  if (!claimed) throw new ConflictError("The outbound invocation no longer matches the authorized task.");
  return { dispatch: true as const, revisionId, outgoing, proof, browserDelivery };
}

const remoteReceipt = z.object({
  operation: z.string(), account: z.string(), destination: z.string(), operationKey: z.string().optional(),
  contentSha256: z.string(), remoteReference: z.string().trim().min(1).max(1000),
  values: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])).optional(),
});
export async function verifyDeliveryResult(tx: Tx, applyOutcome: StageMoves["applyOutcomeWithin"], proof: DeliveryProof, result: unknown, lookup = false) {
  const envelope = z.object({ structuredContent: z.unknown().optional(), isError: z.boolean().optional() }).safeParse(result);
  if (envelope.success && envelope.data.isError) return false;
  const receipt = remoteReceipt.safeParse(envelope.success ? envelope.data.structuredContent ?? result : result);
  if (!receipt.success) return false;
  const r = receipt.data;
  if (r.operation !== proof.scope.operation || r.account !== proof.scope.account || r.destination !== proof.scope.destination ||
      r.contentSha256 !== proof.hash || ((lookup || r.operationKey !== undefined) && r.operationKey !== proof.key)) return false;
  // Match dispatch lock order. Recheck the binding after acquiring both locks.
  const work = await findWorkProduct(tx, proof.companyId, proof.workProductId, { lock: true });
  if (!work) return false;
  const [claim] = await tx.select().from(toolInvocations).where(and(eq(toolInvocations.id, proof.invocationId), eq(toolInvocations.deliveryKey, proof.key))).for("update");
  if (claim?.deliveryWorkProductId !== work.id || claim.companyId !== work.companyId || !claim.agentId || !isDeepStrictEqual(claim.deliveryScope, proof.scope)) return false;
  if (claim.deliveryVerification) return claim.deliveryVerification.remoteReference === r.remoteReference;
  const now = new Date();
  if (!await recordDeliveryEvidence(tx, claim, proof.scope, r, now)) return false;
  await tx.update(toolInvocations).set({ deliveryVerification: { remoteReference: r.remoteReference, verifiedAt: now.toISOString() } }).where(eq(toolInvocations.id, claim.id));
  await applyOutcome(tx, work, { kind: "verification", taskId: claim.taskId });
  return true;
}

export async function recordDeliveryBlocker(tx: Tx, target: Target, message: string) {
  if (!target.taskId || !target.agentId) return;
  const task = await findTask(tx, target.companyId, target.taskId);
  if (!task?.workProductId || task.assigneeKind !== "agent" || task.assigneeId !== target.agentId) return;
  const work = await findWorkProduct(tx, target.companyId, task.workProductId, { lock: true });
  const grant = work?.deliveryAuthorization;
  if (!work || !grant?.scope || task.workProductStageId !== work.stageId || grant.scope.connectionId !== target.connectionId ||
    grant.revisionId !== await currentDeliverableRevisionId(tx, work.companyId, work.id)) return;
  const policy = await policyFor(tx, work.companyId, work);
  if (grant.scope.method === "browser" ? target.upstreamToolName !== "browser_deliver_revision" : target.name !== policy?.definition.deliveryTool?.name) return;
  await tx.update(workProducts).set({ deliveryAuthorization: { ...grant, blocker: message } }).where(eq(workProducts.id, work.id));
}
