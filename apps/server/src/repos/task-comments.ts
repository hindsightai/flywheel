import { and, asc, eq, sql } from "drizzle-orm";
import { taskComments, type Executor } from "@hindsightai/db";
import type { TaskComment } from "@hindsightai/shared";
import { toActor } from "../db/actors";

export type CommentRow = typeof taskComments.$inferSelect;
export type NewCommentRow = typeof taskComments.$inferInsert;

export function toTaskComment(row: CommentRow): TaskComment {
  return {
    id: row.id,
    companyId: row.companyId,
    taskId: row.taskId,
    author: toActor(row.authorKind, row.authorId),
    body: row.body,
    ...(row.sharedDocument && { sharedDocument: row.sharedDocument }),
    ...(row.deliveredWork && { deliveredWork: row.deliveredWork }),
    sourceTrust: row.sourceTrust ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    editedAt: row.editedAt ? row.editedAt.toISOString() : null,
  };
}

export async function listCommentsForTask(db: Executor, companyId: string, taskId: string): Promise<CommentRow[]> {
  return db
    .select()
    .from(taskComments)
    .where(and(eq(taskComments.companyId, companyId), eq(taskComments.taskId, taskId)))
    .orderBy(asc(taskComments.createdAt), asc(taskComments.id));
}

export async function insertComment(db: Executor, row: NewCommentRow): Promise<CommentRow> {
  const [inserted] = await db.insert(taskComments).values({ ...row, createdAt: row.createdAt ?? sql`clock_timestamp()`, updatedAt: row.updatedAt ?? sql`clock_timestamp()` }).returning();
  if (!inserted) throw new Error("insert into task_comments returned no row");
  return inserted;
}

// Use the same database clock as insertion, including after waiting for a lock.
export async function updateCommentBody(db: Executor, companyId: string, id: string, body: string): Promise<CommentRow | null> {
  const now = sql`statement_timestamp()`;
  const [row] = await db
    .update(taskComments)
    .set({ body, editedAt: now, updatedAt: now })
    .where(and(eq(taskComments.companyId, companyId), eq(taskComments.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteComment(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(taskComments)
    .where(and(eq(taskComments.companyId, companyId), eq(taskComments.id, id)))
    .returning({ id: taskComments.id });
  return rows.length > 0;
}
