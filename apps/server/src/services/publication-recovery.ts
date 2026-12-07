import { recoverFinalStageChecks } from "./final-stage-recovery";
import { agentWakeupRequests as wakes, taskInteractions, type Database } from "@hindsight-os/db";
import { NEEDS_YOU_CODES } from "@hindsight-os/shared";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import { publicationWaits } from "../repos/publication-waits";
import { isAgentCapacityWait, lockTask } from "../repos/tasks";
import { listActiveForTask } from "../repos/runs";
import type { BlockerService } from "./blockers";
import { isPublicationCheck } from "../repos/wakes";
import type { WakeService } from "./wakes";

/** Reconcile the durable observation with the queue after a restart, an interrupted verification, or a changed release time. */
export async function recoverPublications(db: Database, queue: Pick<WakeService, "enqueue">, blockers: Pick<BlockerService, "block">, now: Date): Promise<number> {
  let after: string | undefined;
  let acted = await recoverFinalStageChecks(db, queue, blockers, now);
  for (;;) {
    const batch = await publicationWaits(db, after ? { after } : {});
    for (const candidate of batch) {
      acted += await retryOnLockConflict(() => db.transaction(async tx => {
        if (isAgentCapacityWait(await lockTask(tx, candidate.companyId, candidate.taskId))) return 0;
        const [row] = await publicationWaits(tx, { companyId: candidate.companyId, ids: [candidate.taskId] });
        if (!row || row.agentStatus !== "active" || row.functionStatus === "paused" || NEEDS_YOU_CODES.some(code => code === row.blockedReason)) return 0;
        const { companyId, taskId, agentId } = row;
        const [decision] = await tx.select({ id: taskInteractions.id }).from(taskInteractions)
          .where(and(eq(taskInteractions.taskId, taskId), eq(taskInteractions.status, "pending"), eq(taskInteractions.kind, "approve"))).limit(1);
        if (decision || (await listActiveForTask(tx, companyId, taskId)).length) return 0;

        const releaseAt = row.plannedRelease?.toISOString() ?? null;
        const verification = { workProductId: row.workProductId, revisionId: row.revisionId, videoId: row.videoId, channelId: row.channelId, visibility: row.visibility, releaseAt };
        const scope = and(eq(wakes.companyId, companyId), eq(wakes.taskId, taskId), eq(wakes.agentId, agentId));
        const pending = await tx.select().from(wakes).where(and(scope, inArray(wakes.status, ["pending", "deferred"]))).for("update", { skipLocked: true });
        const checkAt = row.legacyCheckAt ?? row.releaseAt;
        const future = checkAt && checkAt > now ? checkAt : undefined;
        const previous = await tx.select({ id: wakes.id, status: wakes.status, runId: wakes.runId, resolvedAt: wakes.resolvedAt, claimedAt: wakes.claimedAt, createdAt: wakes.createdAt }).from(wakes).where(and(scope,
          sql`${wakes.payload}->'publicationVerification' = ${JSON.stringify(verification)}::jsonb`))
          .orderBy(desc(wakes.createdAt), desc(wakes.id));
        const last = previous[0];
        // The matching timed wake stays valid when it is due, including while admission has parked it.
        const matching = previous.find(w => w.status === "pending" || w.status === "deferred");
        async function foldOtherChecks(into: string) {
          const replaced = pending.filter(w => w.id !== into && w.status === "pending" && w.reason === "scheduled" && isPublicationCheck(w));
          if (!replaced.length) return 0;
          await tx.update(wakes).set({ status: "coalesced", coalescedIntoId: into, resolvedAt: now })
            .where(and(inArray(wakes.id, replaced.map(w => w.id)), eq(wakes.status, "pending")));
          return 1;
        }
        if (matching) return foldOtherChecks(matching.id);
        // Preserve an existing reminder at the exact verified time, with its note and audit trail.
        const booked = future && pending.find(wake => wake.reason === "scheduled" && !wake.refusedCode && wake.notBefore?.getTime() === +future);
        if (booked) {
          if (!isPublicationCheck(booked)) return 0; // The Publisher already has distinct work booked at this slot.
          await tx.update(wakes).set({ payload: { ...booked.payload, publicationVerification: verification } }).where(eq(wakes.id, booked.id));
          await foldOtherChecks(booked.id);
          return 1;
        }
        // Let a due publishing action run with its own instructions. A check follows if it leaves the task open.
        if (!future && pending.some(w => w.reason === "scheduled" && w.notBefore && w.notBefore <= now && !isPublicationCheck(w))) return 0;
        // An interrupted attempt gets another chance. Limit repeated checks of a private video with a past slot.
        const attemptedAt = last?.resolvedAt ?? last?.claimedAt ?? last?.createdAt;
        if (!future && attemptedAt && +now - +attemptedAt < 3_600_000) return 0;
        if (!future && row.observedAt && (!row.releaseAt || row.observedAt >= row.releaseAt) && +now - +row.observedAt < 3_600_000) return 0;
        if (future && last?.status === "refused" && attemptedAt && +now - +attemptedAt < 3_600_000) return 0;
        if (!future && previous.filter(w => w.runId || w.status === "refused" || w.status === "done").length >= 2) {
          await blockers.block(tx, { companyId, taskId, cause: "supervisor_retried_failed", params: {
            agent: row.agentName, detail: "Two publication checks ended without confirming the video or a new release slot. The Producer needs to review the Upload task.",
          } });
          return 1;
        }
        const result = await queue.enqueue(tx, {
          companyId, taskId, agentId, reason: "scheduled", requestedBy: null, notBefore: future,
          detail: `publication:${row.revisionId}:${releaseAt ?? "verify"}:${last?.id ?? "first"}`,
          payload: { publicationVerification: verification },
        });
        if (result.kind !== "enqueued" && result.kind !== "coalesced") return 0;
        const into = result.kind === "enqueued" ? result.wake.id : result.into.id;
        await foldOtherChecks(into);
        return 1;
      }));
    }
    if (batch.length < 100) return acted;
    after = batch.at(-1)!.taskId;
  }
}
