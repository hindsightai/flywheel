import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { leadOfFunction } from "../repos/function-of-task";
import { policyFor } from "../repos/completion-evidence";
import { typeOf } from "./stage-graph";
import { productionBinding, verifyGithubRelease } from "./github-production-release";
import { and, eq, isNull } from "drizzle-orm";
import { toolInvocations, type Executor, type Tx } from "@hindsightai/db";
import {
  verifiesAfterHandoff,
  WORK_PRODUCT_DELIVERABLE_KEY,
  type ConfirmPublication,
  type ReconcilePublication,
  type WorkProductDetail,
  type User,
  type WorkMemoryReceipt,
} from "@hindsightai/shared";
import { roleIn } from "../auth/capabilities";
import { authorizeMutation } from "../auth/run-authority";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { lockCompany } from "../repos/companies";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { findDeliveryApproval } from "../repos/interactions";
import { readWorkOutcome } from "../repos/work-outcomes";
import * as repo from "../repos/work-products";
import { leadMayRecordPublication, ownerPublicationReport } from "./owner-publication-report";
import {
  appendObservationWithin,
  claimExternalIdentity,
  validateEvidenceValues,
  currentCompletionEvidence,
  recordPersonEvidenceWithin,
} from "./work-evidence";
import type { WorkProductServiceDeps } from "./work-products";

export function createPublicationService(
  deps: Pick<WorkProductServiceDeps, "db" | "tenancy" | "documents" | "moves" | "webUrl" | "now">,
  detailWithin: (tx: Executor, companyId: string, id: string) => Promise<WorkProductDetail>,
  writeReceiptWithin: (
    tx: Tx,
    work: repo.WorkProductRow,
    by: User,
    key: string,
    title: string,
    body: string,
    evidence?: { evidenceType: string; observedAt: string; values: Record<string, string>; revisionId?: string },
  ) => Promise<{ revisionId: string }>,
) {
  const now = deps.now ?? (() => new Date());
  async function assertOwner(companyId: string, user: User) {
    if ((await roleIn(deps, user, companyId)) !== "owner")
      throw new ForbiddenError("The organization owner confirms publication.");
  }

  async function applyWithin(
    tx: Tx,
    work: repo.WorkProductRow,
    proof: { revisionId: string } | { observationId: string; publicationTimePrecision?: "instant" | "day" | "observed_by" },
    scheduleAfter?: Date,
  ) {
    await deps.moves.applyOutcomeWithin(tx, work, { kind: "publication", ...proof }, scheduleAfter);
  }

  async function reconcileProduction(
    companyId: string,
    id: string,
    input: Extract<ReconcilePublication, { source: "production" }>,
    agent: { agentId: string; runId: string; taskId: string },
  ) {
    const actor = { kind: "agent", id: agent.agentId, runId: agent.runId } as const;
    const { revisionId } = input;

    async function inspect(tx: Tx, lock: boolean) {
      await authorizeMutation(tx, actor, { companyId, productIds: [id] });
      if (lock) await lockCompany(tx, companyId);
      const work = await repo.findWorkProduct(tx, companyId, id, { lock });
      if (!work) throw new NotFoundError("Work product unavailable.");
      if ((await leadOfFunction(tx, companyId, work.businessFunctionId)) !== agent.agentId)
        throw new ForbiddenError("Only the current function lead can reconcile a release.");
      if (!work.sentOutAt || work.stopReason || !work.stageId || work.approvedRevisionId !== revisionId)
        throw new ConflictError("Select a sent product and its approved revision.");
      const outcome = await readWorkOutcome(tx, companyId, id);
      const current = await currentCompletionEvidence(tx, companyId, work);
      const prior = current?.observation;
      if (
        outcome?.status === "published" &&
        prior?.revisionId === revisionId &&
        prior.sourceRecord?.kind === "production_release" &&
        (!input.releaseId || prior.sourceRecord.deploymentId === input.releaseId)
      )
        return null;

      const auth = work.deliveryAuthorization;
      const scope = auth?.scope;
      if (
        !outcome ||
        !["handed_over", "unverified"].includes(outcome.status) ||
        prior ||
        auth?.blocker ||
        (auth && auth.revisionId !== revisionId) ||
        scope?.blocker ||
        scope?.operation === "upload_draft" ||
        scope?.method === "connector" ||
        scope?.method === "blocked" ||
        (work.finalPolicyId && !current) ||
        (current && current.definition.reporter !== "stage_owner" && !leadMayRecordPublication(current.definition))
      )
        throw new ConflictError("Existing evidence or delivery restrictions prevent correction.");
      const [attempt] = await tx
        .select({ id: toolInvocations.id })
        .from(toolInvocations)
        .where(
          and(
            eq(toolInvocations.companyId, companyId),
            eq(toolInvocations.deliveryWorkProductId, id),
            eq(toolInvocations.deliveryRevisionId, revisionId),
            isNull(toolInvocations.deliveryVerification),
          ),
        )
        .limit(1);
      if (attempt) throw new ConflictError("Resolve the outstanding delivery attempt before correcting publication.");
      const type = await typeOf(tx, companyId, work.typeId);
      if (!type.isDeliverable || type.completedBy !== "publish")
        throw new ConflictError("This deliverable does not track publication.");
      const sent = (await repo.listWorkProductActivity(tx, id)).find((a) => a.kind === "sent_out" && a.companyId === companyId);
      if (!sent || (await findDocumentByOwnerKey(tx, companyId, "work_product", id, "publication-receipt")))
        throw new ConflictError("Missing send event or conflicting owner receipt.");
      const doc = await findDocumentByOwnerKey(tx, companyId, "work_product", id, WORK_PRODUCT_DELIVERABLE_KEY);
      const revision = await findRevisionById(tx, companyId, revisionId);
      if (!doc || !revision || revision.documentId !== doc.id || doc.currentRevisionId !== revisionId)
        throw new ConflictError("The approved work changed.");
      const binding = await productionBinding(work);
      if (scope && (scope.account !== binding.account || scope.destination !== binding.destination))
        throw new ConflictError("The approved destination differs from the trusted production source.");
      if (!binding.allowedPolicyIds.includes(work.finalPolicyId))
        throw new ForbiddenError("The operator has not enabled repair for this policy.");
      const reference = work.fields[binding.urlField];
      if (typeof reference !== "string") throw new ConflictError("Missing canonical release URL.");
      const policy = await policyFor(tx, companyId, work, "latest");
      if (
        !policy ||
        policy.definition.reporter !== "stage_owner" ||
        !policy.definition.requireApproval ||
        (policy.definition.publicationUrlField && policy.definition.publicationUrlField !== binding.urlField) ||
        policy.definition.receipt ||
        policy.definition.delivery?.operation === "upload_draft" ||
        policy.definition.acceptedValues.status !== "published"
      )
        throw new ConflictError("Install a compatible revision-bound publisher policy.", { reason: "policy_incompatible" });
      const delivery = policy.definition.delivery;
      if (
        delivery &&
        (delivery.operation !== "publish" || delivery.destination !== binding.destination || delivery.account !== binding.account)
      )
        throw new ConflictError("The replacement policy targets another destination.");
      if ((await currentCompletionEvidence(tx, companyId, { ...work, finalPolicyId: policy.policyId }))?.observation)
        throw new ConflictError("The replacement policy already has an observation.");
      return { work, policy, binding, reference, body: revision.body, sentId: sent.id, status: outcome.status };
    }

    const snapshot = await deps.db.transaction((tx) => inspect(tx, false));
    if (!snapshot) return detailWithin(deps.db, companyId, id);
    const proof = await verifyGithubRelease(snapshot.binding, snapshot.reference, snapshot.body, input.releaseId);
    return deps.db.transaction(async (tx) => {
      const checked = await inspect(tx, true);
      if (!checked) return detailWithin(tx, companyId, id);
      if (!isDeepStrictEqual(snapshot, checked)) throw new ConflictError("Release changed. Verify again.");
      const { work, policy, status, binding } = checked;
      const facts: Record<string, string> = {
        revisionId,
        status: "published",
        externalReference: proof.reference,
        publishedAt: proof.publishedAt,
        dateSource: "GitHub deployment " + proof.deploymentId,
      };
      const values = { ...policy.definition.boundValues };
      for (const field of policy.definition.fields) {
        const value = facts[field.name];
        if (typeof value === "string") values[field.name] = value;
      }
      const observation = {
        evidenceType: policy.evidenceType,
        revisionId,
        values,
        observedAt: proof.publishedAt,
        observedUrl: proof.reference,
        idempotencyKey: "production:" + revisionId + ":" + proof.deploymentId,
      };
      const target = validateEvidenceValues(policy.definition, observation);
      // One deployment can include many deliverables, but a deployed file can only be credited once.
      await claimExternalIdentity(tx, work, "production-release", {
        repository: proof.repository, deploymentId: proof.deploymentId, path: proof.path, digest: proof.digest,
      });
      const observationId = await appendObservationWithin(tx, work, policy, observation, target, {
        reporter: "provider_verification",
        actorId: agent.agentId,
        runId: agent.runId,
        taskId: agent.taskId,
        sourceRecord: {
          kind: "production_release",
          ...proof,
          originalPolicyId: work.finalPolicyId,
          policyId: policy.policyId,
          priorOutcome: status,
          sentId: checked.sentId,
          bindingHash: createHash("sha256").update(JSON.stringify(binding)).digest("hex"),
        },
      });
      // inspect locked the product before comparing its original pin and all release inputs.
      const updated = await repo.updateWorkProduct(tx, companyId, id, { finalPolicyId: policy.policyId });
      if (!updated) throw new ConflictError("Publication pin changed.");
      await repo.insertWorkProductActivity(tx, {
        companyId,
        workProductId: id,
        kind: "outcome_confirmed",
        actor,
        observationId,
        note: "Verified the approved revision against production deployment " + proof.deploymentId + ".",
      });
      const outcome = await readWorkOutcome(tx, companyId, id);
      if (
        outcome?.status !== "published" ||
        outcome.revisionId !== revisionId ||
        outcome.completedAt !== proof.publishedAt ||
        outcome.externalReference !== proof.reference ||
        outcome.canConfirmPublication
      )
        throw new ConflictError("Production proof did not establish publication.");
      await applyWithin(tx, updated, { observationId }, now());
      return detailWithin(tx, companyId, id);
    });
  }

  async function recordPublication(
    companyId: string,
    id: string,
    by:
      | { kind: "operator"; actor: {kind: "user"; id: string}; input: ConfirmPublication }
      | {
          kind: "lead";
          agentId: string;
          taskId: string;
          runId: string;
          input: Exclude<ReconcilePublication, { source: "production" }>;
        },
  ) {
    const { input } = by;
    const actor: RequestActor = by.kind === "lead" ? { kind: "agent", id: by.agentId, runId: by.runId } : by.actor;
    return deps.db.transaction(async (tx) => {
      await authorizeMutation(tx, actor, { companyId, productIds: [id] });
      await lockCompany(tx, companyId);
      const work = await repo.findWorkProduct(tx, companyId, id, { lock: true });
      if (!work) throw new NotFoundError("Work product unavailable.");
      const policy = await currentCompletionEvidence(tx, companyId, work);
      const outcome = await readWorkOutcome(tx, companyId, id);
      if (
        !policy ||
        !verifiesAfterHandoff(policy.definition) ||
        !outcome?.handedOverAt ||
        work.stopReason ||
        !work.approvedRevisionId ||
        work.approvedRevisionId !== input.revisionId ||
        work.deliveryAuthorization?.revisionId !== input.revisionId
      ) {
        throw new ConflictError("Confirm the revision handed over under this publication policy.");
      }
      const scope = work.deliveryAuthorization.scope;
      if (by.kind === "lead") {
        if (
          !leadMayRecordPublication(policy.definition) ||
          (scope && (scope.operation !== "manual_handoff" || scope.actor !== "owner" || scope.method !== "manual"))
        ) {
          throw new ForbiddenError("This delivery policy requires direct confirmation from the owner.");
        }
        const live = new URL(by.input.externalReference);
        if (
          live.username ||
          live.password ||
          (live.origin === new URL(deps.webUrl).origin && /^\/c\/[^/]+\/work\//.test(live.pathname))
        )
          throw new ValidationError("Give the public release URL you checked.");
      }
      const owner =
        by.kind === "lead"
          ? await ownerPublicationReport(tx, deps.tenancy, deps.webUrl, {
              companyId,
              workProductId: id,
              functionId: work.businessFunctionId,
              workLinkTurnId: by.input.workLinkTurnId,
              agentId: by.agentId,
              taskId: by.taskId,
              ownerTurnId: by.input.ownerTurnId,
              handedOverAt: outcome.handedOverAt,
            })
          : null;
      const publicationTimePrecision = input.publishedAt ? (input.publishedAt.length === 10 ? "day" : "instant") : "observed_by";
      const observedAt = input.publishedAt ?? owner?.reportedAt.toISOString();
      if (!observedAt) throw new ValidationError("Publication time is required.");
      const publishedAt = new Date(observedAt);
      const source =
        by.kind === "lead" && owner
          ? {
              kind: "owner_publication_report",
              ownerTurnId: owner.turnId,
              workLinkTurnId: owner.workLinkTurnId,
              ownerId: owner.ownerId,
              reportedAt: owner.reportedAt.toISOString(),
              publicationTimePrecision,
              recordedBy: by.agentId,
              runId: by.runId,
              taskId: by.taskId,
              dateSource: by.input.dateSource,
            }
          : undefined;
      if (owner && publishedAt > owner.reportedAt) throw new ValidationError("The publication must precede the owner’s report.");
      if (publishedAt > now()) throw new ValidationError("Publication time is in the future.");
      if (policy.observation && policy.accepted) {
        const prior = policy.observation;
        const sameSource =
          !source ||
          (source.publicationTimePrecision === prior.sourceRecord?.publicationTimePrecision &&
            source.ownerTurnId === prior.sourceRecord?.ownerTurnId &&
            source.workLinkTurnId === prior.sourceRecord?.workLinkTurnId &&
            source.dateSource === prior.sourceRecord?.dateSource);
        if (
          prior.revisionId !== input.revisionId ||
          prior.observedAt.getTime() !== publishedAt.getTime() ||
          prior.values.externalReference !== input.externalReference ||
          !sameSource
        )
          throw new ConflictError("Publication was already confirmed with different details.");
        return detailWithin(tx, companyId, id);
      }
      const receipt = await deps.documents.upsertWithin(
        tx,
        companyId,
        {
          ownerKind: "work_product",
          ownerId: id,
          key: "publication-receipt",
          title: "Confirmed publication",
          body: JSON.stringify({
            revisionId: input.revisionId,
            publishedAt: input.publishedAt,
            externalReference: input.externalReference,
            source,
            kind: "publication",
            workProductId: id,
          }),
        },
        actor,
      );
      const observation = await recordPersonEvidenceWithin(tx, {
        companyId,
        actorId: actor.id,
        ...(source && { ownerReport: source }),
        workProductId: id,
        sourceDocumentRevisionId: receipt.row.currentRevisionId!,
        input: {
          evidenceType: policy.evidenceType,
          revisionId: input.revisionId,
          observedAt: publishedAt.toISOString(),
          ...(by.kind === "lead" && { observedUrl: by.input.externalReference, note: by.input.dateSource }),
          values: {
            ...policy.definition.boundValues,
            ...policy.definition.acceptedValues,
            revisionId: input.revisionId,
            ...(input.externalReference && { externalReference: input.externalReference }),
          },
          idempotencyKey: `publication:${work.finalPolicyId}:${input.revisionId}`,
        },
      });
      await repo.insertWorkProductActivity(tx, {
        companyId,
        workProductId: id,
        kind: "outcome_confirmed",
        actor,
        observationId: observation.observationId,
        note: source
          ? "The team lead recorded the published revision after checking the public release and the owner’s conversation."
          : "Confirmed publication of the delivered revision.",
      });
      await applyWithin(tx, work, { observationId: observation.observationId, ...(source && { publicationTimePrecision }) });
      return detailWithin(tx, companyId, id);
    });
  }

  return {
    async ownerReceiptWithin(
      tx: Tx,
      work: repo.WorkProductRow,
      by: User,
      input: Extract<WorkMemoryReceipt, { kind: "publication" }>,
      mapping: { outcome: string; evidence: string } | undefined,
      gate: Awaited<ReturnType<typeof currentCompletionEvidence>>,
    ) {
      await assertOwner(work.companyId, by);
      const configured = gate?.definition.receipt;
      const { companyId, id } = work;
      if (configured?.kind === "publication" && configured.afterHandoff)
        throw new ConflictError("Use Confirm publication after the recipient receives the revision.");
      const authorized =
        work.deliveryAuthorization?.revisionId === input.revisionId ||
        !!(await findDeliveryApproval(tx, companyId, id, input.revisionId, true));
      if (!authorized) throw new ConflictError("Verify the authorized delivery revision before confirming publication.");
      const current = await findDocumentByOwnerKey(tx, companyId, "work_product", id, WORK_PRODUCT_DELIVERABLE_KEY);
      if (
        (!configured && (mapping?.outcome !== "published" || mapping?.evidence !== "approved_summary")) ||
        !work.approvedRevisionId ||
        work.approvedRevisionId !== input.revisionId ||
        current?.currentRevisionId !== input.revisionId ||
        Date.parse(input.publishedAt) > Date.now()
      )
        throw new ConflictError("Verify the release of the current approved revision at the observed time.");
      const key = "publication-receipt";
      const body = JSON.stringify({ ...input, workProductId: id });
      if (!gate && !work.sentOutAt) throw new ConflictError("Hand over the selected revision before confirming publication.");
      if (work.sentOutAt) {
        const prior = await findDocumentByOwnerKey(tx, companyId, "work_product", id, key);
        const version = prior?.currentRevisionId && (await findRevisionById(tx, companyId, prior.currentRevisionId));
        if (version && version.authorKind === "user") {
          if (version.body === body) return { revisionId: version.id };
          if ((await readWorkOutcome(tx, companyId, id))?.status === "published")
            throw new ConflictError("An owner receipt already exists for this publication.");
        }
      }
      const saved = await writeReceiptWithin(
        tx,
        work,
        by,
        key,
        "Verified publication",
        body,
        gate
          ? {
              evidenceType: gate.evidenceType,
              observedAt: input.publishedAt,
              revisionId: input.revisionId,
              values: { status: "published", revisionId: input.revisionId },
            }
          : undefined,
      );
      if (work.sentOutAt) await applyWithin(tx, work, { revisionId: input.revisionId });
      return saved;
    },
    async confirmPublication(companyId: string, id: string, input: ConfirmPublication, user: User) {
      await assertOwner(companyId, user);
      return recordPublication(companyId, id, { kind: "operator", actor: { kind: "user", id: user.id }, input });
    },
    reconcilePublication(
      companyId: string,
      id: string,
      input: ReconcilePublication,
      agent: { agentId: string; runId: string; taskId: string },
    ) {
      if ("source" in input) return reconcileProduction(companyId, id, input, agent);
      return recordPublication(companyId, id, { kind: "lead", ...agent, input });
    },
  };
}
