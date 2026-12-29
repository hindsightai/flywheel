import { installedSkillMode } from "./function-skills";
import { originalAssignmentLead } from "../repos/assignment-origin";
import { reviseCharterWithin } from "./charter";
import { legacyDeclarationSources, reconcilePackageDeclarations } from "./package-declarations";
import type { SolutionServiceDeps } from "./solutions";
import { authorizedBinding } from "./package-run";
import { shippedPackage } from "@hindsightai/skills-catalog";
import type { SkillService } from "./skills";
import type { RoutineService } from "./routines";
import { nextDueAt } from "./routine-schedule";
import { livePackagePins } from "./package-artifact-retention";
import { and, desc, eq, inArray, ne, notInArray } from "drizzle-orm";
import {
  packageRevisionAccountBindings,
  toolConnections,
  agentSkills,
  agents,
  businessFunctions,
  teams,
  documentRevisions,
  documents,
  newId,
  packageInstallations,
  packageInstallationRevisions,
  packageProvisioningIntents,
  packageReleases,
  pipelineStages,
  pipelineTransitions,
  routines,
  routineRevisions,
  routineTriggers,
  skills,
  skillFiles,
  skillVersions,
  tasks,
  workProducts,
  stageChanges,
  finalStagePolicies,
  type Database,
  type Executor,
  type Tx,
} from "@hindsightai/db";
import {
  RoutineCreate,
  RoutineSchedule,
  composeRoleCharter,
  initialRoleCharter,
  fillVariables,
  stableStringify,
  type EffectiveDefinition,
  type PackageRelease,
  type PackageSelection,
  type Solution,
} from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { lockCompany } from "../repos/companies";
import type { DocumentService } from "./documents";
import { activePackage, recordRevision } from "./package-installations";
import { packageDigest, planPackage, readPlanContext } from "./package-plans";
import { checkFiles, snapshot, writeSkillVersionWithin } from "./skill-versions";
import { writeRoutineRevision } from "./routines";

interface Conflict {
  path: string[];
  base: unknown;
  local: unknown;
  incoming: unknown;
}
const equal = (a: unknown, b: unknown) => a === b || (a !== undefined && b !== undefined && stableStringify(a) === stableStringify(b));
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function mergeOwnedFields<T>(base: T, local: T, incoming: T) {
  const conflicts: Conflict[] = [];
  function merge(a: unknown, b: unknown, c: unknown, path: string[]): unknown {
    if (equal(b, c) || equal(a, c)) return b;
    if (equal(a, b)) return c;
    if (Array.isArray(a) && Array.isArray(b) && Array.isArray(c)) {
      const key = ["id", "name"].find(
        (k) =>
          [...a, ...b, ...c].every((item) => object(item) && typeof item[k] === "string") &&
          [a, b, c].every((arr) => new Set(arr.map((item) => item[k])).size === arr.length),
      );
      if (key) {
        const map = (values: Record<string, string>[]) => Object.fromEntries(values.map((item) => [item[key]!, item]));
        const updated = merge(map(a), map(b), map(c), path) as Record<string, unknown>;
        const order = (values: Record<string, string>[]) => values.map((item) => item[key]);
        const first = equal(order(a), order(b)) ? c : b;
        return [...new Set([...first, ...b, ...c].map((item) => item[key]))].filter((id) => Object.hasOwn(updated, id)).map((id) => updated[id]);
      }
    }
    if (object(a) && object(b) && object(c)) {
      const fields = new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(c)]);
      const result = Object.create(null) as Record<string, unknown>;
      for (const key of fields) {
        const value = merge(a[key], b[key], c[key], [...path, key]);
        if (value !== undefined) result[key] = value;
      }
      return result;
    }
    conflicts.push({ path, base: a, local: b, incoming: c });
    return b;
  }
  return { value: merge(base, local, incoming, []) as T, conflicts };
}

export function adoptionSources(rows: { id: string; source: string; base: string | null }[]) {
  const proven: Record<string, { id: string; base: string }> = {};
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.source)) delete proven[row.source];
    else if (row.base !== null) proven[row.source] = { id: row.id, base: row.base };
    seen.add(row.source);
  }
  return proven;
}

type Installation = typeof packageInstallations.$inferSelect;
type Revision = typeof packageInstallationRevisions.$inferSelect;
type Owned = NonNullable<Installation["sources"]>;
type UpgradeDeps = Pick<SolutionServiceDeps, "businessFunctions" | "facts" | "kpis"> & {
  db: Database;
  reconcileConnections(tx: Executor, companyId: string, functionId: string, base: Solution, incoming: Solution, actor: RequestActor): Promise<void>;
  documents: Pick<DocumentService, "upsertWithin">;
  skills: Pick<SkillService, "reconcileRoleSkillsWithin">;
  routines: Pick<RoutineService, "createWithin">;
};
interface UpgradeInput {
  companyId: string;
  functionId: string;
  release: PackageRelease;
  selection?: PackageSelection | undefined;
  targets?: Record<string, string> | undefined;
}

function nextSelection(old: Revision, original: PackageRelease, release: PackageRelease, input: PackageSelection = {}) {
  if (original.manifest.id !== release.manifest.id) throw new ValidationError("Select a release of the installed package");
  const choices: Record<string, string> = {};
  for (const choice of release.manifest.choices) {
    const previous = original.manifest.choices.find((c) => c.id === choice.id)?.options.find((id) => old.definition.selectedComponents.includes(id));
    if (previous && !choice.options.includes(previous) && !input.choices?.[choice.id])
      throw new ConflictError(`Choose a replacement for ${previous} in ${choice.id}`);
    if (previous) choices[choice.id] = previous;
  }
  const components: Record<string, boolean> = {};
  for (const [key, decl] of Object.entries(release.manifest.components)) {
    const previous = original.manifest.components[key];
    if (!decl.optional || !previous?.optional || release.manifest.choices.some((c) => c.options.includes(key))) continue;
    const explicit = old.selection.components?.[key];
    if (explicit !== undefined) components[key] = explicit;
    else if (Boolean(previous.default) !== Boolean(decl.default)) components[key] = Boolean(previous.default);
    // The compiler recomputes implied dependencies from the new selections and stage requirements.
  }
  return { choices: { ...choices, ...input.choices }, components: { ...components, ...input.components } };
}

async function loadInstallation(tx: Executor, companyId: string, functionId: string) {
  const [row] = await tx
    .select()
    .from(packageInstallations)
    .where(and(eq(packageInstallations.companyId, companyId), eq(packageInstallations.businessFunctionId, functionId)));
  const base = row && (await activePackage(tx, functionId));
  if (!row || !base) throw new NotFoundError("No active package installation");
  return { row, base };
}

const fileMap = (files: { path: string; body: string }[]) => Object.fromEntries(files.map((f) => [f.path, f.body]));
/** Only recorded sources are eligible for changes. Activation reads again under the same company lock as edits. */
async function materializeOwned(
  tx: Tx,
  deps: UpgradeDeps,
  row: Installation,
  base: EffectiveDefinition,
  incoming: EffectiveDefinition,
  actor?: RequestActor,
) {
  const conflicts: Conflict[] = [];
  const sources = row.sources;
  if (!sources) throw new ConflictError("This installation has no recorded source ownership");
  const [fn] = await tx.select().from(businessFunctions).where(eq(businessFunctions.id, row.businessFunctionId));
  if (!fn?.pipelineId) throw new NotFoundError("Function pipeline missing");
  const [team] = await tx.select({ name: teams.name, leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.id, row.teamId));
  if (!team) throw new NotFoundError("Team missing");
  const values = sources.variables;
  const roleValues = { ...values, team_name: team.name };
  const expand = (s: string) => fillVariables(s, values);
  function compare<T>(path: string[], ancestor: T, current: T, candidate: T) {
    const merged = mergeOwnedFields(ancestor, current, candidate);
    conflicts.push(...merged.conflicts.map((c) => ({ ...c, path: [...path, ...c.path] })));
    return merged.value;
  }
  await reconcilePackageDeclarations(tx, deps, fn, sources, base.solution, incoming.solution, values.timezone ?? "UTC", compare, actor);
  const roster = await tx
    .select({ id: agents.id, role: agents.solutionRoleKey, status: agents.status, title: agents.title, charter: agents.charter })
    .from(agents)
    .where(eq(agents.businessFunctionId, fn.id));
  const originalLead = fn.optionalPlanning ? await originalAssignmentLead(tx, fn.companyId, fn.id) : null;
  const owners = (roles: string[]) => roster.filter((a) => a.status !== "retired" && a.role && roles.includes(a.role)).map((a) => a.id);
  for (const agent of roster.filter((a) => a.role && a.status !== "retired")) {
    const prior = base.solution.roles.find((r) => r.key === agent.role);
    const next = incoming.solution.roles.find((r) => r.key === agent.role);
    if (!prior) continue;
    if (!next) throw new ConflictError(`Role ${agent.role} is still held by an active team member`);
    const direct = fn.optionalPlanning && prior.lead;
    const mode = direct ? "direct" : "configured";
    const fields = (r: Solution["roles"][number]) => ({
      title: expand(r.title),
      charter: initialRoleCharter(r, values, mode),
    });
    const local = { title: agent.title, charter: agent.charter };
    const path = ["roles", agent.role!, agent.id];
    const before = fields(prior);
    // Older configured teams used the unnormalized wording in their installed charter.
    if (!direct && local.charter === composeRoleCharter({ roleTitle: before.title, roleCharter: expand(prior.charter), job: expand(prior.job) })) {
      before.charter = local.charter;
    }
    const after = { title: expand(next.title), charter: initialRoleCharter(next, roleValues, mode) };
    const merged = compare(path, before, local, after);
    if (merged.charter !== local.charter) {
      const [revision] = await tx.select({ body: documentRevisions.body }).from(documents)
        .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
        .where(and(eq(documents.companyId, fn.companyId), eq(documents.ownerKind, "agent"),
          eq(documents.ownerId, agent.id), eq(documents.key, "charter")));
      if (revision?.body !== local.charter || prior.lead !== next.lead ||
          (direct && (agent.id !== originalLead || agent.id !== fn.leadAgentId))) {
        conflicts.push({ path: [...path, "charter"], base: before.charter, local: local.charter, incoming: after.charter });
      } else if (actor) {
        await reviseCharterWithin(tx, fn.companyId, agent.id, merged.charter, actor, "Updated role from the installed package.");
      }
    }
    if (actor && merged.title !== local.title)
      await tx.update(agents).set({ title: merged.title, updatedAt: new Date() }).where(eq(agents.id, agent.id));
  }
  for (const doc of incoming.solution.documents) {
    const prior = base.solution.documents.find((d) => d.key === doc.key);
    const [current] = await tx
      .select({ id: documents.id, title: documents.title, body: documentRevisions.body })
      .from(documents)
      .innerJoin(documentRevisions, eq(documents.currentRevisionId, documentRevisions.id))
      .where(and(eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, fn.pipelineId), eq(documents.key, doc.key)));
    if (current && current.id !== sources.documents[doc.key]) continue;
    if (prior && !current) continue;
    const candidate = { title: expand(doc.title), body: expand(doc.template) };
    const merged =
      prior && current
        ? compare(
            ["documents", doc.key],
            { title: expand(prior.title), body: expand(prior.template) },
            { title: current.title, body: current.body },
            candidate,
          )
        : candidate;
    if (actor && (!current || merged.body !== current.body || merged.title !== current.title)) {
      const saved = await deps.documents.upsertWithin(
        tx,
        row.companyId,
        { ...merged, key: doc.key, ownerKind: "pipeline", ownerId: fn.pipelineId, summary: "Package revision" },
        actor,
      );
      if (current?.title !== merged.title) await tx.update(documents).set({ title: merged.title }).where(eq(documents.id, saved.row.id));
      sources.documents[doc.key] = saved.row.id;
    }
  }
  // Existing links have no provenance. Keep them even if a role disappears or another
  // function supplies the same method. Only authenticated reads suppress incompatible stock.
  const mode = await installedSkillMode(tx, row.companyId, fn.id);
  if (!mode) conflicts.push({ path: ["skills", "mode"], base: fn.optionalPlanning, local: "Assignment history disagrees. Grants retained.", incoming: null });
  const leadRole = incoming.solution.roles.find(role => role.lead)?.key;
  const oldIds = Object.values(sources.skills);
  const { required } = await deps.skills.reconcileRoleSkillsWithin(tx, row.companyId, row.teamId, incoming, mode, roles => {
    const ids = owners(roles);
    if (leadRole && roles.includes(leadRole) && team.leadAgentId) ids.push(team.leadAgentId);
    return ids;
  }, { kind: "upgrade", actor, previous: base, owned: sources.skills });
  if (oldIds.length && mode) {
    const links = await tx.select().from(agentSkills).where(inArray(agentSkills.skillId, oldIds));
    for (const [slug, id] of Object.entries(sources.skills)) {
      const retained = links.filter(link => link.skillId === id && !required.get(id)?.has(link.agentId)).map(link => link.agentId).sort();
      if (retained.length) conflicts.push({
        path: ["skills", slug, "grants"], base: id, local: retained,
        incoming: "Links retained. Fork this skill under a new team-owned name to keep it available independently.",
      });
    }
  }
  for (const [slug, source] of Object.entries(incoming.skills)) {
    const id = sources.skills[slug];
    const prior = base.skills[slug];
    if (!prior || !id) continue;
    const [current] = await tx
      .select()
      .from(skills)
      .where(and(eq(skills.id, id), eq(skills.companyId, row.companyId)))
      .for("update");
    if (!current?.currentVersionId || current.origin !== "catalog") continue;
    if (current.originRef !== prior.sourceId && current.originRef !== slug) {
      if (!equal(fileMap(prior.files), fileMap(source.files))) throw new ConflictError(`Skill ${slug} belongs to a different catalog source`);
      continue;
    }
    const currentFiles = await tx
      .select({ path: skillFiles.path, body: skillFiles.body })
      .from(skillFiles)
      .where(eq(skillFiles.versionId, current.currentVersionId));
    const merged = compare(["skills", slug], fileMap(prior.files), fileMap(currentFiles), fileMap(source.files));
    if (actor && (!equal(merged, fileMap(currentFiles)) || !equal(fileMap(prior.files), fileMap(source.files)))) {
      const files = Object.entries(merged).map(([path, body]) => ({ path, body }));
      await writeSkillVersionWithin(
        tx,
        row.companyId,
        id,
        files,
        checkFiles(files),
        "Package revision",
        actor,
        undefined,
        null,
        new Date(),
        snapshot(source.files),
      );
    }
    if (actor && current.originRef !== source.sourceId) await tx.update(skills).set({ originRef: source.sourceId }).where(eq(skills.id, id));
  }
  for (const step of incoming.solution.steps) {
    const prior = base.solution.steps.find((s) => s.key === step.key);
    const [current] = await tx
      .select()
      .from(pipelineStages)
      .where(and(eq(pipelineStages.pipelineId, fn.pipelineId), eq(pipelineStages.key, step.key)))
      .for("update");
    if (!prior) {
      if (current) throw new ConflictError(`The team already has a stage named ${step.key}`);
      if (actor)
        await tx.insert(pipelineStages).values({
          id: newId(),
          companyId: row.companyId,
          pipelineId: fn.pipelineId,
          key: step.key,
          name: expand(step.name),
          description: expand(step.description),
          position: incoming.solution.steps.indexOf(step),
          ownerAgentId: owners([step.ownerRole])[0] ?? null,
          isTerminal: step.next.length === 0,
          skillId: step.skill ? sources.skills[step.skill] : null,
          review: step.review ?? null,
          catalogOverview: {
            solutionKey: incoming.solution.key,
            stepKey: step.key,
            variables: values,
            body: expand(step.description),
            revision: step.overviewRevision ?? 1,
          },
        });
      continue;
    }
    if (!current?.catalogOverview || current.catalogOverview.stepKey !== step.key) continue;
    const fields = (s: Solution["steps"][number]) => ({
      name: expand(s.name),
      description: expand(s.description),
      isTerminal: s.next.length === 0,
      review: s.review ?? null,
      skillId: s.skill ? (sources.skills[s.skill] ?? null) : null,
    });
    const { name, description, review, skillId, isTerminal } = current;
    const before = { name, description, review, skillId, isTerminal };
    const merged = compare(["stages", step.key], fields(prior), before, fields(step));
    if (actor && !equal(before, merged))
      await tx
        .update(pipelineStages)
        .set({ ...merged, updatedAt: new Date(), catalogOverview: { ...current.catalogOverview, body: expand(step.description) } })
        .where(eq(pipelineStages.id, current.id));
  }
  const stages = await tx.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, fn.pipelineId));
  const byKey = new Map(stages.map((s) => [s.key, s.id]));
  const stageKey = new Map(stages.map((s) => [s.id, s.key]));
  const edges = await tx.select().from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, fn.pipelineId));
  const catalogEdges = (solution: Solution) => new Set(solution.steps.flatMap((s) => s.next.map((key) => s.key + "/" + key)));
  const previous = catalogEdges(base.solution);
  const proposed = catalogEdges(incoming.solution);
  for (const step of base.solution.steps.filter((s) => !incoming.solution.steps.some((n) => n.key === s.key))) {
    const current = stages.find((s) => s.key === step.key);
    if (!current) continue;
    const consumers = await Promise.all([
      tx.select({ id: workProducts.id }).from(workProducts).where(eq(workProducts.stageId, current.id)).limit(1),
      tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.workProductStageId, current.id)).limit(1),
      tx.select({ id: stageChanges.id }).from(stageChanges).where(eq(stageChanges.stageId, current.id)).limit(1),
      tx.select({ id: finalStagePolicies.id }).from(finalStagePolicies).where(eq(finalStagePolicies.stageId, current.id)).limit(1),
    ]);
    const customEdge = edges.some(
      (e) =>
        (e.fromStageId === current.id || e.toStageId === current.id) && !previous.has(stageKey.get(e.fromStageId) + "/" + stageKey.get(e.toStageId)),
    );
    if (
      consumers.some((rows) => rows.length) ||
      customEdge ||
      current.description !== expand(step.description) ||
      current.catalogOverview?.solutionKey !== base.solution.key
    )
      throw new ConflictError(`Stage ${step.key} has team changes or work history and cannot be removed`);
    if (actor) await tx.delete(pipelineStages).where(eq(pipelineStages.id, current.id));
  }
  if (actor) {
    for (const edge of edges) {
      const key = stageKey.get(edge.fromStageId) + "/" + stageKey.get(edge.toStageId);
      if (previous.has(key) && !proposed.has(key))
        await tx
          .delete(pipelineTransitions)
          .where(and(eq(pipelineTransitions.fromStageId, edge.fromStageId), eq(pipelineTransitions.toStageId, edge.toStageId)));
    }
    for (const edge of proposed) {
      if (previous.has(edge)) continue;
      const [from, to] = edge.split("/");
      if (!byKey.get(from!) || !byKey.get(to!)) throw new ConflictError("An endpoint of the new stage transition was removed by the team");
      await tx
        .insert(pipelineTransitions)
        .values({ companyId: row.companyId, pipelineId: fn.pipelineId, fromStageId: byKey.get(from!)!, toStageId: byKey.get(to!)! })
        .onConflictDoNothing();
    }
    for (const r of incoming.solution.routines) {
      if (sources.routines[r.key] || base.solution.routines.some((prior) => prior.key === r.key)) continue;
      const result = await deps.routines.createWithin(
        tx,
        row.companyId,
        RoutineCreate.parse({
          name: expand(r.name),
          description: `Runs for ${fn.name}.`,
          instructions: expand(r.instruction),
          taskTitle: expand(r.name) + ": {date}",
          businessFunctionId: fn.id,
          agentId: owners([r.ownerRole])[0] ?? null,
          enabled: r.enabled,
          skills: r.skills,
          trigger: {
            kind: "schedule",
            enabled: r.enabled,
            schedule: { kind: "cron", expression: r.cron, timeZone: r.timezone ?? values.timezone ?? "UTC" },
          },
        }),
        actor,
        { ownerRole: r.ownerRole },
      );
      sources.routines[r.key] = result.id;
    }
  }
  for (const [key, id] of Object.entries(sources.routines)) {
    const [current] = await tx
      .select()
      .from(routines)
      .where(and(eq(routines.id, id), eq(routines.businessFunctionId, fn.id)))
      .for("update");
    const prior = base.solution.routines.find((r) => r.key === key);
    const next = incoming.solution.routines.find((r) => r.key === key);
    if (!current || (!prior && !next)) continue;
    const before = { name: current.name, instructions: current.instructions, ownerRole: current.ownerRole, enabled: current.enabled };
    const fields = (r: Solution["routines"][number]) => ({ name: expand(r.name), instructions: expand(r.instruction), ownerRole: r.ownerRole, enabled: r.enabled });
    const old = prior ? fields(prior) : { ...before, enabled: false };
    const merged = compare(["routines", key], old, before, next ? fields(next) : { ...before, enabled: false });
    if (prior && next && (prior.cron !== next.cron || prior.timezone !== next.timezone)) {
      const clocks = await tx
        .select()
        .from(routineTriggers)
        .where(and(eq(routineTriggers.routineId, id), eq(routineTriggers.kind, "schedule")))
        .for("update");
      if (clocks.length === 1 && clocks[0]!.schedule) {
        const clock = clocks[0]!;
        const schedule = (r: Solution["routines"][number]) => ({
          kind: "cron",
          expression: r.cron,
          timeZone: r.timezone ?? values.timezone ?? "UTC",
        });
        const update = compare(["routines", key, "schedule"], schedule(prior) as Record<string, unknown>, clock.schedule!, schedule(next));
        if (actor && !equal(clock.schedule, update)) {
          const parsed = RoutineSchedule.parse(update);
          await tx
            .update(routineTriggers)
            .set({ schedule: parsed, nextDueAt: nextDueAt(parsed, new Date()), updatedAt: new Date() })
            .where(eq(routineTriggers.id, clock.id));
        }
      }
    }
    if (actor && !equal(before, merged)) {
      const [updated] = await tx
        .update(routines)
        .set({ ...merged, updatedAt: new Date() })
        .where(eq(routines.id, id))
        .returning();
      await writeRoutineRevision(tx, row.companyId, updated!, "Package revision", actor);
    }
  }
  if (actor) await deps.reconcileConnections(tx, row.companyId, fn.id, base.solution, incoming.solution, actor);
  if (actor) await tx.update(packageInstallations).set({ sources }).where(eq(packageInstallations.id, row.id));
  return conflicts;
}

function bindingRequirements(definition: EffectiveDefinition, targets: Record<string, string>) {
  const requirements = new Map<string, { slot: string; targetId: string; paid: boolean; scopes: string[]; protocol?:"jobs/v1" }>();
  for (const binding of definition.bindings) {
    const targetId = targets[binding.component] ?? "local";
    const key = JSON.stringify([binding.slot, targetId]);
    const previous = requirements.get(key);
    const kind = definition.targetConstraints[binding.component]?.kind;
    const sameComponent = definition.bindings.filter(b => b.component===binding.component);
    const job = (kind === "remote" || kind === "hosted") && (sameComponent.find(b => b.paid) ?? sameComponent[0])?.slot === binding.slot;
    requirements.set(key, {
      ...(job || previous?.protocol ? {protocol:"jobs/v1" as const} : {}),
      slot: binding.slot,
      targetId,
      paid: binding.paid || Boolean(previous?.paid),
      scopes: [...new Set([...(previous?.scopes ?? []), ...binding.scopes])].sort(),
    });
  }
  return requirements;
}
async function bindingStatus(tx: Executor, row: Installation, revisionId: string, definition: EffectiveDefinition, targets: Record<string, string>) {
  const requirements = bindingRequirements(definition, targets);
  const saved = await tx.select().from(packageRevisionAccountBindings).where(eq(packageRevisionAccountBindings.revisionId, revisionId));
  const slots = new Set(definition.solution.startingWork.connections.filter((c) => c.level !== "suggested").map((c) => c.key));
  const completed = await tx
    .select({ slot: tasks.setupSlotKey, connection: tasks.setupConnection })
    .from(tasks)
    .where(and(eq(tasks.businessFunctionId, row.businessFunctionId), eq(tasks.status, "done")));
  for (const task of completed) if (task.slot && task.connection) slots.delete(task.slot);
  const bindings = [];
  for (const requirement of requirements.values()) {
    const current = saved.find((s) => s.slot === requirement.slot && s.targetId === requirement.targetId);
    bindings.push({ ...requirement, connectionId: current?.connectionId ?? null, maxCostCents: current?.maxCostCents ?? null });
    slots.delete(requirement.slot);
  }
  for (const binding of bindings) {
    if (!(await authorizedBinding(tx, { ...binding, revisionId, companyId: row.companyId, teamId: row.teamId, installationId: row.id })))
      slots.add(binding.slot);
  }
  return { bindings, setupGaps: [...slots].map((slot) => "Connect " + slot) };
}

async function pinAdoptedSkills(tx: Tx, sources: Owned, release: PackageRelease) {
  for (const [slug, id] of Object.entries(sources.skills)) {
    const source = release.skills[slug];
    if (source)
      await tx
        .update(skills)
        .set({ originRef: source.sourceId })
        .where(and(eq(skills.id, id), eq(skills.originRef, slug)));
  }
}

export function createPackageUpgradeService(deps: UpgradeDeps) {
  const { db } = deps;
  async function previewWithin(tx: Tx, input: UpgradeInput) {
    const { row, base } = await loadInstallation(tx, input.companyId, input.functionId);
    const [original] = await tx.select().from(packageReleases).where(eq(packageReleases.id, base.releaseId));
    const selection = nextSelection(base, original!.release, input.release, input.selection);
    const targets = Object.fromEntries(
      Object.entries({ ...base.targets, ...input.targets }).filter(([id]) => Object.hasOwn(input.release.components, id)),
    );
    const context = await readPlanContext(tx, { companyId: input.companyId, teamId: row.teamId, releaseId: input.release.manifest.id });
    const plan = planPackage(context, input.release, selection, targets);
    const { setupGaps } = await bindingStatus(tx, row, base.id, plan.definition, plan.resolvedTargets);
    plan.preview.setupGaps = setupGaps;
    const conflicts = await materializeOwned(tx, deps, row, base.definition, plan.definition);
    const preview = {
      ...plan.preview,
      conflicts,
      baseRevisionId: base.id,
      digest: packageDigest([plan.preview.digest, base.id, conflicts, setupGaps]),
    };
    return { row, base, selection, plan, preview };
  }
  async function switchWithin(
    tx: Tx,
    companyId: string,
    functionId: string,
    revisionId: string,
    expectedRevisionId: string,
    actor: RequestActor,
    revert: boolean,
  ) {
    await lockCompany(tx, companyId);
    const { row, base } = await loadInstallation(tx, companyId, functionId);
    if (base.id !== expectedRevisionId) throw new ConflictError("The active package revision changed");
    const [next] = await tx
      .select()
      .from(packageInstallationRevisions)
      .where(and(eq(packageInstallationRevisions.installationId, row.id), eq(packageInstallationRevisions.id, revisionId)));
    if (!next || (revert ? base.baseRevisionId !== next.id : next.baseRevisionId !== base.id))
      throw new ConflictError("Revision does not belong to this update");
    const [release] = await tx.select().from(packageReleases).where(eq(packageReleases.id, next.releaseId));
    const context = await readPlanContext(tx, { companyId, teamId: row.teamId, releaseId: release!.packageId });
    const plan = planPackage(context, release!.release, next.selection, next.targets);
    if (plan.preview.blockingIssues.length) throw new ConflictError(plan.preview.blockingIssues.join(". "));
    const intents = await tx.select().from(packageProvisioningIntents).where(eq(packageProvisioningIntents.revisionId, next.id));
    if (
      plan.intents.some(
        (i) => !intents.some((record) => record.targetId === i.targetId && record.artifactId === i.artifactId && record.lockDigest === i.lockDigest),
      )
    )
      throw new ConflictError("The execution target changed since this candidate was staged");

    if (intents.some((i) => i.state !== "ready")) throw new ConflictError("The candidate target has not passed its probes");
    const conflicts = await materializeOwned(tx, deps, row, base.definition, next.definition, actor);
    await tx.update(packageInstallations).set({ activeRevisionId: next.id }).where(eq(packageInstallations.id, row.id));
    const superseded = tx
      .select({ id: packageInstallationRevisions.id })
      .from(packageInstallationRevisions)
      .where(
        and(
          eq(packageInstallationRevisions.installationId, row.id),
          eq(packageInstallationRevisions.baseRevisionId, base.id),
          ne(packageInstallationRevisions.id, next.id),
          notInArray(packageInstallationRevisions.id, livePackagePins(tx)),
        ),
      );
    await tx.update(packageProvisioningIntents).set({ state: "retired" }).where(inArray(packageProvisioningIntents.revisionId, superseded));
    return { revisionId: next.id, conflicts };
  }
  return {
    async bind(
      companyId: string,
      functionId: string,
      input: {
        revisionId?: string | undefined;
        slot: string;
        targetId: string;
        connectionId: string | null;
        scopes: string[];
        maxCostCents?: number | null | undefined;
      },
    ) {
      return db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const [row] = await tx
          .select()
          .from(packageInstallations)
          .where(and(eq(packageInstallations.businessFunctionId, functionId), eq(packageInstallations.companyId, companyId)));
        const revisionId = input.revisionId ?? row?.activeRevisionId;
        if (!row || !revisionId) throw new NotFoundError("Installation revision not found");
        const [revision] = await tx
          .select()
          .from(packageInstallationRevisions)
          .where(and(eq(packageInstallationRevisions.installationId, row.id), eq(packageInstallationRevisions.id, revisionId)));
        if (!revision || (revision.id !== row.activeRevisionId && revision.baseRevisionId !== row.activeRevisionId))
          throw new ConflictError("Select the current installation or one of its prepared changes");
        const binding = bindingRequirements(revision.definition,revision.targets).get(JSON.stringify([input.slot,input.targetId]));
        const required = binding?.scopes ?? [];
        const where = and(
          eq(packageRevisionAccountBindings.revisionId, revisionId),
          eq(packageRevisionAccountBindings.slot, input.slot),
          eq(packageRevisionAccountBindings.targetId, input.targetId),
        );
        if (!input.connectionId) {
          await tx.delete(packageRevisionAccountBindings).where(where);
          return;
        }
        if (!binding || !equal([...input.scopes].sort(), required.sort()))
          throw new ValidationError("Authorize only the scopes declared for this target and slot");
        const [connection] = await tx
          .select({ id: toolConnections.id, transport:toolConnections.transport,config:toolConnections.config })
          .from(toolConnections)
          .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, input.connectionId)));
        if (!connection) throw new NotFoundError("Connection not found");
        if (binding.protocol && (connection.transport!=="rest_api" || connection.config.packageProtocol!==binding.protocol)) throw new ValidationError("Choose a REST worker connection that supports jobs/v1");
        const values = { connectionId: input.connectionId, scopes: required, maxCostCents: input.maxCostCents ?? null };
        await tx
          .insert(packageRevisionAccountBindings)
          .values({ ...values, revisionId, installationId: row.id, slot: input.slot, targetId: input.targetId })
          .onConflictDoUpdate({
            target: [packageRevisionAccountBindings.revisionId, packageRevisionAccountBindings.slot, packageRevisionAccountBindings.targetId],
            set: values,
          });
        if (
          !(await authorizedBinding(tx, {
            ...input,
            revisionId,
            paid: binding.paid,
            companyId,
            teamId: row.teamId,
            installationId: row.id,
          }))
        )
          throw new ValidationError("The account grant or spending limit does not authorize this package operation");
      });
    },
    async installation(companyId: string, functionId: string) {
      const { row, base } = await loadInstallation(db, companyId, functionId);
      const [release] = await db.select().from(packageReleases).where(eq(packageReleases.id, base.releaseId));
      const [candidate] = await db
        .select()
        .from(packageInstallationRevisions)
        .where(and(eq(packageInstallationRevisions.installationId, row.id), eq(packageInstallationRevisions.baseRevisionId, base.id)))
        .orderBy(desc(packageInstallationRevisions.createdAt), desc(packageInstallationRevisions.id))
        .limit(1);
      const intents = await db
        .select({
          artifactId: packageProvisioningIntents.artifactId,
          targetId: packageProvisioningIntents.targetId,
          state: packageProvisioningIntents.state,
        })
        .from(packageProvisioningIntents)
        .where(inArray(packageProvisioningIntents.revisionId, candidate ? [base.id, candidate.id] : [base.id]));
      const provisioning = new Map<string, (typeof intents)[number]>();
      for (const intent of intents) {
        if (intent.state === "retired") continue;
        const key = JSON.stringify([intent.targetId, intent.artifactId]);
        const previous = provisioning.get(key);
        if (!previous || previous.state === "ready" || intent.state === "failed") provisioning.set(key, intent);
      }
      const available = shippedPackage(release!.packageId);
      const availableReleaseId =
        available && available.manifest.version !== release!.version ? available.manifest.id + "@" + available.manifest.version : null;
      return {
        provisioning: [...provisioning.values()],
        ...(await bindingStatus(db, row, base.id, base.definition, base.targets)),
        candidateBindings: candidate ? (await bindingStatus(db, row, candidate.id, candidate.definition, candidate.targets)).bindings : [],
        ...(availableReleaseId ? { availableReleaseId } : {}),
        releaseId: release!.packageId + "@" + release!.version,
        revisionId: base.id,
        selection: base.selection,
        targets: base.targets,
        teamId: row.teamId,
        ...(base.baseRevisionId ? { previousRevisionId: base.baseRevisionId } : {}),
        ...(candidate ? { candidateRevisionId: candidate.id } : {}),
      };
    },
    async preview(input: UpgradeInput) {
      return db.transaction(async (tx) => (await previewWithin(tx, input)).preview);
    },
    async stage(input: UpgradeInput, digest: string) {
      return db.transaction(async (tx) => {
        await lockCompany(tx, input.companyId);
        const { row, base, selection, plan, preview } = await previewWithin(tx, input);
        if (preview.digest !== digest) throw new ConflictError("The upgrade preview changed");
        const candidates = await tx
          .select({ revision: packageInstallationRevisions, digest: packageReleases.digest })
          .from(packageInstallationRevisions)
          .innerJoin(packageReleases, eq(packageReleases.id, packageInstallationRevisions.releaseId))
          .where(and(eq(packageInstallationRevisions.installationId, row.id), eq(packageInstallationRevisions.baseRevisionId, base.id)));
        const replay = candidates.find(
          (c) => c.digest === input.release.digest && equal(c.revision.selection, selection) && equal(c.revision.targets, plan.resolvedTargets),
        );
        if (replay) {
          await tx
            .update(packageProvisioningIntents)
            .set({ state: "pending" })
            .where(and(eq(packageProvisioningIntents.revisionId, replay.revision.id), eq(packageProvisioningIntents.state, "retired")));
          return replay.revision.id;
        }
        const revisionId = await recordRevision(tx, row.id, input.release, selection, plan, base.id);
        const saved = await tx.select().from(packageRevisionAccountBindings).where(eq(packageRevisionAccountBindings.revisionId, base.id));
        const needs = bindingRequirements(plan.definition, plan.resolvedTargets);
        for (const account of saved) {
          const required = needs.get(JSON.stringify([account.slot, account.targetId]));
          if (required && required.scopes.every((scope) => account.scopes.includes(scope)) && (!required.paid || account.maxCostCents)) {
            await tx.insert(packageRevisionAccountBindings).values({ ...account, revisionId, scopes: required.scopes });
          }
        }
        return revisionId;
      });
    },
    async activate(companyId: string, functionId: string, revisionId: string, expectedRevisionId: string, actor: RequestActor, revert = false) {
      return db.transaction((tx) => switchWithin(tx, companyId, functionId, revisionId, expectedRevisionId, actor, revert));
    },
    async adoption(companyId: string, functionId: string, release: PackageRelease, apply: boolean) {
      return db.transaction(async (tx) => {
        if (apply) await lockCompany(tx, companyId);
        const [fn] = await tx
          .select()
          .from(businessFunctions)
          .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)));
        if (!fn?.teamId || !fn.pipelineId || fn.solutionKey !== release.definition.key)
          throw new ValidationError("Function does not have this catalog provenance");
        const [existing] = await tx.select().from(packageInstallations).where(eq(packageInstallations.businessFunctionId, functionId));
        if (existing?.activeRevisionId) throw new ConflictError("Function already has an active installation");
        if (existing?.sources) {
          const [staged] = await tx
            .select({
              id: packageInstallationRevisions.id,
              digest: packageReleases.digest,
              definition: packageInstallationRevisions.definition,
              targets: packageInstallationRevisions.targets,
            })
            .from(packageInstallationRevisions)
            .innerJoin(packageReleases, eq(packageReleases.id, packageInstallationRevisions.releaseId))
            .where(eq(packageInstallationRevisions.installationId, existing.id));
          if (!staged || staged.digest !== release.digest) throw new ConflictError("Another package adoption is staged");
          const intents = await tx.select().from(packageProvisioningIntents).where(eq(packageProvisioningIntents.revisionId, staged.id));
          const ready = intents.every((i) => i.state === "ready");
          if (apply && ready) {
            await pinAdoptedSkills(tx, existing.sources, release);
            await tx.update(packageInstallations).set({ activeRevisionId: staged.id }).where(eq(packageInstallations.id, existing.id));
          }
          return {
            sources: existing.sources,
            candidateBindings: (await bindingStatus(tx, existing, staged.id, staged.definition, staged.targets)).bindings,
            applied: apply && ready,
            candidateRevisionId: staged.id,
            awaitingProbe: !ready,
          };
        }
        const plan = planPackage(await readPlanContext(tx, { companyId, teamId: fn.teamId, releaseId: release.manifest.id }), release);
        const stages = await tx.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, fn.pipelineId));
        const known = stages.filter((s) => s.catalogOverview?.solutionKey === fn.solutionKey);
        const [team] = await tx.select({ name: teams.name }).from(teams).where(eq(teams.id, fn.teamId));
        if (!team) throw new NotFoundError("Team missing");
        const variables = known[0]?.catalogOverview?.variables ?? { function_name: fn.name, team_name: team.name };
        const docs = await tx
          .select({ id: documents.id, key: documents.key, body: documentRevisions.body, summary: documentRevisions.summary })
          .from(documents)
          .innerJoin(documentRevisions, and(eq(documentRevisions.documentId, documents.id), eq(documentRevisions.revisionNumber, 1)))
          .where(and(eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, fn.pipelineId)));
        const teamSkills = await tx
          .select({ id: skills.id, slug: skills.slug, origin: skills.origin, originRef: skills.originRef, base: skillVersions.catalogBase })
          .from(skills)
          .innerJoin(skillVersions, and(eq(skillVersions.skillId, skills.id), eq(skillVersions.versionNumber, 1)))
          .where(eq(skills.teamId, fn.teamId));
        const documentSources = adoptionSources(
          docs.map((d) => ({
            id: d.id,
            source: d.key,
            base:
              plan.definition.documents[d.key] &&
              d.summary === `Started by ${release.definition.identity.name}` &&
              d.body === fillVariables(plan.definition.documents[d.key]!.body, variables)
                ? d.body
                : null,
          })),
        );
        const skillSources = adoptionSources(
          teamSkills.map((s) => ({
            id: s.id,
            source: s.slug,
            base:
              s.origin === "catalog" &&
              (s.originRef === s.slug || s.originRef === plan.definition.skills[s.slug]?.sourceId) &&
              s.base &&
              plan.definition.skills[s.slug] &&
              snapshot(plan.definition.skills[s.slug]!.files).digest === s.base.digest
                ? s.base.digest
                : null,
          })),
        );
        const ids = (matches: ReturnType<typeof adoptionSources>) =>
          Object.fromEntries(Object.entries(matches).map(([key, match]) => [key, match.id]));
        const firstRoutines = await tx
          .select({ id: routines.id, initial: routineRevisions.definition })
          .from(routines)
          .innerJoin(routineRevisions, and(eq(routineRevisions.routineId, routines.id), eq(routineRevisions.revisionNumber, 1)))
          .where(and(eq(routines.businessFunctionId, functionId), eq(routines.createdByKind, "system")));
        const routineSources = adoptionSources(
          firstRoutines.flatMap((r) =>
            plan.definition.solution.routines
              .filter(
                (source) =>
                  r.initial.name === fillVariables(source.name, variables) && r.initial.instructions === fillVariables(source.instruction, variables),
              )
              .map((source) => ({ id: r.id, source: source.key, base: source.instruction })),
          ),
        );
        const sources: Owned = {
          variables,
          documents: ids(documentSources),
          skills: ids(skillSources),
          routines: ids(routineSources),
          ...(known.length ? await legacyDeclarationSources(tx, companyId, functionId, plan.definition.solution, variables.timezone ?? "UTC") : {}),
        };
        if (apply) {
          const id = newId();
          await tx.insert(packageInstallations).values({ id, companyId, teamId: fn.teamId, businessFunctionId: fn.id, sources });
          const revisionId = await recordRevision(tx, id, release, {}, plan, null);
          if (plan.intents.length)
            return {
              sources,
              candidateBindings: [...bindingRequirements(plan.definition, plan.resolvedTargets).values()].map((b) => ({
                ...b,
                connectionId: null,
                maxCostCents: null,
              })),
              applied: false,
              candidateRevisionId: revisionId,
              awaitingProbe: true,
            };
          await pinAdoptedSkills(tx, sources, release);
          await tx.update(packageInstallations).set({ activeRevisionId: revisionId }).where(eq(packageInstallations.id, id));
        }
        return { sources, candidateBindings: [], applied: apply };
      });
    },
  };
}
