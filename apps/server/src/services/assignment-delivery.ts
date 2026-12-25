import { producerOf, sourceIds, validateSources } from "../repos/task-results";
import { type Released, notifyDelivery } from "./delivery-receipt";
import type { StageMoves } from "./stage-moves";
import type { RequestActor } from "../auth/current-actor";
import { listOpenBlockersForTask } from "../repos/task-relations";
import { assignmentPhase } from "../repos/runs";
import { SPEC, REVIEW, type ReviewRecord } from "../repos/assignment-review";
import { taskActivity, inboxSubjects, agents, routines, routineTriggers, teams, deliverableTypes, businessFunctions, documentRevisions, workProductLookbacks, tasks } from "@hindsightai/db";
import { isNotNull, ne, desc, inArray, notInArray, isNull, or } from "drizzle-orm";
import { directionHash } from "../repos/assignment-replies";
export { directionHash } from "../repos/assignment-replies";
import { mailRecipient } from "../repos/mail-recipient";
import { createHash } from "node:crypto";
import { and, eq, asc, sql, notExists } from "drizzle-orm";
import { taskResults as bindings, workProductRevisionSources as edges, requestReviewObligations as gates, documents, workProducts, artifacts, assets, type Executor } from "@hindsightai/db";
import type { DeliverySpecV1 } from "@hindsightai/shared";
import { ConflictError } from "../errors";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import type { TaskRow } from "../repos/tasks";

export { SPEC, REVIEW, type ReviewRecord } from "../repos/assignment-review";

export const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
export interface SpecRecord {
  spec: DeliverySpecV1;
  operationId: string;
  reason: string;
  baseRevisionId: string | null;
}
export async function deliveryDocument<T>(tx: Executor, task: TaskRow, key: string) {
  const doc = await findDocumentByOwnerKey(tx, task.companyId, "task", task.id, key);
  if (!doc?.currentRevisionId) return null;
  const rev = await findRevisionById(tx, task.companyId, doc.currentRevisionId);
  if (!rev) throw new ConflictError("Missing delivery record");
  return { revisionId: rev.id, value: JSON.parse(rev.body) as T };
}

// Task detail only needs links. Do not load or parse delivery contracts,
// bodies, or media files when someone opens a task.
export function taskResults(tx: Executor, task: TaskRow) {
  return tx.select({ id: workProducts.id, title: workProducts.title }).from(bindings)
    .innerJoin(workProducts, eq(workProducts.id, bindings.workProductId))
    .where(and(eq(bindings.companyId, task.companyId), eq(bindings.taskId, task.id),
      eq(workProducts.companyId, task.companyId), eq(workProducts.businessFunctionId, task.businessFunctionId!),
      isNull(workProducts.stopReason)))
    .orderBy(asc(workProducts.id));
}

// Validation, release and the receipt share the closing task transaction.
export async function finishAssignment(tx: Executor, task: TaskRow, actor: RequestActor,
  moves: Pick<StageMoves, "afterTaskDoneWithin">, openFile?: (id: string) => Promise<ReadableStream<Uint8Array>>) {
  if (!task.businessFunctionId || task.conversationAgentId || task.workProductId) return;
  const delivery = await prepareDelivery(tx, task, openFile);
  if (!delivery) return;
  const [subject] = await tx.select({ taskId: inboxSubjects.taskId }).from(inboxSubjects).where(and(
    eq(inboxSubjects.companyId, task.companyId), eq(inboxSubjects.assignmentId, task.id)));
  if (subject && (await listOpenBlockersForTask(tx, task.companyId, task.id)).some(b => b.id === subject.taskId))
    throw new ConflictError("The requester paused this assignment.");
  const own = delivery.results.filter(item => !item.reference);
  await moves.afterTaskDoneWithin(tx, task, actor, { reviewed: delivery.reviewed, results: own });
  const released = delivery.results.flatMap(item => item.revisionId && item.visible ? [{
    title: item.title, workProductId: item.workProductId, revisionId: item.revisionId, mediaArtifactId: item.mediaArtifactId,
  }] : []);
  if (subject) await notifyDelivery(tx, task, subject.taskId, released, delivery.results.length ? undefined : delivery.spec);
  if (own.length) await collectResults(tx, task, own, released, delivery.reviewed);

}

async function prepareDelivery(tx: Executor, task: TaskRow, openFile?: (id: string) => Promise<ReadableStream<Uint8Array>>) {
  const reviewed = !!(await assignmentPhase(tx, task.companyId, task.id));
  if (!reviewed && !(await taskResults(tx, task)).length) return null;
  const inventory = await deliveryInventory(tx, task, true);
  const results = inventory.items.filter(item => !item.stopped && (reviewed || !item.closed || item.changed));
  if (!reviewed && !results.length) return null;
  if (results.some(item => !item.readable)) throw new ConflictError("Save each result in the required format before finishing.");
  if (reviewed) {
    const review = (await deliveryDocument<ReviewRecord>(tx, task, REVIEW))?.value;
    if (review?.status !== "accepted") throw new ConflictError("Delivery review is required before closing.");
    const current = await inspectDelivery(tx, task, inventory);
    if (current.snapshot !== review.snapshot) throw new ConflictError("Delivery changed. Request a fresh review.");
  }
  for (const item of results) {
    if (!item.file) continue;
    try {
      if (!openFile) throw new Error("Missing file store");
      const reader = (await openFile(item.file.assetId)).getReader();
      const hash = createHash("sha256");
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        hash.update(part.value);
      }
      if (hash.digest("hex") !== item.file.sha256) throw new Error("File changed");
    } catch {
      throw new ConflictError("Restore the reviewed file for " + item.key);
    }
  }
  return { results, reviewed, spec: inventory.spec };
}

export async function deliveryInventory(tx: Executor, task: TaskRow, lock = false) {
  const record = await deliveryDocument<SpecRecord>(tx, task, SPEC);
  const spec = record?.value.spec;
  const query = tx.select({ product: workProducts, binding: bindings,
      requiredMedia: sql<string | null>`(select dt.deliverable_media from ${deliverableTypes} dt where dt.id = ${workProducts.typeId})`,
    }).from(bindings).innerJoin(workProducts, and(eq(workProducts.id, bindings.workProductId),
      eq(workProducts.companyId, task.companyId)))
    .where(and(eq(bindings.companyId, task.companyId), eq(bindings.taskId, task.id))).orderBy(asc(workProducts.id));
  const products = await (lock ? query.for("update") : query);
  const items = [];
  for (const { product, requiredMedia, binding } of products) {
    const key = binding.resultKey;
    const reference = binding.bindingKind === "reference";
    if (product.businessFunctionId !== task.businessFunctionId || (!reference && product.createdByTaskId !== task.id))
      throw new ConflictError("Result belongs to another assignment.");
    const doc = await findDocumentByOwnerKey(tx, task.companyId, "work_product", product.id, "deliverable");
    const id = binding.referencedRevisionId ?? doc?.currentRevisionId;
    const rev = id ? await findRevisionById(tx, task.companyId, id) : null;
    if (rev && rev.documentId !== doc?.id) throw new ConflictError("Result revision belongs to another document.");
    const [gate] = id ? await tx.select({ id: gates.threadId }).from(gates).where(and(eq(gates.companyId, task.companyId),
      eq(gates.workProductId, product.id), eq(gates.revisionId, id), inArray(gates.status, ["ready", "approved", "revising"]))) : [];
    const visible = !gate && !product.stopReason && !product.sentOutAt && !product.finalPolicyId && !product.deliveryAuthorization;
    if (reference && (!visible || !rev || product.approvedRevisionId !== id || !product.closedAt))
      throw new ConflictError("Referenced result changed. Refresh the delivery.");
    const [asset] = rev?.mediaArtifactId
      ? await tx
          .select({ assetId: assets.id, sha256: assets.sha256, filename: assets.originalFilename, contentType: assets.contentType })
          .from(artifacts)
          .innerJoin(assets, eq(assets.id, artifacts.assetId))
          .where(and(eq(artifacts.id, rev.mediaArtifactId), eq(artifacts.workProductId, product.id), eq(assets.companyId, task.companyId)))
      : [];

    const file = asset && { assetId: asset.assetId, sha256: asset.sha256, filename: asset.filename };
    const matches = !requiredMedia || (!!asset && (requiredMedia === "file" || asset.contentType.startsWith(requiredMedia + "/")));
    items.push({
      key, reference, producerTaskId: product.createdByTaskId, visible, changed: product.approvedRevisionId !== id, mediaArtifactId: rev?.mediaArtifactId ?? null,
      sourceRevisionIds: id ? await sourceIds(tx, task.companyId, id) : [],
      title: product.title,
      workProductId: product.id,
      revisionId: rev?.id ?? null,
      file: file ?? null,
      readable: matches && !!rev && (rev.mediaArtifactId ? !!file : !!rev.body.trim()),
      stopped: !!product.stopReason,
      closed: !!product.closedAt,
    });
  }
  return {
    untracked: (await tx.select({ id: workProducts.id }).from(workProducts).where(and(
      eq(workProducts.companyId, task.companyId), eq(workProducts.createdByTaskId, task.id), isNull(workProducts.stopReason),
      notExists(tx.select({ key: bindings.resultKey }).from(bindings).where(and(eq(bindings.companyId, task.companyId),
        eq(bindings.taskId, task.id), eq(bindings.workProductId, workProducts.id))))))).map(row => row.id),
    spec: spec ?? null,
    revisionId: record?.revisionId ?? null,
    items,
  };
}

// Check live state at submission, acceptance and closure. A charter or proposed schedule is not execution.
async function verifyOperations(tx: Executor, task: TaskRow, spec: DeliverySpecV1) {
  if (!spec.agentIds?.length && !spec.routineIds?.length) return;
  const [team] = await tx.select({ id: teams.id, lead: teams.leadAgentId }).from(businessFunctions)
    .innerJoin(teams, and(eq(teams.id, businessFunctions.teamId), eq(teams.companyId, task.companyId)))
    .where(and(eq(businessFunctions.companyId, task.companyId), eq(businessFunctions.id, task.businessFunctionId!)));
  if (!team) throw new ConflictError("No team for this function.");
  const active = and(eq(agents.companyId, task.companyId), eq(agents.teamId, team.id), eq(agents.status, "active"), isNull(agents.pausedAt));
  if (spec.agentIds?.length) {
    const staff = await tx.select({ id: agents.id }).from(agents).where(and(active,
      inArray(agents.id, spec.agentIds), team.lead ? ne(agents.id, team.lead) : undefined,
      task.assigneeId ? ne(agents.id, task.assigneeId) : undefined));
    if (staff.length !== spec.agentIds.length) throw new ConflictError("Supply distinct active team members other than the lead.");
  }
  if (spec.routineIds?.length) {
    const scheduled = await tx.selectDistinct({ id: routines.id, name: routines.name, keptKey: routines.keptKey }).from(routines)
      .innerJoin(agents, and(eq(agents.id, routines.agentId), active))
      .innerJoin(routineTriggers, and(eq(routineTriggers.routineId, routines.id), eq(routineTriggers.companyId, task.companyId),
        eq(routineTriggers.enabled, true), eq(routineTriggers.kind, "schedule"), isNotNull(routineTriggers.nextDueAt)))
      .where(and(eq(routines.companyId, task.companyId), eq(routines.businessFunctionId, task.businessFunctionId!),
        inArray(routines.id, spec.routineIds), eq(routines.enabled, true)));
    const builtIn = scheduled.filter(row => row.keptKey !== null);
    if (builtIn.length) {
      throw new ConflictError(`Remove built-in routines from the delivery specification: ${builtIn.map(row => row.name).join(", ")}. Keep them enabled. Only team-created routines count toward delivery.`,
        { builtInRoutineIds: builtIn.map(row => row.id) });
    }
    if (scheduled.length !== spec.routineIds.length)
      throw new ConflictError("Each routine needs a live schedule and an active owner on this team.");
  }
}

export async function inspectDelivery(tx: Executor, task: TaskRow, inventory: Awaited<ReturnType<typeof deliveryInventory>>) {
  const { spec, items, revisionId } = inventory;
  if (!spec || !revisionId) throw new ConflictError("Missing delivery specification.");
  await verifyOperations(tx, task, spec);
  const promised = await tx.select({ id: tasks.id, identifier: tasks.identifier, status: tasks.status })
    .from(tasks).innerJoin(taskActivity, and(eq(taskActivity.companyId, task.companyId),
      eq(taskActivity.taskId, tasks.id), eq(taskActivity.kind, "created")))
    .where(and(eq(tasks.companyId, task.companyId), eq(tasks.parentTaskId, task.id), ne(tasks.status, "cancelled"),
      sql`${taskActivity.data}->>'resultAudience' = 'recipient'`));
  for (const child of promised)
    if (child.status !== "done" || !items.some(i => i.reference && i.producerTaskId === child.id && i.readable))
      throw new ConflictError("Waiting for the promised result from " + child.identifier);
  if (inventory.untracked.length) throw new ConflictError("Resolve untracked assignment results before review.");
  for (const output of spec.outputs) {
    const found = items.filter((i) => i.key === output.key);
    if (found.length !== 1 || !found[0]?.readable || found[0].stopped || found[0].title !== output.title)
      throw new ConflictError("Missing, mismatched or unreadable result: " + output.key);
    if (!found[0].reference && digest(output.sourceRevisionIds) !== digest(found[0].sourceRevisionIds))
      throw new ConflictError("Save the result with the current sources for " + output.key);
    await validateSources(tx, task.companyId, task.id, output.sourceRevisionIds);
  }
  for (const item of items)
    if (!item.reference && !item.stopped && !spec.outputs.some((o) => o.key === item.key))
      throw new ConflictError("Account for or stop the superseded draft: " + item.key);
  const direction = await directionHash(tx, task);
  return {
    direction,
    snapshot: digest([direction, inventory]),
    specRevisionId: revisionId,
    inventory: items
      .filter((i) => !i.stopped)
      .map((i) => ({ key: i.key, ...(i.reference && {reference:true}), workProductId: i.workProductId, revisionId: i.revisionId, sha256: i.file?.sha256 ?? null })),
  };
}

export async function resultOrigin(tx: Executor, work: typeof workProducts.$inferSelect) {
  if (!work.createdByTaskId || (await producerOf(tx, work.companyId, work.id))?.mode !== "assignment") return undefined;
  const [task] = await tx
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.id, work.createdByTaskId),
        eq(tasks.companyId, work.companyId),
        eq(tasks.businessFunctionId, work.businessFunctionId),
        isNull(tasks.conversationAgentId),
        isNull(mailRecipient),
      ),
    );
  if (!task) return undefined;
  const id = work.approvedRevisionId ?? (await findDocumentByOwnerKey(tx, work.companyId, "work_product", work.id, "deliverable"))?.currentRevisionId;
  const sources = id ? await tx.select({ id: documents.id, title: documents.title }).from(edges)
    .innerJoin(documentRevisions, and(eq(documentRevisions.id, edges.sourceRevisionId), eq(documentRevisions.companyId, task.companyId)))
    .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
    .where(and(eq(edges.companyId, task.companyId), eq(edges.outputRevisionId, id), eq(documents.companyId, task.companyId),
      eq(documents.ownerKind, "task"), eq(documents.ownerId, task.id), notInArray(documents.key, [SPEC, REVIEW])))
    .orderBy(asc(edges.ordinal)) : [];
  return { identifier: task.identifier, sources };
}

// Only accepted team findings. A function moved to another team cannot inherit its old reports.
export async function priorFindings(tx: Executor, companyId: string, functionId: string) {
  const cases = workProductLookbacks;
  return tx
    .select({ workProductId: cases.workProductId, revisionId: cases.reportRevisionId, finding: documentRevisions.body })
    .from(cases)
    .innerJoin(
      businessFunctions,
      and(
        eq(businessFunctions.id, cases.businessFunctionId),
        eq(businessFunctions.teamId, cases.teamId),
        or(isNull(businessFunctions.lookbacksEnabled), eq(businessFunctions.lookbacksEnabled, true)),
        eq(businessFunctions.companyId, companyId),
      ),
    )
    .innerJoin(documentRevisions, and(eq(documentRevisions.id, cases.reportRevisionId), eq(documentRevisions.companyId, companyId)))
    .where(and(eq(cases.companyId, companyId), eq(cases.businessFunctionId, functionId), isNull(cases.retiredReason), eq(cases.disposition, "finding")))
    .orderBy(desc(cases.closedAt))
    .limit(3)
    .then((rows) => rows.map((row) => ({ ...row, finding: row.finding.slice(0, 1500) })));
}

async function collectResults(tx: Executor, task: TaskRow, own: Awaited<ReturnType<typeof deliveryInventory>>["items"],
  released: Released[], reviewed: boolean) {
  if (!task.businessFunctionId || !released.length) return;
  const [created] = await tx.select({ data: taskActivity.data }).from(tasks)
    .innerJoin(taskActivity, and(eq(taskActivity.companyId, task.companyId), eq(taskActivity.taskId, tasks.id),
      eq(taskActivity.kind, "created")))
    .where(and(eq(tasks.id, task.id), eq(tasks.companyId, task.companyId),
      isNull(mailRecipient), isNull(tasks.conversationAgentId)));
  if (!created) return;
  // A correction belongs to its original recipient even after transfer or detachment.
  const recipients = await tx.selectDistinct({ id: bindings.taskId }).from(bindings).where(and(
    eq(bindings.companyId, task.companyId), eq(bindings.bindingKind, "reference"),
    inArray(bindings.workProductId, released.map(link => link.workProductId))));
  if (recipients.length > 1) throw new ConflictError("Results have conflicting delivery destinations.");
  const destination = recipients[0]?.id ?? (created.data.resultAudience === "recipient" ? task.parentTaskId : null);
  if (!destination) return;
  const [parent] = await tx.select().from(tasks).where(and(eq(tasks.id, destination),
    eq(tasks.companyId, task.companyId), eq(tasks.businessFunctionId, task.businessFunctionId),
    isNull(tasks.conversationAgentId), isNull(mailRecipient), ne(tasks.status, "cancelled"))).for("update");
  if (!parent || !(await assignmentPhase(tx, task.companyId, parent.id)))
    throw new ConflictError("The receiving assignment is no longer available.");
  const changed: Released[] = [];
  for (const item of own) {
    const link = released.find(r => r.workProductId === item.workProductId);
    if (!link) continue;
    const key = "ref-" + digest([task.id, item.key]).slice(0, 48);
    const match = and(eq(bindings.companyId, task.companyId), eq(bindings.taskId, parent.id), eq(bindings.resultKey, key));
    const [prior] = await tx.select().from(bindings).where(match).for("update");
    if (!prior) {
      if (parent.status === "done") continue;
      await tx.insert(bindings).values({ companyId: task.companyId, taskId: parent.id, resultKey: key,
        workProductId: link.workProductId, bindingKind: "reference", referencedRevisionId: link.revisionId });
    } else {
      if (prior.bindingKind !== "reference" || prior.workProductId !== link.workProductId)
        throw new ConflictError("Conflicting result key.");
      if (prior.referencedRevisionId === link.revisionId) continue;
      if (parent.status === "done" && !reviewed) throw new ConflictError("Review the correction before replacing a delivered reference.");
      await tx.update(bindings).set({ referencedRevisionId: link.revisionId }).where(match);
      changed.push(link);
    }
  }
  if (parent.status === "done" && changed.length) {
    const [subject] = await tx.select().from(inboxSubjects).where(and(eq(inboxSubjects.companyId, parent.companyId),
      eq(inboxSubjects.assignmentId, parent.id)));
    if (subject) await notifyDelivery(tx, parent, subject.taskId, changed);
  }
}
