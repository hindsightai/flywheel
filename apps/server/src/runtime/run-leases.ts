import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import type { Database, Executor } from "@hindsightai/db";

export interface RunClaim {
  runId: string;
  owner: string;
  generation: number;
}

// A separate transaction lock fences a handoff without blocking an ordinary heartbeat
// while a long callback holds the lock. A hash collision only serializes independent runs.
export const ownershipLockKey = (runId: string) => sql`hashtextextended(${runId}::uuid::text, 7264004)`;

export async function claimQueuedRun(db: Database, owner: string, ttlMs: number): Promise<RunClaim | null> {
  const [claim] = await db.execute<{ runId: string; generation: number }>(sql`
    with candidate as (
      select r.id from flywheel.runs r
      where r.status = 'queued'
      and not exists (
        select 1 from flywheel.agent_wakeup_requests w where w.id = r.wake_id
          and w.payload->>'shellRecoveryWorkerId' <> ${owner}::text
          and r.created_at > clock_timestamp() - interval '1 minute'
      ) and not exists (
        select 1 from flywheel.run_worker_leases l where l.run_id = r.id and l.expires_at > clock_timestamp()
      )
      order by r.created_at, r.id limit 1 for update of r skip locked
    )
    insert into flywheel.run_worker_leases as l (run_id, owner, generation, expires_at)
    select id, ${owner}::uuid, 1, clock_timestamp() + ${ttlMs} * interval '1 millisecond' from candidate
    where pg_try_advisory_xact_lock(hashtextextended(id::text, 7264004))
    on conflict (run_id) do update set owner = excluded.owner, generation = l.generation + 1,
      agent_key_id = null, expires_at = excluded.expires_at where l.expires_at <= clock_timestamp()
    returning run_id as "runId", generation`);
  return claim ? { runId: claim.runId, owner, generation: claim.generation } : null;
}

const matches = (claim: RunClaim) => sql`run_id = ${claim.runId} and owner = ${claim.owner}
    and generation = ${claim.generation} and expires_at > clock_timestamp()`;

export async function renewClaim(db: Executor, claim: RunClaim, ttlMs: number): Promise<boolean> {
  const result = await db.execute(sql`update flywheel.run_worker_leases
    set expires_at = clock_timestamp() + ${ttlMs} * interval '1 millisecond'
    where ${matches(claim)} and not exists (
      select 1 from flywheel.runs r where r.id = ${claim.runId}
        and r.status = 'running' and r.execution_control_deadline_at < clock_timestamp()
    ) returning run_id`);
  return result.length > 0;
}

interface Execution {
  claim: RunClaim;
  pending: Promise<void>;
  guarded?: boolean;
}

const execution = new AsyncLocalStorage<Execution>();
export const asRunOwner = <T>(claim: RunClaim, work: () => T) => execution.run({ claim, pending: Promise.resolve() }, work);

/** Fence the start, then release the lock while the harness runs. Its later callbacks keep the
 * original context and check ownership individually. */
export async function launchAsCurrentOwner<T>(db: Database, runId: string, work: () => Promise<T>): Promise<T> {
  const ctx = execution.getStore();
  const { completion } = await asCurrentOwner(db, runId, async () => {
    // Accounting and cleanup can still run after cancellation. Starting a
    // harness or a provider job is a separate, irreversible dispatch.
    const active = await db.execute(sql`select 1 from flywheel.runs
      where id = ${runId} and status = 'running' and cancel_requested_at is null`);
    if (!active.length) throw new Error("Run cancelled before dispatch");
    return { completion: ctx ? execution.run(ctx, work) : work() };
  });
  return completion;
}

export async function bindRunCredential(db: Executor, keyId: string) {
  const ctx = execution.getStore();
  if (!ctx) return;
  const bound = await db.execute(sql`update flywheel.run_worker_leases set agent_key_id = ${keyId}
    where ${matches(ctx.claim)} returning run_id`);
  if (!bound.length) throw new Error("Worker lease expired before credential binding");
}

/** Serialize adapter callbacks within the run. Hold the ownership lock across each write so recovery cannot
 * commit between the ownership check and the effect. The local executor has no lease or extra transaction. */
export function asCurrentOwner<T>(db: Database, runId: string, work: () => Promise<T>, finalizing = false): Promise<T> {
  const ctx = execution.getStore();
  if (!ctx || ctx.guarded || ctx.claim.runId !== runId) return work();
  const result = ctx.pending.then(() => db.transaction(async (tx) => {
    const lock = finalizing ? sql`pg_advisory_xact_lock` : sql`pg_advisory_xact_lock_shared`;
    await tx.execute(sql`select ${lock}(${ownershipLockKey(runId)})`);
    const locked = await tx.execute(sql`select 1 from flywheel.run_worker_leases where ${matches(ctx.claim)}
      and exists (select 1 from flywheel.runs where id = ${runId} and status in ('queued', 'running'))`);
    if (!locked.length) throw new Error("Worker no longer owns this run");
    return execution.run({ ...ctx, guarded: true }, work);
  }));
  ctx.pending = result.then(() => {}, () => {});
  return result;
}
