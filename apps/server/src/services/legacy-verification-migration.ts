import {
  agentWakeupRequests as wakes,
  documents,
  newId,
  pipelineStages,
  taskBlockers,
  taskInteractions,
  tasks,
  workEvidenceTargets,
  workProducts,
  type Executor,
} from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { insertActivity } from "../repos/task-activity";
import { resolveBlocker } from "../repos/task-blockers";
import { refuseWake } from "../repos/wakes";
import { listActiveForTask } from "../repos/runs";

const exhaustedDetail =
  "Two publication checks ended without confirming the video or a new release slot. The Producer needs to review the Upload task.";

type Input = {
  companyId: string;
  workProductId: string;
  stageId: string;
  policyId: string | null;
  observationId: string | null;
  observedRevisionId: string;
  approvedRevisionId: string | null;
  releaseAt: Date | null;
  visibility: string;
  channelId: string;
  videoId: string;
  apply: boolean;
};
export type VerificationRepair = { taskId: string; action: string; wakeId?: string; blockerId?: string; at?: string };

/** Maintenance mode only. All mutations use the caller's conversion transaction. Never contacts Studio or starts a run. */
export async function reconcileLegacyVerification(tx: Executor, input: Input): Promise<VerificationRepair[]> {
  const { companyId, workProductId, stageId, approvedRevisionId, observedRevisionId, policyId, observationId } = input;
  const result: VerificationRepair[] = [];
  if (!approvedRevisionId || (input.apply && (!policyId || !observationId))) return result;
  const [work] = await tx
    .select({
      id: workProducts.id,
      policy: workProducts.finalPolicyId,
      owner: pipelineStages.ownerAgentId,
      revision: documents.currentRevisionId,
    })
    .from(workProducts)
    .innerJoin(pipelineStages, and(eq(pipelineStages.id, workProducts.stageId), eq(pipelineStages.companyId, companyId)))
    .innerJoin(
      documents,
      and(
        eq(documents.companyId, companyId),
        eq(documents.ownerKind, "work_product"),
        eq(documents.ownerId, workProducts.id),
        eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY),
      ),
    )
    .where(
      and(
        eq(workProducts.id, workProductId),
        eq(workProducts.companyId, companyId),
        eq(workProducts.stageId, stageId),
        eq(workProducts.approvedRevisionId, approvedRevisionId),
        isNull(workProducts.sentOutAt),
        isNull(workProducts.closedAt),
      ),
    );
  if (!work || !work.owner || work.revision !== approvedRevisionId || (work.policy && work.policy !== policyId)) return result;
  if (policyId) {
    const [target] = await tx
      .select()
      .from(workEvidenceTargets)
      .where(
        and(
          eq(workEvidenceTargets.companyId, companyId),
          eq(workEvidenceTargets.workProductId, workProductId),
          eq(workEvidenceTargets.policyId, policyId),
        ),
      );
    if (target && target.observationId !== observationId) return result;
    if (input.apply && !target) return result;
  }
  const open = await tx
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, companyId),
        eq(tasks.workProductId, workProductId),
        eq(tasks.workProductStageId, stageId),
        eq(tasks.assigneeKind, "agent"),
        eq(tasks.assigneeId, work.owner),
        eq(tasks.waitsForStage, false),
        inArray(tasks.status, ["todo", "in_progress"]),
      ),
    );
  if (open.length !== 1) return result;
  const task = open[0]!;
  const taskId = task.id;
  const [hold] = await tx
    .select({ id: taskInteractions.id })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId), eq(taskInteractions.status, "pending")))
    .limit(1);
  if (hold || (await listActiveForTask(tx, companyId, taskId)).length) return result;
  const blockers = await tx
    .select()
    .from(taskBlockers)
    .where(and(eq(taskBlockers.companyId, companyId), eq(taskBlockers.taskId, taskId), isNull(taskBlockers.resolvedAt)));
  const stale = approvedRevisionId !== observedRevisionId;
  const exactBlocker =
    stale &&
    task.blockedReasonCode === "supervisor_retried_failed" &&
    task.blockedReasonParams?.detail === exhaustedDetail &&
    blockers.length === 1 &&
    blockers[0]?.cause === task.blockedReasonCode &&
    blockers[0].params?.detail === exhaustedDetail
      ? blockers[0]
      : null;
  if ((task.blockedReasonCode || blockers.length) && !exactBlocker) return result;
  const booked = await tx
    .select()
    .from(wakes)
    .where(and(eq(wakes.companyId, companyId), eq(wakes.taskId, taskId), eq(wakes.agentId, work.owner), eq(wakes.reason, "scheduled")))
    .orderBy(asc(wakes.notBefore), asc(wakes.id));
  const current = { workProductId, policyId, revisionId: approvedRevisionId, observationId: stale ? null : observationId };
  const migrationKey = `work-model-verification:${taskId}:${approvedRevisionId}:${observedRevisionId}`;
  const hasCheck = booked.some(
    (w) =>
      w.idempotencyKey === migrationKey ||
      (w.payload.evidenceVerification &&
        typeof w.payload.evidenceVerification === "object" &&
        Object.entries(current).every(([k, v]) => (w.payload.evidenceVerification as Record<string, unknown>)[k] === v)),
  );
  if (stale && !exactBlocker && !hasCheck) return result;
  let oldCheckAt: Date | null = null;
  for (const w of booked) {
    const old = w.payload.publicationVerification as Record<string, unknown> | undefined;
    if (
      !old ||
      w.requestedByKind ||
      w.coalescedCount ||
      !["pending", "deferred"].includes(w.status) ||
      old.workProductId !== workProductId ||
      (old.revisionId !== observedRevisionId && old.revisionId !== approvedRevisionId)
    )
      continue;
    if ((old.channelId && old.channelId !== input.channelId) || (old.videoId && old.videoId !== input.videoId)) continue;
    if (!stale && !oldCheckAt && w.notBefore) oldCheckAt = w.notBefore;
    result.push({ taskId, action: "retire legacy verification", wakeId: w.id });
    if (input.apply) await refuseWake(tx, w.id, "evidence_superseded", new Date());
  }
  if (exactBlocker) {
    result.push({ taskId, action: "clear superseded verification blocker", blockerId: exactBlocker.id });
    if (input.apply) {
      await resolveBlocker(tx, exactBlocker.id, "superseded");
      await tx
        .update(tasks)
        .set({ blockedReasonCode: null, blockedReasonParams: null, blockedSince: null })
        .where(eq(tasks.id, taskId));
      await insertActivity(tx, {
        id: newId(),
        companyId,
        taskId,
        actorKind: null,
        actorId: null,
        kind: "unblocked",
        data: { code: exactBlocker.cause, resolvedBy: "superseded", blockerId: exactBlocker.id },
      });
    }
  }
  const planned = stale
    ? exactBlocker
      ? new Date(Date.now() + 300_000)
      : null
    : (oldCheckAt ?? (input.visibility === "scheduled" ? input.releaseAt : null));
  if (!hasCheck && planned) {
    result.push({ taskId, action: "schedule read-only verification", at: planned.toISOString() });
    if (input.apply)
      await tx
        .insert(wakes)
        .values({
          id: newId(),
          companyId,
          agentId: work.owner,
          taskId,
          reason: "scheduled",
          status: "pending",
          payload: { evidenceVerification: current },
          notBefore: planned,
          idempotencyKey: migrationKey,
        })
        .onConflictDoNothing();
  }
  return result;
}
