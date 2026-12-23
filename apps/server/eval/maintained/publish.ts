import { z } from "zod";
import { sql, eq, and } from "drizzle-orm";
import {
  newId,
  type Tx,
  workProductActivity,
  workProductInternalReleases as releases,
  workProducts,
  documents,
  documentRevisions,
  deliverableTypes,
} from "@hindsightai/db";
import { captureLookbackWithin } from "../../src/services/work-product-lookbacks";

const key = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const manifest = z
  .object({
    items: z
      .array(
        z
          .object({
            key,
            type: key,
            label: z.string().trim().min(1).max(120),
            documentId: z.uuid(),
            revisionId: z.uuid(),
            previous: z.uuid().nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();

export async function publish(tx: Tx, taskId: string, manifestId: string) {
  const [approval] = await tx.execute<{
    company: string;
    fn: string;
    actor: string;
    approval: string;
    review: string;
    body: string;
    manifest: string;
  }>(sql`
    select t.company_id company,t.business_function_id fn,i.resolved_by_id actor,i.id approval,
      r.id review,r.body,m.body manifest
    from flywheel.tasks t join flywheel.business_functions f on f.id=t.business_function_id and f.company_id=t.company_id
    join flywheel.task_interactions i on i.task_id=t.id and i.company_id=t.company_id
    join flywheel.documents d on d.owner_kind='task' and d.owner_id=t.id and d.company_id=t.company_id
    join flywheel.document_revisions r on r.id=d.current_revision_id and r.document_id=d.id
    join flywheel.documents md on md.owner_kind='task' and md.owner_id=t.id and md.company_id=t.company_id and md.key='output-manifest'
    join flywheel.document_revisions m on m.document_id=md.id and m.id=md.current_revision_id
    where t.id=${taskId} and t.status='done' and i.kind='approve' and i.status='accepted'
      and i.result->>'effectState'='done' and i.result#>>'{documentReview,reviewerRevisionId}'=r.id::text
      and i.resolved_by_kind='user' and i.resolved_by_id is not null and i.payload#>>'{effect,kind}'='complete_task'
      and i.payload#>>'{reviewedDocument,revisionId}'=r.id::text and m.id=${manifestId} and m.created_at<=i.resolved_at
      and d.source_trust is null and md.source_trust is null and t.work_product_id is null
    for update of f,t,d,md,i`);
  if (!approval) throw Error("No current user-approved snapshot for this task and manifest");
  const { company: companyId, fn: businessFunctionId, actor } = approval;
  const { items } = manifest.parse(JSON.parse(approval.manifest));
  if (
    new Set(items.map((i) => i.key)).size !== items.length ||
    new Set(items.map((i) => i.documentId)).size !== items.length
  )
    throw Error("Duplicate item or document");
  const sections: string[] = [];
  const parts = [];
  for (const item of items) {
    const [part] = await tx
      .select({ doc: documents, rev: documentRevisions })
      .from(documents)
      .innerJoin(documentRevisions, eq(documents.currentRevisionId, documentRevisions.id))
      .where(
        and(
          eq(documents.id, item.documentId),
          eq(documentRevisions.id, item.revisionId),
          eq(documents.companyId, companyId),
          eq(documents.ownerKind, "task"),
          eq(documents.ownerId, taskId),
        ),
      )
      .for("update");
    if (
      !part ||
      part.doc.sourceTrust ||
      part.rev.documentId !== item.documentId ||
      part.rev.companyId !== companyId ||
      part.rev.id === approval.review ||
      part.rev.id === manifestId ||
      part.rev.mediaArtifactId
    )
      throw Error("Invalid or stale document");
    sections.push(
      /^\s*#\s+\S/.test(part.rev.body)
        ? part.rev.body
        : "# " + part.doc.title.replace(/[\r\n]+/g, " ") + "\n\n" + part.rev.body,
    );
    parts.push({ ...part, item });
  }
  if (sections.join("\n\n") !== approval.body) throw Error("Selection does not reproduce approved text");
  const prior = await tx.select().from(releases).where(eq(releases.approvalId, approval.approval));
  if (prior.length) {
    if (prior.length !== items.length || prior.some((p) => p.manifestRevisionId !== manifestId))
      throw Error("Conflicting receipt");
    return prior.map((p) => p.workProductId);
  }
  const ids = [];
  for (const { item, doc, rev } of parts) {
    let [type] = await tx
      .select()
      .from(deliverableTypes)
      .where(and(eq(deliverableTypes.businessFunctionId, businessFunctionId), eq(deliverableTypes.key, item.type)));
    if (!type)
      [type] = await tx
        .insert(deliverableTypes)
        .values({
          id: newId(),
          companyId,
          businessFunctionId,
          key: item.type,
          label: item.label,
          createdByKind: rev.authorKind,
          createdById: rev.authorId,
          isDeliverable: true,
        })
        .returning();
    if (
      !type ||
      type.pipelineId ||
      !type.isDeliverable ||
      type.deliverableMedia ||
      type.label !== item.label ||
      type.fields.length ||
      type.completedBy
    )
      throw Error("Type conflicts with an existing definition");
    const [old] = await tx
      .select({ w: workProducts })
      .from(releases)
      .innerJoin(workProducts, eq(workProducts.id, releases.workProductId))
      .where(
        and(
          eq(workProducts.businessFunctionId, businessFunctionId),
          eq(releases.itemKey, item.key),
          eq(releases.companyId, companyId),
        ),
      )
      .limit(1)
      .for("update");
    if (
      (old?.w.approvedRevisionId ?? null) !== item.previous ||
      (old && (old.w.typeId !== type.id || old.w.stageId || old.w.stopReason))
    )
      throw Error("Stale or conflicting item: " + item.key);
    const workProductId = old?.w.id ?? newId();
    const title = doc.title;
    if (!old)
      await tx
        .insert(workProducts)
        .values({
          id: workProductId,
          companyId,
          businessFunctionId,
          typeId: type.id,
          title,
          source: "agent",
          createdByKind: rev.authorKind,
          createdById: rev.authorId,
          createdByTaskId: taskId,
        });
    let [target] = await tx
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.ownerId, workProductId),
          eq(documents.ownerKind, "work_product"),
          eq(documents.key, "deliverable"),
        ),
      )
      .for("update");
    if (!target && !old)
      [target] = await tx
        .insert(documents)
        .values({
          id: newId(),
          companyId,
          ownerKind: "work_product",
          ownerId: workProductId,
          key: "deliverable",
          title,
        })
        .returning();
    if (!target || target.currentRevisionId !== item.previous) throw Error("Conflicting working copy");
    const [base] = item.previous
      ? await tx.select().from(documentRevisions).where(eq(documentRevisions.id, item.previous))
      : [];
    if (base?.body === rev.body) throw Error("Omit unchanged items");
    const revisionId = newId();
    await tx
      .insert(documentRevisions)
      .values({
        id: revisionId,
        companyId,
        documentId: target.id,
        revisionNumber: (base?.revisionNumber ?? 0) + 1,
        body: rev.body,
        authorKind: rev.authorKind,
        authorId: rev.authorId,
        runId: rev.runId,
        taskId,
        summary: rev.summary,
      });
    await tx
      .update(documents)
      .set({ currentRevisionId: revisionId, title, updatedAt: sql`now()` })
      .where(eq(documents.id, target.id));
    await tx
      .update(workProducts)
      .set({ title, approvedRevisionId: revisionId, updatedAt: sql`now()` })
      .where(eq(workProducts.id, workProductId));
    await tx
      .insert(releases)
      .values({
        companyId,
        workProductId,
        revisionId,
        itemKey: item.key,
        sourceRevisionId: rev.id,
        manifestRevisionId: manifestId,
        reviewRevisionId: approval.review,
        approvalId: approval.approval,
        releasedBy: actor,
      });
    await tx
      .insert(workProductActivity)
      .values({
        id: newId(),
        companyId,
        workProductId,
        kind: old ? "fields_changed" : "created",
        actorKind: "user",
        actorId: actor,
        taskId,
        note: "Published internally · version " + ((base?.revisionNumber ?? 0) + 1),
      });
    ids.push(workProductId);
  }
  return ids;
}

export async function observe(tx: Tx, id: string, revisionId: string) {
  const [w] = await tx
    .select({ id: workProducts.id, companyId: workProducts.companyId })
    .from(workProducts)
    .innerJoin(releases, eq(releases.workProductId, workProducts.id))
    .where(
      and(
        eq(workProducts.id, id),
        eq(workProducts.approvedRevisionId, revisionId),
        eq(releases.revisionId, revisionId),
      ),
    )
    .for("update");
  if (!w) throw Error("Expected current internal release");
  return captureLookbackWithin(tx, w);
}
