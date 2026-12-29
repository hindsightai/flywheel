import { ArtifactInspection } from "@hindsightai/shared";
import { matchesRequiredMedia } from "./artifact-inspection";
import { lookbackDuty } from "../repos/lookback-duty";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, notExists, or, sql } from "drizzle-orm";
import {
  agents, artifacts, assets, runs, businessFunctions, deliverableTypes, documentRevisions, documents,
  requestReviewObligations as gates, routines, routineTriggers, taskActivity, taskResults as bindings,
  tasks, teams, workProductLookbacks, workProductRevisionSources as edges, workProducts, type Executor,
} from "@hindsightai/db";
import type { FunctionDashboardLifecycle, AssignmentEffect, DeliveryAction, DeliverySpecV1 } from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, ValidationError } from "../errors";
import { activeMember, responsibilityEvidence } from "../repos/responsibility-evidence";
import { assertNoOutstandingReturns } from "./delegation";
import { deliveryOrigin, responsibilityCreation, usesDelivery } from "../repos/assignment-origin";
import { loadTurnFacts } from "../repos/assignment-replies";
import {
  SPEC, REVIEW, decisionRecordsAtClose, readSpec, readReview, readHandoffSpec, outsideDeliveryRecords, type ReviewRecord, type SpecRecord,
} from "../repos/assignment-review";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { mailRecipient } from "../repos/mail-recipient";
import { findRunById, mergeMarks } from "../repos/runs";
import { listOpenBlockersForTask } from "../repos/task-relations";
import { producerOf, validateSources } from "../repos/task-results";
import { findTask, lockTask, type TaskRow } from "../repos/tasks";
import { classifyExecution } from "../runtime/execution-policy";
import { historicalAcceptance, decideResponse, deliveryState, deliveryTransition, projectTurns, continuation, type TurnEvent } from "./assignment-lifecycle";
import { deliveryThread, notifyDelivery, notifyDeliveryGap, type Released } from "./delivery-receipt";
import type { DocumentService } from "./documents";
import type { StageMoves } from "./stage-moves";
import { ensureTaskWake, type WakeService } from "./wakes";

const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

export async function executionForTask(db: Executor, companyId: string, taskId: string, loaded?: TaskRow, runId?: string) {
  const review = await lookbackDuty(db, companyId, taskId);
  if (review) {
    if (review.disposition) throw new ConflictError("Lookback is no longer active.");
    const lookback = { workProductId: review.workProductId, generation: review.generation };
    if (runId) await mergeMarks(db, runId, { lookback });
    return { kind: "lookback", skillMode: "lookback", ...lookback } as const;
  }
  const origin = await deliveryOrigin(db, companyId, taskId);
  if (origin === "ordinary" || origin === "legacy-direct") return classifyExecution(origin);
  const task = loaded ?? await findTask(db, companyId, taskId);
  if (!task) throw new ConflictError("Missing assignment");
  const { duty: phase, generation, direction } = await readState(db, task);
  if (runId) await mergeMarks(db, runId, { assignment: { phase, generation, direction } });
  return classifyExecution(origin, phase, generation);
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
  moves: Pick<StageMoves, "afterTaskDoneWithin" | "applyOutcomeWithin">, openFile?: (id: string) => Promise<ReadableStream<Uint8Array>>) {
  if (!task.businessFunctionId || task.conversationAgentId || task.workProductId) return;
  const destination = await deliveryDestination(tx, task);
  const delivery = await prepareDelivery(tx, task, openFile);
  if (!delivery) return;
  const subject = await deliveryThread(tx, task);
  if (subject && (await listOpenBlockersForTask(tx, task.companyId, task.id)).some(b => b.id === subject.taskId))
    throw new ConflictError("The requester paused this assignment.");
  const own = delivery.results.filter(item => !item.reference);
  await moves.afterTaskDoneWithin(tx, task, actor, { reviewed: delivery.reviewed, results: own });
  const released = delivery.results.flatMap(item => item.revisionId && item.visible ? [{
    title: item.title, workProductId: item.workProductId, revisionId: item.revisionId, mediaArtifactId: item.mediaArtifactId,
  }] : []);
  if (destination === "team") return;
  if (destination) {
    await collectResults(tx, task, destination, own, released, delivery.reviewed);
    return;
  }
  if (released.length) {
    // loadInventory locked these products in ID order. Stage closure pinned the owned revisions.
    const ids = released.map(r => r.workProductId);
    const current = await tx.select().from(workProducts).where(and(eq(workProducts.companyId, task.companyId),
      eq(workProducts.businessFunctionId, task.businessFunctionId), inArray(workProducts.id, ids),
      isNull(workProducts.stopReason), isNotNull(workProducts.closedAt), isNull(workProducts.finalPolicyId)));
    const pins = new Map(current.map(w => [w.id, w.approvedRevisionId]));
    if (released.some(r => pins.get(r.workProductId) !== r.revisionId))
      throw new ConflictError("Delivery changed before release.");
    const first = await tx.update(workProducts).set({
      firstDeliveredRevisionId: sql`${workProducts.approvedRevisionId}`,
      firstDeliveredAt: sql`(select clock_timestamp())`,
    }).where(and(eq(workProducts.companyId, task.companyId), inArray(workProducts.id, ids),
      isNull(workProducts.firstDeliveredAt), isNull(workProducts.firstDeliveredRevisionId))).returning();
    for (const product of first)
      await moves.applyOutcomeWithin(tx, product, { kind: "stage", taskId: task.id });
  }
  if (subject) await notifyDelivery(tx, task, subject.taskId, released, delivery.results.length && delivery.spec?.responsibility?.kind !== "ongoing" ? undefined : delivery.spec);

}

async function prepareDelivery(tx: Executor, task: TaskRow, openFile?: (id: string) => Promise<ReadableStream<Uint8Array>>) {
  const reviewed = !!(await usesDelivery(tx, task.companyId, task.id));
  if (!reviewed && !(await taskResults(tx, task)).length) return null;
  const loaded = await loadInventory(tx, task, true);
  const [inventory] = loaded;
  const results = inventory.items.filter(item => !item.stopped && (reviewed || !item.closed || item.changed));
  if (!reviewed && !results.length) return null;
  if (results.some(item => !item.readable)) throw new ConflictError("Save each result in the required format before finishing.");
  if (reviewed) {
    const { facts } = await deliveryFacts(tx, task, loaded, true);
    const result = deliveryTransition(facts, null, { action: "finish" });
    if (result.kind === "deny") throw new ConflictError(result.reason);
    if (result.kind !== "finish") throw new ConflictError("Delivery cannot finish.");
    await inspectDelivery(tx, task, inventory);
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
  return (await loadInventory(tx, task, lock))[0];
}

async function loadInventory(tx: Executor, task: TaskRow, lock = false) {
  const record = await readSpec(tx, task);
  const spec = record?.value.spec;
  const query = tx.select({ product: workProducts, binding: bindings,
      requiredMedia: sql<string | null>`(select dt.deliverable_media from ${deliverableTypes} dt where dt.id = ${workProducts.typeId})`,
    }).from(bindings).innerJoin(workProducts, and(eq(workProducts.id, bindings.workProductId),
      eq(workProducts.companyId, task.companyId)))
    .where(and(eq(bindings.companyId, task.companyId), eq(bindings.taskId, task.id))).orderBy(asc(workProducts.id));
  const products = await (lock ? query.for("update") : query);
  // Read headers together after locking the bindings. A task with many results
  // should not load every document body just to render Home or select a run.
  const headers = products.length ? await tx.select({
    product: bindings.workProductId, doc: documents.id, current: documents.currentRevisionId,
    rev: { id: documentRevisions.id, documentId: documentRevisions.documentId,
      mediaArtifactId: documentRevisions.mediaArtifactId, hasText: sql<boolean>`${documentRevisions.body} ~ '[^[:space:]]'` },
    asset: {assetId: assets.id, sha256: assets.sha256, filename: assets.originalFilename, contentType: assets.contentType},
    gate: sql<boolean>`exists(select 1 from ${gates} g where g.company_id = ${task.companyId}
      and g.work_product_id = ${bindings.workProductId} and g.revision_id = ${documentRevisions.id}
      and g.status in ('ready','approved','revising'))`,
    sources: sql<string[]>`array(select e.source_revision_id from ${edges} e where e.company_id = ${task.companyId}
      and e.output_revision_id = ${documentRevisions.id} order by e.ordinal)`,
  }).from(bindings)
    .leftJoin(documents,and(eq(documents.companyId,task.companyId),eq(documents.ownerKind,"work_product"),
      eq(documents.ownerId,bindings.workProductId),eq(documents.key,"deliverable")))
    .leftJoin(documentRevisions,and(eq(documentRevisions.companyId,task.companyId),
      eq(documentRevisions.id,sql`coalesce(${bindings.referencedRevisionId},${documents.currentRevisionId})`)))
    .leftJoin(artifacts,and(eq(artifacts.id,documentRevisions.mediaArtifactId),eq(artifacts.workProductId,bindings.workProductId)))
    .leftJoin(assets,and(eq(assets.id,artifacts.assetId),eq(assets.companyId,task.companyId)))
    .where(and(eq(bindings.companyId,task.companyId),eq(bindings.taskId,task.id))) : [];
  const byProduct = new Map(headers.map(h => [h.product, h]));
  const items = [];
  for (const { product, requiredMedia, binding } of products) {
    const key = binding.resultKey;
    const reference = binding.bindingKind === "reference";
    if (product.businessFunctionId !== task.businessFunctionId || (!reference && product.createdByTaskId !== task.id))
      throw new ConflictError("Result belongs to another assignment.");
    const header = byProduct.get(product.id);
    if (!header) throw new ConflictError("Result changed. Refresh the delivery.");
    const {rev,asset,gate,current,doc,sources} = header;
    const id = binding.referencedRevisionId ?? current ?? undefined;
    if (rev && rev.documentId !== doc) throw new ConflictError("Result revision belongs to another document.");
    const visible = !gate && !product.stopReason && !product.sentOutAt && !product.finalPolicyId && !product.deliveryAuthorization;
    if (reference && (!visible || !rev || product.approvedRevisionId !== id || !product.closedAt))
      throw new ConflictError("Referenced result changed. Refresh the delivery.");
    const file = asset && { assetId: asset.assetId, sha256: asset.sha256, filename: asset.filename };
    const matches = matchesRequiredMedia(requiredMedia, asset?.contentType);
    items.push({
      key, reference, producerTaskId: product.createdByTaskId, visible, changed: product.approvedRevisionId !== id, mediaArtifactId: rev?.mediaArtifactId ?? null,
      sourceRevisionIds: sources,
      title: product.title,
      workProductId: product.id,
      revisionId: rev?.id ?? null,
      file: file ?? null,
      readable: matches && !!rev && (rev.mediaArtifactId ? !!file : rev.hasText),
      stopped: !!product.stopReason,
      closed: !!product.closedAt,
    });
  }
  const inventory = {
    untracked: (await tx.select({ id: workProducts.id }).from(workProducts).where(and(
      eq(workProducts.companyId, task.companyId), eq(workProducts.createdByTaskId, task.id), isNull(workProducts.stopReason),
      notExists(tx.select({ key: bindings.resultKey }).from(bindings).where(and(eq(bindings.companyId, task.companyId),
        eq(bindings.taskId, task.id), eq(bindings.workProductId, workProducts.id))))))).map(row => row.id),
    spec: spec ?? null,
    revisionId: record?.revisionId ?? null,
    items,
  };
  return [inventory, record?.value] as const;
}

// Check live state at submission, acceptance and closure. A charter or proposed schedule is not execution.
async function verifyOperations(tx: Executor, task: TaskRow, spec: DeliverySpecV1) {
  if (!spec.agentIds?.length && !spec.routineIds?.length) return;
  const [team] = await tx.select({ id: teams.id, lead: teams.leadAgentId }).from(businessFunctions)
    .innerJoin(teams, and(eq(teams.id, businessFunctions.teamId), eq(teams.companyId, task.companyId)))
    .where(and(eq(businessFunctions.companyId, task.companyId), eq(businessFunctions.id, task.businessFunctionId!)));
  if (!team) throw new ConflictError("No team for this function.");
  const active = activeMember(task.companyId, team.id);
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

async function inspectDelivery(tx: Executor, task: TaskRow, inventory: Awaited<ReturnType<typeof deliveryInventory>>) {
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
    await validateSources(tx, task.companyId, task.id, output.sourceRevisionIds);
  }
  for (const item of items)
    if (!item.reference && !item.stopped && !spec.outputs.some((o) => o.key === item.key))
      throw new ConflictError("Account for or stop the superseded draft: " + item.key);
}

export async function assignmentTurns(tx: Executor, task: TaskRow) {
  const {sources, history, changes, attempt, direction} = await loadTurnFacts(tx, task);
  return { ...projectTurns(sources, history, attempt), direction, changes, attempt:attempt?.id, since:attempt?.at };
}

// Called with the assignment and source locked. Return a replay before
// checking today's bindings, which may have changed since the original reply.
export async function applyTurnWithin(tx: Executor, task: TaskRow, channel: string, turn: string,
  effect: AssignmentEffect | undefined, key?: string) {
  const decision = decideResponse(await assignmentTurns(tx, task), channel, turn, effect, key);
  if (decision.kind === "deny") throw new ConflictError(decision.reason);
  if (decision.kind === "record" && decision.productIds.length) {
    const live = new Set((await taskResults(tx, task)).map(item => item.id));
    if (decision.productIds.some(id => !live.has(id))) throw new ConflictError("Name only results of this assignment.");
  }
  return decision;
}

export async function readState(tx: Executor, task: TaskRow) {
  const loaded = await loadInventory(tx, task);
  const { facts, turns } = await deliveryFacts(tx, task, loaded);
  const { phase, duty, generation, pending, blocked } = deliveryState(facts);
  return { phase, duty, generation, pending, blocked, followUp: turns.exhausted ? turns.head : undefined, direction: facts.current.direction, inventory: loaded[0] };
}

async function deliveryFacts(tx: Executor, task: TaskRow, [data, priorSpec]: Awaited<ReturnType<typeof loadInventory>>, lock = false) {
  const evidence = await responsibilityEvidence(tx,task,data.spec,lock);
  const previous = (await readReview(tx, task))?.value ?? null;
  const turns = await assignmentTurns(tx,task);
  const {direction, pending, changes, attempt} = turns;
  const checkpoint = changes.at(-1)?.id;
  const refresh = (item: typeof data.items[number]) => {
    const declared = data.spec?.outputs.find(o => o.key === item.key);
    if (!declared || item.reference || !item.revisionId || !data.revisionId ||
        digest(declared.sourceRevisionIds) === digest(item.sourceRevisionIds)) return {};
    return { evidenceRefresh: { key: item.key, revisionId: item.revisionId,
      specRevisionId: data.revisionId, sourceRevisionIds: declared.sourceRevisionIds } };
  };
  const current = {
    ...(evidence && data.spec?.responsibility && {responsibilityDigest:evidence.fingerprint,returns:evidence.returns}),
    direction, ...(checkpoint && {checkpoint}), ...(attempt && {attempt}), snapshot: digest([direction, data]), specRevisionId: data.revisionId ?? "",
    inventory: data.items.filter(i => !i.stopped).map(i => ({
      ...refresh(i), key: i.key, ...(i.reference && { reference: true }), workProductId: i.workProductId,
      revisionId: i.revisionId, sha256: i.file?.sha256 ?? null,
    })),
  };
  const boundary = changes.findIndex(e => e.id === previous?.checkpoint);
  const amended = changes.slice(boundary + 1).map(e => e.data.productIds as string[] | undefined);
  const frozen = previous && previous.specRevisionId !== data.revisionId
    ? await readHandoffSpec(tx,task,previous.specRevisionId) : data.spec;
  const facts = { previous, current, frozen, priorSpec,
    requiresScope: !!evidence, allowScopeChange: !!previous && previous.direction !== direction,
    evidence, spec: data.spec, pending, missingDisposition: turns.missingDisposition,
    scoped: previous && previous.attempt === attempt && amended.length && amended.every(ids => ids?.length)
      ? amended.flatMap(ids => ids!) : undefined };
  return { facts, turns, pendingTurns: turns.actionable(task.id) };
}

export async function resultOrigin(tx: Executor, work: typeof workProducts.$inferSelect) {
  const producer = work.createdByTaskId && await producerOf(tx, work.companyId, work.id);
  if (!producer || producer.mode !== "assignment" || !producer.publicIdentifier ||
      producer.taskId !== work.createdByTaskId || producer.functionId !== work.businessFunctionId) return undefined;
  const id = work.approvedRevisionId ?? (await findDocumentByOwnerKey(tx, work.companyId, "work_product", work.id, "deliverable"))?.currentRevisionId;
  const sources = id ? await tx.select({ id: documents.id, title: documents.title }).from(edges)
    .innerJoin(documentRevisions, and(eq(documentRevisions.id, edges.sourceRevisionId), eq(documentRevisions.companyId, work.companyId)))
    .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
    .where(and(eq(edges.companyId, work.companyId), eq(edges.outputRevisionId, id), eq(documents.companyId, work.companyId),
      eq(documents.ownerKind, "task"), eq(documents.ownerId, producer.taskId), outsideDeliveryRecords))
    .orderBy(asc(edges.ordinal)) : [];
  return { identifier: producer.publicIdentifier, sources };
}

// Only accepted team findings. A function moved to another team cannot inherit its old reports.
export async function priorFindings(tx: Executor, companyId: string, functionId: string) {
  const cases = workProductLookbacks;
  return tx
    .select({ workProductId: cases.workProductId, revisionId: cases.reportRevisionId, evidence: cases.findings,
      finding: sql<string | null>`case when ${cases.completionDigest} is not null then ${documentRevisions.body} end` })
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
    .then((rows) => rows.map((row) => ({ ...row, finding: row.finding ?? "Earlier report available by revision. Verify applicability before using it." })));
}

async function deliveryDestination(tx: Executor, task: TaskRow) {
  if (!task.businessFunctionId) return;
  const [created] = await tx.select({ data: taskActivity.data }).from(tasks)
    .innerJoin(taskActivity, and(eq(taskActivity.companyId, task.companyId), eq(taskActivity.taskId, tasks.id),
      eq(taskActivity.kind, "created")))
    .where(and(eq(tasks.id, task.id), eq(tasks.companyId, task.companyId),
      isNull(mailRecipient), isNull(tasks.conversationAgentId)));
  if (!created) return;
  // A correction belongs to its original recipient even after transfer or detachment.
  const recipients = await tx.selectDistinct({ id: bindings.taskId }).from(bindings).where(and(
    eq(bindings.companyId, task.companyId), eq(bindings.bindingKind, "reference"),
    inArray(bindings.workProductId, tx.select({ id: bindings.workProductId }).from(bindings)
      .where(and(eq(bindings.companyId, task.companyId), eq(bindings.taskId, task.id), ne(bindings.bindingKind, "reference"))))));
  if (recipients.length > 1) throw new ConflictError("Results have conflicting delivery destinations.");
  const destination = recipients[0]?.id ?? (created.data.resultAudience === "recipient" ? task.parentTaskId : null);
  if (!destination) {
    if (created.data.resultAudience === "recipient") throw new ConflictError("Missing receiving assignment.");
    if (created.data.resultAudience === "team") return "team" as const;
    return;
  }
  const [parent] = await tx.select().from(tasks).where(and(eq(tasks.id, destination),
    eq(tasks.companyId, task.companyId), eq(tasks.businessFunctionId, task.businessFunctionId),
    isNull(tasks.conversationAgentId), isNull(mailRecipient), ne(tasks.status, "cancelled"))).for("update");
  if (!parent || !(await usesDelivery(tx, task.companyId, parent.id)))
    throw new ConflictError("The receiving assignment is no longer available.");
  return parent;
}

async function collectResults(tx: Executor, task: TaskRow, parent: TaskRow,
  own: Awaited<ReturnType<typeof deliveryInventory>>["items"], released: Released[], reviewed: boolean) {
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
    const subject = await deliveryThread(tx, parent);
    if (subject) await notifyDelivery(tx, parent, subject.taskId, changed);
  }
}

export async function assignmentType(tx: Executor, companyId: string, functionId: string) {
  const types = await tx.select().from(deliverableTypes).where(and(
    eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId),
    eq(deliverableTypes.completedBy, "internal_assignment")));
  if (types.length !== 1 || !types[0]) throw new ConflictError("Expected one internal assignment type.");
  return types[0];
}

type Save = Extract<DeliveryAction, { action: "save_work_product" }>;
type Target = Pick<typeof workProducts.$inferSelect, "id" | "finalPolicyId" | "closedAt">;
type Ports = {
  documents: Pick<DocumentService,"upsertWithin">;
  wakes: Pick<WakeService,"enqueue">;
  file: { asText(): string | undefined | null } | null;
  slug: string;
  copy(id: string, filename: string | null, sha: string): Promise<{ path: string }>;
  resolve(typeId: string, key: string, title: string): Promise<Target>;
  write(target: Target, value: Save & { declared: DeliverySpecV1["outputs"][number] }, inline: boolean): Promise<{ revisionId: string }>;
};

// The caller owns the mutation transaction, task lock, authority and workspace.
export async function applyWithin(tx: Executor, task: TaskRow, p: { companyId:string; agentId:string; runId:string }, command: DeliveryAction, deps: Ports) {
  const taskId = task.id;
  const functionId = task.businessFunctionId!;
  const by = { kind: "agent" as const, id: p.agentId, runId: p.runId };
  const loaded = await loadInventory(tx, task, true);
  const [inventory] = loaded;
  const { facts, pendingTurns } = await deliveryFacts(tx, task, loaded, true);
  const duty = (await findRunById(tx,p.runId))?.marks.assignment;
  const result = deliveryTransition(facts, { runId: p.runId, duty }, command);

  const persist = async (...[key, record]: [typeof REVIEW, ReviewRecord] | [typeof SPEC, SpecRecord]) => {
    if (key === SPEC) {
      for (const output of record.spec.outputs)
        await validateSources(tx, p.companyId, taskId, output.sourceRevisionIds);
    }
    const { row } = await deps.documents.upsertWithin(
      tx,
      p.companyId,
      {
        ownerKind: "task",
        ownerId: taskId,
        key,
        title: key === SPEC ? "Delivery specification" : "Delivery review",
        body: JSON.stringify(record),
        summary: key === SPEC ? record.reason : record.assessment ?? "Review requested",
      },
      by,
      { taskId, deliveryRecord: true },
    );
    return { revisionId: row.currentRevisionId };
  };
  switch (result.kind) {
    case "deny": throw new ConflictError(result.reason);
    case "replay": return result.receipt;
    case "finish": throw new ConflictError("Finish through the task transaction.");
    case "read": {
      if (result.updated) await persist(REVIEW, result.updated);
      if (!result.item) {
        const { phase, blocked, pending, review } = result;
        return { ...inventory,
          responsibilityVersion: facts.evidence ? 1 : null, consideredReturns:facts.evidence?.consideredReturns ?? null,
          returns:facts.evidence?.returns ?? [], independentWork:facts.evidence?.detached ?? [],
          operation:facts.evidence?.operation ?? null, pendingTurns, pending, phase: phase ?? null, blocked, review, priorFindings: await priorFindings(tx, p.companyId, functionId) };
      }
      const item = inventory.items.find(i => i.workProductId === result.item!.workProductId)!;
      const revision = item.revisionId && await findRevisionById(tx, p.companyId, item.revisionId);
      if (!revision) throw new ConflictError("No saved item with that key.");
      const copy = item.file ? await deps.copy(item.file.assetId, item.file.filename, item.file.sha256) : null;
      const response = { ...item, body: revision.body, path: copy?.path ?? null };
      let observation = {};
      if (item.file) {
        const [asset] = await tx.select({inspection: assets.inspection}).from(assets).where(and(
          eq(assets.companyId,p.companyId),eq(assets.id,item.file.assetId),eq(assets.sha256,item.file.sha256)));
        if (!asset) throw new ConflictError("The reviewed file has changed.");
        observation = {inspection: asset.inspection === null ? null : ArtifactInspection.parse(asset.inspection)};
      }
      const refresh = result.item.evidenceRefresh;
      if (!refresh) return { ...response, ...observation };
      await validateSources(tx, p.companyId, taskId, refresh.sourceRevisionIds);
      const evidence = await Promise.all(refresh.sourceRevisionIds.map(async id => ({
        id, body: (await findRevisionById(tx, p.companyId, id))!.body,
      })));
      return { ...response, ...observation, evidenceRefresh: refresh, evidence };
    }
    case "accept":
      await inspectDelivery(tx, task, inventory);
      await persist(REVIEW, result.review);
      return result.receipt;
    case "request":
    case "correction":
    case "gap": {
      if (result.kind === "request") {
        await assertNoOutstandingReturns(tx, task);
        await inspectDelivery(tx, task, inventory);
      }
      await persist(REVIEW, result.review);
      if (result.kind === "gap") await notifyDeliveryGap(tx, task, result.review.assessment!);
      else await ensureTaskWake(tx, deps.wakes, {
        companyId:p.companyId, agentId:p.agentId, taskId, requestedBy:by, required:true,
        reason:"scheduled", forceFreshSession:true, payload:{ note:"Inspect read_delivery before continuing." },
        detail:`delivery-${result.kind === "request" ? "review" : "correction"}:${taskId}:${result.receipt.generation}`,
      });
      await mergeMarks(tx, p.runId, { deliveryHandedOff: true });
      return result.receipt;
    }
    case "spec": return persist(SPEC, result.value);
    case "save": {
      const { input } = result;
      const { file } = deps;
      const type = await assignmentType(tx, p.companyId, functionId);
      if (!file && type.deliverableMedia) {
        const media = type.deliverableMedia;
        throw new ValidationError("This assignment requires " + (media === "file" ? "a file" : (media === "video" ? "a " : "an ") + media + " file") + ". Save it using path.");
      }
      if (result.initial) await persist(SPEC, result.initial);
      const target = await deps.resolve(type.id, input.key, input.title);
      if (target.finalPolicyId) throw new ConflictError("Use the configured review workflow.");
      const inline = target.closedAt && !type.deliverableMedia && file ? file.asText() : input.body;
      const receipt = await deps.write(target, { ...input, body: inline ?? input.description, declared: result.declared }, !!inline);
      return {
        key: input.key,
        workProductId: target.id,
        revisionId: receipt.revisionId,
        status: "in_progress",
        url: "/c/" + deps.slug + "/work/" + target.id,
      };
    }
    default:
      result satisfies never;
      throw new ConflictError("Invalid delivery command.");
  }
}


// Serialize the wait with the final response. If the response won, normal
// completion runs. Otherwise the last answer resumes this exact wait.
export async function deferForConversation(tx: Executor, companyId: string, taskId: string, runId: string) {
  const task = await lockTask(tx,companyId,taskId);
  if (!task || task.status !== "in_progress") return false;
  const {head} = await assignmentTurns(tx,task);
  if (!head) return false;
  // Direct answers also belong to the bounded recovery sweep. Only a
  // different channel needs to return control to a waiting worker.
  if (head.thread !== taskId) await mergeMarks(tx, runId, { waitingForTurn: true });
  return true;
}

// A wake for the thread must never consume the assignment's deferred duty.
export async function continueAssignment(tx: Executor, task: TaskRow, actor: RequestActor | null, wakes: Ports["wakes"],
  event: TurnEvent, eventId: string) {
  const {companyId, id, assigneeId} = task;
  if (!assigneeId || task.assigneeKind !== "agent" || task.status==="done" || task.status==="cancelled") return;
  const turns = await assignmentTurns(tx,task);
  const [duty] = await tx.select({id:runs.id,marks:runs.marks}).from(runs).where(and(
    eq(runs.companyId,companyId),eq(runs.taskId,id),eq(runs.agentId,assigneeId),
    sql`${runs.marks} ? 'assignment'`,turns.since ? sql`extract(epoch from ${runs.createdAt})*1000 >= ${turns.since}` : undefined))
    .orderBy(desc(runs.createdAt),desc(runs.id)).limit(1);
  const blockers = await listOpenBlockersForTask(tx, companyId, id);
  const {wait, handoff, wake} = continuation(id, turns, event, blockers.length > 0, duty?.marks.assignment && {
    direction: duty.marks.assignment.direction, waitingForTurn: !!duty.marks.waitingForTurn,
  });
  if (wait && duty) await mergeMarks(tx, duty.id, {waitingForTurn:true});
  if (handoff && actor?.runId) await mergeMarks(tx, actor.runId, {deliveryHandedOff:true});
  if (wake) await ensureTaskWake(tx, wakes, {
    ...wake, companyId, agentId:assigneeId, requestedBy:actor, detail:"response:"+eventId,
  });
}

export async function reviewedDecisions(db: Executor, companyId: string,
  scope: { functionId: string } | { assignmentIds: string[] }) {
  const decisions = new Map<string, NonNullable<FunctionDashboardLifecycle["reviewedDecision"]>>();
  for (const { id, review, specification, ...revision } of await decisionRecordsAtClose(db, companyId, responsibilityCreation, scope)) {
    const duty = specification?.spec.responsibility;
    if (review && historicalAcceptance(review) && review.reviewedKind === "ongoing" && duty?.kind === "ongoing")
      decisions.set(id, { summary: duty.decision, ...revision });
  }
  return decisions;
}
