import { documentRevisions, inboxSubjects, newId, taskComments, tasks, type Executor } from "@hindsightai/db";
import type { DeliverySpecV1 } from "@hindsightai/shared";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { insertComment } from "../repos/task-comments";
import type { TaskRow } from "../repos/tasks";

export type Released = NonNullable<typeof taskComments.$inferSelect.deliveredWork>[number];

export async function deliveryThread(tx: Executor, task: TaskRow) {
  const [thread] = await tx.select({ taskId: inboxSubjects.taskId }).from(inboxSubjects)
    .where(and(eq(inboxSubjects.companyId, task.companyId), eq(inboxSubjects.assignmentId, task.id)));
  return thread;
}

// The caller holds the assignment lock. A coordinator can have zero outputs
// of its own even when its specialists delivered or corrected several items.
export async function notifyDelivery(tx: Executor, task: TaskRow, taskId: string, released: Released[],
  setup?: Pick<DeliverySpecV1, "agentIds" | "routineIds" | "responsibility"> | null) {
  if (!task.assigneeId) return;
  const author = { companyId: task.companyId, taskId, authorKind: "agent" as const, authorId: task.assigneeId };
  const ongoing = setup?.responsibility?.kind === "ongoing";
  if (ongoing && !released.length) {
    await insertComment(tx, { id: newId(), ...author, body: "I’ve started the work. Reply here to change direction." });
    return;
  }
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
      isNotNull(taskComments.deliveredWork)))
    .orderBy(asc(taskComments.createdAt), asc(taskComments.id));
  const previous = history.flatMap(row => row.links ?? []);
  // A new evidence binding requires review even when the recipient sees the same work.
  // Compare against the last delivery per product so a later revert is still announced.
  const last = new Map(previous.map(link => [link.workProductId, link]));
  const compare = released.flatMap(link => {
    const prior = last.get(link.workProductId);
    return prior && prior.revisionId !== link.revisionId ? [prior.revisionId, link.revisionId] : [];
  });
  const revisions = compare.length ? await tx.select({ id: documentRevisions.id, body: documentRevisions.body })
    .from(documentRevisions).where(and(eq(documentRevisions.companyId, task.companyId), inArray(documentRevisions.id, compare))) : [];
  const bodies = new Map(revisions.map(row => [row.id, row.body]));
  const deliveredWork = released.filter(link => {
    const prior = last.get(link.workProductId);
    if (!prior || prior.title !== link.title || prior.mediaArtifactId !== link.mediaArtifactId) return true;
    if (prior.revisionId === link.revisionId) return false;
    return !bodies.has(prior.revisionId) || bodies.get(prior.revisionId) !== bodies.get(link.revisionId);
  });
  if (!deliveredWork.length) return;
  const correction = previous.length > 0;
  const title = deliveredWork.length === 1 ? deliveredWork[0]!.title : `${deliveredWork.length} results`;
  await tx.update(tasks).set({ title: ("Ready · " + title).slice(0, 160), updatedAt: new Date() })
    .where(and(eq(tasks.companyId, task.companyId), eq(tasks.id, taskId)));
  await insertComment(tx, { id: newId(), ...author, deliveredWork,
    body: correction ? "I updated the work below. Reply here with any feedback." : "Your work is ready. Reply here with anything you’d like me to change." });
}

// An exhausted review is a status update, never a release or an approval.
// Only the assignment's own recipient thread may receive its findings.
export async function notifyDeliveryGap(tx: Executor, task: TaskRow, assessment: string) {
  if (!task.assigneeId) return;
  const thread = await deliveryThread(tx, task);
  if (!thread) return;
  await insertComment(tx, {
    id: newId(), companyId: task.companyId, taskId: thread.taskId, authorKind: "agent", authorId: task.assigneeId,
    body: `I paused delivery because the review still found a problem.\n\n${assessment}\n\nReply here to give the team new direction.`,
  });
}
