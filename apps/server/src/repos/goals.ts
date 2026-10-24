import { and, asc, eq, sql } from "drizzle-orm";
import { goals, type Executor } from "@hindsight-os/db";
import type { ActorKind, Goal, GoalStatus, GoalTreeNode } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type GoalRow = typeof goals.$inferSelect;
export type NewGoalRow = typeof goals.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface GoalChanges {
  title?: string;
  description?: string;
  status?: GoalStatus;
  parentGoalId?: string | null;
  ownerKind?: ActorKind | null;
  ownerId?: string | null;
  targetDate?: string | null;
}

export function toGoal(row: GoalRow): Goal {
  return {
    id: row.id,
    companyId: row.companyId,
    slug: row.slug,
    title: row.title,
    description: row.description,
    status: row.status,
    parentGoalId: row.parentGoalId,
    owner: toActor(row.ownerKind, row.ownerId),
    targetDate: row.targetDate,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** P10b: the node's key results and its owner's name are joined on by `services/goals.ts`; the row alone carries neither. */
export function toGoalTreeNode(row: GoalRow, children: GoalTreeNode[]): GoalTreeNode {
  return { id: row.id, slug: row.slug, title: row.title, description: row.description, status: row.status, targetDate: row.targetDate, keyResults: [], children };
}

export async function listGoals(db: Executor, companyId: string): Promise<GoalRow[]> {
  return db.select().from(goals).where(eq(goals.companyId, companyId)).orderBy(asc(goals.title), asc(goals.slug));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findGoal(db: Executor, companyId: string, id: string): Promise<GoalRow | null> {
  const [row] = await db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.id, id))).limit(1);
  return row ?? null;
}

export async function findGoalBySlug(db: Executor, companyId: string, slug: string): Promise<GoalRow | null> {
  const [row] = await db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.slug, slug))).limit(1);
  return row ?? null;
}

export async function insertGoal(db: Executor, row: NewGoalRow): Promise<GoalRow> {
  const [inserted] = await db.insert(goals).values(row).returning();
  if (!inserted) throw new Error("insert into goals returned no row");
  return inserted;
}

export async function updateGoal(db: Executor, companyId: string, id: string, changes: GoalChanges): Promise<GoalRow | null> {
  const [row] = await db
    .update(goals)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(goals.companyId, companyId), eq(goals.id, id)))
    .returning();
  return row ?? null;
}
