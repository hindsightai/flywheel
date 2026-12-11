import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type postgres from "postgres";
import type { Database } from "@hindsight-os/db";
import { findRunById } from "../repos/runs";
import type { Runtime } from "./index";
import type { Logger } from "../log";
import { asRunOwner, claimQueuedRun, renewClaim, type RunClaim } from "./run-leases";

export async function assertDistributedUpgradeDrained(db: Database): Promise<void> {
  const legacy = await db.execute(sql`select r.id from hindsight_os.runs r where r.status = 'running'
    and not exists (select 1 from hindsight_os.run_worker_leases l where l.run_id = r.id) limit 1`);
  if (legacy.length) throw new Error("Drain the all-in-one runtime and reconcile its running work before switching to distributed roles.");
}

const uncertainty = "The worker disconnected while this run was active. Check whether its external actions completed before retrying.";

/** Once running, the harness may already have performed external actions. Preserve its evidence and
 * leave an explicit decision for the boss. Only an unstarted queued claim is safe to take over. */
export async function recoverExpiredRun(db: Database, runtime: Runtime): Promise<boolean> {
  const recovered = await db.transaction(async (tx) => {
    // A request already admitted on a slow provider must not postpone recovery of other runs.
    // Materialize the expired running rows first so the volatile try-lock only sees candidates.
    const [row] = await tx.execute<{ id: string; company_id: string; task_id: string | null; agent: string }>(sql`
      with expired as materialized (
        select r.id, r.company_id, r.task_id, a.name as agent from hindsight_os.run_worker_leases l
        join hindsight_os.runs r on r.id = l.run_id join hindsight_os.agents a on a.id = r.agent_id
        where l.expires_at <= clock_timestamp() and r.status = 'running' order by l.expires_at
      ) select * from expired where pg_try_advisory_xact_lock(hashtextextended(id::text, 7264004)) limit 1`);
    if (!row) return false;
    const run = await findRunById(tx, row.id);
    if (!run || run.status !== "running") return false;
    await tx.execute(sql`update hindsight_os.agent_api_keys set revoked_at = clock_timestamp()
      where id = (select agent_key_id from hindsight_os.run_worker_leases where run_id = ${row.id}) and revoked_at is null`);
    await runtime.runs.finish(row.id, {
      status: run.cancelRequestedAt ? "cancelled" : "failed", failureCode: run.cancelRequestedAt ? "cancelled" : "orphaned",
      failureMessage: uncertainty, result: { ...run.result, requiresReconciliation: true },
      outcome: "failed", effects: run.effects, exitCode: run.exitCode, signal: run.signal, summary: run.summary, usage: run.usage, costCents: run.costCents,
    }, tx);
    if (row.task_id) await runtime.blockers.block(tx, {
      companyId: row.company_id, taskId: row.task_id, runId: row.id,
      cause: "run_incomplete", params: { agent: row.agent, detail: uncertainty },
    });
    return row.id;
  });
  if (!recovered) return false;
  await runtime.runs.afterCommittedFinish(recovered);
  return true;
}

export function startWorker(db: Database, runtime: Runtime, log: Logger, ttlMs: number, shutdown: () => void) {
  const owner = randomUUID();
  let current: RunClaim | null = null;
  let stopped = false;
  let busy = false;
  let expires = 0;
  let nextShellCheck = 0;
  async function poll() {
    if (stopped || busy) return;
    busy = true;
    try {
      if (current) {
        if (!runtime.executor.isInflight(current.runId)) current = null;
        else {
          const started = performance.now();
          if (await renewClaim(db, current, ttlMs)) expires = started + ttlMs;
          else runtime.executor.abortForLeaseLoss(current.runId);
          return;
        }
      }
      if (Date.now() >= nextShellCheck) {
        nextShellCheck = Date.now() + 60_000;
        await runtime.supervisor.recoverShellTasks(new Date(), owner);
        if (stopped) return;
      }
      const started = performance.now();
      const claim = await claimQueuedRun(db, owner, ttlMs);
      if (!claim || stopped) return;
      current = claim;
      expires = started + ttlMs;
      // launch registers the run synchronously, then waits until the harness starts. Renewals continue during setup.
      void asRunOwner(claim, () => runtime.executor.launch(claim.runId));
    } catch (err) {
      log.error("Worker poll failed", { error: String(err) });
    } finally {
      busy = false;
    }
  }
  const interval = setInterval(() => {
    if (current && performance.now() >= expires && runtime.executor.isInflight(current.runId)) {
      runtime.executor.abortForLeaseLoss(current.runId);
      if (performance.now() >= expires + 5000) {
        stopped = true;
        clearInterval(interval);
        log.error("Worker could not stop its expired run; restarting to release its handles", { runId: current.runId });
        shutdown();
        return;
      }
    }
    void poll();
  }, Math.min(1000, Math.floor(ttlMs / 4)));
  void poll();
  return () => { stopped = true; clearInterval(interval); };
}

const SCHEDULER_LOCK = 7_264_002;
const TICK_LOCK = 7_264_003;

/** Keep election on one reserved PostgreSQL session. A dead process loses the lock even between ticks. */
export function startDistributedScheduler(client: postgres.Sql, db: Database, runtime: Runtime, log: Logger, tickMs: number) {
  let stopped = false;
  let session: postgres.ReservedSql | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let attempt: Promise<void>;
  async function poll() {
    let delay = Math.min(1000, tickMs);
    try {
      session ??= await client.reserve();
      const [row] = await session`select case when exists (
        select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()
        and classid = 0 and objid = ${SCHEDULER_LOCK} and objsubid = 1 and granted
      ) then true else pg_try_advisory_lock(${SCHEDULER_LOCK}) end as leader, pg_backend_pid() as pid`;
      if (row?.leader && !stopped) {
        // If the election connection drops mid-tick, the successor must still wait for
        // the work already in flight. A second connection holds this transaction lock.
        await db.transaction(async tx => {
          const [gate] = await tx.execute<{ acquired: boolean }>(sql`select pg_try_advisory_xact_lock(${TICK_LOCK}) as acquired`);
          if (!gate?.acquired) return;
          for (let i = 0; i < 50; i++) {
            if (!(await recoverExpiredRun(db, runtime))) break;
          }
          await runtime.tick(new Date(), async () => {
            // A reconnection of the ordinary service pool cannot revive authority that the
            // election session or the transaction protecting this tick has lost.
            const [held] = await tx.execute<{ leader: boolean }>(sql`select exists (
              select 1 from pg_locks where locktype = 'advisory' and pid = ${row.pid}
              and classid = 0 and objid = ${SCHEDULER_LOCK} and objsubid = 1 and granted
            ) as leader`);
            if (!held?.leader || stopped) throw new Error("Scheduler leadership ended");
          });
        });
        delay = tickMs;
      }
    } catch (err) {
      if (session) {
        try { await session`select pg_advisory_unlock(${SCHEDULER_LOCK})`; } catch { /* The session died. */ }
        session.release();
        session = undefined;
      }
      log.error("Distributed scheduler poll failed", { error: String(err) });
    } finally {
      if (!stopped) timer = setTimeout(() => { attempt = poll(); }, delay);
    }
  }
  attempt = poll();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await attempt;
    if (session) {
      try { await session`select pg_advisory_unlock(${SCHEDULER_LOCK})`; } finally { session.release(); }
    }
  };
}
