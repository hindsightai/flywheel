import { and, eq } from "drizzle-orm";
import { taskComments, tasks, type Executor } from "@hindsight-os/db";

/**
 * A mention, as the composer writes one: `[Wren Ito](user://019a0f6e-…)`.
 *
 * The id is what counts, not the name — a display name can change, and two people can share one. The pattern
 * is deliberately strict about the scheme so a link to anything else is not read as a mention.
 */
const MENTION = /\[[^\]]*\]\(user:\/\/([0-9a-fA-F-]{36})\)/g;

export function mentionedUserIds(markdown: string): string[] {
  return [...markdown.matchAll(MENTION)].map((match) => (match[1] ?? "").toLowerCase()).filter((id) => id !== "");
}

/**
 * Whether this person is part of this task, in Paperclip's four senses: they created it, they are its human
 * assignee, they have commented on it, or somebody has mentioned them in it.
 *
 * This is the rule P6a deliberately left out. With one seeded operator it could only ever answer true, so
 * building it then would have been machinery with no observable effect — and it belongs on the server in any
 * case, because the browser cannot know who commented on a task it has never opened.
 *
 * Four senses rather than two because the point is *participation*, not ownership: somebody who answered a
 * question on a task three days ago is the right person to tell when that task's run fails, and they are
 * neither its creator nor its assignee.
 *
 * An agent is never a participant. A task assigned to an agent, commented on only by agents, has no human
 * watching it — and the honest answer there is that nobody is toasted, not that everybody is.
 */
export async function isParticipant(db: Executor, companyId: string, taskId: string, userId: string): Promise<boolean> {
  const [task] = await db
    .select({
      createdByKind: tasks.createdByKind,
      createdById: tasks.createdById,
      assigneeKind: tasks.assigneeKind,
      assigneeId: tasks.assigneeId,
      description: tasks.description,
    })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)))
    .limit(1);
  if (!task) return false;
  if (task.createdByKind === "user" && task.createdById === userId) return true;
  if (task.assigneeKind === "user" && task.assigneeId === userId) return true;
  if (mentionedUserIds(task.description).includes(userId.toLowerCase())) return true;

  const comments = await db
    .select({ authorKind: taskComments.authorKind, authorId: taskComments.authorId, body: taskComments.body })
    .from(taskComments)
    .where(and(eq(taskComments.companyId, companyId), eq(taskComments.taskId, taskId)));
  return comments.some((comment) => (comment.authorKind === "user" && comment.authorId === userId) || mentionedUserIds(comment.body).includes(userId.toLowerCase()));
}
