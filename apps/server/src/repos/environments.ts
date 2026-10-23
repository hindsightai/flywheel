import { and, asc, count, eq, inArray, ne, sql } from "drizzle-orm";
import { agents, environmentLeases, environments, type Executor } from "@hindsight-os/db";
import type { Environment, EnvironmentConfig, EnvironmentDriver, EnvironmentProbeResult, EnvironmentStatus, SandboxProviderKey } from "@hindsight-os/shared";

export type EnvironmentRow = typeof environments.$inferSelect;
export type NewEnvironmentRow = typeof environments.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface EnvironmentChanges {
  name?: string;
  description?: string;
  status?: EnvironmentStatus;
  isDefault?: boolean;
  config?: Record<string, unknown>;
  envVars?: Record<string, string>;
  lastProbe?: Record<string, unknown> | null;
  lastProbeAt?: Date | null;
  lastProbeOk?: boolean | null;
}

/** The two counts the operator's list shows beside a row; both are reads, so the presenter takes them rather than guessing. */
export interface EnvironmentCounts {
  activeLeases: number;
  agentCount: number;
}

export function toEnvironment(row: EnvironmentRow, counts: EnvironmentCounts): Environment {
  return {
    id: row.id,
    companyId: row.companyId,
    name: row.name,
    description: row.description,
    driver: row.driver as EnvironmentDriver,
    provider: row.provider as SandboxProviderKey | null,
    status: row.status as EnvironmentStatus,
    isDefault: row.isDefault,
    config: row.config as EnvironmentConfig,
    envVars: row.envVars,
    lastProbe: (row.lastProbe as EnvironmentProbeResult | null) ?? null,
    activeLeases: counts.activeLeases,
    agentCount: counts.agentCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listEnvironments(db: Executor, companyId: string): Promise<EnvironmentRow[]> {
  return db.select().from(environments).where(eq(environments.companyId, companyId)).orderBy(asc(environments.name));
}

/**
 * Every enabled `sandbox` environment on the instance, across companies: what the `browser-pools` phase walks.
 * Not company-scoped on purpose — a phase has no company — and nothing a request serves goes through here.
 */
export async function listEnabledSandboxEnvironments(db: Executor): Promise<EnvironmentRow[]> {
  return db
    .select()
    .from(environments)
    .where(and(eq(environments.driver, "sandbox"), eq(environments.status, "active")))
    .orderBy(asc(environments.companyId), asc(environments.name));
}

/** Every sandbox place, disabled ones included: a pool a disabled place still owns is pods somebody is paying for. */
export async function listSandboxEnvironments(db: Executor): Promise<EnvironmentRow[]> {
  return db
    .select()
    .from(environments)
    .where(eq(environments.driver, "sandbox"))
    .orderBy(asc(environments.companyId), asc(environments.name));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findEnvironment(db: Executor, companyId: string, id: string): Promise<EnvironmentRow | null> {
  const [row] = await db
    .select()
    .from(environments)
    .where(and(eq(environments.companyId, companyId), eq(environments.id, id)))
    .limit(1);
  return row ?? null;
}

/** The company's own machine. `environments_company_local_uq` guarantees there is at most one. */
export async function findLocalEnvironment(db: Executor, companyId: string): Promise<EnvironmentRow | null> {
  const [row] = await db
    .select()
    .from(environments)
    .where(and(eq(environments.companyId, companyId), eq(environments.driver, "local")))
    .limit(1);
  return row ?? null;
}

/** Where an agent with no environment of its own runs. `environments_company_default_uq` guarantees at most one. */
export async function findDefaultEnvironment(db: Executor, companyId: string): Promise<EnvironmentRow | null> {
  const [row] = await db
    .select()
    .from(environments)
    .where(and(eq(environments.companyId, companyId), eq(environments.isDefault, true)))
    .limit(1);
  return row ?? null;
}

export async function insertEnvironment(db: Executor, row: NewEnvironmentRow): Promise<EnvironmentRow> {
  const [inserted] = await db.insert(environments).values(row).returning();
  if (!inserted) throw new Error("insert into environments returned no row");
  return inserted;
}

export async function updateEnvironment(db: Executor, companyId: string, id: string, changes: EnvironmentChanges): Promise<EnvironmentRow | null> {
  const [row] = await db
    .update(environments)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(environments.companyId, companyId), eq(environments.id, id)))
    .returning();
  return row ?? null;
}

/** Takes the default flag off every row but `keepId`, so `setDefault` never leaves two defaults for the index to refuse. */
export async function clearDefaultExcept(db: Executor, companyId: string, keepId: string): Promise<void> {
  await db
    .update(environments)
    .set({ isDefault: false, updatedAt: sql`now()` })
    .where(and(eq(environments.companyId, companyId), eq(environments.isDefault, true), ne(environments.id, keepId)));
}

export async function deleteEnvironment(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(environments)
    .where(and(eq(environments.companyId, companyId), eq(environments.id, id)))
    .returning({ id: environments.id });
  return rows.length > 0;
}

/** The agents that would fall back to the company default if this environment went away. */
export async function listAgentsIn(db: Executor, companyId: string, environmentId: string): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: agents.id, name: agents.name })
    .from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.environmentId, environmentId)))
    .orderBy(asc(agents.name), asc(agents.slug));
}

/** One query for the whole company: environmentId → how many agents name it. */
export async function countAgentsByEnvironment(db: Executor, companyId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ environmentId: agents.environmentId, n: count() })
    .from(agents)
    .where(eq(agents.companyId, companyId))
    .groupBy(agents.environmentId);
  const byId = new Map<string, number>();
  for (const row of rows) if (row.environmentId) byId.set(row.environmentId, Number(row.n));
  return byId;
}

export async function countAgentsIn(db: Executor, companyId: string, environmentId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.environmentId, environmentId)));
  return Number(row?.n ?? 0);
}

/** A lease that is still holding something: `pending` is being made, `active` is made, `pending_cleanup` is being torn down. */
const HOLDING = ["pending", "active", "pending_cleanup"];

/** One query for the whole company: environmentId → how many leases are still holding something. */
export async function countOpenLeasesByEnvironment(db: Executor, companyId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ environmentId: environmentLeases.environmentId, n: count() })
    .from(environmentLeases)
    .where(and(eq(environmentLeases.companyId, companyId), inArray(environmentLeases.status, HOLDING)))
    .groupBy(environmentLeases.environmentId);
  const byId = new Map<string, number>();
  for (const row of rows) if (row.environmentId) byId.set(row.environmentId, Number(row.n));
  return byId;
}

export async function countOpenLeasesIn(db: Executor, companyId: string, environmentId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(environmentLeases)
    .where(and(eq(environmentLeases.companyId, companyId), eq(environmentLeases.environmentId, environmentId), inArray(environmentLeases.status, HOLDING)));
  return Number(row?.n ?? 0);
}
