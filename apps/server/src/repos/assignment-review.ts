import { and, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import { documents, documentRevisions, tasks } from "@hindsightai/db";
import { mailRecipient } from "./mail-recipient";
import { DeliverySpecV1, EvidenceRefresh, ResponsibilityKind, Obligation } from "@hindsightai/shared";
import type { Executor } from "@hindsightai/db";
import { ConflictError } from "../errors";
import { findDocumentByOwnerKey, findRevisionById } from "./documents";
import type { TaskRow } from "./tasks";
import { z } from "zod";

export const SPEC = "assignment-delivery-v1";
export const REVIEW = "assignment-review-v1";
const reserved = [SPEC, REVIEW];
export const isDeliveryKey = (key:string | null | undefined) => key != null && reserved.includes(key);
// Correlate only the staff IDs with the owner audit, never the review record.
export const specifiedStaff = sql`select member.id from ${documents} d
  join ${documentRevisions} v on v.id=d.current_revision_id and v.document_id=d.id
  cross join lateral jsonb_array_elements_text(v.body::jsonb->'spec'->'agentIds') member(id)
  where d.company_id=t.company_id and d.owner_kind='task' and d.owner_id=t.id and d.key=${SPEC}`;
export const outsideDeliveryRecords = notInArray(documents.key, reserved);

// One shape for the record the delivery service writes and the worker reads.
export const ReviewRecord = z.object({
  status: z.enum(["reviewing", "accepted", "changes", "unresolved"]),
  generation: z.number().int().positive(),
  ownerRun: z.string().min(1),
  reviewerRun: z.string().optional(),
  assessment: z.string().optional(),
  missingRequirement: z.string().optional(),
  affectedKeys: z.array(z.string()).optional(),
  requirements: z.array(z.string()).optional(),
  correction: z.object({ assessment: z.string(), changedKeys: z.array(z.string()) }).optional(),
  reviewedKind: ResponsibilityKind.optional(),
  finding: Obligation.optional(),
  responsibilityDigest: z.string().optional(),
  responsibilityRead: z.string().optional(),
  correctedObligations: z.array(Obligation).optional(),
  returns: z.array(z.object({ taskId:z.uuid(), status:z.string(), closedAt:z.string().nullable(), revisions:z.array(z.uuid()) })).optional(),
  remainingProductIds: z.array(z.string()).optional(),
  corrections: z.number().int().nonnegative(),
  checkpoint: z.string().optional(),
  attempt: z.string().optional(),
  direction: z.string().min(1),
  snapshot: z.string().min(1),
  specRevisionId: z.string().min(1),
  inventory: z.array(z.object({
    reference: z.boolean().optional(),
    evidenceRefresh: EvidenceRefresh.optional(),
    key: z.string().min(1),
    workProductId: z.string().min(1),
    revisionId: z.string().nullable(),
    sha256: z.string().nullable(),
  })),
  reads: z.record(z.string(), z.string()),
});
export type ReviewRecord = z.infer<typeof ReviewRecord>;

export const SpecRecord = z.object({
  spec: DeliverySpecV1, operationId: z.string().min(1), reason: z.string(), baseRevisionId: z.string().nullable(),
});
export type SpecRecord = z.infer<typeof SpecRecord>;

function decode<T>(body: string, schema: z.ZodType<T>, label: string): T {
  try { return schema.parse(JSON.parse(body)); }
  catch { throw new ConflictError("Invalid assignment " + label + ". Repair the current revision before retrying."); }
}
export const parseReview = (body: string) => decode(body, ReviewRecord, "review");

async function readRecord<T>(tx: Executor, task: TaskRow, key: string, parse: (body:string) => T) {
  const doc = await findDocumentByOwnerKey(tx, task.companyId, "task", task.id, key);
  if (!doc?.currentRevisionId) return null;
  const rev = await findRevisionById(tx, task.companyId, doc.currentRevisionId);
  if (!rev) throw new ConflictError("Missing delivery record");
  return { revisionId: rev.id, value: parse(rev.body) };
}

export const readReview = (tx: Executor, task: TaskRow) => readRecord(tx, task, REVIEW, parseReview);
export const readSpec = (tx: Executor, task: TaskRow) =>
  readRecord(tx, task, SPEC, body => decode(body, SpecRecord, "specification"));

export async function reviewAtRelease(tx: Executor, companyId: string, businessFunctionId: string, taskId: string, closedAt: Date) {
  const [record] = await tx.select({ body: documentRevisions.body })
    .from(tasks).innerJoin(documents, and(eq(documents.ownerId, tasks.id), eq(documents.ownerKind, "task"),
      eq(documents.companyId, companyId), eq(documents.key, REVIEW)))
    .innerJoin(documentRevisions, eq(documentRevisions.documentId, documents.id))
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId),
      isNull(tasks.conversationAgentId), isNull(mailRecipient), sql`${documentRevisions.createdAt} <= ${closedAt.toISOString()}`))
    .orderBy(desc(documentRevisions.createdAt), desc(documentRevisions.id)).limit(1);
  return record ? parseReview(record.body) : null;
}

export async function readHandoffSpec(tx: Executor, task: TaskRow, revisionId: string) {
  const [row] = await tx.select({ body: documentRevisions.body }).from(documentRevisions)
    .innerJoin(documents,eq(documents.id,documentRevisions.documentId))
    .where(and(eq(documents.companyId,task.companyId),eq(documents.ownerKind,"task"),
      eq(documents.ownerId,task.id),eq(documents.key,SPEC),eq(documentRevisions.id,revisionId)));
  return row ? decode(row.body,SpecRecord,"handoff specification").spec : null;
}
