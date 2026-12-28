import {
  deliverableTypes,
  evidenceTypes,
  evidenceTypeVersions,
  finalStagePolicies,
  pipelineStages,
  workEvidenceTargets,
  workProductEvidence,
  type Executor,
} from "@hindsightai/db";
import { and, desc, eq } from "drizzle-orm";
import { currentDeliverableRevisionId } from "./work-product-reads";
import { terminalStagePredicate, type WorkProductRow } from "./work-products";

export async function policyFor(tx: Executor, companyId: string, product: WorkProductRow, selection: "pinned" | "latest" = "pinned") {
  const archived = selection === "pinned" && !!(product.sentOutAt || product.closedAt);
  if (archived ? !product.finalPolicyId : !product.stageId) return null;
  const [row] = await tx
    .select({ policyId: finalStagePolicies.id, definition: evidenceTypeVersions.definition, evidenceType: evidenceTypes.key })
    .from(finalStagePolicies)
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, finalStagePolicies.typeId))
    .leftJoin(
      pipelineStages,
      and(eq(pipelineStages.id, finalStagePolicies.stageId), eq(pipelineStages.pipelineId, deliverableTypes.pipelineId)),
    )
    .innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
    .innerJoin(evidenceTypes, eq(evidenceTypes.id, evidenceTypeVersions.evidenceTypeId))
    .where(
      and(
        eq(finalStagePolicies.companyId, companyId),
        eq(finalStagePolicies.typeId, product.typeId),
        product.stageId ? eq(finalStagePolicies.stageId, product.stageId) : undefined,
        archived ? undefined : terminalStagePredicate(),
        eq(evidenceTypes.businessFunctionId, product.businessFunctionId),
        selection === "pinned" && product.finalPolicyId ? eq(finalStagePolicies.id, product.finalPolicyId) : undefined,
      ),
    )
    .orderBy(desc(finalStagePolicies.version))
    .limit(1);
  return row ?? null;
}

export async function currentCompletionEvidence(tx: Executor, companyId: string, product: WorkProductRow) {
  const policy = await policyFor(tx, companyId, product);
  if (!policy) return null;
  const [match] = await tx
    .select({ observation: workProductEvidence })
    .from(workEvidenceTargets)
    .innerJoin(
      workProductEvidence,
      and(
        eq(workProductEvidence.id, workEvidenceTargets.observationId),
        eq(workProductEvidence.workProductId, product.id),
        eq(workProductEvidence.policyId, policy.policyId),
      ),
    )
    .where(
      and(
        eq(workEvidenceTargets.companyId, companyId),
        eq(workEvidenceTargets.workProductId, product.id),
        eq(workEvidenceTargets.policyId, policy.policyId),
      ),
    );
  const observation = match?.observation ?? null;
  let accepted =
    !!observation && Object.entries(policy.definition.acceptedValues).every(([name, v]) => observation.values[name] === v);
  if (accepted && policy.definition.requireApproval)
    accepted =
      !!observation?.revisionId &&
      observation.revisionId === product.approvedRevisionId &&
      (!!product.sentOutAt || (await currentDeliverableRevisionId(tx, companyId, product.id)) === product.approvedRevisionId);
  return { ...policy, observation, accepted };
}
