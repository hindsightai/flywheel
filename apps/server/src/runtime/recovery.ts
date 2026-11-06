import type { Database } from "@hindsight-os/db";
import type { Logger } from "../log";
import { revokeStaleRunKeys } from "../repos/agent-api-keys";
import { listRunsByStatus } from "../repos/runs";

/**
 * Boot, before the scheduler starts. Running rows with no process behind them fail with `orphaned`, parked at
 * scheduled_retry once. The per-run keys those runs
 * held are revoked first: the executor revokes a key when its run ends, and a process that died mid-run never did.
 */
export function createRecovery(deps: { db: Database; log: Logger; finalizeOrphan(runId: string): Promise<boolean>; resetStoppedPushes?(): Promise<number> }) {
  return {
    /** Boot (no argument): every running or queued row, and the per-run keys a dead process left behind. The supervisor (one runId): just that run. */
    async reconcileOrphans(runId?: string): Promise<{ orphaned: number; retried: number; runKeysRevoked: number }> {
      const runKeysRevoked = runId ? 0 : await revokeStaleRunKeys(deps.db);
      if (runKeysRevoked > 0) deps.log.warn("revoked per-run keys left behind by a dead process", { runKeysRevoked });
      if (!runId) await deps.resetStoppedPushes?.();
      const rows = runId ? [{ id: runId }] : await listRunsByStatus(deps.db, ["running", "queued"]);
      let orphaned = 0;
      let retried = 0;
      for (const run of rows) {
        orphaned += 1;
        if (await deps.finalizeOrphan(run.id)) retried += 1;
      }
      if (orphaned > 0 && !runId) deps.log.warn("reconciled orphaned runs after restart", { orphaned, retried });
      return { orphaned, retried, runKeysRevoked };
    },
  };
}
export type Recovery = ReturnType<typeof createRecovery>;
