import { and, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { browserSessions, environmentLeases, runs, type Executor } from "@hindsight-os/db";
import type { EnvironmentLease, EnvironmentLeaseStatus, SandboxProviderKey } from "@hindsight-os/shared";
import type { LeasePolicy } from "../environments/contract";

export type LeaseRow = typeof environmentLeases.$inferSelect;
export type NewLeaseRow = typeof environmentLeases.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface LeaseChanges {
  status?: EnvironmentLeaseStatus;
  providerLeaseId?: string | null;
  providerMetadata?: Record<string, unknown>;
  failureReason?: string | null;
  cleanupAttempts?: number;
  lastUsedAt?: Date;
  expiresAt?: Date | null;
  releasedAt?: Date | null;
}

/**
 * What the operator's lease table shows. `environmentName` is the acquire-time snapshot, so a row whose
 * environment has been deleted still says where it came from; it is null only for a row written before the
 * snapshot existed. Nothing here is a credential: `providerConfig` holds `{ secretKey }` references and is
 * deliberately **not** part of the wire shape, because the environment itself already shows the keys.
 */
export function toEnvironmentLease(row: LeaseRow): EnvironmentLease {
  return {
    id: row.id,
    environmentId: row.environmentId,
    environmentName: row.environmentName === "" ? null : row.environmentName,
    agentId: row.agentId,
    taskId: row.taskId,
    runId: row.runId,
    browserSessionId: row.browserSessionId,
    status: row.status as EnvironmentLeaseStatus,
    leasePolicy: row.leasePolicy as LeasePolicy,
    provider: row.provider as SandboxProviderKey | null,
    providerLeaseId: row.providerLeaseId,
    failureReason: row.failureReason,
    acquiredAt: row.acquiredAt.toISOString(),
    lastUsedAt: row.lastUsedAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    releasedAt: row.releasedAt?.toISOString() ?? null,
  };
}

export async function insertLease(db: Executor, row: NewLeaseRow): Promise<LeaseRow> {
  const [inserted] = await db.insert(environmentLeases).values(row).returning();
  if (!inserted) throw new Error("insert into environment_leases returned no row");
  return inserted;
}

/**
 * Keyed on the id alone, deliberately: every caller has just read or inserted the row, and a lease whose
 * environment has been deleted is exactly the row a scoped-by-environment update would miss.
 */
export async function updateLease(db: Executor, id: string, changes: LeaseChanges): Promise<LeaseRow> {
  const [row] = await db
    .update(environmentLeases)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(eq(environmentLeases.id, id))
    .returning();
  if (!row) throw new Error(`environment lease ${id} vanished mid-update`);
  return row;
}

/**
 * The same write, applied only while the row is still at one of `from`, and null when it is not. This is what
 * lets two paths race for one row without a read in between: a close that lands while the launch is in flight
 * leaves the launch's "active" write with nothing to update, and two closers leave the second one nothing to
 * release. One statement, so there is no window between the read and the write.
 */
export async function updateLeaseIf(db: Executor, id: string, from: EnvironmentLeaseStatus[], changes: LeaseChanges): Promise<LeaseRow | null> {
  const [row] = await db
    .update(environmentLeases)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(environmentLeases.id, id), inArray(environmentLeases.status, from)))
    .returning();
  return row ?? null;
}

/**
 * By id alone, for the browser's close paths: the session row carries the lease id and nothing else, and a
 * release that scoped by company would need a second read to learn what it already knows.
 */
export async function findLeaseById(db: Executor, id: string): Promise<LeaseRow | null> {
  const [row] = await db.select().from(environmentLeases).where(eq(environmentLeases.id, id)).limit(1);
  return row ?? null;
}

export async function findLease(db: Executor, companyId: string, id: string): Promise<LeaseRow | null> {
  const [row] = await db
    .select()
    .from(environmentLeases)
    .where(and(eq(environmentLeases.companyId, companyId), eq(environmentLeases.id, id)))
    .limit(1);
  return row ?? null;
}

/** Newest first, like every other list the operator reads. */
export async function listLeasesForEnvironment(db: Executor, companyId: string, environmentId: string): Promise<LeaseRow[]> {
  return db
    .select()
    .from(environmentLeases)
    .where(and(eq(environmentLeases.companyId, companyId), eq(environmentLeases.environmentId, environmentId)))
    .orderBy(desc(environmentLeases.acquiredAt));
}

/**
 * The newest live reusable lease in an environment, which is the one a new run tries to resume. Only a row that
 * actually holds a provider lease qualifies: a `pending` row holds nothing yet and resuming a null id would be
 * a call with no argument.
 */
export async function findReusableLease(db: Executor, companyId: string, environmentId: string): Promise<LeaseRow | null> {
  const [row] = await db
    .select()
    .from(environmentLeases)
    .where(
      and(
        eq(environmentLeases.companyId, companyId),
        eq(environmentLeases.environmentId, environmentId),
        eq(environmentLeases.status, "active"),
        eq(environmentLeases.leasePolicy, "reusable"),
        isNotNull(environmentLeases.providerLeaseId),
      ),
    )
    .orderBy(desc(environmentLeases.lastUsedAt))
    .limit(1);
  return row ?? null;
}

/** Every company's, because the reaper is the instance's sweep and not one company's page. */
export async function listExpiredLeases(db: Executor, now: Date): Promise<LeaseRow[]> {
  return db
    .select()
    .from(environmentLeases)
    .where(and(or(eq(environmentLeases.status, "active"), and(eq(environmentLeases.status, "pending"), isNotNull(environmentLeases.browserProbeProfileId))), isNotNull(environmentLeases.expiresAt), lt(environmentLeases.expiresAt, now)))
    .orderBy(environmentLeases.acquiredAt);
}

/**
 * A lease still holding something for a run that has already ended. This is the leak a crashed server leaves:
 * the executor's `finally` never ran, and `expiresAt` is null for a provider that reclaims nothing by itself, so
 * the expiry sweep above would never see it. The run row is the durable record that the work is over.
 *
 * **Ephemeral only.** A reusable lease is deliberately held past the run that opened it — that is what reusable
 * means — so sweeping one here would destroy the sandbox the next run was going to resume.
 *
 * A browser's lease (P4b D3) has the same leak with a different durable record: the session row, which the
 * browser sweep marks `closed` when the process that held the handle is gone. `failed` is read the same way —
 * a session that failed is driving nothing either — so a lease is never left `active` behind a row that is over.
 */
export async function listOrphanedLeases(db: Executor): Promise<LeaseRow[]> {
  const holding = and(inArray(environmentLeases.status, ["pending", "active"]), eq(environmentLeases.leasePolicy, "ephemeral"));
  const [byRun, bySession] = await Promise.all([
    db
      .select({ lease: environmentLeases })
      .from(environmentLeases)
      .innerJoin(runs, eq(runs.id, environmentLeases.runId))
      .where(and(holding, inArray(runs.status, ["completed", "failed", "cancelled", "scheduled_retry"]))),
    db
      .select({ lease: environmentLeases })
      .from(environmentLeases)
      .innerJoin(browserSessions, eq(browserSessions.id, environmentLeases.browserSessionId))
      .where(and(holding, inArray(browserSessions.status, ["closed", "failed"]))),
  ]);
  // One row holds a run or a session, never both, so this is an ordering and not a de-duplication.
  return [...byRun, ...bySession].map((r) => r.lease).sort((a, b) => a.acquiredAt.getTime() - b.acquiredAt.getTime());
}

/** The teardown queue: rows that still have attempts left on them. */
export async function listPendingCleanup(db: Executor, maxAttempts: number): Promise<LeaseRow[]> {
  return db
    .select()
    .from(environmentLeases)
    .where(and(eq(environmentLeases.status, "pending_cleanup"), lt(environmentLeases.cleanupAttempts, maxAttempts)))
    .orderBy(environmentLeases.acquiredAt);
}
