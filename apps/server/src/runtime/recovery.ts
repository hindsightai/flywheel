import type { Database } from "@hindsight-os/db";
import type { Logger } from "../log";
import { listRunsByStatus } from "../repos/runs";
import type { Executor } from "./executor";

/** Paperclip reapOrphanedRuns (recovery.ts:1923-2449): running rows with no process behind them fail with `orphaned` (its process_lost), parked at scheduled_retry once. */
export function createRecovery(deps: { db: Database; log: Logger; executor: Executor; finalizeOrphan(runId: string): Promise<boolean> }) {
  return {
    async reconcileOrphans(): Promise<{ orphaned: number; retried: number }> {
      let orphaned = 0;
      let retried = 0;
      for (const run of await listRunsByStatus(deps.db, ["running", "queued"])) {
        orphaned += 1;
        if (await deps.finalizeOrphan(run.id)) retried += 1;
      }
      if (orphaned > 0) deps.log.warn("reconciled orphaned runs after restart", { orphaned, retried });
      return { orphaned, retried };
    },
  };
}
export type Recovery = ReturnType<typeof createRecovery>;
