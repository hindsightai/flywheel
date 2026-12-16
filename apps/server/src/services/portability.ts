import { exportWorkDefinitions, importWorkDefinitions } from "./portable-work-definitions";
import { and, count, desc, eq } from "drizzle-orm";
import {
  agentApiKeys,
  chatEndpoints,
  companyExports,
  companyImportJobs,
  companySecrets,
  costEvents,
  newId,
  pluginState,
  runs,
  resultCheckMeasures,
  skillSources,
  taskActivity,
  taskInteractions,
  taskAttachments,
  toolConnections,
  allWorkProductLookbacks as workProductLookbacks,
  type Database,
} from "@hindsight-os/db";
import {
  BUNDLE_SCHEMA,
  CompanyBundle,
  CHARTER_DOCUMENT,
  slugify,
  type ExportRequest,
  type ImportRequest,
  type BundleCounts,
  type BundleInclude,
  type CompanyExport,
  type ExportPreview,
  type FidelityReport,
  type ImportJob,
  type ImportPlan,
  type ImportPreview,
  type ImportResult,
  type Company,
  type User,
} from "@hindsight-os/shared";
import type { z } from "zod";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { AdapterRegistry } from "../adapters/registry";
import type { AgentService } from "./agents";
import type { AttachmentService } from "./attachments";
import type { CompanyService } from "./companies";
import type { DocumentService } from "./documents";
import type { PipelineService } from "./pipelines";
import type { ProjectService } from "./projects";
import type { RoutineService } from "./routines";
import type { SkillService } from "./skills";
import type { TaskService } from "./tasks";

/**
 * A company as a bundle, and a bundle as a company.
 *
 * The export walks every entity the plan's thirteen phases made the company's own definition, by the
 * services that own them, and writes it under slugs and keys rather than ids so it lands anywhere. What it
 * cannot carry — runs, costs, approvals, secrets, keys — it counts, and the fidelity report says
 * so by name. `portability.test.ts` scans the serialised bundle for every class of secret the instance holds.
 *
 * The import is a preview first, always: the plan names each collision and what will be done about it, and
 * the apply records what it did under the same job id. It is not one transaction, on purpose — the services
 * open their own, and an import of a thousand tasks held in one would hold every other writer — so a job
 * that fails half way says so, with what landed, rather than pretending nothing happened.
 */
export interface PortabilityDeps {
  db: Database;
  log: Logger;
  registry: Pick<AdapterRegistry, "get">;
  companies: Pick<CompanyService, "get" | "create">;
  agents: Pick<AgentService, "list" | "hire" | "patch" | "pause">;
  skills: Pick<SkillService, "list" | "get" | "create" | "write" | "putAgents" | "patch" | "builtInSlugs">;
  projects: Pick<ProjectService, "list" | "create">;
  tasks: Pick<TaskService, "list" | "create" | "patch" | "thread" | "addComment">;
  routines: Pick<RoutineService, "list" | "create" | "addTrigger">;
  pipelines: Pick<PipelineService, "listPipelines" | "createPipeline" | "putTransitions" | "patchStage">;
  documents: Pick<DocumentService, "list" | "get" | "create">;
  attachments: Pick<AttachmentService, "listLabels" | "createLabel" | "taskLabels" | "setTaskLabels">;
  secrets: { keys(companyId: string): Promise<string[]>; bindings(companyId: string): Promise<{ key: string; targetType: string; targetId: string }[]> };
}

type Bundle = z.infer<typeof CompanyBundle>;
type Include = BundleInclude;
const ALL: Include = { company: true, labels: true, agents: true, skills: true, projects: true, tasks: true, routines: true, pipelines: true, documents: true };
/** Everything on, then whatever the request turned off. */
function includeOf(partial: { [K in keyof Include]?: boolean | undefined }): Include {
  const include = { ...ALL };
  for (const key of Object.keys(ALL) as (keyof Include)[]) if (partial[key] !== undefined) include[key] = partial[key]!;
  return include;
}

/** A harness config key that looks like a credential never travels; it becomes an env input by name. */
const CREDENTIAL_KEY = /(token|secret|password|passwd|api[-_]?key|credential|private[-_]?key|cookie)/i;

const FIDELITY_SENTENCES: Record<FidelityReport["counts"] extends Record<infer K, number> ? K : never, { singular: string; plural: string; severity: "info" | "warning"; tail: string }> = {
  runs: { singular: "run", plural: "runs", severity: "warning", tail: "stay here: history is not a definition." },
  costEvents: { singular: "cost event", plural: "cost events", severity: "warning", tail: "stay here; the new organization starts at zero." },
  activity: { singular: "activity line", plural: "activity lines", severity: "info", tail: "stay here." },
  approvals: { singular: "request to approve", plural: "requests to approve", severity: "warning", tail: "stay here; an open one is not answered on the other side." },
  secrets: { singular: "secret", plural: "secrets", severity: "warning", tail: "are named in the bundle and never valued; set each again after import." },
  agentApiKeys: { singular: "agent API key", plural: "agent API keys", severity: "info", tail: "are never exported; every imported agent is issued a new one." },
  toolConnections: { singular: "tool connection", plural: "tool connections", severity: "warning", tail: "stay here: each carries a credential by key." },
  chatEndpoints: { singular: "chat channel", plural: "chat channels", severity: "warning", tail: "stay here: each is signed into a workspace." },
  attachments: { singular: "attachment", plural: "attachments", severity: "warning", tail: "stay here; the bundle carries text, not files." },
  pluginState: { singular: "plugin state row", plural: "plugin state rows", severity: "info", tail: "stay here." },
  skillSources: { singular: "skill source", plural: "skill sources", severity: "warning", tail: "stay here: each names a credential and a working tree." },
};

/** `name`, `name-2`, `name-3`, … until one is free. */
function numbered(base: string, taken: Set<string>, max = 60): string {
  if (!taken.has(base)) return base;
  for (let n = 2; n < 10_000; n++) {
    const candidate = `${base.slice(0, max - String(n).length - 1)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new ConflictError(`No free name near ${base}`);
}

/** A project key is two to six letters, so a collision gets a letter: `OPS`, `OPSB`, `OPSC`, … */
function lettered(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  const stem = base.slice(0, 5);
  for (const letter of "BCDEFGHIJKLMNOPQRSTUVWXYZ") {
    const candidate = `${stem}${letter}`.toLowerCase();
    if (!taken.has(candidate)) return candidate;
  }
  for (const first of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") for (const second of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    const candidate = `${base.slice(0, 4)}${first}${second}`.toLowerCase();
    if (!taken.has(candidate)) return candidate;
  }
  throw new ConflictError(`No free key near ${base}`);
}

export function createPortabilityService(deps: PortabilityDeps) {
  const { db, log } = deps;
  const n = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;

  // ---- fidelity ----

  async function fidelity(companyId: string): Promise<FidelityReport> {
    const counts: FidelityReport["counts"] = {
      runs: await n(db.select({ n: count() }).from(runs).where(eq(runs.companyId, companyId))),
      costEvents: await n(db.select({ n: count() }).from(costEvents).where(eq(costEvents.companyId, companyId))),
      activity: await n(db.select({ n: count() }).from(taskActivity).where(eq(taskActivity.companyId, companyId))),
      // Task 3.18: a request to approve is an `approve` request on a task.
      approvals: await n(db.select({ n: count() }).from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve")))),
      secrets: await n(db.select({ n: count() }).from(companySecrets).where(eq(companySecrets.companyId, companyId))),
      agentApiKeys: await n(db.select({ n: count() }).from(agentApiKeys).where(eq(agentApiKeys.companyId, companyId))),
      toolConnections: await n(db.select({ n: count() }).from(toolConnections).where(eq(toolConnections.companyId, companyId))),
      chatEndpoints: await n(db.select({ n: count() }).from(chatEndpoints).where(eq(chatEndpoints.companyId, companyId))),
      attachments: await n(db.select({ n: count() }).from(taskAttachments).where(eq(taskAttachments.companyId, companyId))),
      pluginState: await n(db.select({ n: count() }).from(pluginState).where(eq(pluginState.companyId, companyId))),
      skillSources: await n(db.select({ n: count() }).from(skillSources).where(eq(skillSources.companyId, companyId))),
    };
    const warnings: FidelityReport["warnings"] = [];
    for (const [key, sentence] of Object.entries(FIDELITY_SENTENCES) as [keyof typeof FIDELITY_SENTENCES, (typeof FIDELITY_SENTENCES)[keyof typeof FIDELITY_SENTENCES]][]) {
      const value = counts[key];
      if (value <= 0) continue;
      warnings.push({ code: `${key}_not_exported`, severity: sentence.severity, message: `${value} ${value === 1 ? sentence.singular : sentence.plural} ${sentence.tail}` });
    }
    const checks = await n(db.select({ n: count() }).from(resultCheckMeasures).where(eq(resultCheckMeasures.companyId, companyId)));
    if (checks > 0) warnings.push({
      code: "result_checks_not_exported", severity: "info",
      message: `${checks} expected result-check ${checks === 1 ? "reading stays" : "readings stay"} in this instance.`,
    });
    return { schema: "hindsight-export-fidelity/1", companyId, counts, warnings, generatedAt: new Date().toISOString() };
  }

  // ---- export ----

  async function build(companyId: string, request: ExportRequest, user: User): Promise<{ bundle: Bundle; counts: BundleCounts; warnings: string[] }> {
    const company = await deps.companies.get(companyId);
    const include = includeOf(request.include);
    const warnings: string[] = [];
    const allAgents = include.agents ? await deps.agents.list(companyId) : [];
    const chosen = request.agents === "all" ? allAgents : allAgents.filter((a) => (request.agents as string[]).includes(a.slug));
    if (request.agents !== "all") for (const slug of request.agents) if (!allAgents.some((a) => a.slug === slug)) warnings.push(`No agent is called ${slug}; it was not exported.`);
    const agentById = new Map(allAgents.map((a) => [a.id, a]));
    const chosenIds = new Set(chosen.map((a) => a.id));
    const slugOf = (agentId: string | null) => (agentId && chosenIds.has(agentId) ? (agentById.get(agentId)?.slug ?? null) : null);
    const envInputs = new Map<string, { key: string; kind: "secret"; requirement: "required" | "optional"; usedBy: string[] }>();
    const needs = (key: string, usedBy: string, requirement: "required" | "optional" = "optional") => {
      const existing = envInputs.get(key);
      if (existing) {
        if (!existing.usedBy.includes(usedBy)) existing.usedBy.push(usedBy);
        if (requirement === "required") existing.requirement = "required";
      } else envInputs.set(key, { key, kind: "secret", requirement, usedBy: [usedBy] });
    };

    const agents: Bundle["agents"] = [];
    const skillSlugsByAgent = new Map<string, string[]>();
    /** The slug of each skill in the bundle, by its id here. A stage gives its skill by this slug. */
    const skillSlugById = new Map<string, string>();
    const skills: Bundle["skills"] = [];
    if (include.skills) {
      const builtInSlugs = new Set(deps.skills.builtInSlugs());
      for (const skill of await deps.skills.list(companyId, null)) {
        // Every organization has the built-in skills. Only the organization's own copy that somebody changed travels.
        // A team's copy stays out: the import would write it as a version of the organization's row.
        if (builtInSlugs.has(skill.slug) && !(skill.builtIn && skill.edited)) continue;
        const detail = await deps.skills.get(companyId, skill.id, null);
        skills.push({ slug: skill.slug, enabled: skill.enabled, files: detail.files.map((f) => ({ path: f.path, body: f.body })) });
        skillSlugById.set(skill.id, skill.slug);
        for (const agentId of detail.agentIds) skillSlugsByAgent.set(agentId, [...(skillSlugsByAgent.get(agentId) ?? []), skill.slug]);
      }
    }
    for (const agent of chosen) {
      const harness = agent.harness ? { kind: agent.harness.kind, config: {} as Record<string, unknown> } : null;
      if (agent.harness && harness) {
        for (const [key, value] of Object.entries(agent.harness.config)) {
          if (CREDENTIAL_KEY.test(key)) needs(`${agent.slug}.harness.${key}`, `agent ${agent.slug}`, "required");
          else harness.config[key] = value;
        }
      }
      agents.push({
        slug: agent.slug,
        name: agent.name,
        role: agent.role,
        title: agent.title,
        charter: agent.charter,
        status: agent.status === "paused" ? "paused" : "active",
        reportsToSlug: slugOf(agent.reportsToAgentId),
        harness,
        heartbeat: agent.heartbeat as unknown as Record<string, unknown>,
        skillSlugs: skillSlugsByAgent.get(agent.id) ?? [],
      });
    }
    for (const key of await deps.secrets.keys(companyId)) needs(key, "the organization's vault");
    for (const binding of await deps.secrets.bindings(companyId)) needs(binding.key, `${binding.targetType} ${binding.targetId}`);

    const projectsList = include.projects ? await deps.projects.list(companyId) : [];
    const projectKey = new Map(projectsList.map((p) => [p.id, p.key]));
    const projects: Bundle["projects"] = projectsList.map((p) => ({ key: p.key, name: p.name, summary: p.summary, status: p.status, leadSlug: p.lead?.kind === "agent" ? slugOf(p.lead.id) : null, startDate: p.startDate, targetDate: p.targetDate, scheduleKind: p.scheduleKind }));

    const tasks: Bundle["tasks"] = [];
    let comments = 0;
    if (include.tasks) {
      const page = await deps.tasks.list(companyId, { limit: 200 } as never);
      let items = page.items;
      let cursor = page.nextCursor;
      while (cursor) {
        const next = await deps.tasks.list(companyId, { limit: 200, cursor } as never);
        items = items.concat(next.items);
        cursor = next.nextCursor;
      }
      // The portable bundle carries task definitions. A lookback task requires its local receipt and product.
      const reviews = await db.select({ taskId: workProductLookbacks.leadTaskId }).from(workProductLookbacks)
        .where(eq(workProductLookbacks.companyId, companyId));
      const reviewTasks = new Set(reviews.flatMap(review => review.taskId ? [review.taskId] : []));
      items = items.filter(task => !reviewTasks.has(task.id));
      if (reviewTasks.size) warnings.push("Work-product lookback tasks and reports stay with their original work products.");
      const identifierOf = new Map(items.map((t) => [t.id, t.identifier]));
      for (const task of [...items].reverse()) {
        const thread = await deps.tasks.thread(companyId, task.id);
        const taskComments = thread.items.flatMap((item) => (item.type === "comment" ? [{ authorSlug: item.comment.author?.kind === "agent" ? slugOf(item.comment.author.id) : null, body: item.comment.body, createdAt: item.comment.createdAt }] : []));
        comments += taskComments.length;
        tasks.push({
          identifier: task.identifier,
          title: task.title,
          description: task.description,
          status: task.status,
          priority: task.priority,
          assigneeSlug: task.assignee?.kind === "agent" ? slugOf(task.assignee.id) : null,
          projectKey: task.projectId ? (projectKey.get(task.projectId) ?? null) : null,
          parentIdentifier: task.parentTaskId ? (identifierOf.get(task.parentTaskId) ?? null) : null,
          dueDate: task.dueDate,
          labels: include.labels ? (await deps.attachments.taskLabels(companyId, task.id)).map((l) => l.name) : [],
          comments: taskComments,
          createdAt: task.createdAt,
        });
      }
    }

    const routines: Bundle["routines"] = include.routines
      ? (await deps.routines.list(companyId)).map((r) => ({
          name: r.name,
          description: r.description,
          instructions: r.instructions,
          taskTitle: r.taskTitle,
          agentSlug: slugOf(r.agentId),
          projectKey: r.projectId ? (projectKey.get(r.projectId) ?? null) : null,
          priority: r.priority,
          enabled: r.enabled,
          skipWhenOpen: r.skipWhenOpen,
          onOverlap: r.onOverlap,
          onMissed: r.onMissed,
          skipWhenQuiet: r.skipWhenQuiet,
          skills: r.skills.map((skill) => skill.slug),
          triggers: r.triggers.map((t) => ({ kind: t.kind, schedule: (t.schedule as Record<string, unknown> | null) ?? null, enabled: t.enabled })),
        }))
      : [];

    const pipelinesList = include.pipelines ? await deps.pipelines.listPipelines(companyId) : [];
    const pipelines: Bundle["pipelines"] = pipelinesList.map((p) => {
      const stageKey = new Map(p.stages.map((s) => [s.id, s.key]));
      return {
        key: p.key,
        name: p.name,
        description: p.description,
        enabled: p.enabled,
        intakeForm: p.intakeForm as unknown as Record<string, unknown>[],
        stages: p.stages.map((s) => ({ key: s.key, name: s.name, description: s.description, position: s.position, ownerAgentSlug: slugOf(s.ownerAgentId), ...(s.review ? { review: s.review } : {}), skillSlug: s.skillId ? (skillSlugById.get(s.skillId) ?? null) : null, isTerminal: s.isTerminal, slaMinutes: s.slaMinutes })),
        transitions: p.transitions.flatMap((t) => (stageKey.has(t.fromStageId) && stageKey.has(t.toStageId) ? [{ fromKey: stageKey.get(t.fromStageId)!, toKey: stageKey.get(t.toStageId)! }] : [])),
      };
    });

    const documents: Bundle["documents"] = [];
    if (include.documents) {
      const owners: { ownerKind: Bundle["documents"][number]["ownerKind"]; ownerId: string; ref: string | null }[] = [{ ownerKind: "company", ownerId: companyId, ref: null }];
      for (const a of chosen) owners.push({ ownerKind: "agent", ownerId: a.id, ref: a.slug });
      if (include.routines) for (const r of await deps.routines.list(companyId)) owners.push({ ownerKind: "routine", ownerId: r.id, ref: r.name });
      for (const p of pipelinesList) owners.push({ ownerKind: "pipeline", ownerId: p.id, ref: p.key });
      for (const owner of owners) {
        for (const doc of await deps.documents.list(companyId, owner.ownerKind, owner.ownerId)) {
          // The agent row carries the charter. The hire on import writes it as the agent's document.
          if (owner.ownerKind === "agent" && doc.key === CHARTER_DOCUMENT.key) continue;
          const detail = await deps.documents.get(companyId, doc.id);
          documents.push({ ownerKind: owner.ownerKind, ownerRef: owner.ref, key: doc.key, title: doc.title, body: detail.currentRevision.body, purpose: doc.purpose, maxChars: doc.maxChars });
        }
      }
    }

    const bundle: Bundle = {
      schema: BUNDLE_SCHEMA,
      generatedAt: new Date().toISOString(),
      source: { companyId, companyName: company.name, companySlug: company.slug },
      includes: include,
      company: include.company ? { name: company.name, slug: company.slug, description: company.description, taskKey: company.taskKey, settings: company.settings as unknown as Record<string, unknown> } : null,
      labels: include.labels ? (await deps.attachments.listLabels(companyId)).map((l) => ({ name: l.name, color: l.color })) : [],
      agents,
      skills,
      projects,
      tasks,
      routines,
      pipelines,
      ...(include.pipelines ? {workFunctions:await exportWorkDefinitions(db,companyId)} : {}),
      documents,
      envInputs: [...envInputs.values()],
    };
    const counts: BundleCounts = { labels: bundle.labels.length, agents: agents.length, skills: skills.length, projects: projects.length, tasks: tasks.length, comments, routines: routines.length, pipelines: pipelines.length, documents: documents.length };
    log.info("company bundle built", { companyId, by: user.id, counts });
    return { bundle, counts, warnings };
  }

  const exportView = (row: typeof companyExports.$inferSelect): CompanyExport => ({
    id: row.id,
    companyId: row.companyId,
    counts: row.counts as BundleCounts,
    warnings: row.warnings,
    fidelity: row.fidelity as unknown as FidelityReport,
    bundleBytes: row.bundleBytes,
    contentUrl: `/api/v1/companies/${row.companyId}/exports/${row.id}/content`,
    createdBy: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
  });

  const jobView = (row: typeof companyImportJobs.$inferSelect): ImportJob => ({
    id: row.id,
    companyId: row.companyId,
    targetCompanyId: row.targetCompanyId,
    status: row.status,
    source: String(row.request.source ?? "inline"),
    bundleBytes: Number(row.request.bundleBytes ?? 0),
    preview: (row.preview as unknown as ImportPreview | null) ?? null,
    result: (row.result as unknown as ImportResult | null) ?? null,
    error: row.error,
    createdBy: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  });

  async function requireExport(companyId: string, exportId: string) {
    const [row] = await db.select().from(companyExports).where(and(eq(companyExports.companyId, companyId), eq(companyExports.id, exportId))).limit(1);
    if (!row) throw new NotFoundError("Export not found", { exportId });
    return row;
  }

  // ---- import ----

  async function resolveBundle(companyId: string, source: ImportRequest["source"]): Promise<{ bundle: Bundle; sourceName: string }> {
    if (source.type === "inline") return { bundle: source.bundle, sourceName: `inline ${source.bundle.source.companySlug}` };
    const row = await requireExport(companyId, source.exportId);
    const parsed = CompanyBundle.safeParse(row.bundle);
    if (!parsed.success) throw new ValidationError("That export is not a bundle this version can read");
    return { bundle: parsed.data, sourceName: `export ${row.id}` };
  }

  interface Plan {
    preview: ImportPreview;
    bundle: Bundle;
    include: Include;
    agentSlugs: Set<string>;
    targetCompany: Company | null;
    targetName: string;
    targetSlug: string;
  }

  async function plan(companyId: string, request: ImportRequest, jobId: string): Promise<Plan> {
    const { bundle } = await resolveBundle(companyId, request.source);
    const include = includeOf(request.include);
    const warnings: string[] = [];
    const strategy = request.collisionStrategy;
    const existing = request.target.mode === "existing_company" ? await deps.companies.get(companyId) : null;
    const taken = {
      labels: new Set(existing && include.labels ? (await deps.attachments.listLabels(companyId)).map((l) => l.name.toLowerCase()) : []),
      agents: new Set(existing && include.agents ? (await deps.agents.list(companyId)).map((a) => a.slug) : []),
      skills: new Set(existing && include.skills ? (await deps.skills.list(companyId, null)).map((s) => s.slug) : []),
      projects: new Set(existing && include.projects ? (await deps.projects.list(companyId)).map((p) => p.key.toLowerCase()) : []),
      routines: new Set(existing && include.routines ? (await deps.routines.list(companyId)).map((r) => r.name.toLowerCase()) : []),
      pipelines: new Set(existing && include.pipelines ? (await deps.pipelines.listPipelines(companyId)).map((p) => p.key) : []),
    };
    const planFor = (ref: string, set: Set<string>, max = 60, how: "numbered" | "lettered" = "numbered"): ImportPlan => {
      const key = ref.toLowerCase();
      if (!set.has(key)) {
        set.add(key);
        return { ref, action: "create", plannedRef: ref, reason: null };
      }
      if (strategy === "skip") return { ref, action: "skip", plannedRef: ref, reason: `${ref} is already here` };
      const renamed = how === "lettered" ? lettered(key, set) : numbered(key, set, max);
      set.add(renamed);
      return { ref, action: "create", plannedRef: how === "lettered" ? renamed.toUpperCase() : renamed, reason: `${ref} is already here; renamed` };
    };
    const selected = new Set(request.agents === "all" ? bundle.agents.map((a) => a.slug) : request.agents);
    const agentPlans: ImportPlan[] = bundle.agents.map((a) => {
      if (!selected.has(a.slug)) return { ref: a.slug, action: "skip", plannedRef: a.slug, reason: "not selected" };
      const p = planFor(a.slug, taken.agents);
      if (p.action === "create" && request.nameOverrides[a.slug]) p.reason = `${p.reason ? `${p.reason}; ` : ""}named ${request.nameOverrides[a.slug]}`;
      return p;
    });
    const createdAgents = new Set(agentPlans.filter((p) => p.action === "create").map((p) => p.ref));
    for (const a of bundle.agents) if (a.reportsToSlug && !createdAgents.has(a.reportsToSlug) && createdAgents.has(a.slug)) warnings.push(`${a.slug} reported to ${a.reportsToSlug}, who is not coming; it will report to nobody.`);
    const projectPlans = include.projects ? bundle.projects.map((p) => planFor(p.key, taken.projects, 6, "lettered")) : [];
    // A built-in slug is never a second skill, and every organization has its row. With `rename` the bundle's files
    // become a new version of that row. With `skip` the row stays as it is.
    const builtInSlugs = new Set(deps.skills.builtInSlugs());
    const builtInPlan = (slug: string): ImportPlan => (strategy === "skip" ? { ref: slug, action: "skip", plannedRef: slug, reason: `${slug} is built in and already here` } : { ref: slug, action: "create", plannedRef: slug, reason: `${slug} is built in; written as a new version` });
    const skillPlans = include.skills ? bundle.skills.map((s) => (builtInSlugs.has(s.slug) ? builtInPlan(s.slug) : planFor(s.slug, taken.skills))) : [];
    const routinePlans = include.routines ? bundle.routines.map((r) => planFor(r.name, taken.routines, 120)) : [];
    const pipelinePlans = include.pipelines ? bundle.pipelines.map((p) => planFor(p.key, taken.pipelines)) : [];
    const labelPlans = include.labels ? bundle.labels.map((l) => (taken.labels.has(l.name.toLowerCase()) ? { ref: l.name, action: "skip" as const, plannedRef: l.name, reason: "already here; reused" } : (taken.labels.add(l.name.toLowerCase()), { ref: l.name, action: "create" as const, plannedRef: l.name, reason: null }))) : [];
    const tasksCreate = include.tasks ? bundle.tasks.length : 0;
    for (const t of bundle.tasks) if (include.tasks && t.assigneeSlug && !createdAgents.has(t.assigneeSlug)) warnings.push(`${t.identifier} was assigned to ${t.assigneeSlug}, who is not coming; it arrives unassigned.`);
    const presentKeys = new Set(existing ? await deps.secrets.keys(companyId) : []);
    const envInputs = bundle.envInputs.map((e) => ({ key: e.key, status: presentKeys.has(e.key) ? ("present" as const) : ("missing" as const), usedBy: e.usedBy }));
    for (const a of bundle.agents) if (a.harness && !deps.registry.get(a.harness.kind)) warnings.push(`${a.slug} ran on ${a.harness.kind}, which this instance does not have; it gets the default harness.`);
    const targetName = request.target.mode === "new_company" ? (request.target.name ?? bundle.company?.name ?? bundle.source.companyName) : existing!.name;
    const targetSlug = request.target.mode === "new_company" ? (request.target.slug ?? slugify(targetName)) : existing!.slug;
    if (request.target.mode === "new_company") {
      try {
        if (await deps.companies.get(targetSlug).catch(() => null)) warnings.push(`An organization called ${targetSlug} may already exist.`);
      } catch {
        // `get` is by id; a slug collision surfaces at apply as a 409, and the warning above is best effort.
      }
    }
    const preview: ImportPreview = {
      jobId,
      company: { action: request.target.mode === "new_company" ? "create" : "reuse", name: targetName, slug: targetSlug },
      labels: labelPlans,
      agents: agentPlans,
      skills: skillPlans,
      projects: projectPlans,
      tasks: { create: tasksCreate, skip: include.tasks ? 0 : bundle.tasks.length },
      routines: routinePlans,
      pipelines: pipelinePlans,
      documents: { create: include.documents ? bundle.documents.length : 0, skip: include.documents ? 0 : bundle.documents.length },
      envInputs,
      warnings,
    };
    return { preview, bundle, include, agentSlugs: createdAgents, targetCompany: existing, targetName, targetSlug };
  }

  const requestForRecord = (request: ImportRequest, bundleBytes: number) => ({ ...request, source: request.source.type === "inline" ? "inline" : `export ${request.source.exportId}`, bundleBytes });

  const service = {
    fidelity,

    async previewExport(companyId: string, request: ExportRequest, user: User): Promise<ExportPreview> {
      const built = await build(companyId, request, user);
      return { counts: built.counts, warnings: built.warnings, fidelity: await fidelity(companyId), bundleBytes: Buffer.byteLength(JSON.stringify(built.bundle)) };
    },

    async export(companyId: string, request: ExportRequest, user: User): Promise<CompanyExport> {
      const built = await build(companyId, request, user);
      const report = await fidelity(companyId);
      const [row] = await db
        .insert(companyExports)
        .values({ id: newId(), companyId, createdByUserId: user.id, bundle: built.bundle as unknown as Record<string, unknown>, counts: built.counts, warnings: built.warnings, fidelity: report as unknown as Record<string, unknown>, bundleBytes: Buffer.byteLength(JSON.stringify(built.bundle)) })
        .returning();
      return exportView(row!);
    },

    async listExports(companyId: string): Promise<CompanyExport[]> {
      return (await db.select().from(companyExports).where(eq(companyExports.companyId, companyId)).orderBy(desc(companyExports.createdAt)).limit(100)).map(exportView);
    },

    async getExport(companyId: string, exportId: string): Promise<CompanyExport> {
      return exportView(await requireExport(companyId, exportId));
    },

    /** The bundle itself, as the file a person downloads. */
    async content(companyId: string, exportId: string): Promise<{ bundle: Bundle; filename: string }> {
      const row = await requireExport(companyId, exportId);
      const bundle = row.bundle as unknown as Bundle;
      return { bundle, filename: `${bundle.source?.companySlug ?? "company"}-${row.createdAt.toISOString().slice(0, 10)}.hindsight.json` };
    },

    async previewImport(companyId: string, request: ImportRequest, user: User): Promise<ImportPreview> {
      const jobId = newId();
      const planned = await plan(companyId, request, jobId);
      await db.insert(companyImportJobs).values({ id: jobId, companyId, targetCompanyId: planned.targetCompany?.id ?? null, status: "previewed", request: requestForRecord(request, Buffer.byteLength(JSON.stringify(planned.bundle))), preview: planned.preview as unknown as Record<string, unknown>, createdByUserId: user.id });
      return planned.preview;
    },

    /**
     * Apply. The order is the dependency order: labels, agents (then who reports to whom), skills, projects,
     * tasks (then parents, comments, labels), routines, pipelines, documents.
     */
    async applyImport(companyId: string, request: ImportRequest, user: User): Promise<ImportResult> {
      const jobId = newId();
      const planned = await plan(companyId, request, jobId);
      const { bundle, include, preview } = planned;
      await db.insert(companyImportJobs).values({ id: jobId, companyId, targetCompanyId: planned.targetCompany?.id ?? null, status: "previewed", request: requestForRecord(request, Buffer.byteLength(JSON.stringify(bundle))), preview: preview as unknown as Record<string, unknown>, createdByUserId: user.id });
      const warnings = [...preview.warnings];
      const actor = { kind: "user" as const, id: user.id };
      const result: ImportResult = { jobId, company: { id: "", name: "", slug: "", action: "reused" }, labels: [], agents: [], skills: [], projects: [], tasks: [], routines: [], pipelines: [], documents: { created: 0, skipped: 0 }, warnings };
      try {
        let target: Company;
        if (request.target.mode === "new_company") {
          target = await deps.companies.create({ name: planned.targetName, slug: planned.targetSlug, description: bundle.company?.description ?? "", settings: (bundle.company?.settings as never) ?? { disposition: { skepticism: 50, literalism: 50, empathy: 50 } } }, user);
          result.company = { id: target.id, name: target.name, slug: target.slug, action: "created" };
        } else {
          target = planned.targetCompany!;
          result.company = { id: target.id, name: target.name, slug: target.slug, action: "reused" };
        }
        const tid = target.id;
        await db.update(companyImportJobs).set({ targetCompanyId: tid }).where(eq(companyImportJobs.id, jobId));
        const planOf = (plans: ImportPlan[], ref: string) => plans.find((p) => p.ref === ref);

        // Labels.
        const labelIdByName = new Map<string, string>();
        if (include.labels) {
          for (const l of await deps.attachments.listLabels(tid)) labelIdByName.set(l.name.toLowerCase(), l.id);
          for (const label of bundle.labels) {
            const p = planOf(preview.labels, label.name)!;
            if (p.action === "skip") {
              result.labels.push({ ref: label.name, id: labelIdByName.get(label.name.toLowerCase()) ?? null, action: "skipped", plannedRef: label.name, reason: p.reason });
              continue;
            }
            const made = await deps.attachments.createLabel(tid, { name: label.name, color: label.color as never });
            labelIdByName.set(label.name.toLowerCase(), made.id);
            result.labels.push({ ref: label.name, id: made.id, action: "created", plannedRef: label.name, reason: null });
          }
        }

        // Agents, then the org chart.
        const agentIdBySlug = new Map<string, string>();
        if (include.agents) {
          for (const agent of bundle.agents) {
            const p = planOf(preview.agents, agent.slug)!;
            if (p.action === "skip") {
              result.agents.push({ ref: agent.slug, id: null, action: "skipped", plannedRef: agent.slug, reason: p.reason });
              continue;
            }
            const harness = agent.harness && deps.registry.get(agent.harness.kind) ? { kind: agent.harness.kind, config: agent.harness.config } : undefined;
            const hired = await deps.agents.hire(tid, { role: agent.role as never, name: request.nameOverrides[agent.slug] ?? agent.name, slug: p.plannedRef, title: agent.title, charter: agent.charter, status: "active", reportsToAgentId: null, ...(harness ? { harness } : {}) } as never, actor);
            agentIdBySlug.set(agent.slug, hired.id);
            if (agent.status === "paused" || request.pauseAutomations) await deps.agents.pause(tid, hired.id, "manual");
            result.agents.push({ ref: agent.slug, id: hired.id, action: "created", plannedRef: p.plannedRef, reason: p.reason });
          }
          for (const agent of bundle.agents) {
            const id = agentIdBySlug.get(agent.slug);
            const boss = agent.reportsToSlug ? agentIdBySlug.get(agent.reportsToSlug) : undefined;
            if (id && boss) await deps.agents.patch(tid, id, { reportsToAgentId: boss });
            else if (id && !boss) await deps.agents.patch(tid, id, { reportsToAgentId: null });
          }
        }
        const agentRef = (slug: string | null) => (slug ? (agentIdBySlug.get(slug) ?? null) : null);
        const actorRef = (slug: string | null) => (agentRef(slug) ? { kind: "agent" as const, id: agentRef(slug)! } : null);

        // Skills, given to the agents that had them.
        const skillIdBySlug = new Map<string, string>();
        /** The slug each bundle skill got here. A skill created under a new name keeps its routines. */
        const skillSlugByRef = new Map<string, string>();
        if (include.skills) {
          const builtInRows = new Map((await deps.skills.list(tid, null)).filter((row) => row.builtIn).map((row) => [row.slug, row.id]));
          for (const skill of bundle.skills) {
            const p = planOf(preview.skills, skill.slug)!;
            if (p.action === "skip") {
              result.skills.push({ ref: skill.slug, id: null, action: "skipped", plannedRef: skill.slug, reason: p.reason });
              continue;
            }
            const own = builtInRows.get(skill.slug);
            if (own) {
              await deps.skills.write(tid, own, { files: skill.files, summary: "Imported" }, actor);
              skillIdBySlug.set(skill.slug, own);
              skillSlugByRef.set(skill.slug, skill.slug);
              const readers = bundle.agents.filter((a) => a.skillSlugs.includes(skill.slug)).flatMap((a) => (agentRef(a.slug) ? [agentRef(a.slug)!] : []));
              if (readers.length > 0) await deps.skills.putAgents(tid, own, readers, user.id);
              result.skills.push({ ref: skill.slug, id: own, action: "created", plannedRef: skill.slug, reason: p.reason });
              continue;
            }
            const files = p.plannedRef === skill.slug ? skill.files : skill.files.map((f) => (f.path === "SKILL.md" ? { ...f, body: f.body.replace(/^name:\s*.*$/m, `name: ${p.plannedRef}`) } : f));
            const made = await deps.skills.create(tid, { files }, actor);
            skillIdBySlug.set(skill.slug, made.id);
            skillSlugByRef.set(skill.slug, made.slug);
            if (!skill.enabled) await deps.skills.patch(tid, made.id, { enabled: false }, user.id);
            const holders = bundle.agents.filter((a) => a.skillSlugs.includes(skill.slug)).flatMap((a) => (agentRef(a.slug) ? [agentRef(a.slug)!] : []));
            if (holders.length > 0) await deps.skills.putAgents(tid, made.id, holders, user.id);
            result.skills.push({ ref: skill.slug, id: made.id, action: "created", plannedRef: made.slug, reason: p.reason });
          }
        }

        // Projects.
        const projectIdByKey = new Map<string, string>();
        if (include.projects) {
          for (const project of bundle.projects) {
            const p = planOf(preview.projects, project.key)!;
            if (p.action === "skip") {
              result.projects.push({ ref: project.key, id: null, action: "skipped", plannedRef: project.key, reason: p.reason });
              continue;
            }
            /*
             * A bundle written before this phase carries a target date and no kind, so it parses as `asap`.
             * A stored date means somebody chose a day, which is `by_date`.
             */
            const scheduleKind = project.targetDate ? "by_date" : project.scheduleKind;
            const made = await deps.projects.create(tid, { key: p.plannedRef.toUpperCase(), name: project.name, summary: project.summary, status: project.status as never, lead: actorRef(project.leadSlug), startDate: project.startDate, targetDate: project.targetDate, scheduleKind, parentProjectId: null });
            projectIdByKey.set(project.key, made.id);
            result.projects.push({ ref: project.key, id: made.id, action: "created", plannedRef: made.key, reason: p.reason });
          }
        }
        const projectRef = (key: string | null) => (key ? (projectIdByKey.get(key) ?? null) : null);

        // Tasks, then parents, comments and labels.
        const taskIdByIdentifier = new Map<string, string>();
        if (include.tasks) {
          for (const task of bundle.tasks) {
            const made = await deps.tasks.create(tid, { title: task.title, description: task.description, status: task.status as never, priority: task.priority as never, assignee: actorRef(task.assigneeSlug), projectId: projectRef(task.projectKey), parentTaskId: null, dueDate: task.dueDate }, actor);
            taskIdByIdentifier.set(task.identifier, made.id);
            for (const comment of task.comments) await deps.tasks.addComment(tid, made.id, { body: comment.authorSlug && !agentRef(comment.authorSlug) ? `(${comment.authorSlug}) ${comment.body}` : comment.body }, actorRef(comment.authorSlug) ?? actor);
            const labelIds = task.labels.flatMap((name) => (labelIdByName.get(name.toLowerCase()) ? [labelIdByName.get(name.toLowerCase())!] : []));
            if (labelIds.length > 0) await deps.attachments.setTaskLabels(tid, made.id, labelIds);
            result.tasks.push({ ref: task.identifier, id: made.id, action: "created", plannedRef: made.identifier, reason: null });
          }
          for (const task of bundle.tasks) {
            const id = taskIdByIdentifier.get(task.identifier);
            const parent = task.parentIdentifier ? taskIdByIdentifier.get(task.parentIdentifier) : undefined;
            if (id && parent) await deps.tasks.patch(tid, id, { parentTaskId: parent }, actor);
          }
        }

        // Routines: created with their first trigger, the rest added; off when automations are paused.
        const routineIdByName = new Map<string, string>();
        if (include.routines) {
          for (const routine of bundle.routines) {
            const p = planOf(preview.routines, routine.name)!;
            if (p.action === "skip") {
              result.routines.push({ ref: routine.name, id: null, action: "skipped", plannedRef: routine.name, reason: p.reason });
              continue;
            }
            const [first, ...rest] = routine.triggers;
            const made = await deps.routines.create(
              tid,
              { name: p.plannedRef === routine.name.toLowerCase() ? routine.name : p.plannedRef, description: routine.description, instructions: routine.instructions, taskTitle: routine.taskTitle, agentId: agentRef(routine.agentSlug), projectId: projectRef(routine.projectKey), businessFunctionId: null, priority: routine.priority, enabled: routine.enabled && !request.pauseAutomations, skipWhenOpen: routine.skipWhenOpen, onOverlap: routine.onOverlap, onMissed: routine.onMissed, skipWhenQuiet: routine.skipWhenQuiet, skills: routine.skills.map((slug) => skillSlugByRef.get(slug) ?? slug), documentIds: [], trigger: first ? ({ kind: first.kind, schedule: first.schedule, enabled: first.enabled } as never) : null },
              actor,
              // The routine has no function here, so it reads organization skills. A slug that names none is left out.
              { unknownSkills: "skip" },
            );
            const kept = new Set(made.routine.skills.map((skill) => skill.slug));
            for (const slug of routine.skills) if (!kept.has(skillSlugByRef.get(slug) ?? slug)) warnings.push(`${routine.name} named the skill ${slug}, which is not here. It arrives without it.`);
            for (const trigger of rest) await deps.routines.addTrigger(tid, made.routine.id, { kind: trigger.kind, schedule: trigger.schedule, enabled: trigger.enabled } as never);
            routineIdByName.set(routine.name, made.routine.id);
            result.routines.push({ ref: routine.name, id: made.routine.id, action: "created", plannedRef: made.routine.name, reason: p.reason });
          }
        }

        // Pipelines with their stages, then the whole transition graph at once.
        const pipelineIdByKey = new Map<string, string>();
        if (include.pipelines) {
          for (const pipeline of bundle.pipelines) {
            const p = planOf(preview.pipelines, pipeline.key)!;
            if (p.action === "skip") {
              result.pipelines.push({ ref: pipeline.key, id: null, action: "skipped", plannedRef: pipeline.key, reason: p.reason });
              continue;
            }
            const made = await deps.pipelines.createPipeline(tid, { key: p.plannedRef, name: pipeline.name, description: pipeline.description, intakeForm: pipeline.intakeForm as never, stages: pipeline.stages.map((s) => ({ key: s.key, name: s.name, description: s.description, position: s.position, ownerAgentId: agentRef(s.ownerAgentSlug), ...(s.review ? { review: s.review } : {}), isTerminal: s.isTerminal, slaMinutes: s.slaMinutes })) }, actor);
            const stageId = new Map(made.stages.map((s) => [s.key, s.id]));
            // The skill of a stage, by the id that the import gave it. The patch checks it as it checks a person's choice.
            for (const stage of pipeline.stages) {
              if (!stage.skillSlug) continue;
              const skillId = skillIdBySlug.get(stage.skillSlug);
              const set = skillId ? await deps.pipelines.patchStage(tid, made.id, stageId.get(stage.key)!, { skillId }, { actor }).then(() => true, () => false) : false;
              if (!set) warnings.push(`The stage ${stage.name} of ${pipeline.name} used the skill ${stage.skillSlug}, which is not here or is turned off. It arrives without it.`);
            }
            const transitions = pipeline.transitions.flatMap((t) => (stageId.has(t.fromKey) && stageId.has(t.toKey) ? [{ fromStageId: stageId.get(t.fromKey)!, toStageId: stageId.get(t.toKey)! }] : []));
            if (transitions.length > 0) await deps.pipelines.putTransitions(tid, made.id, transitions);
            pipelineIdByKey.set(pipeline.key, made.id);
            result.pipelines.push({ ref: pipeline.key, id: made.id, action: "created", plannedRef: made.key, reason: p.reason });
          }
        }

        if (include.pipelines && bundle.workFunctions?.length) warnings.push(...await importWorkDefinitions(db,tid,bundle.workFunctions,pipelineIdByKey,agentRef,actor.id,new Set(result.agents.flatMap(a=>a.action==="created" && a.id ? [a.id] : []))));

        // Documents, on whichever owner arrived.
        if (include.documents) {
          for (const doc of bundle.documents) {
            const ownerId = doc.ownerKind === "company" ? tid : doc.ownerKind === "agent" ? agentRef(doc.ownerRef) : doc.ownerKind === "routine" ? (doc.ownerRef ? (routineIdByName.get(doc.ownerRef) ?? null) : null) : doc.ownerRef ? (pipelineIdByKey.get(doc.ownerRef) ?? null) : null;
            if (!ownerId) {
              result.documents.skipped += 1;
              continue;
            }
            try {
              await deps.documents.create(tid, { ownerKind: doc.ownerKind, ownerId, key: doc.key, title: doc.title, body: doc.body }, actor, { purpose: doc.purpose ?? null, maxChars: doc.maxChars ?? null });
              result.documents.created += 1;
            } catch (err) {
              result.documents.skipped += 1;
              warnings.push(`Document ${doc.key} on ${doc.ownerKind} ${doc.ownerRef ?? ""} was not written: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        }
        await db.update(companyImportJobs).set({ status: "applied", targetCompanyId: tid, result: result as unknown as Record<string, unknown>, finishedAt: new Date() }).where(eq(companyImportJobs.id, jobId));
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await db.update(companyImportJobs).set({ status: "failed", result: result as unknown as Record<string, unknown>, error: message, finishedAt: new Date() }).where(eq(companyImportJobs.id, jobId));
        throw err;
      }
    },

    async listJobs(companyId: string): Promise<ImportJob[]> {
      return (await db.select().from(companyImportJobs).where(eq(companyImportJobs.companyId, companyId)).orderBy(desc(companyImportJobs.createdAt)).limit(100)).map(jobView);
    },

    async getJob(companyId: string, jobId: string): Promise<ImportJob> {
      const [row] = await db.select().from(companyImportJobs).where(and(eq(companyImportJobs.companyId, companyId), eq(companyImportJobs.id, jobId))).limit(1);
      if (!row) throw new NotFoundError("Import job not found", { jobId });
      return jobView(row);
    },
  };
  return service;
}
export type PortabilityService = ReturnType<typeof createPortabilityService>;
