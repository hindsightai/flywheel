import { deliverableTypes, businessFunctions, documentRevisions, workProductLookbacks, tasks } from "@hindsightai/db";
import { desc, inArray, notInArray, isNull, or } from "drizzle-orm";
import { mailRecipient } from "../repos/mail-recipient";
import { assignmentPhase } from "../repos/runs";
import { createHash } from "node:crypto";
import { and, eq, asc, sql } from "drizzle-orm";
import { documents, taskComments, workProducts, artifacts, assets, type Executor } from "@hindsightai/db";
import type { DeliverySpecV1 } from "@hindsightai/shared";
import { ConflictError } from "../errors";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import type { TaskRow } from "../repos/tasks";

export const SPEC = "assignment-delivery-v1";
export const REVIEW = "assignment-review-v1";
export const PREFIX = "delivery-v1/";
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

export interface ReviewRecord {
  status: "reviewing" | "accepted" | "changes" | "unresolved";
  generation: number;
  ownerRun: string;
  reviewerRun?: string;
  assessment?: string;
  corrections: number;
  direction: string;
  snapshot: string;
  specRevisionId: string;
  inventory: Array<{ key: string; workProductId: string; revisionId: string | null; sha256: string | null }>;
  reads: Record<string, string>;
}

export async function directionHash(tx: Executor, task: TaskRow) {
  const comments = await tx
    .select({ id: taskComments.id, body: taskComments.body })
    .from(taskComments)
    .where(and(eq(taskComments.taskId, task.id), eq(taskComments.companyId, task.companyId), eq(taskComments.authorKind, "user")))
    .orderBy(asc(taskComments.id));
  return digest([task.title, task.description, comments]);
}
export async function inspectDelivery(tx: Executor, task: TaskRow, inventory: Awaited<ReturnType<typeof deliveryInventory>>) {
  const { spec, items, revisionId } = inventory;
  if (!spec || !revisionId) throw new ConflictError("Missing delivery specification.");
  if (inventory.untracked.length) throw new ConflictError("Resolve untracked assignment results before review.");
  for (const output of spec.outputs) {
    const found = items.filter((i) => i.key === output.key);
    if (found.length !== 1 || !found[0]?.readable || found[0].stopped || found[0].closed || found[0].title !== output.title)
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
  if (!task || !(await assignmentPhase(tx, task.companyId, task.id, false))) return undefined;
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
    .where(and(eq(cases.companyId, companyId), eq(cases.businessFunctionId, functionId), eq(cases.disposition, "finding")))
    .orderBy(desc(cases.closedAt))
    .limit(3)
    .then((rows) => rows.map((row) => ({ ...row, finding: row.finding.slice(0, 1500) })));
}
