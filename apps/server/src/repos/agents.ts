import { and, asc, count, eq, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { agents, type Executor } from "@hindsight-os/db";
import { agentAbilities, type Agent, type AgentHarness, type AgentPermissions, type AgentStatus, type BlockedReasonParams, type HeartbeatPolicy } from "@hindsight-os/shared";
import { toBlockedReason } from "../db/blocked";
import { nextCheckIn, parseHeartbeatPolicy } from "../runtime/policy";

export type AgentRow = typeof agents.$inferSelect;
export type NewAgentRow = typeof agents.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface AgentChanges {
  name?: string;
  title?: string;
  charter?: string;
  status?: AgentStatus;
  reportsToAgentId?: string | null;
  hiredByAgentId?: string | null;
  pausedAt?: Date | null;
  /** Why it is paused: the operator's hand, or a budget hard stop (the two answer different sentences). `null` clears it on resume. */
  pauseReason?: AgentRow["pauseReason"];
  lastError?: string | null;
  heartbeat?: HeartbeatPolicy;
  permissions?: AgentPermissions;
  harness?: AgentHarness | null;
  /** P4a: where this agent's runs happen. Null puts it back in the company's default environment. */
  environmentId?: string | null;
  lastCheckInAt?: Date | null;
  lastRunAt?: Date | null;
}

/** `draft` is still a Postgres enum value (see packages/db schema); migration 0001 cleared every row that had it and nothing writes it, so this never fires on real data. */
export function toApiStatus(status: AgentRow["status"]): AgentStatus {
  return status === "draft" ? "active" : status;
}

export function toAgent(row: AgentRow): Agent {
  const heartbeat = parseHeartbeatPolicy(row.heartbeat);
  return {
    id: row.id,
    companyId: row.companyId,
    slug: row.slug,
    name: row.name,
    role: row.role,
    title: row.title,
    charter: row.charter,
    status: toApiStatus(row.status),
    pauseReason: row.pauseReason,
    reportsToAgentId: row.reportsToAgentId,
    hiredByAgentId: row.hiredByAgentId,
    hiredForProjectId: row.hiredForProjectId,
    harness: row.harness ?? null,
    abilities: agentAbilities(row.harness ?? null),
    // Filled by the service, which reads every checkout in one query rather than one per row.
    working: null,
    environmentId: row.environmentId,
    heartbeat,
    runtime: {
      pausedAt: row.pausedAt ? row.pausedAt.toISOString() : null,
      lastError: row.lastError,
      blockedReason: toBlockedReason(row.blockedReasonCode, row.blockedReasonParams, row.blockedSince),
      lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null,
      nextCheckInAt: nextCheckIn(heartbeat, row.lastCheckInAt, row.createdAt),
      // The agent service fills this from countRunningForAgent.
      runningRuns: 0,
    },
    avatarSeed: row.avatarSeed,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listAgents(db: Executor, companyId: string): Promise<AgentRow[]> {
  return db.select().from(agents).where(eq(agents.companyId, companyId)).orderBy(asc(agents.name), asc(agents.slug));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findAgent(db: Executor, companyId: string, id: string): Promise<AgentRow | null> {
  const [row] = await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, id))).limit(1);
  return row ?? null;
}

/**
 * The same row as `findAgent`, held until the transaction ends. The agent's own sentence is a read-modify-write too,
 * and it has the same two contenders: a finishing run that blocks the agent, and an operator resuming it. Unlocked,
 * a resume could be undone by a decision taken before it — an agent you just started that is still paused, with no
 * way to clear it but to resume again. Same rule as `lockTask`: inside a transaction, or it is not a lock.
 */
export async function lockAgent(db: Executor, companyId: string, id: string): Promise<AgentRow | null> {
  const [row] = await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, id))).limit(1).for("update");
  return row ?? null;
}

/**
 * P10c R21, R22: the temps of one project — everyone hired for it who has not already gone. A retired agent is left
 * out so a project that is completed twice does not try to retire the same agent again.
 */
export async function listAgentsHiredForProject(db: Executor, companyId: string, projectId: string): Promise<AgentRow[]> {
  return db
    .select()
    .from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.hiredForProjectId, projectId), ne(agents.status, "retired")))
    .orderBy(asc(agents.id));
}

/**
 * P10c R21: the company's working agent in a role, oldest first. Used for the Chief of Staff, who takes the open
 * work of a closing project that has no lead, because she is the one who can tell the Boss it is now hers.
 */
export async function findActiveAgentByRole(db: Executor, companyId: string, role: AgentRow["role"]): Promise<AgentRow | null> {
  const [row] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.role, role), eq(agents.status, "active")))
    .orderBy(asc(agents.createdAt), asc(agents.id))
    .limit(1);
  return row ?? null;
}

export async function findAgentBySlug(db: Executor, companyId: string, slug: string): Promise<AgentRow | null> {
  const [row] = await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.slug, slug))).limit(1);
  return row ?? null;
}

export async function insertAgent(db: Executor, row: NewAgentRow): Promise<AgentRow> {
  const [inserted] = await db.insert(agents).values(row).returning();
  if (!inserted) throw new Error("insert into agents returned no row");
  return inserted;
}

export interface UpdateAgentOptions {
  /** The timer claim (Paperclip's claimDueTimerHeartbeat): only when the last check-in is older than this, so a second instance loses the race and gets null. */
  onlyIfLastCheckInBefore?: Date;
}

export async function updateAgent(db: Executor, companyId: string, id: string, changes: AgentChanges, options: UpdateAgentOptions = {}): Promise<AgentRow | null> {
  const guard = options.onlyIfLastCheckInBefore ? or(isNull(agents.lastCheckInAt), lte(agents.lastCheckInAt, options.onlyIfLastCheckInBefore)) : undefined;
  const [row] = await db
    .update(agents)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(agents.companyId, companyId), eq(agents.id, id), guard))
    .returning();
  return row ?? null;
}

/** Active agents with a timer: `heartbeat.enabled` and an interval above zero (the scheduler checks whether each is due). */
export async function listTimerCandidates(db: Executor): Promise<AgentRow[]> {
  return db
    .select()
    .from(agents)
    .where(and(eq(agents.status, "active"), sql`${agents.heartbeat}->>'enabled' = 'true'`, sql`(${agents.heartbeat}->>'intervalSec')::int > 0`))
    .orderBy(asc(agents.id));
}

/** Moves every direct report of `fromManagerId` under `toManagerId` (or to no manager). */
export async function reparentReports(db: Executor, companyId: string, fromManagerId: string, toManagerId: string | null): Promise<number> {
  const rows = await db
    .update(agents)
    .set({ reportsToAgentId: toManagerId, updatedAt: sql`now()` })
    .where(and(eq(agents.companyId, companyId), eq(agents.reportsToAgentId, fromManagerId)))
    .returning({ id: agents.id });
  return rows.length;
}

/** Agents whose last run left an error they have not cleared. */
export async function countAgentsInError(db: Executor, companyId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(agents).where(and(eq(agents.companyId, companyId), isNotNull(agents.lastError)));
  return row?.n ?? 0;
}

export async function countAgentsByStatus(db: Executor, companyId: string): Promise<{ status: AgentRow["status"]; n: number }[]> {
  return db.select({ status: agents.status, n: count() }).from(agents).where(eq(agents.companyId, companyId)).groupBy(agents.status);
}

// ---- P2 blocked reasons (written only by services/blockers.ts) ----

export interface AgentBlockedColumns {
  blockedReasonCode: string | null;
  blockedReasonParams: BlockedReasonParams | null;
  blockedSince: Date | null;
}
export async function setAgentBlocked(db: Executor, companyId: string, id: string, columns: AgentBlockedColumns): Promise<void> {
  await db.update(agents).set(columns).where(and(eq(agents.companyId, companyId), eq(agents.id, id)));
}

/** P3 trust: the whole `permissions` object is replaced, so the stored shape is always the one the service computed. */
export async function setAgentPermissions(db: Executor, companyId: string, agentId: string, permissions: AgentPermissions): Promise<void> {
  await db
    .update(agents)
    .set({ permissions, updatedAt: sql`now()` })
    .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
}
