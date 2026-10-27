import { and, asc, count, eq, notInArray, sql } from "drizzle-orm";
import { projects, tasks, type Executor } from "@hindsight-os/db";
import type { ActorKind, Project, ProjectScheduleKind, ProjectStatus } from "@hindsight-os/shared";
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
  /** D5: how the project is scheduled. The caller chooses it; this only writes it. */
  scheduleKind?: ProjectScheduleKind;
  /** P10c R9, R10: the project this one is part of. The one-level rule is the service's; this only writes it. */
  parentProjectId?: string | null;
  /** P10c R11, R12: what the project hands over, and the artifact that satisfies it. */
  deliverable?: string;
  deliverableArtifactId?: string | null;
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
    keyResultId: row.keyResultId,
    lead: toActor(row.leadKind, row.leadId),
    startDate: row.startDate,
    targetDate: row.targetDate,
    scheduleKind: row.scheduleKind,
    parentProjectId: row.parentProjectId,
    deliverable: row.deliverable,
    deliverableArtifactId: row.deliverableArtifactId,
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

/** P10c R10: how many projects name this one as their parent — a project that holds sub-projects may not be put inside one. */
export async function countChildProjects(db: Executor, companyId: string, parentProjectId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(projects)
    .where(and(eq(projects.companyId, companyId), eq(projects.parentProjectId, parentProjectId)));
  return row?.n ?? 0;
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

/**
 * The projects an agent is working in: the ones it leads, and the ones its open tasks belong to. "Working in" has
 * to be a property of the agent and not of a request, because the profile layer is asked "what can this agent
 * call" with no task in hand — so a project binding reaches the agent for as long as it holds work there.
 */
export async function projectIdsForAgent(db: Executor, companyId: string, agentId: string): Promise<string[]> {
  const led = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.companyId, companyId), eq(projects.leadKind, "agent"), eq(projects.leadId, agentId)));
  const working = await db
    .selectDistinct({ id: tasks.projectId })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId), notInArray(tasks.status, ["done", "cancelled"])));
  return [...new Set([...led.map((r) => r.id), ...working.flatMap((r) => (r.id ? [r.id] : []))])];
}
