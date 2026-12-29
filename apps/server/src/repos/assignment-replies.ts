import { requiredAcceptance } from "./request-reviews";
import { ConflictError } from "../errors";
import { usesDelivery } from "./assignment-origin";
import { createHash } from "node:crypto";
import { lockTask, type TaskRow } from "./tasks";
import { inboxSubjects, taskComments, taskActivity, tasks, type Executor } from "@hindsightai/db";
import { and, asc, desc, lte, notInArray, or, eq, isNull, sql } from "drizzle-orm";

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
export async function loadTurnFacts(tx: Executor, task: TaskRow) {
  const history = await tx.select({ id: taskActivity.id, data: taskActivity.data, kind: taskActivity.kind,
    at: sql<number>`extract(epoch from ${taskActivity.createdAt})*1000`.mapWith(Number) }).from(taskActivity).where(and(
    eq(taskActivity.companyId, task.companyId), eq(taskActivity.taskId, task.id),
    or(eq(taskActivity.kind, "assignment_direction"), and(eq(taskActivity.kind, "status_changed"),
      sql`(${taskActivity.data}->>'before' in ('done','cancelled') or ${taskActivity.data}->>'after' in ('done','cancelled'))`))))
    .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
  const status = history.filter(e => e.kind === "status_changed").reverse();
  const closed = (e: typeof status[number]) => e.data.after === "done" || e.data.after === "cancelled";
  const reopened = status.find(e => !closed(e));
  const attempt = reopened && { ...reopened, closedAt: status.find(e => closed(e) && e.at < reopened.at)?.at };
  const changes = history.filter(e => e.kind === "assignment_direction" && e.data.assignmentEffect === "amend");
  const sources = await tx.select({
    id:taskComments.id, thread:taskComments.taskId, at:sql<number>`extract(epoch from ${taskComments.createdAt})*1000`.mapWith(Number), userId:taskComments.authorId,
    kind:taskComments.mailKind,
    approval:sql<boolean>`${inboxSubjects.origin}=${taskComments.id} and ${requiredAcceptance}`,
    final:sql<boolean>`exists(select 1 from ${taskComments} r where r.company_id=${task.companyId}
      and r.task_id=${taskComments.taskId} and r.reply_to=${taskComments.id} and r.mail_kind='final'
      and (r.author_kind='user' or (r.author_kind='agent' and r.author_id=coalesce(${tasks.conversationAgentId},${tasks.assigneeId}))) and r.source_trust is null)`,
    notice:sql<number | null>`(select extract(epoch from max(r.created_at))*1000 from ${taskComments} r
      where r.company_id=${task.companyId} and r.task_id=${taskComments.taskId} and r.reply_to=${taskComments.id}
      and r.author_kind='system' and r.mail_kind='final' and r.source_trust is null)`,
  }).from(taskComments).innerJoin(tasks,eq(tasks.id,taskComments.taskId))
    .leftJoin(inboxSubjects,and(eq(inboxSubjects.companyId,task.companyId),eq(inboxSubjects.taskId,taskComments.taskId)))
    .where(and(eq(tasks.companyId,task.companyId),eq(taskComments.companyId,task.companyId),
      eq(taskComments.authorKind,"user"),isNull(taskComments.sourceTrust),isNull(taskComments.replyTo),
      or(eq(taskComments.taskId,task.id),and(eq(inboxSubjects.assignmentId,task.id),eq(inboxSubjects.userId,taskComments.authorId)))))
    .orderBy(asc(taskComments.createdAt),asc(taskComments.id));
  const basis: unknown[] = [task.title,task.description,changes.map(e => e.id)];
  if (attempt) basis.push({id:attempt.id});
  const baseline = history.find(e => e.data.cutoff);
  const hash = createHash("sha256").update(JSON.stringify(basis)).digest("hex");
  const direction = baseline?.data.cutoff === hash && typeof baseline.data.bound === "string" ? baseline.data.bound : hash;
  return { direction, sources, history, changes, attempt };
}

// Neither a run summary nor an unaddressed comment is a reply on a live
// assignment channel. Older questions may have no mail kind at all.
export async function requiresAddressedReply(tx: Executor, task: TaskRow, at?: Date) {
  const [latest] = await tx.select({ kind: taskComments.mailKind, assignment: tasks.id }).from(taskComments)
    .leftJoin(inboxSubjects, and(eq(inboxSubjects.companyId, task.companyId), eq(inboxSubjects.taskId, task.id)))
    .leftJoin(tasks, and(eq(tasks.companyId, task.companyId), eq(tasks.id, inboxSubjects.assignmentId),
      notInArray(tasks.status, ["done", "cancelled"])))
    .where(and(eq(taskComments.companyId, task.companyId), eq(taskComments.taskId, task.id), eq(taskComments.authorKind, "user"),
      at ? lte(taskComments.createdAt, at) : undefined))
    .orderBy(desc(taskComments.createdAt), desc(taskComments.id)).limit(1);
  return !!latest?.assignment || latest?.kind === "question" || latest?.kind === "reviewed_question";
}

export async function assignmentForThread(tx: Executor, companyId: string, thread: string) {
  const [subject] = await tx.select({ id: inboxSubjects.assignmentId }).from(inboxSubjects)
    .where(and(eq(inboxSubjects.companyId,companyId),eq(inboxSubjects.taskId,thread)));
  return subject?.id;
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
