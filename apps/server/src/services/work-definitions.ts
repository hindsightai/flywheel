import {
  businessFunctions,
  deliverableTypes,
  evidenceTypes,
  evidenceTypeVersions,
  finalStagePolicies,
  resultCheckMeasures,
  rules,
  kpis,
  pipelineStages,
  routines,
  skills,
  workProducts,
  workTypeVersions,
  type Executor,
  type Tx,
} from "@hindsight-os/db";
import type { ChangeWorkDefinition, DeliverableField } from "@hindsight-os/shared";
import { and, asc, desc, count, eq, isNull, or, gte, lte } from "drizzle-orm";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, NotFoundError } from "../errors";
import { insertWorkProductActivity } from "../repos/work-products";
import { validateTaskFields } from "./deliverable-fields";
import { requireLeadWhenAgent, requireOnTeam } from "./team-lead";

export async function effectiveDefinition(tx: Executor, companyId: string, typeId: string, version: number) {
  const [snapshot] = await tx
    .select({ fields: workTypeVersions.fields, version: workTypeVersions.version, reason: workTypeVersions.reason })
    .from(workTypeVersions)
    .where(and(eq(workTypeVersions.companyId, companyId), eq(workTypeVersions.typeId, typeId), eq(workTypeVersions.version, version)));
  if (!snapshot) throw new ConflictError("This work definition version is unavailable.", { typeId, version });
  return snapshot;
}

export function incompatibleFields(previous: DeliverableField[], next: DeliverableField[]) {
  const old = new Map(previous.map((f) => [f.name, f]));
  const current = new Map(next.map((f) => [f.name, f]));
  const incompatible = previous
    .filter((f) => {
      const n = current.get(f.name);
      return (
        !n ||
        f.kind !== n.kind ||
        f.meaning !== n.meaning ||
        !!f.identity !== !!n.identity ||
        !!f.choice !== !!n.choice ||
        (!f.required && n.required)
      );
    })
    .map((f) => f.name);
  return [...incompatible, ...next.filter((f) => !old.has(f.name) && (f.required || f.identity)).map((f) => f.name)];
}

export async function changeWorkDefinition(
  tx: Tx,
  companyId: string,
  businessFunctionId: string,
  actor: RequestActor,
  input: ChangeWorkDefinition,
) {
  const [type] = await tx
    .select()
    .from(deliverableTypes)
    .where(
      and(
        eq(deliverableTypes.companyId, companyId),
        eq(deliverableTypes.businessFunctionId, businessFunctionId),
        eq(deliverableTypes.id, input.typeId),
      ),
    )
    .for("update");
  if (!type) throw new NotFoundError("Work type not found.");
  if (actor.kind === "agent") await requireOnTeam(tx, companyId, businessFunctionId, actor.id);
  if (input.action === "read") {
    const definition = await effectiveDefinition(tx, companyId, type.id, input.version ?? type.activeVersion);
    const examples = await tx
      .select({ id: workProducts.id, title: workProducts.title, values: workProducts.fields })
      .from(workProducts)
      .where(and(eq(workProducts.typeId, type.id), eq(workProducts.definitionVersion, definition.version)))
      .orderBy(asc(workProducts.id))
      .limit(3);
    const policies = await tx
      .select({
        policyId: finalStagePolicies.id,
        stageId: finalStagePolicies.stageId,
        policyVersion: finalStagePolicies.version,
        evidenceType: evidenceTypes.key,
        evidenceVersion: evidenceTypeVersions.version,
        activeEvidenceVersion: evidenceTypes.activeVersion,
        definition: evidenceTypeVersions.definition,
        reason: evidenceTypeVersions.reason,
      })
      .from(finalStagePolicies)
      .innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
      .innerJoin(evidenceTypes, eq(evidenceTypes.id, evidenceTypeVersions.evidenceTypeId))
      .where(and(eq(finalStagePolicies.companyId, companyId), eq(finalStagePolicies.typeId, type.id)))
      .orderBy(asc(finalStagePolicies.stageId), asc(finalStagePolicies.version));
    return { definition, examples, policies, activeVersion: type.activeVersion };
  }
  await requireLeadWhenAgent(tx, companyId, businessFunctionId, actor, input.reason);
  if (type.activeVersion !== input.expectedVersion)
    throw new ConflictError("The active work definition changed.", { currentVersion: type.activeVersion, fields: type.fields });
  if (input.action === "adopt_policy") {
    const [policy] = await tx
      .select({ id: finalStagePolicies.id })
      .from(finalStagePolicies)
      .where(and(eq(finalStagePolicies.typeId, type.id), eq(finalStagePolicies.stageId, input.stageId)))
      .orderBy(desc(finalStagePolicies.version))
      .limit(1);
    if (policy?.id !== input.policyId) throw new ConflictError("Select the current policy for this work type and stage.");
    for (const item of [...input.items].sort((a, b) => a.id.localeCompare(b.id))) {
      const [wp] = await tx
        .select()
        .from(workProducts)
        .where(
          and(
            eq(workProducts.companyId, companyId),
            eq(workProducts.typeId, type.id),
            eq(workProducts.id, item.id),
            eq(workProducts.stageId, input.stageId),
            isNull(workProducts.closedAt),
            isNull(workProducts.sentOutAt),
          ),
        )
        .for("update");
      if (!wp || wp.finalPolicyId !== item.previousPolicyId)
        throw new ConflictError("The work product changed before the policy was adopted.", { workProductId: item.id });
      await tx.update(workProducts).set({ finalPolicyId: policy.id }).where(eq(workProducts.id, wp.id));
      await insertWorkProductActivity(tx, {
        companyId,
        workProductId: wp.id,
        kind: "fields_changed",
        toStageId: wp.stageId,
        actor,
        note: `Adopted evidence policy ${policy.id}: ${input.reason}`,
      });
    }
    return { policyId: policy.id, migrated: input.items.length };
  }
  if (input.action === "migrate") {
    for (const item of [...input.items].sort((a, b) => a.id.localeCompare(b.id))) {
      const [wp] = await tx
        .select()
        .from(workProducts)
        .where(
          and(
            eq(workProducts.id, item.id),
            eq(workProducts.typeId, type.id),
            isNull(workProducts.sentOutAt),
            isNull(workProducts.closedAt),
          ),
        )
        .for("update");
      if (!wp || wp.definitionVersion !== item.fromVersion)
        throw new ConflictError("Select an open item at its current definition.", { workProductId: item.id });
      validateTaskFields(type.fields, item.values, true);
      await tx
        .update(workProducts)
        .set({ fields: item.values, definitionVersion: type.activeVersion, updatedAt: new Date() })
        .where(eq(workProducts.id, wp.id));
      await insertWorkProductActivity(tx, {
        companyId,
        workProductId: wp.id,
        kind: "fields_changed",
        actor,
        toStageId: wp.stageId,
        note: `Migrated definition from v${wp.definitionVersion} to v${type.activeVersion}: ${input.reason}`,
      });
    }
    return { version: type.activeVersion, migrated: input.items.length };
  }
  const incompatible = incompatibleFields(type.fields, input.fields);
  const open = and(
    eq(workProducts.typeId, type.id),
    eq(workProducts.definitionVersion, type.activeVersion),
    isNull(workProducts.sentOutAt),
    isNull(workProducts.closedAt),
  );
  const [affected] = await tx.select({ n: count() }).from(workProducts).where(open);
  const [fn] = await tx
    .select({ teamId: businessFunctions.teamId })
    .from(businessFunctions)
    .where(eq(businessFunctions.id, businessFunctionId));
  for (const required of input.requiredSkills ?? []) {
    const [skill] = await tx
      .select({ versionId: skills.currentVersionId })
      .from(skills)
      .where(
        and(
          eq(skills.companyId, companyId),
          eq(skills.id, required.skillId),
          eq(skills.enabled, true),
          or(isNull(skills.teamId), fn?.teamId ? eq(skills.teamId, fn.teamId) : undefined),
        ),
      )
      .for("share");
    if (skill?.versionId !== required.versionId)
      throw new ConflictError("Apply the companion skill change through its normal approval process first.", { skillId: required.skillId });
  }
  const references = {
    rulesToReview: await tx
      .select({ id: rules.id, text: rules.text })
      .from(rules)
      .where(
        and(
          eq(rules.companyId, companyId),
          eq(rules.status, "active"),
          or(eq(rules.businessFunctionId, businessFunctionId), isNull(rules.businessFunctionId)),
        ),
      ),
    scheduledResultChecks: await tx
      .select({ taskId: resultCheckMeasures.taskId, measureId: resultCheckMeasures.measureId })
      .from(resultCheckMeasures)
      .where(and(eq(resultCheckMeasures.businessFunctionId, businessFunctionId), isNull(resultCheckMeasures.status))),
    policies: await tx
      .select({ id: finalStagePolicies.id, stageId: finalStagePolicies.stageId, version: finalStagePolicies.version })
      .from(finalStagePolicies)
      .where(eq(finalStagePolicies.typeId, type.id)),
    stages: type.pipelineId
      ? await tx
          .select({ id: pipelineStages.id, name: pipelineStages.name })
          .from(pipelineStages)
          .where(eq(pipelineStages.pipelineId, type.pipelineId))
      : [],
    routines: await tx
      .select({ id: routines.id, name: routines.name })
      .from(routines)
      .where(eq(routines.businessFunctionId, businessFunctionId)),
    kpis: await tx.select({ id: kpis.id, name: kpis.name }).from(kpis).where(eq(kpis.businessFunctionId, businessFunctionId)),
    skillsToReview: fn?.teamId
      ? await tx.select({ id: skills.id, name: skills.name }).from(skills).where(eq(skills.teamId, fn.teamId))
      : [],
  };
  const result = { version: type.activeVersion + 1, incompatible, openItems: affected?.n ?? 0, references };
  if (input.action === "preview") return result;
  await tx
    .insert(workTypeVersions)
    .values({ companyId, typeId: type.id, version: result.version, fields: input.fields, reason: input.reason, actorId: actor.id });
  await tx.update(deliverableTypes).set({ fields: input.fields, activeVersion: result.version }).where(eq(deliverableTypes.id, type.id));
  if (!incompatible.length) await tx.update(workProducts).set({ definitionVersion: result.version }).where(open);
  return result;
}

export async function validatePatchVersion(
  tx: Executor,
  companyId: string,
  typeId: string,
  effective: number,
  expected: number | undefined,
  values: Record<string, unknown>,
) {
  const current = await effectiveDefinition(tx, companyId, typeId, effective);
  // Legacy callers predate schema versions; v1 is the last definition they can be assumed to know.
  expected ??= 1;
  if (expected !== effective) {
    const history = await tx
      .select({ fields: workTypeVersions.fields, version: workTypeVersions.version })
      .from(workTypeVersions)
      .where(
        and(
          eq(workTypeVersions.companyId, companyId),
          eq(workTypeVersions.typeId, typeId),
          gte(workTypeVersions.version, expected),
          lte(workTypeVersions.version, effective),
        ),
      )
      .orderBy(asc(workTypeVersions.version));
    const diff = history.flatMap((snapshot, i) => (i > 0 ? incompatibleFields(history[i - 1]!.fields, snapshot.fields) : []));
    if (expected > effective || history[0]?.version !== expected || diff.length)
      throw new ConflictError("Re-read the work product before editing its fields.", {
        expectedVersion: expected,
        currentVersion: effective,
        incompatible: diff,
      });
  }
  validateTaskFields(current.fields, values, true);
}
