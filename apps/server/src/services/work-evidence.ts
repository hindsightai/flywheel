import { authorizeRetry, mutationTransaction } from "../auth/run-authority";
import { readWorkOutcome } from "../repos/work-outcomes";
import {
  type toolInvocations,
  documents,
  documentRevisions,
  tasks,
  deliverableTypes,
  evidenceTypes,
  evidenceTypeVersions,
  finalStagePolicies,
  newId,
  pipelineStages,
  workEvidenceTargets,
  workEvidenceClaims,
  workProductEvidence,
  workProducts,
  type Database,
  type Executor,
  type Tx,
} from "@hindsightai/db";
import { type DeliveryScope, EvidenceDefinition, validEvidenceValue, verifiesAfterHandoff, type RecordWorkEvidence } from "@hindsightai/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import type { AgentPrincipal } from "../auth/current-actor";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { currentCompletionEvidence, policyFor } from "../repos/completion-evidence";
export { currentCompletionEvidence } from "../repos/completion-evidence";
import { functionIdOfTask } from "../repos/function-of-task";
import { requireOnTeam } from "./team-lead";
import { currentDeliverableRevisionId } from "../repos/work-product-reads";
import { findWorkProduct, insertWorkProductActivity, isTerminal, openTasksOf, type WorkProductRow } from "../repos/work-products";
import { graphOf, typeOf } from "./stage-graph";
import type { TaskService } from "./tasks";
import type { TrustService } from "./trust";

export async function installEvidencePolicy(
  tx: Executor,
  input: {
    companyId: string;
    businessFunctionId: string;
    typeId: string;
    stageId: string;
    key: string;
    definition: EvidenceDefinition;
    reason: string;
    actorId?: string;
    actorKind?: "agent" | "user" | "system";
    expectedVersion: number;
    migrateWorkProductIds?: string[] | undefined;
  },
) {
  const definition = EvidenceDefinition.parse(input.definition);
  const { companyId, businessFunctionId, typeId, stageId, key, expectedVersion } = input;
  const [type] = await tx
    .select()
    .from(deliverableTypes)
    .where(
      and(
        eq(deliverableTypes.companyId, companyId),
        eq(deliverableTypes.businessFunctionId, businessFunctionId),
        eq(deliverableTypes.id, typeId),
      ),
    )
    .for("update");
  if (!type) throw new NotFoundError("Work type not found.");
  if (definition.reporter === "connector" && (!definition.delivery || definition.delivery.operation === "manual_handoff"))
    throw new ValidationError("No authenticated connector evidence source is configured for final-stage observations.");
  if (type.completedBy === "publish" && definition.reporter === "stage_owner" && !definition.requireApproval)
    throw new ValidationError("Publication evidence must require the approved revision.");
  if (definition.publicationUrlField && !type.fields.some(f => f.name === definition.publicationUrlField && f.kind === "text"))
    throw new ValidationError("Choose a declared text field for the public URL.");
  const receipt = definition.receipt;
  if (receipt && definition.reporter !== "person") throw new ValidationError("A receipt requires a person as its source.");
  if (receipt?.kind === "bank_settlement" && !type.fields.some((f) => f.name === receipt.settledOnField && f.kind === "date")) {
    throw new ValidationError("Choose a date field declared on this work type.");
  }
  const graph = await graphOf(tx, type);
  const stage = graph?.stages.find((s) => s.id === stageId);
  if (!graph || !stage || !isTerminal(graph, stage)) throw new ValidationError("Choose a final stage of this work type.");
  const [existing] = await tx
    .select()
    .from(evidenceTypes)
    .where(and(eq(evidenceTypes.businessFunctionId, businessFunctionId), eq(evidenceTypes.key, key)))
    .for("update");
  if ((existing?.activeVersion ?? 0) !== expectedVersion)
    throw new ConflictError("The evidence definition changed.", { currentVersion: existing?.activeVersion ?? 0 });
  const version = expectedVersion + 1;
  const evidenceTypeId = existing?.id ?? newId();
  if (!existing) await tx.insert(evidenceTypes).values({ id: evidenceTypeId, companyId, businessFunctionId, key, activeVersion: version });
  else await tx.update(evidenceTypes).set({ activeVersion: version }).where(eq(evidenceTypes.id, evidenceTypeId));
  const evidenceVersionId = newId();
  await tx.insert(evidenceTypeVersions).values({
    id: evidenceVersionId,
    companyId,
    evidenceTypeId,
    version,
    definition,
    reason: input.reason,
    actorId: input.actorId ?? null,
  });
  const [previous] = await tx
    .select({ version: finalStagePolicies.version })
    .from(finalStagePolicies)
    .where(and(eq(finalStagePolicies.typeId, typeId), eq(finalStagePolicies.stageId, stageId)))
    .orderBy(desc(finalStagePolicies.version))
    .limit(1);
  const id = newId();
  await tx.insert(finalStagePolicies).values({ id, companyId, typeId, stageId, evidenceVersionId, version: (previous?.version ?? 0) + 1 });
  for (const workProductId of [...new Set(input.migrateWorkProductIds ?? [])].sort()) {
    const wp = await findWorkProduct(tx, companyId, workProductId, { lock: true });
    if (!wp || wp.closedAt || wp.sentOutAt || wp.typeId !== typeId || wp.stageId !== stageId)
      throw new ConflictError("Select an open work product in this final stage.", { workProductId });
    await tx.update(workProducts).set({ finalPolicyId: id }).where(eq(workProducts.id, wp.id));
    await insertWorkProductActivity(tx, {
      companyId,
      workProductId: wp.id,
      kind: "fields_changed",
      actor: input.actorId ? { kind: input.actorKind ?? "agent", id: input.actorId } : null,
      toStageId: stageId,
      note: `Adopted final-stage evidence policy v${version}: ${input.reason}`,
    });
  }
  return { policyId: id, version };
}

export async function pinCurrentEvidencePolicy(tx: Executor, companyId: string, product: WorkProductRow) {
  if (product.finalPolicyId) return product.finalPolicyId;
  const policy = await policyFor(tx, companyId, product);
  if (policy)
    await tx
      .update(workProducts)
      .set({ finalPolicyId: policy.policyId })
      .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, product.id)));
  return policy?.policyId ?? null;
}

export function validateEvidenceValues(definition: EvidenceDefinition, input: RecordWorkEvidence) {
  const { values } = input;
  const declared = new Set(definition.fields.map((f) => f.name));
  for (const key of Object.keys(values)) if (!declared.has(key)) throw new ValidationError(`Unknown evidence field: ${key}`);
  for (const f of definition.fields) {
    const value = values[f.name];
    if (value !== undefined && f.allowedWhen && values[f.allowedWhen.field] !== f.allowedWhen.value) {
      throw new ValidationError(`Omit ${f.name} unless ${f.allowedWhen.field} is ${JSON.stringify(f.allowedWhen.value)}.`);
    }
    if (value === undefined) {
      if (f.required || definition.identityFields.includes(f.name)) throw new ValidationError(`Missing evidence field: ${f.name}`);
    } else if (!validEvidenceValue(f.kind, value) || (f.choices && !f.choices.includes(value)))
      throw new ValidationError(`Invalid evidence field: ${f.name}`);
  }
  for (const rule of definition.requiredWhen ?? [])
    if (values[rule.field] === rule.value && values[rule.valueField] === undefined)
      throw new ValidationError(`Provide ${rule.valueField} for this observation.`);
  for (const field of definition.requiredBindings ?? [])
    if (definition.boundValues?.[field] === undefined) throw new ConflictError(`Configure ${field} before recording this observation.`);
  for (const [field, value] of Object.entries(definition.boundValues ?? {}))
    if (values[field] !== value) throw new ConflictError(`Observation does not match the configured ${field}.`);
  if (definition.browserOrigin && (!input.observedUrl || new URL(input.observedUrl).origin !== new URL(definition.browserOrigin).origin))
    throw new ValidationError("Give the page you observed on the configured origin.");
  if (Date.parse(input.observedAt) > Date.now() + 60_000) throw new ValidationError("Observation time is in the future.");
  for (const key of definition.identityFields)
    if (typeof values[key] === "string" && !values[key].trim()) throw new ValidationError(`Provide a non-empty identity for ${key}.`);
  return Object.fromEntries(definition.identityFields.map((k) => [k, values[k]!]));
}

export async function claimExternalIdentity(tx: Tx, product: WorkProductRow, namespace: string, identity: RecordWorkEvidence["values"]) {
  const identityHash = sql<string>`encode(sha256(convert_to((${JSON.stringify(identity)}::jsonb)::text,'UTF8')),'hex')`;
  const added = await tx.insert(workEvidenceClaims)
    .values({ companyId: product.companyId, workProductId: product.id, namespace, identity, identityHash })
    .onConflictDoNothing()
    .returning({ workProductId: workEvidenceClaims.workProductId });
  if (added.length) return;
  // The primary key serializes concurrent claimants. Re-observing the same identity remains valid for its original work.
  const [prior] = await tx.select({ workProductId: workEvidenceClaims.workProductId, identity: workEvidenceClaims.identity })
    .from(workEvidenceClaims).where(and(eq(workEvidenceClaims.companyId, product.companyId),
      eq(workEvidenceClaims.namespace, namespace), eq(workEvidenceClaims.identityHash, identityHash)));
  if (!prior || prior.workProductId !== product.id || !isDeepStrictEqual(prior.identity, identity))
    throw new ConflictError("That external identifier is already claimed in this namespace.");
}

export async function recordWorkProductEvidence(
  deps: { db: Database; tasks: Pick<TaskService, "patch">; trust: Pick<TrustService, "assertInsideBoundary"> },
  principal: AgentPrincipal & { runId: string },
  workProductId: string,
  input: RecordWorkEvidence,
) {
  const { companyId, agentId, runId, taskId } = principal;
  if (!taskId) throw new ForbiddenError("Report this observation from the stage task.");
  await deps.trust.assertInsideBoundary(principal, { taskId });
  return mutationTransaction(deps.db, async (tx) => {
    const candidates = await openTasksOf(tx, companyId, workProductId);
    const access = await authorizeRetry(tx, principal, { companyId, taskIds: candidates.map(task => task.id), productIds: [workProductId] });
    const wp = await findWorkProduct(tx, companyId, workProductId, { lock: true });
    if (!wp) throw new NotFoundError("Work product not found.");
    await requireOnTeam(tx, companyId, wp.businessFunctionId, agentId, () => new ForbiddenError("This work belongs to another team."));
    const policy = await currentCompletionEvidence(tx, companyId, wp);
    if (!policy || policy.evidenceType !== input.evidenceType || !wp.stageId)
      throw new ConflictError("This stage does not accept this evidence type.");
    if (policy.definition.reporter === "person") {
      throw new ForbiddenError(verifiesAfterHandoff(policy.definition)
        ? "This handoff requires a publication receipt. Record the owner's confirmation of the delivered revision."
        : "This stage requires evidence from a person.");
    }
    if (policy.definition.reporter === "connector") {
      throw new ForbiddenError("This stage requires a receipt from the configured connection.");
    }
    const [stage] = await tx.select().from(pipelineStages).where(eq(pipelineStages.id, wp.stageId));
    if (stage?.ownerAgentId !== agentId)
      throw new ForbiddenError("Only the current stage owner can report this evidence.");
    const target = validateEvidenceValues(policy.definition, input);
    const [prior] = await tx
      .select()
      .from(workProductEvidence)
      .where(and(eq(workProductEvidence.workProductId, wp.id), eq(workProductEvidence.idempotencyKey, input.idempotencyKey)));
    if (prior) {
      if (
        prior.actorId !== agentId ||
        prior.taskId !== taskId ||
        prior.policyId !== policy.policyId ||
        !isDeepStrictEqual(prior.values, input.values) ||
        prior.revisionId !== (input.revisionId ?? null) ||
        prior.replacesObservationId !== (input.replacesObservationId ?? null) ||
        prior.observedUrl !== (input.observedUrl ?? null) ||
        prior.note !== (input.note ?? null) ||
        prior.observedAt.getTime() !== Date.parse(input.observedAt)
      )
        throw new ConflictError("This idempotency key identifies a different observation.");
      return { workProductId, observationId: prior.id, target: prior.target, ...(prior.writeResult ?? { completed: false, taskId }) };
    }
    if (access === "receipt_only") throw new ForbiddenError("A completed task cannot report new evidence.");
    if (wp.sentOutAt || wp.closedAt) throw new ConflictError("This work product is finished.");
    const open = (await openTasksOf(tx, companyId, workProductId)).filter((t) => t.workProductStageId === wp.stageId && !t.waitsForStage);
    const finalTaskId = open.length === 1 ? open[0]?.id : null;
    if (!finalTaskId) throw new ConflictError("The stage needs one identifiable open task.");
    if (finalTaskId !== taskId) {
      if (
        !policy.observation ||
        !isDeepStrictEqual(target, policy.observation.target) ||
        policy.observation.revisionId !== (input.revisionId ?? null) ||
        (await functionIdOfTask(tx, companyId, taskId)) !== wp.businessFunctionId
      )
        throw new ForbiddenError("Verify a new target from its assigned final-stage task.");
      await deps.trust.assertInsideBoundary(principal, { taskId: finalTaskId });
    }
    const [assigned] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(eq(tasks.id, finalTaskId), eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId)),
      );
    if (!assigned) throw new ForbiddenError("The stage task must still be assigned to you.");
    const publication = (await typeOf(tx, companyId, wp.typeId)).completedBy === "publish";
    if (publication && input.values.revisionId !== undefined && input.values.revisionId !== input.revisionId)
      throw new ConflictError("The publication and evidence revisions must agree.");
    const urlField = policy.definition.publicationUrlField;
    if (publication && urlField) {
      const reference = input.values.externalReference;
      if (!input.observedUrl || new URL(input.observedUrl).protocol !== "https:" || reference !== input.observedUrl || wp.fields[urlField] !== reference)
        throw new ConflictError("Observe the public URL recorded on the deliverable.");
    }
    if (publication || policy.definition.requireApproval || input.revisionId) {
      if (
        !input.revisionId ||
        input.revisionId !== wp.approvedRevisionId ||
        (await currentDeliverableRevisionId(tx, companyId, wp.id)) !== input.revisionId
      )
        throw new ConflictError("The observation must identify the current approved revision.");
    }
    const old = policy.observation;
    const changed = old && (!isDeepStrictEqual(old.target, target) || old.revisionId !== (input.revisionId ?? null));
    if (input.replacesObservationId !== (changed ? old.id : undefined))
      throw new ConflictError("Identify the current observation when replacing its target.", { currentObservationId: old?.id ?? null });
    if (
      old &&
      (Date.parse(input.observedAt) < old.observedAt.getTime() ||
        (Date.parse(input.observedAt) === old.observedAt.getTime() && !isDeepStrictEqual(old.values, input.values)))
    )
      throw new ConflictError("A newer or conflicting observation already exists.");
    await pinCurrentEvidencePolicy(tx, companyId, wp);
    const id = await appendObservationWithin(tx, wp, policy, input, target, {
      reporter: "stage_owner", actorId: agentId, taskId, runId,
    });
    if ((await currentCompletionEvidence(tx, companyId, wp))?.accepted) {
      try {
        await deps.tasks.patch(
          companyId,
          finalTaskId,
          { status: "done", resolution: `Verified ${input.evidenceType} (observation ${id}).` },
          { kind: "agent", id: agentId, runId },
          { transaction: tx },
        );
      } catch (error) {
        if (!(error instanceof ConflictError && error.code === "held")) throw error;
      }
    }
    const result = await findWorkProduct(tx, companyId, workProductId);
    const writeResult = { taskId: finalTaskId, completed: !!(result?.sentOutAt || result?.closedAt) };
    await tx.update(workProductEvidence).set({ writeResult }).where(eq(workProductEvidence.id, id));
    return { workProductId, observationId: id, target, ...writeResult };
  });
}

/** Write a receipt from its authenticated author on the transaction that verified its source. */
export async function recordPersonEvidenceWithin(
  tx: Tx,
  args: { companyId: string; actorId: string; ownerReport?: { recordedBy: string; ownerTurnId: string; runId: string; taskId: string }; sourceDocumentRevisionId: string; workProductId: string; input: RecordWorkEvidence },
) {
  const { companyId, actorId, sourceDocumentRevisionId, workProductId, input } = args;
  const wp = await findWorkProduct(tx, companyId, workProductId, { lock: true });
  if (!wp) throw new NotFoundError("Work product not found.");
  const policy = await currentCompletionEvidence(tx, companyId, wp);
  if (!policy || policy.evidenceType !== input.evidenceType || policy.definition.reporter !== "person")
    throw new ForbiddenError("This stage does not accept a person's receipt.");
  const [doc] = await tx
    .select({ id: documents.id, trust: documents.sourceTrust })
    .from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.documentId, documents.id))
    .where(
      and(
        eq(documents.ownerKind, "work_product"),
        eq(documents.ownerId, wp.id),
        eq(documents.companyId, companyId),
        eq(documentRevisions.id, sourceDocumentRevisionId),
        eq(documents.currentRevisionId, sourceDocumentRevisionId),
        eq(documentRevisions.authorKind, args.ownerReport ? "agent" : "user"),
        eq(documentRevisions.authorId, actorId),
      ),
    );
  if (!doc || doc.trust) throw new ForbiddenError("Use your signed receipt for this work product.");
  const afterHandoff = verifiesAfterHandoff(policy.definition);
  const handedRevision = afterHandoff && wp.deliveryAuthorization?.revisionId === input.revisionId &&
    !!(await readWorkOutcome(tx, companyId, workProductId))?.handedOverAt;
  if (
    policy.definition.requireApproval &&
    (!input.revisionId ||
      input.revisionId !== wp.approvedRevisionId ||
      (!handedRevision && (await currentDeliverableRevisionId(tx, companyId, wp.id)) !== input.revisionId))
  )
    throw new ConflictError("The receipt must identify the current approved revision.");
  if (afterHandoff && !handedRevision)
    throw new ConflictError("Hand this revision to the recipient before confirming publication.");
  const target = validateEvidenceValues(policy.definition, input);
  const [prior] = await tx
    .select()
    .from(workProductEvidence)
    .where(and(eq(workProductEvidence.workProductId, wp.id), eq(workProductEvidence.idempotencyKey, input.idempotencyKey)));
  if (prior) {
    if (
      prior.sourceDocumentRevisionId !== sourceDocumentRevisionId ||
      !isDeepStrictEqual(input.values, prior.values) ||
      prior.observedAt.getTime() !== Date.parse(input.observedAt) ||
      prior.policyId !== policy.policyId ||
      prior.revisionId !== (input.revisionId ?? null) ||
      prior.actorId !== actorId ||
      prior.note !== (input.note ?? null)
    )
      throw new ConflictError("This receipt key identifies a different observation.");
    return { observationId: prior.id };
  }
  const old = policy.observation;
  if (
    old &&
    (((old.revisionId !== (input.revisionId ?? null) || !isDeepStrictEqual(old.target, target)) &&
      input.replacesObservationId !== old.id) ||
      old.observedAt.getTime() > Date.parse(input.observedAt))
  )
    throw new ConflictError("Verify the current target before replacing an existing receipt.");
  await pinCurrentEvidencePolicy(tx, companyId, wp);
  const id = await appendObservationWithin(tx, wp, policy, input, target, {
    actorId, reporter: args.ownerReport ? "team_lead" : "person", sourceDocumentRevisionId,
    ...(args.ownerReport && { sourceRecord: args.ownerReport, runId: args.ownerReport.runId, taskId: args.ownerReport.taskId }),
  });
  return { observationId: id };
}

/** Accept a destination receipt only for its pinned policy and the original product-linked invocation. */
export async function recordDeliveryEvidence(tx: Tx, claim: typeof toolInvocations.$inferSelect, scope: DeliveryScope,
  receipt: { remoteReference: string; values?: Record<string, string | boolean | number> | undefined }, at: Date) {
  if (!claim.deliveryWorkProductId || !claim.deliveryRevisionId || !claim.agentId) return false;
  const work = await findWorkProduct(tx, claim.companyId, claim.deliveryWorkProductId, { lock: true });
  if (!work) return false;
  const policy = await policyFor(tx, claim.companyId, work);
  if (policy?.policyId !== scope.policyId || scope.operation === "manual_handoff" || policy.definition.delivery?.operation !== scope.operation) return false;
  // A person may confirm public release later. A verified draft is recorded independently of that receipt.
  if (policy.definition.reporter !== "connector") return scope.operation === "upload_draft";
  if (!receipt.values || !Object.entries(policy.definition.acceptedValues).every(([k,v]) => receipt.values?.[k] === v)) return false;
  const input = { evidenceType: scope.evidenceType, revisionId: claim.deliveryRevisionId, values: receipt.values,
    observedAt: at.toISOString(), idempotencyKey: claim.id, observedUrl: /^https:\/\//.test(receipt.remoteReference) ? receipt.remoteReference : undefined };
  const target = validateEvidenceValues(policy.definition, input);
  await appendObservationWithin(tx, work, policy, input, target, {
    reporter: "connector", actorId: claim.agentId, taskId: claim.taskId, runId: claim.runId,
    sourceRecord: { invocationId: claim.id, scope, remoteReference: receipt.remoteReference },
  });
  return true;
}

/** Only source-specific commands authorize observations. This writer never advances a task. */
export async function appendObservationWithin(tx: Tx, work: WorkProductRow,
  policy: { policyId: string; definition: EvidenceDefinition }, input: RecordWorkEvidence,
  target: RecordWorkEvidence["values"],
  provenance: Pick<typeof workProductEvidence.$inferInsert, "reporter" | "actorId" | "taskId" | "runId" | "sourceDocumentRevisionId" | "sourceRecord">,
) {
  const exclusive = policy.definition.exclusiveIdentity;
  if (exclusive) {
    const identity = Object.fromEntries(exclusive.fields.map(name => [name, target[name]!]));
    await claimExternalIdentity(tx, work, exclusive.namespace, identity);
  }
  const id = newId();
  const key = { companyId: work.companyId, workProductId: work.id, policyId: policy.policyId };
  await tx.insert(workProductEvidence).values({
    ...key, ...provenance, id, businessFunctionId: work.businessFunctionId,
    revisionId: input.revisionId ?? null, observedAt: new Date(input.observedAt),
    target, observedUrl: input.observedUrl ?? null, values: input.values,
    note: input.note ?? null, replacesObservationId: input.replacesObservationId ?? null,
    idempotencyKey: input.idempotencyKey,
  });
  await tx.insert(workEvidenceTargets).values({ ...key, observationId: id })
    .onConflictDoUpdate({ target: [workEvidenceTargets.workProductId, workEvidenceTargets.policyId], set: { observationId: id } });
  return id;
}
