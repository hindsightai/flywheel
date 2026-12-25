import { documentRevisions, newId, requestReviewObligations, taskComments, tasks, workProducts, type Executor } from "@hindsightai/db";
import type { DeliverySpecV1 } from "@hindsightai/shared";
import { and, asc, eq, inArray, isNotNull, isNull, like, notExists, or } from "drizzle-orm";
import { PREFIX } from "../repos/assignment-review";
import { mailRecipient } from "../repos/mail-recipient";
import { insertComment } from "../repos/task-comments";
import type { TaskRow } from "../repos/tasks";

// Build one receipt from the actual internal releases, including the team's
// finished child assignments. Never attach private mail or a second review.
function releasedResults(tx: Executor, task: TaskRow) {
  const gate = requestReviewObligations;
  return tx.select({ title: workProducts.title, workProductId: workProducts.id,
    revisionId: documentRevisions.id, mediaArtifactId: documentRevisions.mediaArtifactId })
    .from(workProducts)
    .innerJoin(tasks, eq(tasks.id, workProducts.createdByTaskId))
    .innerJoin(documentRevisions, eq(documentRevisions.id, workProducts.approvedRevisionId))
    .where(and(eq(workProducts.companyId, task.companyId), eq(tasks.companyId, task.companyId),
      eq(documentRevisions.companyId, task.companyId), eq(workProducts.businessFunctionId, task.businessFunctionId!),
      eq(tasks.businessFunctionId, task.businessFunctionId!), isNull(tasks.conversationAgentId), isNull(mailRecipient),
      or(eq(tasks.id, task.id), and(eq(tasks.parentTaskId, task.id), eq(tasks.status, "done"))),
      like(workProducts.externalRef, PREFIX + "%"), isNotNull(workProducts.closedAt), isNull(workProducts.stopReason),
      isNull(workProducts.sentOutAt), notExists(tx.select({ id: gate.threadId }).from(gate).where(and(
        eq(gate.companyId, task.companyId), eq(gate.workProductId, workProducts.id),
        eq(gate.revisionId, documentRevisions.id), inArray(gate.status, ["ready", "approved", "revising"]))))))
    .orderBy(asc(workProducts.createdAt), asc(workProducts.id));
}

// The caller holds the assignment lock. A coordinator can have zero outputs
// of its own even when its specialists delivered or corrected several items.
export async function notifyDelivery(tx: Executor, task: TaskRow, taskId: string,
  setup?: Pick<DeliverySpecV1, "agentIds" | "routineIds"> | null) {
  if (!task.assigneeId) return;
  const author = { companyId: task.companyId, taskId, authorKind: "agent" as const, authorId: task.assigneeId };
  const released = await releasedResults(tx, task);
  if (!released.length) {
    if (!setup) return;
    const members = setup.agentIds?.length ?? 0;
    const routines = setup.routineIds?.length ?? 0;
    const confirmed = [
      members && `${members} additional team member${members === 1 ? "" : "s"}`,
      routines && `${routines} scheduled routine${routines === 1 ? "" : "s"}`,
    ].filter(Boolean).join(" and ");
    await insertComment(tx, { id: newId(), ...author, body: `Setup is complete with ${confirmed}. Reply here to change how the team works.` });
    return;
  }
  const history = await tx.select({ links: taskComments.deliveredWork }).from(taskComments)
    .where(and(eq(taskComments.companyId, task.companyId), eq(taskComments.taskId, taskId),
      isNotNull(taskComments.deliveredWork)));
  const previous = history.flatMap(row => row.links ?? []);
  const sent = new Set(previous.map(link => link.revisionId));
  const deliveredWork = released.filter(link => !sent.has(link.revisionId));
  if (!deliveredWork.length) return;
  const correction = previous.length > 0;
  const title = deliveredWork.length === 1 ? deliveredWork[0]!.title : `${deliveredWork.length} results`;
  await tx.update(tasks).set({ title: ("Ready · " + title).slice(0, 160), updatedAt: new Date() })
    .where(and(eq(tasks.companyId, task.companyId), eq(tasks.id, taskId)));
  await insertComment(tx, { id: newId(), ...author, deliveredWork,
    body: correction ? "I updated the work below. Reply here with any feedback." : "Your work is ready. Reply here with anything you’d like me to change." });
}
