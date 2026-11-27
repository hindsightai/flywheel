import { and, asc, count, eq, gte, inArray, lt, min } from "drizzle-orm";
import { businessFunctions, commitmentSlots, commitments, deliverableTypes, tasks, type Executor } from "@hindsight-os/db";
import type { PacingChange, BusinessFunctionStatus, Commitment, CommitmentSlot, CommitmentSlotStatus, DeliverableField, DeliverableType, FunctionTraits } from "@hindsight-os/shared";

export type BusinessFunctionRow = typeof businessFunctions.$inferSelect;
export type NewBusinessFunctionRow = typeof businessFunctions.$inferInsert;
export type DeliverableTypeRow = typeof deliverableTypes.$inferSelect;
export type CommitmentRow = typeof commitments.$inferSelect;
export type CommitmentSlotRow = typeof commitmentSlots.$inferSelect;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface BusinessFunctionChanges {
  /** The lead's choice about testing. The person's switch clears it. */
  testsAsked?: boolean | null;
  teamId?: string;
  name?: string;
  status?: BusinessFunctionStatus;
  pipelineId?: string | null;
  reviewableOutput?: boolean;
  owedToAPerson?: boolean;
  hasStages?: boolean;
  waitsOutside?: boolean;
  hasWindow?: boolean;
  hasArms?: boolean;
  manyInstances?: boolean;
  /** The stored overrides of the pacing settings, checked before the write. */
  pacing?: PacingChange;
  resultReaderAgentId?: string | null;
  updatedAt?: Date;
}

/** The seven columns, read off a row. The screen reads traits, so every read hands it the whole set. */
export function toTraits(row: BusinessFunctionRow): FunctionTraits {
  return {
    reviewableOutput: row.reviewableOutput,
    owedToAPerson: row.owedToAPerson,
    hasStages: row.hasStages,
    waitsOutside: row.waitsOutside,
    hasWindow: row.hasWindow,
    hasArms: row.hasArms,
    manyInstances: row.manyInstances,
  };
}

export function toDeliverableType(row: DeliverableTypeRow): DeliverableType {
  return {
    id: row.id,
    businessFunctionId: row.businessFunctionId,
    key: row.key,
    label: row.label,
    fields: (row.fields as DeliverableField[] | null) ?? [],
    completedBy: row.completedBy,
    deliverableMedia: (row.deliverableMedia as DeliverableType["deliverableMedia"]) ?? null,
    maxBytes: row.maxBytes,
    needsDocument: row.needsDocument,
    isDeliverable: row.isDeliverable,
    pipelineId: row.pipelineId,
    resultAfterHours: row.resultAfterHours,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toCommitment(row: CommitmentRow): Commitment {
  return {
    id: row.id,
    businessFunctionId: row.businessFunctionId,
    kind: row.kind,
    times: (row.times as string[] | null) ?? [],
    timezone: row.timezone,
    count: row.count,
    periodMinutes: row.periodMinutes,
    withinMinutes: row.withinMinutes,
    wipCap: row.wipCap,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toCommitmentSlot(row: CommitmentSlotRow): CommitmentSlot {
  return {
    id: row.id,
    businessFunctionId: row.businessFunctionId,
    slotAt: row.slotAt.toISOString(),
    status: row.status,
    taskId: row.taskId,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listFunctions(db: Executor, companyId: string): Promise<BusinessFunctionRow[]> {
  return db.select().from(businessFunctions).where(eq(businessFunctions.companyId, companyId)).orderBy(asc(businessFunctions.name));
}

/** Every function this company made from that solution. An organization may run one solution many times. */
export async function findFunctionsBySolution(db: Executor, companyId: string, solutionKey: string): Promise<BusinessFunctionRow[]> {
  return db
    .select()
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.solutionKey, solutionKey)));
}

/**
 * The slugs this company's functions already hold, for picking a free one.
 *
 * Two teams from one solution start from the same name, so the second needs its own slug. A pick used to be
 * refused instead: somebody running two channels was told the solution was taken.
 */
export async function functionSlugsTaken(db: Executor, companyId: string): Promise<Set<string>> {
  const rows = await db.select({ slug: businessFunctions.slug }).from(businessFunctions).where(eq(businessFunctions.companyId, companyId));
  return new Set(rows.map((row) => row.slug));
}

/** Always scoped by company: an id from another company is simply not found. */
export async function findFunction(db: Executor, companyId: string, id: string): Promise<BusinessFunctionRow | null> {
  const [row] = await db.select().from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, id))).limit(1);
  return row ?? null;
}

/** The strength of the lock on the function row. */
export type FunctionLock = "update" | "no key update";

/**
 * `SELECT ... FOR UPDATE` on the function row. A write that reads a field of the row, changes it and writes it back
 * takes this lock first, so two such writes on one function do not lose each other's change.
 *
 * The setup answer path takes `no key update`. A task update there takes KEY SHARE on the row, and FOR UPDATE
 * conflicts with KEY SHARE (see `startFunctionWithin` in services/setup.ts).
 */
export async function findFunctionForUpdate(tx: Executor, companyId: string, id: string, lock: FunctionLock = "update"): Promise<BusinessFunctionRow | null> {
  const [row] = await tx.select().from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, id))).limit(1).for(lock);
  return row ?? null;
}

export async function insertFunction(db: Executor, row: NewBusinessFunctionRow): Promise<BusinessFunctionRow> {
  const [inserted] = await db.insert(businessFunctions).values(row).returning();
  if (!inserted) throw new Error("insert into business_functions returned no row");
  return inserted;
}

export async function updateFunction(db: Executor, companyId: string, id: string, changes: BusinessFunctionChanges): Promise<BusinessFunctionRow | null> {
  const [row] = await db
    .update(businessFunctions)
    .set(changes)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, id)))
    .returning();
  return row ?? null;
}

export async function typesOfFunctions(db: Executor, functionIds: string[]): Promise<DeliverableTypeRow[]> {
  if (functionIds.length === 0) return [];
  return db.select().from(deliverableTypes).where(inArray(deliverableTypes.businessFunctionId, functionIds)).orderBy(asc(deliverableTypes.key));
}

export async function insertDeliverableType(db: Executor, row: typeof deliverableTypes.$inferInsert): Promise<DeliverableTypeRow> {
  const [inserted] = await db.insert(deliverableTypes).values(row).returning();
  if (!inserted) throw new Error("insert into deliverable_types returned no row");
  return inserted;
}

/** Always scoped by company: a type from another company cannot shape this company's task. */
export async function findDeliverableType(db: Executor, companyId: string, id: string): Promise<DeliverableTypeRow | null> {
  const [row] = await db.select().from(deliverableTypes).where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.id, id))).limit(1);
  return row ?? null;
}

export async function commitmentsOfFunctions(db: Executor, functionIds: string[]): Promise<CommitmentRow[]> {
  if (functionIds.length === 0) return [];
  return db.select().from(commitments).where(inArray(commitments.businessFunctionId, functionIds));
}

/** One row per function, so a second promise replaces the first rather than sitting beside it. */
/** The rate that the function promised: `count` in `periodMinutes`, and the zone of its days. Null when its commitment is of another kind, or it has none. */
export async function rateOfFunction(db: Executor, functionId: string): Promise<{ count: number; periodMinutes: number; timezone: string } | null> {
  const [row] = await db.select().from(commitments).where(and(eq(commitments.businessFunctionId, functionId), eq(commitments.kind, "rate")));
  return row?.count && row.periodMinutes ? { count: row.count, periodMinutes: row.periodMinutes, timezone: row.timezone ?? "UTC" } : null;
}

/** The cap of the function: how many finished work products may wait to go out at 1 time. Null when it has none. */
export async function wipCapOfFunction(db: Executor, functionId: string): Promise<number | null> {
  const [row] = await db.select({ wipCap: commitments.wipCap }).from(commitments).where(eq(commitments.businessFunctionId, functionId));
  return row?.wipCap ?? null;
}

export async function upsertCommitment(db: Executor, row: typeof commitments.$inferInsert): Promise<CommitmentRow> {
  const [inserted] = await db
    .insert(commitments)
    .values(row)
    .onConflictDoUpdate({
      target: commitments.businessFunctionId,
      set: {
        kind: row.kind,
        times: row.times,
        timezone: row.timezone ?? null,
        count: row.count ?? null,
        periodMinutes: row.periodMinutes ?? null,
        withinMinutes: row.withinMinutes ?? null,
        wipCap: row.wipCap ?? null,
        updatedAt: new Date(),
      },
    })
    .returning();
  if (!inserted) throw new Error("upsert into commitments returned no row");
  return inserted;
}

export async function deleteCommitment(db: Executor, companyId: string, functionId: string): Promise<void> {
  await db.delete(commitments).where(and(eq(commitments.companyId, companyId), eq(commitments.businessFunctionId, functionId)));
}

export async function insertCommitmentSlot(db: Executor, row: typeof commitmentSlots.$inferInsert): Promise<CommitmentSlotRow> {
  const [inserted] = await db.insert(commitmentSlots).values(row).returning();
  if (!inserted) throw new Error("insert into commitment_slots returned no row");
  return inserted;
}

export async function listCommitmentSlots(db: Executor, companyId: string, functionId: string): Promise<CommitmentSlotRow[]> {
  return db
    .select()
    .from(commitmentSlots)
    .where(and(eq(commitmentSlots.companyId, companyId), eq(commitmentSlots.businessFunctionId, functionId)))
    .orderBy(asc(commitmentSlots.slotAt));
}

/**
 * The slots in a UTC window, with the title of the task that filled each one.
 *
 * A skipped slot, or one whose task is gone, has no title. The join holds the company as well as the id, so a
 * slot can never show a title from another company's task.
 */
export async function listCommitmentSlotsBetween(db: Executor, companyId: string, functionId: string, from: Date, to: Date): Promise<Array<{ slot: CommitmentSlotRow; taskTitle: string | null }>> {
  const rows = await db
    .select({ slot: commitmentSlots, taskTitle: tasks.title })
    .from(commitmentSlots)
    .leftJoin(tasks, and(eq(tasks.id, commitmentSlots.taskId), eq(tasks.companyId, commitmentSlots.companyId)))
    .where(and(eq(commitmentSlots.companyId, companyId), eq(commitmentSlots.businessFunctionId, functionId), gte(commitmentSlots.slotAt, from), lt(commitmentSlots.slotAt, to)))
    .orderBy(asc(commitmentSlots.slotAt));
  return rows.map((row) => ({ slot: row.slot, taskTitle: row.taskTitle ?? null }));
}

/** How many slots of each status the function has written down, and when the first one was. One query, no rows loaded. */
export async function commitmentSlotTotals(db: Executor, companyId: string, functionId: string): Promise<{ byStatus: Record<CommitmentSlotStatus, number>; first: Date | null }> {
  const scope = and(eq(commitmentSlots.companyId, companyId), eq(commitmentSlots.businessFunctionId, functionId));
  const [counts, [earliest]] = await Promise.all([
    db.select({ status: commitmentSlots.status, total: count() }).from(commitmentSlots).where(scope).groupBy(commitmentSlots.status),
    db.select({ first: min(commitmentSlots.slotAt) }).from(commitmentSlots).where(scope),
  ]);
  const byStatus: Record<CommitmentSlotStatus, number> = { filled: 0, skipped: 0 };
  for (const row of counts) byStatus[row.status] = row.total;
  return { byStatus, first: earliest?.first ?? null };
}

/** Whether the company has a task with this id. The slot's foreign key checks the id alone. */
export async function taskExists(db: Executor, companyId: string, taskId: string): Promise<boolean> {
  const [row] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))).limit(1);
  return row !== undefined;
}
