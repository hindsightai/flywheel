import { assignmentPhase } from "../repos/runs";
import { PREFIX, REVIEW, type ReviewRecord } from "../repos/assignment-review";
import { taskComments, requestReviewObligations, agents, routines, routineTriggers, teams, deliverableTypes, businessFunctions, documentRevisions, workProductLookbacks, tasks } from "@hindsightai/db";
import { isNotNull, ne, desc, inArray, notInArray, isNull, or } from "drizzle-orm";
import { directionHash } from "../repos/assignment-replies";
export { directionHash } from "../repos/assignment-replies";
import { mailRecipient } from "../repos/mail-recipient";
import { createHash } from "node:crypto";
import { and, eq, asc, sql, like, notExists } from "drizzle-orm";
import { documents, workProducts, artifacts, assets, type Executor } from "@hindsightai/db";
import type { DeliverySpecV1 } from "@hindsightai/shared";
import { ConflictError } from "../errors";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import type { TaskRow } from "../repos/tasks";

export const SPEC = "assignment-delivery-v1";
export { REVIEW, type ReviewRecord } from "../repos/assignment-review";
export { PREFIX } from "../repos/assignment-review";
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
  return tx.select({ id: workProducts.id, title: workProducts.title }).from(workProducts)
    .where(and(eq(workProducts.companyId, task.companyId), eq(workProducts.createdByTaskId, task.id),
      like(workProducts.externalRef, PREFIX + "%"), isNull(workProducts.stopReason)))
    .orderBy(asc(workProducts.id));
}

// Build one receipt from the actual internal releases, including the team's
// finished child assignments. Never attach private mail or a second review.
export function deliveredResults(tx: Executor, task: TaskRow, previousThread?: string) {
  const gate = requestReviewObligations;
  return tx.select({ title: workProducts.title, workProductId: workProducts.id,
    revisionId: documentRevisions.id, mediaArtifactId: documentRevisions.mediaArtifactId })
    .from(workProducts)
    .innerJoin(tasks, eq(tasks.id, workProducts.createdByTaskId))
    .innerJoin(documentRevisions, eq(documentRevisions.id, workProducts.approvedRevisionId))
    .where(and(eq(workProducts.companyId, task.companyId), eq(tasks.companyId, task.companyId),
      eq(documentRevisions.companyId, task.companyId), eq(workProducts.businessFunctionId, task.businessFunctionId!),
      eq(tasks.businessFunctionId, task.businessFunctionId!), isNull(tasks.conversationAgentId), isNull(mailRecipient),
      previousThread ? notExists(tx.select({ id: taskComments.id }).from(taskComments).where(and(
        eq(taskComments.companyId, task.companyId), eq(taskComments.taskId, previousThread),
        sql`${taskComments.deliveredWork} @> jsonb_build_array(jsonb_build_object('revisionId', ${documentRevisions.id}))`))) : undefined,
      or(eq(tasks.id, task.id), and(eq(tasks.parentTaskId, task.id), eq(tasks.status, "done"))),
      like(workProducts.externalRef, PREFIX + "%"), isNotNull(workProducts.closedAt), isNull(workProducts.stopReason),
      isNull(workProducts.sentOutAt), notExists(tx.select({ id: gate.threadId }).from(gate).where(and(
        eq(gate.companyId, task.companyId), eq(gate.workProductId, workProducts.id),
        eq(gate.revisionId, documentRevisions.id), inArray(gate.status, ["ready", "approved", "revising"]))))))
    .orderBy(asc(workProducts.createdAt), asc(workProducts.id));
}

export async function prepareDelivery(tx: Executor, task: TaskRow, openFile?: (id: string) => Promise<ReadableStream<Uint8Array>>) {
  const reviewed = !!(await assignmentPhase(tx, task.companyId, task.id));
  if (!reviewed && !(await taskResults(tx, task)).length) return null;
  const inventory = await deliveryInventory(tx, task, true);
  const results = inventory.items.filter(item => !item.stopped && (reviewed || !item.closed));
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
  const query = tx
    .select({
      product: workProducts,
      // Only lock the work products. A nullable join cannot be locked FOR UPDATE.
      requiredMedia: sql<string | null>`(select dt.deliverable_media from ${deliverableTypes} dt where dt.id = ${workProducts.typeId})`,
    })
    .from(workProducts)
    .where(and(eq(workProducts.companyId, task.companyId), eq(workProducts.createdByTaskId, task.id)))
    .orderBy(asc(workProducts.id));
  const products = await (lock ? query.for("update") : query);
  const items = [];
  for (const { product, requiredMedia } of products) {
    if (!product.externalRef?.startsWith(PREFIX)) continue;
    const key = product.externalRef.slice(PREFIX.length);
    const doc = await findDocumentByOwnerKey(tx, task.companyId, "work_product", product.id, "deliverable");
    const rev = doc?.currentRevisionId ? await findRevisionById(tx, task.companyId, doc.currentRevisionId) : null;
    const [asset] = rev?.mediaArtifactId
      ? await tx
          .select({ assetId: assets.id, sha256: assets.sha256, filename: assets.originalFilename, contentType: assets.contentType })
          .from(artifacts)
          .innerJoin(assets, eq(assets.id, artifacts.assetId))
          .where(and(eq(artifacts.id, rev.mediaArtifactId), eq(artifacts.workProductId, product.id), eq(assets.companyId, task.companyId)))
      : [];
    // Preserve the existing inventory shape: accepted reviews hash these exact fields.
    const file = asset && { assetId: asset.assetId, sha256: asset.sha256, filename: asset.filename };
    const matches = !requiredMedia || (!!asset && (requiredMedia === "file" || asset.contentType.startsWith(requiredMedia + "/")));
    items.push({
      key,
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
    untracked: products.filter(({ product }) => !product.stopReason && !product.externalRef?.startsWith(PREFIX)).map(({ product }) => product.id),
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
  if (inventory.untracked.length) throw new ConflictError("Resolve untracked assignment results before review.");
  for (const output of spec.outputs) {
    const found = items.filter((i) => i.key === output.key);
    if (found.length !== 1 || !found[0]?.readable || found[0].stopped || found[0].title !== output.title)
      throw new ConflictError("Missing, mismatched or unreadable result: " + output.key);
    for (const id of output.sourceRevisionIds) {
      const [source] = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.currentRevisionId, id),
            eq(documents.companyId, task.companyId),
            eq(documents.ownerKind, "task"),
            eq(documents.ownerId, task.id),
          ),
        );
      if (!source) throw new ConflictError("Refresh the source revision for " + output.key);
    }
  }
  for (const item of items)
    if (!item.stopped && !spec.outputs.some((o) => o.key === item.key))
      throw new ConflictError("Account for or stop the superseded draft: " + item.key);
  const direction = await directionHash(tx, task);
  return {
    direction,
    snapshot: digest([direction, inventory]),
    specRevisionId: revisionId,
    inventory: items
      .filter((i) => !i.stopped)
      .map((i) => ({ key: i.key, workProductId: i.workProductId, revisionId: i.revisionId, sha256: i.file?.sha256 ?? null })),
  };
}

export async function resultOrigin(tx: Executor, work: typeof workProducts.$inferSelect) {
  if (!work.createdByTaskId || !work.externalRef?.startsWith(PREFIX)) return undefined;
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
  const record = await deliveryDocument<SpecRecord>(tx, task, SPEC);
  const ids = record?.value.spec.outputs.find((o) => PREFIX + o.key === work.externalRef)?.sourceRevisionIds ?? [];
  const sources = ids.length
    ? await tx
        .select({ id: documents.id, title: documents.title })
        .from(documents)
        .where(
          and(
            eq(documents.companyId, task.companyId),
            eq(documents.ownerKind, "task"),
            eq(documents.ownerId, task.id),
            inArray(documents.currentRevisionId, ids),
            notInArray(documents.key, [SPEC, REVIEW]),
          ),
        )
    : [];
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
