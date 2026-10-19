import { and, asc, eq, inArray, max } from "drizzle-orm";
import { queuedComments, type Executor } from "@hindsight-os/db";
import type { QueuedComment } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type QueuedCommentRow = typeof queuedComments.$inferSelect;
export const toQueuedComment = (row: QueuedCommentRow): QueuedComment => ({
  id: row.id, taskId: row.taskId, author: toActor(row.authorKind, row.authorId), body: row.body, mode: row.mode, position: row.position, status: row.status, deliveredRunId: row.deliveredRunId, createdAt: row.createdAt.toISOString(),
});

export async function nextPosition(db: Executor, taskId: string): Promise<number> {
  const [row] = await db.select({ m: max(queuedComments.position) }).from(queuedComments).where(eq(queuedComments.taskId, taskId));
  return (row?.m ?? 0) + 1;
}
export async function insertQueuedComment(db: Executor, row: typeof queuedComments.$inferInsert): Promise<QueuedCommentRow> {
  const [inserted] = await db.insert(queuedComments).values(row).returning();
  if (!inserted) throw new Error("insert into queued_comments returned no row");
  return inserted;
}
export async function listQueuedForTask(db: Executor, companyId: string, taskId: string, statuses: readonly QueuedCommentRow["status"][] = ["queued"]): Promise<QueuedCommentRow[]> {
  return db.select().from(queuedComments).where(and(eq(queuedComments.companyId, companyId), eq(queuedComments.taskId, taskId), inArray(queuedComments.status, [...statuses]))).orderBy(asc(queuedComments.position));
}
export async function setPositions(db: Executor, companyId: string, orderedIds: readonly string[]): Promise<void> {
  for (const [index, id] of orderedIds.entries()) await db.update(queuedComments).set({ position: index + 1 }).where(and(eq(queuedComments.companyId, companyId), eq(queuedComments.id, id)));
}
export async function markDelivered(db: Executor, ids: readonly string[], runId: string): Promise<void> {
  if (ids.length === 0) return;
  await db.update(queuedComments).set({ status: "delivered", deliveredRunId: runId, deliveredAt: new Date() }).where(inArray(queuedComments.id, [...ids]));
}
export async function discardQueued(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db.update(queuedComments).set({ status: "discarded" }).where(and(eq(queuedComments.companyId, companyId), eq(queuedComments.id, id), eq(queuedComments.status, "queued"))).returning({ id: queuedComments.id });
  return rows.length > 0;
}
