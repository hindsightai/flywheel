import { and, asc, eq, sql } from "drizzle-orm";
import { taskComments, type Executor } from "@hindsight-os/db";
import type { TaskComment } from "@hindsight-os/shared";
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
  const [inserted] = await db.insert(taskComments).values(row).returning();
  if (!inserted) throw new Error("insert into task_comments returned no row");
  return inserted;
}

/**
 * An edit stamps `edited_at` (spec §5) as well as `updated_at`.
 *
 * Both come from the database's clock, not this process's. A row's `created_at` and `updated_at` default to
 * `now()`, so stamping an edit with `new Date()` put two different clocks on one row — and a server a few
 * milliseconds behind Postgres produced an edit that claimed to predate the insert it was editing. The test that
 * asserts an edit is not older than its original failed twice on that, seven and fourteen milliseconds out, and
 * was read as flake both times. A timestamp that is compared against another must come from whatever stamped it.
 */
export async function findComment(db: Executor, companyId: string, id: string): Promise<CommentRow | null> {
  const [row] = await db.select().from(taskComments).where(and(eq(taskComments.companyId, companyId), eq(taskComments.id, id))).limit(1);
  return row ?? null;
}

export async function updateCommentBody(db: Executor, companyId: string, id: string, body: string): Promise<CommentRow | null> {
  const now = sql`now()`;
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
