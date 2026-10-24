import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { goals, type Executor } from "@hindsight-os/db";
import type { ActorKind, Goal, GoalStatus, GoalTreeNode, KeyResultSummary } from "@hindsight-os/shared";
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

/**
 * P10b: the node's key results and its owner's name are joined on by `services/goals.ts` — the row alone carries
 * neither — and handed in here, so one place decides what a tree node looks like. `ownerName` is left off the
 * object rather than set to null when the goal has no owner, which the shape says is the common case on a draft.
 */
export function toGoalTreeNode(row: GoalRow, children: GoalTreeNode[], keyResults: KeyResultSummary[] = [], ownerName?: string): GoalTreeNode {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    status: row.status,
    targetDate: row.targetDate,
    ...(ownerName ? { ownerName } : {}),
    keyResults,
    children,
  };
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

/**
 * P10b: the subtree rooted at `rootId`, the root first and then every descendant, in `listGoals` order within each
 * level of the walk. One query and a walk in memory rather than a query per level (the same trade `wouldCreateCycle`
 * makes): the callers that need a whole subtree — replacing the draft board, flipping it to `active`, asking whether
 * a key result sits on it — all want it at once. A goal whose parent is outside the subtree is not in it; a parent
 * loop cannot bring a row back twice, because `seen` guards the walk.
 */
export async function listSubtreeGoals(db: Executor, companyId: string, rootId: string): Promise<GoalRow[]> {
  const rows = await listGoals(db, companyId);
  const childrenOf = new Map<string, GoalRow[]>();
  for (const row of rows) {
    if (!row.parentGoalId) continue;
    const siblings = childrenOf.get(row.parentGoalId) ?? [];
    siblings.push(row);
    childrenOf.set(row.parentGoalId, siblings);
  }
  const root = rows.find((row) => row.id === rootId);
  if (!root) return [];
  const out: GoalRow[] = [];
  const seen = new Set<string>();
  const queue: GoalRow[] = [root];
  while (queue.length > 0) {
    const row = queue.shift()!;
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
    queue.push(...(childrenOf.get(row.id) ?? []));
  }
  return out;
}

/** The goals named, gone, with their key results behind them (`key_results.goal_id` cascades). Returns the count removed. */
export async function deleteGoals(db: Executor, companyId: string, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await db
    .delete(goals)
    .where(and(eq(goals.companyId, companyId), inArray(goals.id, [...ids])))
    .returning({ id: goals.id });
  return rows.length;
}

/**
 * P10b: the Boss agreed the tree, so every node of it that is still a draft becomes real — in one statement, so two
 * agreements racing cannot half-activate a board. A node that is already something else (`active`, `achieved`,
 * `abandoned`) is left exactly as it is: agreement is not a way to reopen closed work.
 */
export async function activateDraftGoals(db: Executor, companyId: string, ids: readonly string[]): Promise<GoalRow[]> {
  if (ids.length === 0) return [];
  return db
    .update(goals)
    .set({ status: "active", updatedAt: sql`now()` })
    .where(and(eq(goals.companyId, companyId), inArray(goals.id, [...ids]), eq(goals.status, "draft")))
    .returning();
}

export async function updateGoal(db: Executor, companyId: string, id: string, changes: GoalChanges): Promise<GoalRow | null> {
  const [row] = await db
    .update(goals)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(goals.companyId, companyId), eq(goals.id, id)))
    .returning();
  return row ?? null;
}
