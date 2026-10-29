import { and, asc, eq, inArray } from "drizzle-orm";
import { approvalComments, approvals, taskApprovals, type Executor } from "@hindsight-os/db";
import type { Approval, ApprovalComment, ApprovalEffectState, ApprovalKind, ApprovalStatus } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type ApprovalRow = typeof approvals.$inferSelect;
export type ApprovalCommentRow = typeof approvalComments.$inferSelect;

/** Pending and revision_requested both need the operator; the inbox and the default list use this set. */
export const OPEN_APPROVAL_STATUSES = ["pending", "revision_requested"] as const satisfies readonly ApprovalStatus[];

export function toApproval(row: ApprovalRow): Approval {
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind as ApprovalKind,
    status: row.status as ApprovalStatus,
    title: row.title,
    rationale: row.rationale,
    payload: row.payload,
    subject: row.subject,
    effect: row.effect,
    effectState: row.effectState as ApprovalEffectState | null,
    effectError: row.effectError,
    requestedBy: toActor(row.requestedByKind, row.requestedById),
    decisionNote: row.decisionNote,
    decidedBy: toActor(row.decidedByKind, row.decidedById),
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const toApprovalComment = (row: ApprovalCommentRow): ApprovalComment => ({
  id: row.id,
  companyId: row.companyId,
  approvalId: row.approvalId,
  author: toActor(row.authorKind, row.authorId),
  body: row.body,
  createdAt: row.createdAt.toISOString(),
});

export async function insertApproval(db: Executor, row: typeof approvals.$inferInsert): Promise<ApprovalRow> {
  const [inserted] = await db.insert(approvals).values(row).returning();
  if (!inserted) throw new Error("insert into approvals returned no row");
  return inserted;
}

export async function findApproval(db: Executor, companyId: string, id: string): Promise<ApprovalRow | null> {
  const [row] = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.companyId, companyId), eq(approvals.id, id)))
    .limit(1);
  return row ?? null;
}

/** `FOR UPDATE`: two approve clicks on the same row must not both wake the requester. */
export async function lockApproval(db: Executor, companyId: string, id: string): Promise<ApprovalRow | null> {
  const [row] = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.companyId, companyId), eq(approvals.id, id)))
    .limit(1)
    .for("update");
  return row ?? null;
}

export async function updateApproval(db: Executor, id: string, changes: Partial<typeof approvals.$inferInsert>): Promise<ApprovalRow | null> {
  const [row] = await db
    .update(approvals)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(approvals.id, id))
    .returning();
  return row ?? null;
}

/** Oldest first, so the inbox's age order and this list agree. */
export async function listApprovals(db: Executor, companyId: string, statuses?: readonly ApprovalStatus[]): Promise<ApprovalRow[]> {
  const where = statuses ? and(eq(approvals.companyId, companyId), inArray(approvals.status, [...statuses])) : eq(approvals.companyId, companyId);
  return db.select().from(approvals).where(where).orderBy(asc(approvals.createdAt), asc(approvals.id));
}

/** The open approvals of one task, oldest first: `governance-blockers.recompute` asks for exactly this. */
export async function listOpenApprovalsForTask(db: Executor, companyId: string, taskId: string): Promise<ApprovalRow[]> {
  return db
    .select({ approval: approvals })
    .from(taskApprovals)
    .innerJoin(approvals, eq(approvals.id, taskApprovals.approvalId))
    .where(and(eq(taskApprovals.companyId, companyId), eq(taskApprovals.taskId, taskId), inArray(approvals.status, [...OPEN_APPROVAL_STATUSES])))
    .orderBy(asc(approvals.createdAt), asc(approvals.id))
    .then((rows) => rows.map((row) => row.approval));
}

export async function listTaskIdsForApproval(db: Executor, companyId: string, approvalId: string): Promise<string[]> {
  return db
    .select({ taskId: taskApprovals.taskId })
    .from(taskApprovals)
    .where(and(eq(taskApprovals.companyId, companyId), eq(taskApprovals.approvalId, approvalId)))
    .orderBy(asc(taskApprovals.createdAt), asc(taskApprovals.taskId))
    .then((rows) => rows.map((row) => row.taskId));
}

export async function linkTask(db: Executor, companyId: string, approvalId: string, taskId: string): Promise<void> {
  await db.insert(taskApprovals).values({ companyId, approvalId, taskId }).onConflictDoNothing();
}

export async function unlinkTask(db: Executor, companyId: string, approvalId: string, taskId: string): Promise<void> {
  await db.delete(taskApprovals).where(and(eq(taskApprovals.companyId, companyId), eq(taskApprovals.approvalId, approvalId), eq(taskApprovals.taskId, taskId)));
}

export async function insertApprovalComment(db: Executor, row: typeof approvalComments.$inferInsert): Promise<ApprovalCommentRow> {
  const [inserted] = await db.insert(approvalComments).values(row).returning();
  if (!inserted) throw new Error("insert into approval_comments returned no row");
  return inserted;
}

export async function listApprovalComments(db: Executor, companyId: string, approvalId: string): Promise<ApprovalCommentRow[]> {
  return db
    .select()
    .from(approvalComments)
    .where(and(eq(approvalComments.companyId, companyId), eq(approvalComments.approvalId, approvalId)))
    .orderBy(asc(approvalComments.createdAt), asc(approvalComments.id));
}
