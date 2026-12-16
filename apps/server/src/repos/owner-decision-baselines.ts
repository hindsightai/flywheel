import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { requestThreadAttempts, taskInteractions, requestThreadMessages, requestThreads, type Executor } from "@hindsight-os/db";
import type { ApprovedMaterial, OwnerAmendment, OwnerDecisionBaseline } from "@hindsight-os/shared";
import { ConflictError } from "../errors";

/** The receipt is immutable. Refusal, rework and withdrawal cannot replace an acceptance. */
export async function assertAmendmentSource(db: Executor, companyId: string, threadId: string, baselineId: string) {
  const [latest] = await db.select({ id: requestThreadMessages.id, receipt: requestThreadMessages.receipt })
    .from(requestThreadMessages).where(and(eq(requestThreadMessages.companyId, companyId),
      eq(requestThreadMessages.threadId, threadId), sql`${requestThreadMessages.receipt}->>'kind' = 'approval'`))
    .orderBy(desc(requestThreadMessages.sequence)).limit(1);
  if (latest?.id !== baselineId || !latest.receipt?.baseline)
    throw new ConflictError("Read the latest accepted decision before proposing an amendment.", { code: "baseline_changed" });
  return latest.receipt.baseline;
}

export function amendedBaseline(prior: OwnerDecisionBaseline, amendment: OwnerAmendment, material?: ApprovedMaterial): OwnerDecisionBaseline {
  // Execution requires its existing operation-specific authorization and revalidation.
  if (prior.scope === "execution") throw new ConflictError("Request authorization for the revised operation and destination.");
  const replace = (values: OwnerDecisionBaseline["fields"], changes = [] as OwnerDecisionBaseline["fields"]) => {
    if (changes.some(change => !values.some(value => value.name === change.name)) || new Set(changes.map(c => c.name)).size !== changes.length)
      throw new ConflictError("An amendment can change only values in the accepted scope.");
    return values.map(value => ({ ...value, ...changes.find(change => change.name === value.name) }));
  };
  return { ...prior, ...(material && { material }), approved: amendment.proposed, supersedes: amendment.baselineId,
    fields: replace(prior.fields, amendment.fields), sections: replace(prior.sections, amendment.sections) };
}

/** Agent handoffs inherit shared receipts. Write and release checks also enforce private decisions. */
export async function productBaselines(db: Executor, companyId: string, workProductId: string, mode: "handoff" | "enforce" = "handoff") {
  const latest = await db.selectDistinctOn([requestThreadMessages.threadId], {
    id: requestThreadMessages.id, threadId: requestThreadMessages.threadId, acceptedAt: requestThreadMessages.createdAt, receipt: requestThreadMessages.receipt, recipient: requestThreads.recipientUserId,
  }).from(requestThreadMessages).innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
    .where(and(eq(requestThreadMessages.companyId, companyId), mode === "handoff" ? isNull(requestThreads.recipientUserId) : undefined,
      sql`${requestThreadMessages.receipt}->'baseline'->>'workProductId' = ${workProductId}`))
    .orderBy(requestThreadMessages.threadId, desc(requestThreadMessages.sequence));
  return latest.flatMap(({ id, threadId, acceptedAt, receipt, recipient }) => receipt?.baseline ? [{ id, threadId, acceptedAt, ...(recipient && { private: true }), ...receipt.baseline }] : []);
}

export async function assertNoPendingAmendment(db: Executor, companyId: string, workProductId: string) {
  const pending = await db.select({ baselineId: requestThreadMessages.id, threadId: requestThreadMessages.threadId })
    .from(requestThreadMessages).innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
    .innerJoin(requestThreadAttempts, and(eq(requestThreadAttempts.threadId, requestThreads.id), sql`(${requestThreadAttempts.status} = 'open' or ${requestThreads.handoff}->>'attemptId' = ${requestThreadAttempts.id}::text)`))
    .innerJoin(taskInteractions, and(eq(taskInteractions.companyId, companyId),
      sql`${taskInteractions.id}::text = ${requestThreadAttempts.sourceId}`,
      sql`${taskInteractions.payload} #>> '{amendment,baselineId}' = ${requestThreadMessages.id}::text`))
    .where(and(eq(requestThreadMessages.companyId, companyId),
      sql`${requestThreadMessages.receipt}->'baseline'->>'workProductId' = ${workProductId}`)).limit(1);
  if (pending.length) throw new ConflictError("The owner is reviewing a proposed change to this work. Release waits for that decision.",
    { code: "amendment_pending" });
}
