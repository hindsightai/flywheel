import { requestReviewObligations, requestThreadAttempts, taskInteractions, type Executor } from "@hindsight-os/db";
import { and, eq, exists, inArray, ne, or, sql, type SQL } from "drizzle-orm";

const active = inArray(requestReviewObligations.status, ["ready", "revising"]);

export async function recordReadyReview(db: Executor, review: Omit<typeof requestReviewObligations.$inferInsert, "status">) {
  await db.insert(requestReviewObligations).values({ ...review, status: "ready" })
    .onConflictDoUpdate({ target: requestReviewObligations.threadId, set: { ...review, status: "ready" } });
}

export async function reviewForInteraction(db: Executor, companyId: string, interactionId: string) {
  const [row] = await db.select().from(requestReviewObligations)
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.interactionId, interactionId)));
  return row;
}

export async function settleReview(db: Executor, companyId: string, interactionId: string, status: "ready" | "revising" | "approved" | "withdrawn") {
  await db.update(requestReviewObligations).set({ status })
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.interactionId, interactionId), active));
}

async function changeReviews(db: Executor, companyId: string, source: SQL, status: "revising" | "withdrawn") {
  const matching = db.select({ id: requestReviewObligations.threadId }).from(requestReviewObligations)
    .where(and(eq(requestReviewObligations.companyId, companyId), source, active,
      eq(requestReviewObligations.threadId, requestThreadAttempts.threadId),
      eq(requestThreadAttempts.sourceId, sql`${requestReviewObligations.interactionId}::text`)));
  await db.update(requestThreadAttempts)
    .set({ status: status === "revising" ? "superseded" : "cancelled", outcome: status === "revising" ? "new_revision" : "withdrawn", closedAt: new Date() })
    .where(and(eq(requestThreadAttempts.status, "open"), exists(matching), eq(requestThreadAttempts.sourceKind, "interaction")));
  await db.update(requestReviewObligations).set({ status }).where(and(eq(requestReviewObligations.companyId, companyId), source, active));
}

export function supersedeReviewsForRevision(db: Executor, companyId: string, workProductId: string, newRevisionId: string) {
  return changeReviews(db, companyId, and(eq(requestReviewObligations.workProductId, workProductId), ne(requestReviewObligations.revisionId, newRevisionId))!, "revising");
}

export function withdrawReviewsForWorkProduct(db: Executor, companyId: string, workProductId: string) {
  return changeReviews(db, companyId, eq(requestReviewObligations.workProductId, workProductId), "withdrawn");
}

export function withdrawReviewsForTask(
  db: Executor, companyId: string, taskId: string, status: "done" | "cancelled", winningInteractionId?: string,
) {
  // A rework task can finish without settling the review of the later work product stage.
  const isSource = db.select({ id: taskInteractions.id }).from(taskInteractions)
    .where(and(eq(taskInteractions.id, requestReviewObligations.interactionId), eq(taskInteractions.taskId, taskId)));
  return changeReviews(db, companyId, and(
    eq(requestReviewObligations.taskId, taskId),
    status === "done" ? exists(isSource) : undefined,
    winningInteractionId ? ne(requestReviewObligations.interactionId, winningInteractionId) : undefined,
  )!, "withdrawn");
}

export async function reviewForThread(db: Executor, companyId: string, threadId: string) {
  const [row] = await db.select().from(requestReviewObligations)
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.threadId, threadId)));
  return row;
}

/** Sending work back can replace the task even though the approval requirement continues. */
export async function moveReviewToReworker(db: Executor, companyId: string, interactionId: string, taskId: string, ownerAgentId: string) {
  await db.update(requestReviewObligations).set({ status: "revising", taskId, ownerAgentId })
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.interactionId, interactionId)));
}

export async function existingReviewThread(db: Executor, companyId: string, workProductId: string, taskId: string, effectKind: "complete_task" | "send_out") {
  const [row] = await db.select({ id: requestReviewObligations.threadId }).from(requestReviewObligations)
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.workProductId, workProductId),
      eq(requestReviewObligations.effectKind, effectKind), active,
      or(eq(requestReviewObligations.taskId, taskId), effectKind === "send_out" ? eq(requestReviewObligations.status, "revising") : undefined)))
    .orderBy(requestReviewObligations.threadId).limit(1);
  return row?.id;
}

export async function taskRequiresReview(db: Executor, companyId: string, taskId: string): Promise<boolean> {
  const [row] = await db.select({ id: requestReviewObligations.threadId }).from(requestReviewObligations)
    .innerJoin(taskInteractions, and(eq(taskInteractions.id, requestReviewObligations.interactionId), eq(taskInteractions.taskId, taskId)))
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.taskId, taskId), active)).limit(1);
  return !!row;
}

/** Reissued decisions must identify the attempt even when the deliverable itself did not change. */
export async function hasReissuedReview(db: Executor, threadId: string, interactionId: string): Promise<boolean> {
  const attempts = await db.select({ id: requestThreadAttempts.id }).from(requestThreadAttempts)
    .where(and(eq(requestThreadAttempts.threadId, threadId), eq(requestThreadAttempts.sourceKind, "interaction"),
      eq(requestThreadAttempts.sourceId, interactionId), sql`${requestThreadAttempts.review} is not null`)).limit(2);
  return attempts.length === 2;
}
