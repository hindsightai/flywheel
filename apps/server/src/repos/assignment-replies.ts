import { createHash } from "node:crypto";
import type { TaskRow } from "./tasks";
import { inboxSubjects, taskComments, tasks, type Executor } from "@hindsightai/db";
import { and, asc, eq, isNull } from "drizzle-orm";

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

export async function directionHash(tx: Executor, task: TaskRow) {
  const comments = await tx
    .select({ id: taskComments.id, body: taskComments.body })
    .from(taskComments)
    .where(and(eq(taskComments.taskId, task.id), eq(taskComments.companyId, task.companyId), eq(taskComments.authorKind, "user")))
    .orderBy(asc(taskComments.id));
  const replies = task.assigneeId ? await assignmentReplies(tx, task.companyId, task.id, task.assigneeId) : [];
  const direction = [task.title, task.description, comments, ...(replies.length ? [replies.map(({ id, body }) => ({ id, body }))] : [])];
  return createHash("sha256").update(JSON.stringify(direction)).digest("hex");
}
