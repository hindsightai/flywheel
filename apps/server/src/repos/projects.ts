import { and, asc, eq, sql } from "drizzle-orm";
import { projects, type Executor } from "@hindsight-os/db";
import type { ActorKind, Project, ProjectStatus } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type ProjectRow = typeof projects.$inferSelect;
export type NewProjectRow = typeof projects.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface ProjectChanges {
  name?: string;
  summary?: string;
  status?: ProjectStatus;
  goalId?: string | null;
  leadKind?: ActorKind | null;
  leadId?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
}

export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    companyId: row.companyId,
    key: row.key,
    name: row.name,
    summary: row.summary,
    status: row.status,
    pauseReason: row.pauseReason,
    goalId: row.goalId,
    lead: toActor(row.leadKind, row.leadId),
    startDate: row.startDate,
    targetDate: row.targetDate,
    nextTaskNumber: row.nextTaskNumber,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listProjects(db: Executor, companyId: string): Promise<ProjectRow[]> {
  return db.select().from(projects).where(eq(projects.companyId, companyId)).orderBy(asc(projects.key));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findProject(db: Executor, companyId: string, id: string): Promise<ProjectRow | null> {
  const [row] = await db.select().from(projects).where(and(eq(projects.companyId, companyId), eq(projects.id, id))).limit(1);
  return row ?? null;
}

export async function findProjectByKey(db: Executor, companyId: string, key: string): Promise<ProjectRow | null> {
  const [row] = await db.select().from(projects).where(and(eq(projects.companyId, companyId), eq(projects.key, key))).limit(1);
  return row ?? null;
}

export async function insertProject(db: Executor, row: NewProjectRow): Promise<ProjectRow> {
  const [inserted] = await db.insert(projects).values(row).returning();
  if (!inserted) throw new Error("insert into projects returned no row");
  return inserted;
}

export async function updateProject(db: Executor, companyId: string, id: string, changes: ProjectChanges): Promise<ProjectRow | null> {
  const [row] = await db
    .update(projects)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(projects.companyId, companyId), eq(projects.id, id)))
    .returning();
  return row ?? null;
}

/**
 * A budget is the only thing that pauses a project, so the column has its own setter rather than a `ProjectChanges`
 * key the operator's patch could reach. Not a user-visible edit of the project, so `updated_at` is untouched.
 */
export async function setProjectPauseReason(db: Executor, companyId: string, id: string, reason: ProjectRow["pauseReason"]): Promise<ProjectRow | null> {
  const [row] = await db
    .update(projects)
    .set({ pauseReason: reason })
    .where(and(eq(projects.companyId, companyId), eq(projects.id, id)))
    .returning();
  return row ?? null;
}

/** `SELECT ... FOR UPDATE` on the project row: task identifiers read and increment `next_task_number` under it (spec §5). Always take `lockCompany` first (lock order company → project → document). */
export async function lockProject(tx: Executor, companyId: string, id: string): Promise<ProjectRow | null> {
  const [row] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.companyId, companyId), eq(projects.id, id)))
    .for("update");
  return row ?? null;
}

/** Call under `lockProject`; the counter is not a user-visible edit, so `updated_at` is untouched. */
export async function setProjectNextTaskNumber(tx: Executor, id: string, next: number): Promise<void> {
  await tx.update(projects).set({ nextTaskNumber: next }).where(eq(projects.id, id));
}
