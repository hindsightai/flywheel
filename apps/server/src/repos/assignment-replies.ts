import type { AssignmentEffect } from "@hindsightai/shared";
import { ConflictError } from "../errors";
import { usesDelivery } from "./assignment-origin";
import { insertActivity } from "./task-activity";
import { createHash } from "node:crypto";
import { lockTask, type TaskRow } from "./tasks";
import { inboxSubjects, taskComments, taskActivity, tasks, newId, runs, taskResults, type Executor } from "@hindsightai/db";
import { and, asc, or, inArray, eq, isNull, sql } from "drizzle-orm";

// Private direction follows the original recipient. Never copy the conversation into a public task.
export function assignmentReplies(db: Executor, companyId: string, assignmentId: string, agentId: string) {
  return db.select({ id: taskComments.id, body: taskComments.body, createdAt: taskComments.createdAt,
    userId: inboxSubjects.userId })
    .from(inboxSubjects)
    .innerJoin(tasks, and(eq(tasks.companyId, companyId), eq(tasks.id, inboxSubjects.taskId),
      eq(tasks.conversationAgentId, agentId)))
    .innerJoin(taskComments, and(eq(taskComments.companyId, companyId), eq(taskComments.taskId, tasks.id),
      eq(taskComments.authorKind, "user"), eq(taskComments.authorId, inboxSubjects.userId), isNull(taskComments.sourceTrust)))
    .where(and(eq(inboxSubjects.companyId, companyId), eq(inboxSubjects.assignmentId, assignmentId)))
    .orderBy(asc(taskComments.createdAt), asc(taskComments.id));
}


// Bodies stay in their original conversation. Review identity uses only changes
// acknowledged by the responsible run, never the text or count of messages.
export async function assignmentRequirements(tx: Executor, task: TaskRow) {
  const history = await tx.select({ id: taskActivity.id, data: taskActivity.data, kind: taskActivity.kind,
    at: taskActivity.createdAt }).from(taskActivity).where(and(
    eq(taskActivity.companyId, task.companyId), eq(taskActivity.taskId, task.id),
    or(eq(taskActivity.kind, "assignment_direction"), and(eq(taskActivity.kind, "status_changed"),
      sql`${taskActivity.data}->>'before' in ('done','cancelled') and ${taskActivity.data}->>'after' not in ('done','cancelled')`))))
    .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
  const attempt = history.filter(e => e.kind === "status_changed").at(-1);
  const changes = history.filter(e => e.kind === "assignment_direction" && e.data.assignmentEffect === "amend");
  const direct = await tx.select({id:taskComments.id, at:taskComments.createdAt}).from(taskComments).where(and(
    eq(taskComments.taskId,task.id),eq(taskComments.companyId,task.companyId),eq(taskComments.authorKind,"user"),isNull(taskComments.sourceTrust)));
  const inbox = await tx.select({ id: taskComments.id, at:taskComments.createdAt, thread:inboxSubjects.taskId })
    .from(inboxSubjects).innerJoin(taskComments,and(eq(taskComments.taskId,inboxSubjects.taskId),
      eq(taskComments.companyId,task.companyId),eq(taskComments.authorId,inboxSubjects.userId),
      eq(taskComments.authorKind,"user"),isNull(taskComments.sourceTrust)))
    .where(and(eq(inboxSubjects.companyId,task.companyId),eq(inboxSubjects.assignmentId,task.id)));
  const resolved = new Set(history.map(e => e.data.turnId));
  const legacy = new Set(history.map(e => e.data.pendingTurnId));
  const pending = [...direct.map(t => ({...t,thread: task.id})), ...inbox]
    .filter(t => !resolved.has(t.id) && (!attempt || attempt.data.commentId === t.id || t.at >= attempt.at || legacy.has(t.id)))
    .sort((a,b) => a.at.getTime()-b.at.getTime() || a.id.localeCompare(b.id));
  const basis: unknown[] = [task.title,task.description,changes.map(e => e.id)];
  if (attempt) basis.push({id:attempt.id});
  const baseline = history.find(e => e.data.cutoff);
  const hash = createHash("sha256").update(JSON.stringify(basis)).digest("hex");
  const direction = baseline?.data.cutoff === hash && typeof baseline.data.bound === "string" ? baseline.data.bound : hash;
  return { direction, pending, changes, attempt: attempt?.id };
}

export async function assignmentForThread(tx: Executor, companyId: string, thread: string) {
  const [subject] = await tx.select({ id: inboxSubjects.assignmentId }).from(inboxSubjects)
    .where(and(eq(inboxSubjects.companyId,companyId),eq(inboxSubjects.taskId,thread)));
  return subject?.id;
}

type Response = { turnId: string; assignmentEffect?: AssignmentEffect | undefined; deliveryKey?: string };
export async function recordTurnEffect(tx: Executor, task: TaskRow, thread: string, actor: {id:string;runId:string}, response: Response) {
  const { turnId, assignmentEffect: effect } = response;
  const {companyId, id:taskId} = task;
  const [prior] = await tx.select({data:taskActivity.data}).from(taskActivity).where(and(
    eq(taskActivity.companyId,companyId),eq(taskActivity.taskId,taskId),eq(taskActivity.kind,"assignment_direction"),
    sql`${taskActivity.data}->>'turnId' = ${turnId}`));
  const productIds = effect?.effect === "amend" ? [...new Set(effect.productIds)].sort() : [];
  if (prior) {
    if (prior.data.assignmentEffect !== effect?.effect || prior.data.thread !== thread ||
        JSON.stringify(prior.data.productIds) !== JSON.stringify(productIds) ||
        (response.deliveryKey && response.deliveryKey !== prior.data.replyId))
      throw new ConflictError("This turn already has a different response.");
    return { replay: String(prior.data.replyId) };
  }
  if (task.status === "done" || task.status === "cancelled") {
    if (effect) throw new ConflictError("This assignment is closed. Reply with feedback instead.");
    return null;
  }
  if (!effect) throw new ConflictError("Include assignmentEffect in the final reply. Use a progress reply if the request is unclear.");
  const [run] = await tx.select({id:runs.id}).from(runs).where(and(eq(runs.companyId,companyId),eq(runs.id,actor.runId),
    eq(runs.taskId,thread),eq(runs.agentId,actor.id),eq(runs.status,"running")));
  if (!run || task.assigneeId !== actor.id || task.assigneeKind !== "agent") throw new ConflictError("Only the current assignment recipient can respond.");
  const {pending} = await assignmentRequirements(tx,task);
  if (pending[0]?.id !== turnId || pending[0].thread !== thread) throw new ConflictError("Answer pending assignment turns in order.");
  if (productIds.length) {
    const items = await tx.select({id:taskResults.workProductId}).from(taskResults).where(and(eq(taskResults.companyId,companyId),
      eq(taskResults.taskId,taskId),inArray(taskResults.workProductId,productIds)));
    if (items.length !== productIds.length) throw new ConflictError("Name only results of this assignment.");
  }
  const replyId = response.deliveryKey ?? newId();
  const id = newId();
  await insertActivity(tx,{companyId,taskId,id,kind:"assignment_direction",actorKind:"agent",actorId:actor.id,
    data:{turnId,thread,assignmentEffect:effect.effect,productIds,runId:actor.runId,replyId}});
  return {replyId, id, next: pending[1]?.thread, amended:effect.effect === "amend"};
}

// A disposition cites the original user comment. Editing it in place would
// silently change what was agreed, even in a historical lookback.
export async function guardTurnSource(tx: Executor, companyId: string, commentId: string) {
  const [comment] = await tx.select({taskId:taskComments.taskId}).from(taskComments)
    .where(and(eq(taskComments.companyId,companyId),eq(taskComments.id,commentId),eq(taskComments.authorKind,"user")));
  if (!comment) return;
  const id = await assignmentForThread(tx,companyId,comment.taskId) ?? comment.taskId;
  await lockTask(tx,companyId,id);
  if (await usesDelivery(tx,companyId,id))
    throw new ConflictError("This message is part of the assignment history. Send a follow-up to change the request.");
}

// Only the contiguous prefix is actionable. An Inbox turn can precede a
// direct task instruction, or vice versa. Never prompt a run to skip ahead.
export function actionableTurns(turns: {thread:string;id:string}[], thread:string) {
  const end = turns.findIndex(t => t.thread !== thread);
  return (end === -1 ? turns : turns.slice(0,end)).map(t=>t.id);
}
