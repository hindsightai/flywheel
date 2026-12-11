import {
  agentWakeupRequests as wakes,
  agents,
  businessFunctions,
  deliverableTypes,
  documents,
  evidenceTypes,
  evidenceTypeVersions,
  finalStagePolicies,
  pipelineStages,
  tasks,
  workEvidenceTargets,
  workProductEvidence,
  workProducts,
  type Executor,
} from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { terminalStagePredicate } from "./work-products";

/** Keep the selection and identity used by recovery and the board identical. A wake is never proof. */
export async function finalStageWaits(
  db: Executor,
  filter: { companyId?: string; ids?: readonly string[]; after?: string; limit?: number },
) {
  if (filter.ids?.length === 0) return [];
  const rows = await db
    .select({
      companyId: workProducts.companyId,
      taskId: tasks.id,
      workProductId: workProducts.id,
      policyId: finalStagePolicies.id,
      definition: evidenceTypeVersions.definition,
      evidenceType: evidenceTypes.key,
      observation: workProductEvidence,
      revisionId: workProducts.approvedRevisionId,
      currentRevision: documents.currentRevisionId,
      agentId: agents.id,
      agentName: agents.name,
      agentStatus: agents.status,
      functionStatus: businessFunctions.status,
      blockedReason: tasks.blockedReasonCode,
      bookedAt: sql<string | null>`(select min(w.not_before) from ${wakes} w
      where w.company_id = ${tasks.companyId} and w.task_id = ${tasks.id} and w.agent_id = ${agents.id}
        and w.status in ('pending', 'deferred') and w.reason = 'scheduled' and w.refused_code is null
        and w.payload->'evidenceVerification'->>'observationId' is not distinct from
          (case when (${evidenceTypeVersions.definition}->>'requireApproval')::boolean
              and (${workProductEvidence.revisionId} is distinct from ${workProducts.approvedRevisionId}
                   or ${documents.currentRevisionId} is distinct from ${workProducts.approvedRevisionId})
            then null else ${workEvidenceTargets.observationId}::text end)
        and w.payload->'evidenceVerification'->>'policyId' = ${finalStagePolicies.id}::text
        and w.payload->'evidenceVerification'->>'revisionId' is not distinct from ${workProducts.approvedRevisionId}::text)`,
    })
    .from(tasks)
    .innerJoin(
      workProducts,
      and(
        eq(workProducts.companyId, tasks.companyId),
        eq(workProducts.id, tasks.workProductId),
        eq(workProducts.stageId, tasks.workProductStageId),
      ),
    )
    .innerJoin(
      finalStagePolicies,
      and(eq(finalStagePolicies.id, workProducts.finalPolicyId), eq(finalStagePolicies.stageId, tasks.workProductStageId)),
    )
    .innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
    .innerJoin(evidenceTypes, eq(evidenceTypes.id, evidenceTypeVersions.evidenceTypeId))
    .innerJoin(businessFunctions, eq(businessFunctions.id, workProducts.businessFunctionId))
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .innerJoin(pipelineStages, and(eq(pipelineStages.id, tasks.workProductStageId), eq(pipelineStages.pipelineId, deliverableTypes.pipelineId)))
    .innerJoin(
      agents,
      and(eq(agents.companyId, tasks.companyId), eq(agents.id, tasks.assigneeId), eq(agents.id, pipelineStages.ownerAgentId)),
    )
    .leftJoin(
      documents,
      and(
        eq(documents.companyId, workProducts.companyId),
        eq(documents.ownerKind, "work_product"),
        eq(documents.ownerId, workProducts.id),
        eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY),
      ),
    )
    .leftJoin(
      workEvidenceTargets,
      and(eq(workEvidenceTargets.workProductId, workProducts.id), eq(workEvidenceTargets.policyId, finalStagePolicies.id)),
    )
    .leftJoin(workProductEvidence, eq(workProductEvidence.id, workEvidenceTargets.observationId))
    .where(
      and(
        terminalStagePredicate(),
        sql`coalesce(${evidenceTypeVersions.definition}#>>'{receipt,afterHandoff}', 'false') <> 'true'`,
        inArray(tasks.status, ["todo", "in_progress"]),
        eq(tasks.assigneeKind, "agent"),
        eq(tasks.waitsForStage, false),
        isNull(workProducts.sentOutAt),
        isNull(workProducts.closedAt),
        filter.companyId ? eq(tasks.companyId, filter.companyId) : undefined,
        filter.ids ? inArray(tasks.id, [...filter.ids]) : undefined,
        filter.after ? gt(tasks.id, filter.after) : undefined,
      ),
    )
    .orderBy(asc(tasks.id))
    .limit(filter.limit ?? filter.ids?.length ?? 100);
  return rows.map((row) => {
    const current =
      row.observation &&
      (!row.definition.requireApproval || (row.observation.revisionId === row.revisionId && row.revisionId === row.currentRevision))
        ? row.observation
        : null;
    const value = current && row.definition.nextCheckField ? current.values[row.definition.nextCheckField] : null;
    const checkAt = typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value) : null;
    const subject = {
      workProductId: row.workProductId,
      policyId: row.policyId,
      revisionId: row.revisionId,
      observationId: current?.id ?? null,
    };
    const accepted =
      current && Object.entries(row.definition.acceptedValues).every(([key, expected]) => current.values[key] === expected);
    return { ...row, current, subject, checkAt, accepted };
  });
}
