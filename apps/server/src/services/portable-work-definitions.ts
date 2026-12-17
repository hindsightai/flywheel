import {
  agents,
  businessFunctions,
  deliverableTypes,
  evidenceTypes,
  evidenceTypeVersions,
  finalStagePolicies,
  newId,
  pipelines,
  pipelineStages,
  teams,
  taskNamespaces,
  workTypeVersions,
  type Database,
  type Executor,
} from "@hindsightai/db";
import { and, asc, eq } from "drizzle-orm";
import { FunctionTraits, type BundleWorkFunction, type DeliverableMedia, type EvidenceDefinition } from "@hindsightai/shared";
import { lockCompany } from "../repos/companies";
import { insertTeam, teamSlugsTaken, teamTaskKeys } from "../repos/teams";
import { terminalStagePredicate } from "../repos/work-products";
import { ValidationError } from "../errors";
import { installEvidencePolicy } from "./work-evidence";

function portableEvidenceDefinition(definition: EvidenceDefinition): EvidenceDefinition {
  return {
    ...definition,
    boundValues: {},
    requiredBindings: [...new Set([...(definition.requiredBindings ?? []), ...Object.keys(definition.boundValues ?? {})])],
  };
}

/** The bundle carries stage and pipeline keys. Runtime claims, bank identities and account authorizations stay local. */
export async function exportWorkDefinitions(db: Database, companyId: string): Promise<BundleWorkFunction[]> {
  const functions = await db
    .select({ fn: businessFunctions, team: { id: teams.id, name: teams.name, slug: teams.slug }, leadSlug: agents.slug, pipelineKey: pipelines.key })
    .from(businessFunctions)
    .innerJoin(teams, eq(teams.id, businessFunctions.teamId))
    .leftJoin(agents, eq(agents.id, businessFunctions.leadAgentId))
    .leftJoin(pipelines, eq(pipelines.id, businessFunctions.pipelineId))
    .where(eq(businessFunctions.companyId, companyId));
  const keys = await teamTaskKeys(db, companyId, functions.map(row => row.team.id));
  const output: BundleWorkFunction[] = [];
  for (const { fn, team, leadSlug, pipelineKey } of functions) {
    const types: BundleWorkFunction["types"] = [];
    const rows = await db
      .select({ type: deliverableTypes, pipelineKey: pipelines.key })
      .from(deliverableTypes)
      .leftJoin(pipelines, eq(pipelines.id, deliverableTypes.pipelineId))
      .where(eq(deliverableTypes.businessFunctionId, fn.id));
    for (const { type, pipelineKey: typePipeline } of rows) {
      const versions = await db
        .select({ version: workTypeVersions.version, fields: workTypeVersions.fields, reason: workTypeVersions.reason })
        .from(workTypeVersions)
        .where(eq(workTypeVersions.typeId, type.id))
        .orderBy(asc(workTypeVersions.version));
      const policies = await db
        .select({
          stageKey: pipelineStages.key,
          key: evidenceTypes.key,
          version: finalStagePolicies.version,
          definition: evidenceTypeVersions.definition,
          reason: evidenceTypeVersions.reason,
        })
        .from(finalStagePolicies)
        .innerJoin(pipelineStages, eq(pipelineStages.id, finalStagePolicies.stageId))
        .innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
        .innerJoin(evidenceTypes, eq(evidenceTypes.id, evidenceTypeVersions.evidenceTypeId))
        .where(and(eq(finalStagePolicies.typeId, type.id), terminalStagePredicate()))
        .orderBy(asc(finalStagePolicies.version));
      types.push({
        key: type.key,
        label: type.label,
        isDeliverable: type.isDeliverable,
        pipelineKey: typePipeline,
        completedBy: type.completedBy,
        media: type.deliverableMedia as DeliverableMedia | null,
        maxBytes: type.maxBytes,
        resultAfterHours: type.resultAfterHours,
        resultReadsAtHours: type.resultReadsAtHours,
        versions,
        policies: policies.map((policy) => ({ ...policy, definition: portableEvidenceDefinition(policy.definition) })),
      });
    }
    const members = await db
      .select({ slug: agents.slug })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), eq(agents.teamId, fn.teamId)));
    output.push({
      team: { name: team.name, slug: team.slug, taskKey: keys.get(team.id), members: members.map((a) => a.slug) },
      leadSlug,
      pipelineKey,
      name: fn.name,
      slug: fn.slug,
      traits: FunctionTraits.parse(fn),
      types,
    });
  }
  return output;
}

/** Import into a fresh team even when another local team has the same name or abbreviation. */
export async function insertPortableTeam(tx: Executor, companyId: string, team: BundleWorkFunction["team"]) {
  await lockCompany(tx, companyId);
  const taken = await teamSlugsTaken(tx, companyId);
  let slug = team.slug;
  for (let n = 2; taken.has(slug); n++) {
    slug = `${team.slug.slice(0, 60 - String(n).length - 1)}-${n}`;
  }
  const [reserved] = team.taskKey ? await tx.select({ key: taskNamespaces.key }).from(taskNamespaces)
    .where(and(eq(taskNamespaces.companyId, companyId), eq(taskNamespaces.key, team.taskKey))) : [];
  const row = await insertTeam(tx, { id: newId(), companyId, name: team.name, slug }, reserved ? undefined : team.taskKey);
  const actual = (await teamTaskKeys(tx, companyId, [row.id])).get(row.id)!;
  const warning = team.taskKey && actual !== team.taskKey ? `${team.name} uses ${actual} because ${team.taskKey} was already reserved.` : null;
  return { id: row.id, warning };
}

export async function importWorkDefinitions(
  db: Database,
  companyId: string,
  functions: BundleWorkFunction[],
  pipelineIds: Map<string, string>,
  agentFor: (slug: string | null) => string | null,
  actorId: string,
  createdAgents: ReadonlySet<string>,
  teamIds = new Map<string, string>(),
) {
  const warnings: string[] = [];
  await db.transaction(async (tx) => {
    for (const fn of functions) {
      const required = [fn.pipelineKey, ...fn.types.map((t) => t.pipelineKey)].filter((key): key is string => key !== null);
      if (required.some((k) => !pipelineIds.has(k))) {
        warnings.push(`Skipped the work definitions for ${fn.name} because their pipeline was skipped.`);
        continue;
      }
      const [taken] = await tx
        .select({ id: businessFunctions.id })
        .from(businessFunctions)
        .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.slug, fn.slug)));
      if (taken) {
        warnings.push(`Skipped the work definitions for ${fn.name} because that function already exists.`);
        continue;
      }
      let teamId = teamIds.get(fn.team.slug);
      if (!teamId) {
        const created = await insertPortableTeam(tx, companyId, fn.team);
        teamId = created.id;
        if (created.warning) warnings.push(created.warning);
        teamIds.set(fn.team.slug, teamId);
      }
      for (const slug of fn.team.members ?? []) {
        const id = agentFor(slug);
        if (id && createdAgents.has(id))
          await tx
            .update(agents)
            .set({ teamId })
            .where(and(eq(agents.id, id), eq(agents.companyId, companyId)));
      }
      const fnId = newId();
      const pipelineId = fn.pipelineKey ? pipelineIds.get(fn.pipelineKey)! : null;
      // A reused agent may belong to an existing team. Leave leadership unassigned until the boss chooses one.
      const lead = agentFor(fn.leadSlug);
      const [member] = lead
        ? await tx
            .select({ id: agents.id })
            .from(agents)
            .where(and(eq(agents.id, lead), eq(agents.teamId, teamId), eq(agents.companyId, companyId)))
        : [];
      await tx
        .insert(businessFunctions)
        .values({ id: fnId, companyId, name: fn.name, slug: fn.slug, teamId, pipelineId, leadAgentId: member?.id ?? null, ...fn.traits });
      const evidenceVersions = new Map<string, number>();
      for (const type of fn.types) {
        const typeId = newId(),
          versions = [...type.versions].sort((a, b) => a.version - b.version);
        if (versions.some((v, i) => v.version !== i + 1)) throw new ValidationError("Imported work definitions need consecutive versions.");
        const initial = versions[0]!,
          last = versions.at(-1)!;
        const typePipeline = type.pipelineKey ? pipelineIds.get(type.pipelineKey)! : null;
        await tx.insert(deliverableTypes).values({
          id: typeId,
          companyId,
          businessFunctionId: fnId,
          key: type.key,
          label: type.label,
          fields: initial.fields,
          reason: initial.reason,
          isDeliverable: type.isDeliverable,
          pipelineId: typePipeline,
          completedBy: type.completedBy,
          deliverableMedia: type.media,
          maxBytes: type.maxBytes,
          resultAfterHours: type.resultAfterHours,
          resultReadsAtHours: type.resultReadsAtHours,
        });
        for (const version of versions.slice(1)) await tx.insert(workTypeVersions).values({ companyId, typeId, ...version, actorId });
        if (last.version > 1)
          await tx
            .update(deliverableTypes)
            .set({ activeVersion: last.version, fields: last.fields })
            .where(eq(deliverableTypes.id, typeId));
        if (typePipeline)
          await tx
            .update(pipelines)
            .set({ businessFunctionId: fnId })
            .where(and(eq(pipelines.id, typePipeline), eq(pipelines.companyId, companyId)));
        for (const policy of type.policies) {
          const [stage] = typePipeline
            ? await tx
                .select({ id: pipelineStages.id })
                .from(pipelineStages)
                .where(and(eq(pipelineStages.pipelineId, typePipeline), eq(pipelineStages.key, policy.stageKey)))
            : [];
          if (!stage) throw new ValidationError("An imported completion rule names an unavailable stage.");
          const expectedVersion = evidenceVersions.get(policy.key) ?? 0;
          await installEvidencePolicy(tx, {
            companyId,
            businessFunctionId: fnId,
            typeId,
            stageId: stage.id,
            key: policy.key,
            definition: portableEvidenceDefinition(policy.definition),
            reason: policy.reason,
            actorId,
            expectedVersion,
          });
          if (policy.definition.requiredBindings?.length || Object.keys(policy.definition.boundValues ?? {}).length)
            warnings.push(`Bind the destination source for ${fn.name} / ${policy.key} before using it.`);
          evidenceVersions.set(policy.key, expectedVersion + 1);
        }
      }
      if (fn.leadSlug && !member) warnings.push(`Choose a lead for the imported function ${fn.name} in its new team.`);
    }
  });
  return warnings;
}
