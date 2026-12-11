import { agentWakeupRequests as wakes, taskInteractions, type Database } from "@hindsight-os/db";
import { NEEDS_YOU_CODES } from "@hindsight-os/shared";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import { finalStageWaits } from "../repos/final-stage-waits";
import { isAgentCapacityWait, lockTask } from "../repos/tasks";
import { listActiveForTask } from "../repos/runs";
import { findWorkProduct } from "../repos/work-products";
import type { TaskHoldSeam } from "./tasks";
import type { WakeService } from "./wakes";
import type { BlockerService } from "./blockers";

/** Recheck at the declared observation time. New targets supersede old checks but never supersede other scheduled actions. */
export async function recoverFinalStageChecks(
  db: Database,
  queue: Pick<WakeService, "enqueue">,
  blockers: Pick<BlockerService, "block">,
  now: Date,
  holds?: TaskHoldSeam,
) {
  let after: string | undefined;
  let count = 0;
  for (;;) {
    const batch = await finalStageWaits(db, after ? { after } : {});
    for (const candidate of batch) {
      if (candidate.definition.reporter !== "stage_owner") continue;
      count += await retryOnLockConflict(() =>
        db.transaction(async (tx) => {
          const work = await findWorkProduct(tx, candidate.companyId, candidate.workProductId, { lock: true });
          const task = await lockTask(tx, candidate.companyId, candidate.taskId);
          if (!work || !task || isAgentCapacityWait(task)) return 0;
          const [row] = await finalStageWaits(tx, { companyId: candidate.companyId, ids: [candidate.taskId] });
          if (!row) return 0;
          // Only retire dedicated server checks. A separate booking by the agent may act at that same time.
          const retired = await tx
            .update(wakes)
            .set({ status: "refused", refusedCode: "evidence_superseded", resolvedAt: now })
            .where(
              and(
                eq(wakes.companyId, row.companyId),
                eq(wakes.taskId, row.taskId),
                eq(wakes.reason, "scheduled"),
                isNull(wakes.requestedByKind),
                eq(wakes.coalescedCount, 0),
                inArray(wakes.status, ["pending", "deferred"]),
                sql`${wakes.payload} ? 'evidenceVerification' and ${wakes.payload}->'evidenceVerification' <> ${JSON.stringify(row.subject)}::jsonb`,
              ),
            )
            .returning({ id: wakes.id });
          if (
            row.accepted ||
            row.definition.reporter !== "stage_owner" ||
            row.agentStatus !== "active" ||
            row.functionStatus === "paused" ||
            NEEDS_YOU_CODES.some((code) => code === row.blockedReason)
          )
            return retired.length;
          const { companyId, taskId, agentId } = row;
          const [decision] = await tx
            .select({ id: taskInteractions.id })
            .from(taskInteractions)
            .where(
              and(eq(taskInteractions.taskId, taskId), eq(taskInteractions.status, "pending"), eq(taskInteractions.kind, "approve")),
            )
            .limit(1);
          if (decision || (await listActiveForTask(tx, companyId, taskId)).length) return 0;
          const history = await tx
            .select()
            .from(wakes)
            .where(
              and(
                eq(wakes.companyId, companyId),
                eq(wakes.taskId, taskId),
                eq(wakes.agentId, agentId),
                sql`${wakes.payload}->'evidenceVerification' = ${JSON.stringify(row.subject)}::jsonb`,
              ),
            )
            .orderBy(desc(wakes.createdAt), desc(wakes.id));
          // A claimed row remains claimed after its run ends. Active runs were checked above.
          if (history.some((wake) => wake.status === "pending" || wake.status === "deferred")) return 0;
          const last = history[0];
          // A maintenance conversion can book an exact-revision check before it knows the external target.
          const checkAt = row.checkAt ?? last?.notBefore;
          if (!checkAt) return retired.length;
          const attempts = history.filter((wake) => wake.runId || wake.status === "refused" || wake.status === "done").length;
          const lastTime = last?.resolvedAt ?? last?.createdAt;
          if (lastTime && +now - +lastTime < 3_600_000) return 0;
          if (attempts >= 2) {
            if (row.blockedReason === "supervisor_retried_failed") return 0;
            await blockers.block(tx, {
              companyId,
              taskId,
              cause: "supervisor_retried_failed",
              params: {
                agent: row.agentName,
                detail: "Two checks ended without confirming delivery. Review the latest observation and choose the next step.",
              },
            });
            return 1;
          }
          if (holds && await holds.guardTaskWithin(tx, companyId, task, null, undefined, undefined, true)) return 0;
          const result = await queue.enqueue(tx, {
            companyId,
            agentId,
            taskId,
            requestedBy: null,
            reason: "scheduled",
            detail: `evidence:${row.policyId}:${row.subject.observationId}:${last?.id ?? "first"}`,
            notBefore: checkAt,
            payload: { evidenceVerification: row.subject },
          });
          return result.kind === "enqueued" ? 1 : 0;
        }),
      );
    }
    if (batch.length < 100) return count;
    after = batch.at(-1)!.taskId;
  }
}
