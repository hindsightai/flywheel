import { authorizeMutation } from "../auth/run-authority";
import type { RunPolicy } from "../runtime/execution-policy";
import { installedSkillMode } from "./function-skills";
import { functionIdOfTask } from "../repos/function-of-task";
import { resolveFunctionSkills, selectSkillSource, type FunctionMode } from "@hindsightai/skills-catalog";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, notExists, sql, type SQL } from "drizzle-orm";
import {
  agentSkills,
  agents,
  businessFunctions,
  deliverableTypes,
  functionPathSteps,
  newId,
  pipelineStages,
  packageInstallations,
  packageInstallationRevisions,
  routineSkills,
  runs,
  skillCatalogReviews,
  skillComments,
  skillFiles,
  skillPolicies,
  skillSources,
  skillStars,
  skillTestInputs,
  skillTestRuns,
  skillVersions,
  skills,
  stageChanges,
  tasks,
  teams,
  type SkillCatalogBase,
  type Database,
  type Executor,
} from "@hindsightai/db";
import type {
  Actor,
  AgentSkillList,
  AgentSkillEdit,
  AgentSkillWrite,
  AgentSkillWriteResult,
  ApprovePayload,
  CatalogEntry,
  CatalogPreview,
  Skill,
  SkillComment,
  SkillDetail,
  SkillFile,
  SkillFileSize,
  SkillOrigin,
  SkillPolicy,
  SkillPolicyEvaluation,
  SkillPolicyPut,
  SkillSource,
  SkillSourceCreate,
  SkillSourcePatch,
  SkillTestInput,
  SkillTestInputWrite,
  SkillTestRun,
  SkillVersionCompare,
  SkillWrite,
  Task,
  TaskCreateArgs,
  TeamSkillList,
  TeamSkillFileRead,
  TeamSkillRead,
  TeamSkillWritten,
  TenancySlot,
} from "@hindsightai/shared";
import { type EffectiveDefinition, findSolution, START_FROM_NOTHING, type Solution } from "@hindsightai/shared";
import { packageCatalogSkill, shippedSkillByRef, builtInOf, parseSkillMarkdown, readSkillsRoot, solutionSkills, type CatalogSkill } from "@hindsightai/skills-catalog";
import { activePackage } from "./package-installations";
import { join } from "node:path";
import type { RequestActor } from "../auth/current-actor";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, DomainError, NotFoundError, ValidationError } from "../errors";
import { findCompanyById, listCompanyIds, lockCompany } from "../repos/companies";
import { leadOfFunction } from "../repos/function-of-task";
import { findOpenSkillWrite } from "../repos/interactions";
import { listHoldingRules, NO_RULES } from "../repos/rules";
import { NEW_ACT, placeOfRequest, sampledHold, strictestOf, type SamplePlace } from "./rule-holds";
import type { Logger } from "../log";
import type { InteractionService } from "./interactions";
import { keptReasonColumnsOf, linkOf, NO_REASON_LINK, reasonColumnsOf, type ReasonColumns } from "./reason-links";
import type { SkillGit } from "./skill-git";
import { checkFiles, fileDigest, snapshot, writeSkillVersionWithin } from "./skill-versions";
export { checkFiles, writeSkillVersionWithin } from "./skill-versions";
import { acceptCatalogReview, acceptedBase, catalogUpdateAvailable, checkAgentCatalogReview, pendingReview, upgradeCatalogCopy } from "./skill-catalog-upgrades";
import { compareParts } from "./skill-parts";
import { bySlugFor, isBuiltInSlug, readableBy, skillTeamOfAgent, skillsOfEveryAgent, type SkillCatalog, type SkillRow } from "../repos/skill-scope";

/** Skills only a team that tests is given. The agent_skills rows stay, so the setting decides at read time. */
const TESTING_SKILLS: readonly string[] = ["testing-two-values-of-a-choice"];

export interface SkillServiceDeps {
  db: Database;
  tenancy: TenancySlot;
  log: Logger;
  git: SkillGit;
  /** The vault: a source names a credential by key and this reads the value, server-side only. */
  secrets: { readValue(companyId: string, key: string): Promise<string | null> };
  /** The task service's own transactional create, for test runs. */
  tasks: { cancelWithin(tx: Executor, companyId: string, taskId: string, by: Actor): Promise<boolean>; doneWithin(tx: Executor, companyId: string, taskId: string, reason: string, by: Actor): Promise<boolean>; createWithin(tx: Executor, companyId: string, input: TaskCreateArgs, actor: RequestActor | null, extra?: { routineRunId?: string; createdBy?: Actor }): Promise<Task>; remove?(companyId: string, taskId: string, actor: RequestActor): Promise<void> };
  /** What the shipped catalog holds. The server passes 1 function to each reader. A test passes its own. */
  catalog: SkillCatalog;
  /** The skills every solution ships. A team's copy of one is updated from here. A test passes its own. */
  solutionCatalog: () => CatalogSkill[];
  now?: () => Date;
  /** Part C2: a rule with the act `change_skill` holds an agent's write on an `approve` request. */
  requests?: Pick<InteractionService, "governWithin"> | undefined;
}

/** Part C2: what a held skill change carries, and what the yes writes. */
export type HeldSkillWrite = Extract<NonNullable<ApprovePayload["effect"]>, { kind: "write_skill" }>;

/** The files of a version as one text, so the approval card can show the change as a diff. */
function filesAsText(files: SkillFile[]): string {
  const ordered = [...files].sort((a, b) => (a.path === "SKILL.md" ? -1 : b.path === "SKILL.md" ? 1 : a.path.localeCompare(b.path)));
  const text = ordered.length === 1 ? ordered[0]!.body : ordered.map((file) => `### ${file.path}\n\n${file.body}`).join("\n\n");
  return text.slice(0, 500_000);
}

/** The body of `SKILL.md` for the prompt: the Markdown under the frontmatter, trimmed. */
export interface PromptSkill {
  slug: string;
  description: string;
  body: string;
  variant?: true;
  /** The other files of the current version. `SKILL.md` is not among them. */
  files: { path: string; body: string }[];
  /** True for the skill of the task's stage. The prompt names that skill by this mark, because 2 skills can have 1 slug. */
  ofStage?: true;
  /** The id of the skill of a next stage whose task this run writes. The prompt finds the file of that stage by it. */
  nextStageSkillId?: string;
  /** True for a built-in skill: every agent reads it. */
  builtIn?: true;
  /** True when the prompt of every run prints the body of the skill. */
  always?: true;
}

/**
 * The summaries of the versions that an install or an update writes. A skill is edited when its current version is
 * newer than the last of these, so a skill installed before `edited` existed counts correctly too.
 */
export const UPSTREAM_SUMMARIES = ["Installed from catalog", "Updated from catalog", "Installed from source", "Updated from source"];

/**
 * A summary that a person or an agent sends. An upstream summary would make an edit look like an install, so
 * `edited` would be false and "update all unedited" would overwrite the edit.
 */
function checkSummary(summary: string | undefined): void {
  const said = summary?.trim().toLowerCase();
  if (said && UPSTREAM_SUMMARIES.some((reserved) => reserved.toLowerCase() === said)) {
    throw new ValidationError("Only an install or an update can use this summary. Write another summary.", { field: "summary" });
  }
}

/**
 * The getting-started step whose task writes the section of each stage skill that says how the team does the stage.
 * The sections are the team's own work, which the boss does not review (issue #13), so no rule holds a change made on its task.
 */
const STEP_THAT_SHOWS_EACH_SKILL = "how-each-stage-is-done";

/** The tool of an agent's write of a skill. A refusal gives the tool that the agent called. */
type SkillTool = "write_skill" | "edit_skill";

/** An agent's write. For `edit_skill`, `files` makes the files from the files that the write reads on its transaction. */
type AgentWriteInput = Omit<AgentSkillWrite, "files"> & { files: SkillFile[] | ((files: SkillFile[]) => SkillFile[]) };

/**
 * The text of 1 file after an `edit_skill` change. `find` must match exactly 1 place, and the refusal gives the count.
 * A replace with no `find` replaces the whole file. An append goes under the file, after 1 empty line.
 */
function editedBody(body: string, edit: Pick<AgentSkillEdit, "mode" | "find" | "text" | "file">): string {
  if (edit.mode === "append") {
    if (!edit.text.trim()) throw new ValidationError("The text of append is empty. Give the text that goes under the file.", { field: "text" });
    return body.trim() ? `${body.replace(/\s+$/, "")}\n\n${edit.text}` : edit.text;
  }
  if (edit.find === undefined) return edit.text;
  const parts = body.split(edit.find);
  if (parts.length !== 2) throw new ValidationError(`The text of find matches ${parts.length - 1} places in ${edit.file}. It must match exactly 1 place.`, { field: "find", matches: parts.length - 1 });
  return parts.join(edit.text);
}

/**
 * The summary of version 1 of a team's copy that an agent's write made from the organization's built-in skill. It is
 * not in `UPSTREAM_SUMMARIES`: the text can hold a person's change, so the copy never counts as an unchanged install.
 */
export const COPIED_FROM_THE_ORGANIZATION = "Copied from the organization's skill";

/** Thrown inside an update's transaction when a person or an agent edited the skill after the caller looked. */
class EditedMeanwhile extends Error {}

/** Thrown inside an update's transaction when another server wrote the same shipped version after the caller looked. */
class UpdatedMeanwhile extends Error {}

/**
 * Part C2: an active rule with the act `change_skill` that holds a write of this team. A rule of any function of the
 * team holds it, and a rule for every team holds it too.
 */
export async function skillChangeRule(exec: Executor, companyId: string, teamId: string, place: SamplePlace, ignore: ReadonlySet<string> = NO_RULES) {
  const fns = await exec.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId))).orderBy(asc(businessFunctions.id));
  const rule = await sampledHold(exec, companyId, strictestOf(await listHoldingRules(exec, companyId, fns.map((fn) => fn.id), "change_skill", ignore)), place);
  return rule ? { rule, functionIds: fns.map((fn) => fn.id) } : null;
}

function withSkillSlug(files: SkillFile[], slug: string) {
  return files.map((file) => (file.path === "SKILL.md" ? { ...file, body: file.body.replace(/^(---\n(?:[\s\S]*?\n)?name:\s*)[^\n]+/, `$1${slug}`) } : file));
}

export function createSkillService(deps: SkillServiceDeps) {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());
  const { catalog, solutionCatalog } = deps;
  /** Where a catalog skill came from: the general catalog first, then the skills of every solution. */
  const upstreamEntry = (slug: string): CatalogSkill | undefined => slug.includes("#skills/") ? undefined : catalog().find((entry) => entry.slug === slug) ?? solutionCatalog().find((entry) => entry.slug === slug);

  async function installedUpstream(tx: Executor, skillId: string, ref: string) {
    if (!ref.includes("#skills/")) return upstreamEntry(ref);
    const base = await acceptedBase(tx, skillId);
    if (!base) return shippedSkillByRef(ref);
    const slug = ref.split("#skills/")[1]!;
    return packageCatalogSkill({sourceId: ref, slug, files: base.files});
  }

  /** True for the organization's copy of a built-in skill. A team's copy of the slug is the team's own. */
  const isBuiltIn = (row: Pick<SkillRow, "teamId" | "slug">): boolean => row.teamId === null && isBuiltInSlug(catalog, row.slug);

  async function requireAgent(companyId: string, agentId: string): Promise<void> {
    const [row] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
    if (!row) throw new NotFoundError("Agent not found", { agentId });
  }

  /** The skills of one team, or the organization skills when the team is null. */
  const inTeam = (teamId: string | null): SQL => (teamId ? eq(skills.teamId, teamId) : isNull(skills.teamId));

  // What an agent reads, and the choice on a slug, come from `repos/skill-scope`. The agent's tools use the same.
  const teamOfAgent = skillTeamOfAgent;

  /** A team skill goes only to the agents of its team. An organization skill goes to any agent. */
  async function requireTeamAgents(companyId: string, row: SkillRow, agentIds: string[]): Promise<void> {
    if (!row.teamId || agentIds.length === 0) return;
    const rows = await db.select({ id: agents.id, teamId: agents.teamId }).from(agents).where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds)));
    if (rows.some((agent) => agent.teamId !== row.teamId)) throw new ConflictError(`${row.slug} belongs to another team. Give it only to the agents of its team.`, { field: "agentIds" });
  }

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  async function acceptedLabels(ids: string[]) {
    const accepted = await db.selectDistinctOn([skillVersions.skillId], { skillId: skillVersions.skillId, version: sql<string | null>`${skillVersions.catalogBase}->>'version'` })
      .from(skillVersions).where(and(inArray(skillVersions.skillId, ids), isNotNull(skillVersions.catalogBase))).orderBy(skillVersions.skillId, desc(skillVersions.versionNumber));
    return new Map(accepted.map(row => [row.skillId, row.version]));
  }

  async function assemble(rows: SkillRow[], userId: string | null): Promise<Skill[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const holders = await db.select({ skillId: agentSkills.skillId, agentId: agentSkills.agentId }).from(agentSkills).where(inArray(agentSkills.skillId, ids)).orderBy(asc(agentSkills.createdAt));
    const stars = await db.select({ skillId: skillStars.skillId, userId: skillStars.userId }).from(skillStars).where(inArray(skillStars.skillId, ids));
    const versions = await db
      .select({ id: skillVersions.id, versionNumber: skillVersions.versionNumber, declaredVersion: skillVersions.declaredVersion, summary: skillVersions.summary, authorKind: skillVersions.authorKind, authorId: skillVersions.authorId, createdAt: skillVersions.createdAt })
      .from(skillVersions)
      .where(inArray(skillVersions.id, rows.map((row) => row.currentVersionId).filter((id): id is string => id !== null)));
    const versionById = new Map(versions.map((row) => [row.id, row]));
    const upstreamWrites = await db
      .select({ skillId: skillVersions.skillId, n: sql<number>`max(${skillVersions.versionNumber})::int` })
      .from(skillVersions)
      .where(and(inArray(skillVersions.skillId, ids), inArray(skillVersions.summary, UPSTREAM_SUMMARIES)))
      .groupBy(skillVersions.skillId);
    const acceptedVersions = await acceptedLabels(ids);
    const lastUpstream = new Map(upstreamWrites.map((row) => [row.skillId, Number(row.n)]));
    const agentIdsOf = new Map<string, string[]>();
    for (const row of holders) agentIdsOf.set(row.skillId, [...(agentIdsOf.get(row.skillId) ?? []), row.agentId]);
    return rows.map((row) => {
      const current = row.currentVersionId ? versionById.get(row.currentVersionId) : undefined;
      // A built-in row has the shipped file as its upstream, whatever its origin. A row that is not from the catalog
      // never took a shipped version, so it is a changed copy with an update.
      const ownCopy = isBuiltIn(row) && row.origin !== "catalog";
      const upstream = row.origin === "catalog" || isBuiltIn(row) ? upstreamEntry(row.originRef ?? row.slug) : undefined;
      return {
        id: row.id,
        teamId: row.teamId,
        slug: row.slug,
        name: row.name,
        description: row.description,
        origin: row.origin,
        originRef: row.originRef,
        sourceId: row.sourceId,
        tags: row.tags,
        license: row.license,
        enabled: row.enabled,
        currentVersion: current?.versionNumber ?? 1,
        declaredVersion: current?.declaredVersion ?? null,
        agentCount: agentIdsOf.get(row.id)?.length ?? 0,
        agentIds: agentIdsOf.get(row.id) ?? [],
        lastChange: current
          ? { author: current.authorKind && current.authorId ? ({ kind: current.authorKind, id: current.authorId } as Actor) : null, summary: current.summary, at: current.createdAt.toISOString() }
          : null,
        starCount: stars.filter((star) => star.skillId === row.id).length,
        starred: userId !== null && stars.some((star) => star.skillId === row.id && star.userId === userId),
        // An update is a different declared version upstream. Content that changed without a version bump is
        // the author's choice to keep quiet about, and we do not second-guess it by hashing.
        updateAvailable: upstream !== undefined && (ownCopy || catalogUpdateAvailable(upstream.frontmatter.version ?? null, acceptedVersions.has(row.id) ? acceptedVersions.get(row.id) ?? null : current?.declaredVersion ?? null)),
        // A version newer than the last one an install or an update wrote. A skill written here has nothing upstream.
        edited: ownCopy || (row.origin !== "authored" && current !== undefined && current.versionNumber > (lastUpstream.get(row.id) ?? 0)),
        builtIn: isBuiltIn(row),
        createdBy: row.createdByKind && row.createdById ? ({ kind: row.createdByKind, id: row.createdById } as Actor) : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  async function loadRow(companyId: string, skillId: string): Promise<SkillRow> {
    const [row] = await db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.id, skillId))).limit(1);
    if (!row) throw new NotFoundError("Skill not found", { skillId });
    return row;
  }

  async function one(companyId: string, skillId: string, userId: string | null): Promise<Skill> {
    const found = (await assemble([await loadRow(companyId, skillId)], userId))[0];
    if (!found) throw new NotFoundError("Skill not found", { skillId });
    return found;
  }

  const writeVersion = (tx: Executor, companyId: string, skillId: string, files: SkillFile[], meta: ReturnType<typeof checkFiles>, summary: string | null, actor: RequestActor | null, reason: ReasonColumns = NO_REASON_LINK, taskId: string | null = null, base: SkillCatalogBase | null = null) =>
    writeSkillVersionWithin(tx, companyId, skillId, files, meta, summary, actor, reason, taskId, now(), base);


  async function filesOf(versionId: string | null, exec: Executor = db): Promise<SkillFile[]> {
    if (!versionId) return [];
    const rows = await exec.select({ path: skillFiles.path, body: skillFiles.body }).from(skillFiles).where(eq(skillFiles.versionId, versionId)).orderBy(asc(skillFiles.path));
    return rows.sort((a, b) => (a.path === "SKILL.md" ? -1 : b.path === "SKILL.md" ? 1 : a.path.localeCompare(b.path)));
  }

  const sizesOf = (files: SkillFile[]): SkillFileSize[] => files.map((file) => ({ path: file.path, characters: file.body.length }));

  // A standing key has no trusted task. Do not infer a function from a lead's original hire.
  async function skillContext(companyId: string, teamId: string | null, taskId?: string | null, functionId?: string | null) {
    const id = taskId ? await functionIdOfTask(db, companyId, taskId) : functionId;
    const fns = teamId ? await db.select({id:businessFunctions.id, key:businessFunctions.solutionKey,
      sources:packageInstallations.sources, definition:packageInstallationRevisions.definition})
      .from(businessFunctions)
      .leftJoin(packageInstallations,eq(packageInstallations.businessFunctionId,businessFunctions.id))
      .leftJoin(packageInstallationRevisions,eq(packageInstallationRevisions.id,packageInstallations.activeRevisionId))
      .where(and(eq(businessFunctions.companyId,companyId),eq(businessFunctions.teamId,teamId))) : [];
    const target = id ?? (fns.length === 1 ? fns[0]!.id : null);
    const mode = target ? await installedSkillMode(db,companyId,target) : fns.length ? "direct" : "configured";
    if (!mode) log.warn("Planning mode disagrees with assignment history. Preserving existing skills.", {companyId, functionId:target});
    // Compare only stock owned by another package. An edited copy is team material.
    const foreign = new Map<string, Set<string>>();
    if (fns.length > 1 && mode) {
      const relevant = fns.filter(fn => !target || fn.id === target);
      const declarations = relevant.map(fn => new Set((fn.definition?.solution ?? findSolution(fn.key) ?? START_FROM_NOTHING).skills.map(s => s.slug)));
      for (const fn of fns) {
        for (const [slug,skillId] of Object.entries(fn.sources?.skills ?? {})) {
          const source = fn.definition?.skills[slug];
          if (!source || (declarations.length && declarations.every(set => set.has(slug)))) continue;
          const digests = foreign.get(skillId) ?? new Set<string>();
          digests.add(fileDigest(source.files));
          foreign.set(skillId,digests);
        }
      }
    }
    return {mode:mode ?? "configured",foreign};
  }

  function selectedFiles(row: SkillRow, files: SkillFile[], context: Awaited<ReturnType<typeof skillContext>>) {
    if (row.origin !== "catalog" || !row.originRef) return {files, description:row.description, variant:false};
    if (context.foreign.get(row.id)?.has(fileDigest(files))) return null;
    const source = {slug:row.slug, sourceId:row.originRef, files};
    const selected = selectSkillSource(source, context.mode);
    if (!selected) return null;
    return {files:selected.files, description:"frontmatter" in selected ? selected.frontmatter.description : row.description, variant:selected !== source};
  }

  async function versionForAgent(companyId: string, agentId: string, slug: string, versionNumber: number | undefined, taskId?: string | null): Promise<{ detail: SkillDetail; files: SkillFile[]; versionNumber: number }> {
    const teamId = await teamOfKnownAgent(companyId, agentId);
    const row = (teamId ? await teamRow(db, companyId, teamId, slug) : null) ?? (await skillsOfEveryAgent(db, companyId, teamId, catalog, log)).find((skill) => skill.slug === slug) ?? null;
    const missing = () => new NotFoundError(teamId ? `Your team has no skill called ${slug}.` : `You read no skill called ${slug}.`, { slug });
    if (!row) throw missing();
    const context = await skillContext(companyId,teamId,taskId);
    const detail = await service.get(companyId, row.id, null);
    const current = selectedFiles(row,detail.files,context);
    if (!current) throw missing();
    const version = versionNumber ?? detail.currentVersion;
    const selected = version === detail.currentVersion ? current : selectedFiles(row,await service.filesAt(companyId,row.id,version),context);
    if (!selected) throw missing();
    return {detail:{...detail,files:selected.files,description:selected.description}, files:selected.files, versionNumber:version};
  }

  /** The skill in the answer of `write_skill`: the sizes of its files, and no text. */
  async function written(companyId: string, skillId: string): Promise<TeamSkillWritten> {
    const detail = await service.get(companyId, skillId, null);
    return { ...detail, files: sizesOf(detail.files) };
  }

  async function policyOf(companyId: string, exec: Executor = db): Promise<SkillPolicy> {
    const [row] = await exec.select().from(skillPolicies).where(eq(skillPolicies.companyId, companyId)).limit(1);
    if (!row) return { allowedOrigins: ["authored", "catalog", "source"], allowedSlugs: null, updatedAt: null };
    return { allowedOrigins: row.allowedOrigins as SkillOrigin[], allowedSlugs: row.allowedSlugs, updatedAt: row.updatedAt.toISOString() };
  }

  /** The policy, asked about one skill. The sentence is for the person who hit it. */
  function evaluate(policy: SkillPolicy, skill: { slug: string; origin: SkillOrigin }): SkillPolicyEvaluation {
    if (!policy.allowedOrigins.includes(skill.origin)) return { allowed: false, reason: `This organization does not give agents ${skill.origin} skills` };
    if (policy.allowedSlugs !== null && !policy.allowedSlugs.includes(skill.slug)) return { allowed: false, reason: `${skill.slug} is not on this organization's allowed list` };
    return { allowed: true, reason: null };
  }

  /** Where a source's checkout lives and what it offers. */
  async function sourceSkills(source: typeof skillSources.$inferSelect): Promise<CatalogSkill[]> {
    try {
      return readSkillsRoot(join(deps.git.dirFor(source.id), source.subpath));
    } catch {
      return [];
    }
  }

  const toSource = async (row: typeof skillSources.$inferSelect): Promise<SkillSource> => ({
    id: row.id,
    name: row.name,
    remoteUrl: row.remoteUrl,
    branch: row.branch,
    subpath: row.subpath,
    credentialKey: row.credentialKey,
    lastRefreshedAt: row.lastRefreshedAt?.toISOString() ?? null,
    lastCommit: row.lastCommit,
    lastError: row.lastError,
    skillCount: row.lastRefreshedAt ? (await sourceSkills(row)).length : 0,
    createdAt: row.createdAt.toISOString(),
  });

  async function loadSource(companyId: string, sourceId: string) {
    const [row] = await db.select().from(skillSources).where(and(eq(skillSources.companyId, companyId), eq(skillSources.id, sourceId))).limit(1);
    if (!row) throw new NotFoundError("Source not found", { sourceId });
    return row;
  }

  /** True when the current version is newer than the last one an install or an update wrote. */
  async function editedNow(tx: Executor, skillId: string): Promise<boolean> {
    // The lock holds off a write until this update commits. A write that came first is seen here.
    const [row] = await tx.select({ currentVersionId: skills.currentVersionId }).from(skills).where(eq(skills.id, skillId)).for("update");
    if (!row?.currentVersionId) return false;
    const [current] = await tx.select({ n: skillVersions.versionNumber }).from(skillVersions).where(eq(skillVersions.id, row.currentVersionId)).limit(1);
    const [upstream] = await tx
      .select({ n: sql<number | null>`max(${skillVersions.versionNumber})::int` })
      .from(skillVersions)
      .where(and(eq(skillVersions.skillId, skillId), inArray(skillVersions.summary, UPSTREAM_SUMMARIES)));
    return (current?.n ?? 0) > Number(upstream?.n ?? 0);
  }

  /** Install or update from a catalog entry, on the caller's transaction: a new version on an existing row, or a new row. */
  async function installEntryWithin(tx: Executor, companyId: string, entry: CatalogSkill, origin: "catalog" | "source", sourceId: string | null, actor: RequestActor | null, options: { onlyIfUnedited?: boolean; teamId?: string | null; existingId?: string } = {}): Promise<string> {
    const meta = checkFiles(entry.files);
    const teamId = options.teamId ?? null;
    const match = options.existingId ? eq(skills.id,options.existingId) : eq(skills.slug,entry.slug);
    const [existing] = await tx.select().from(skills).where(and(eq(skills.companyId, companyId), inTeam(teamId), match)).limit(1);
    if (options.existingId && !existing) throw new NotFoundError("Skill no longer exists", { skillId:options.existingId });
    if (existing && existing.origin === "authored") throw new ConflictError(`You already have a skill called ${entry.slug} that you wrote yourself`, { field: "slug" });
    if (existing && options.onlyIfUnedited) {
      if (await editedNow(tx, existing.id)) throw new EditedMeanwhile();
      const [pending] = await tx.select({ id: skillCatalogReviews.taskId }).from(skillCatalogReviews).where(eq(skillCatalogReviews.skillId, existing.id));
      if (pending) throw new EditedMeanwhile();
      // `editedNow` holds the lock of the row. So the declared version read here is the one that the last commit wrote.
      const [current] = await tx.select({ declared: skillVersions.declaredVersion }).from(skills).innerJoin(skillVersions, eq(skillVersions.id, skills.currentVersionId)).where(eq(skills.id, existing.id)).limit(1);
      if ((current?.declared ?? null) === meta.declaredVersion) throw new UpdatedMeanwhile();
    }
    const skillId = existing?.id ?? newId();
    if (!existing) {
      await tx.insert(skills).values({ id: skillId, companyId, teamId, slug: entry.slug, name: meta.name, description: meta.description, origin, originRef: entry.slug, sourceId, tags: meta.tags, license: meta.license, createdByKind: actor?.kind ?? null, createdById: actor?.id ?? null });
    }
    if (existing && actor) {
      const [review] = await tx.delete(skillCatalogReviews).where(eq(skillCatalogReviews.skillId, skillId)).returning({ id: skillCatalogReviews.taskId });
      if (review) await deps.tasks.doneWithin(tx, companyId, review.id, "The catalog update was explicitly installed.", actor);
    }
    const files = existing && existing.slug !== entry.slug ? withSkillSlug(entry.files, existing.slug) : entry.files;
    await writeVersion(tx, companyId, skillId, files, files === entry.files ? meta : checkFiles(files), existing ? `Updated from ${origin}` : `Installed from ${origin}`, actor, NO_REASON_LINK, null, origin === "catalog" ? snapshot(entry.files) : null);
    return skillId;
  }

  const installEntry = (companyId: string, entry: CatalogSkill, origin: "catalog" | "source", sourceId: string | null, actor: RequestActor | null, options: { onlyIfUnedited?: boolean; teamId?: string | null } = {}): Promise<string> =>
    db.transaction((tx) => installEntryWithin(tx, companyId, entry, origin, sourceId, actor, options));

  /**
   * One catalog entry copied into a team and given to the agents named, on the caller's transaction.
   *
   * Each team owns its copy. The first install writes version 1. A later install updates the copy only while the
   * team has not changed it, and only when the catalog declares another version. A team that changed its copy
   * keeps its change.
   *
   * `installEntry` opens a transaction of its own, so picking a solution could not install a skill without
   * leaving the row behind when the rest of the pick failed. This writes on the transaction it is handed.
   *
   * The company's skill policy still decides. A policy that refuses the slug refuses the pick, with the
   * policy's own sentence: a function whose agents are missing the skills the solution declared is a team
   * that cannot do the work, and a silent skip would not say so.
   *
   * A skill the team wrote itself under the same slug keeps its files. The agents are still given it:
   * the team's own version is the one it means to use.
   */
  async function installForAgentsWithin(tx: Executor, companyId: string, teamId: string, entry: CatalogSkill, agentIds: string[], actor: RequestActor | null): Promise<string> {
    const meta = checkFiles(entry.files);
    const verdict = evaluate(await policyOf(companyId, tx), { slug: entry.slug, origin: "catalog" });
    if (!verdict.allowed) throw new ConflictError(verdict.reason ?? "Not allowed", { field: "slug" });
    const [existing] = await tx.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, entry.slug))).limit(1);
    const skillId = existing?.id ?? newId();
    if (!existing) {
      await tx.insert(skills).values({ id: skillId, companyId, teamId, slug: entry.slug, name: meta.name, description: meta.description, origin: "catalog", originRef: entry.sourceId ?? entry.slug, sourceId: null, tags: meta.tags, license: meta.license, createdByKind: actor?.kind ?? null, createdById: actor?.id ?? null });
      await writeVersion(tx, companyId, skillId, entry.files, meta, "Installed from catalog", actor, NO_REASON_LINK, null, snapshot(entry.files));
    } else if (existing.originRef?.includes("#skills/") && existing.originRef !== entry.sourceId) {
      // Two functions may share an identical team skill. Preserve its source if the new publisher differs.
      const base = await acceptedBase(tx, existing.id);
      if (!base || base.digest !== fileDigest(entry.files)) {
        throw new ConflictError(`This team already has a different catalog skill called ${entry.slug}`);
      }
    } else if (existing.origin === "catalog" && !(await editedNow(tx, existing.id))) {
      await upgradeCatalogCopy(tx, deps, companyId, existing.id, entry);
    }
    await grantWithin(tx, skillId, agentIds);
    return skillId;
  }

  async function grantWithin(tx: Executor, skillId: string, agentIds: string[]) {
    const ids = [...new Set(agentIds)];
    if (ids.length) await tx.insert(agentSkills).values(ids.map(agentId => ({agentId,skillId}))).onConflictDoNothing();
  }

  // A function owns source references, never the team's file or an agent's pre-existing link.
  // On upgrades the three-way merger below the caller owns all existing file changes.
  async function reconcileRoleSkillsWithin(
    tx: Executor, companyId: string, teamId: string,
    definition: Pick<EffectiveDefinition,"solution" | "skills">,
    mode: FunctionMode | null,
    owners: (roles:string[]) => string[],
    options: { kind:"install"; actor:RequestActor } | { kind:"role" } |
      { kind:"upgrade"; actor:RequestActor | undefined; previous:EffectiveDefinition; owned:Record<string,string> },
  ) {
    const {solution, skills:sources} = definition;
    const fallback = (slug:string) => service.entryFor(slug,solution.key) ?? undefined;
    const selected = mode && resolveFunctionSkills(definition,mode,fallback);
    const ids = new Map<string,string>();
    const required = new Map<string,Set<string>>();
    for (const {slug} of solution.skills) {
      const roles = selected?.get(slug)?.roles ?? [];
      const holders = roles.length ? [...new Set(owners(roles))] : [];
      if (options.kind === "role" && !holders.length) continue;
      if (options.kind === "upgrade") {
        const known = options.owned[slug];
        if (known) required.set(known,new Set(holders));
        if (!options.actor) continue;
        if (options.previous.skills[slug]) {
          if (known) await grantWithin(tx,known,holders);
          continue;
        }
      }
      // Preserve configured bytes for another function and for authorized catalog reviews.
      const entry = sources[slug] ? packageCatalogSkill(sources[slug]) : fallback(slug);
      if (!entry) throw new NotFoundError(`${solution.identity.name} declares a skill called ${slug}, and nothing ships one`, { field:"skills",slug });
      const id = await installForAgentsWithin(tx,companyId,teamId,entry,holders,options.kind === "role" ? null : options.actor ?? null);
      ids.set(slug,id);
      if (options.kind === "upgrade") options.owned[slug] = id;
    }
    return {ids,required};
  }

  async function giveRoleSkillsWithin(tx: Executor, companyId: string, teamId: string, solution: Solution, roleKey: string, agentId: string, sources: EffectiveDefinition["skills"] = {}, functionId?: string): Promise<void> {
    const mode = functionId ? await installedSkillMode(tx,companyId,functionId) : "configured";
    if (!mode) {
      log.warn("Skipping role repair because planning mode disagrees with assignment history", {companyId, functionId});
      return;
    }
    await reconcileRoleSkillsWithin(tx,companyId,teamId,{solution,skills:sources},mode,
      roles => roles.includes(roleKey) ? [agentId] : [], {kind:"role"});
  }

  /**
   * The lead of the team gets the skills of a lead, for each function of the team. The catalog entry of the function
   * says which skills its lead role holds. A function made by hand has no entry. Its lead gets the lead skills of the
   * entry for a team built by hand, which has general skills only.
   *
   * A skill of a team goes only to an agent of that team. So a lead that is an agent of another team, or of no team,
   * gets nothing. The earlier lead keeps its skills. A skill that the skill policy refuses stops the caller's change.
   */
  async function giveLeadSkillsWithin(tx: Executor, companyId: string, teamId: string): Promise<void> {
    const [team] = await tx.select({ leadAgentId: teams.leadAgentId }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, teamId))).limit(1);
    if (!team?.leadAgentId || (await teamOfAgent(tx, companyId, team.leadAgentId)) !== teamId) return;
    const fns = await tx.select({ id: businessFunctions.id, solutionKey: businessFunctions.solutionKey }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId))).orderBy(asc(businessFunctions.createdAt), asc(businessFunctions.id));
    for (const fn of fns) {
      const revision = await activePackage(tx, fn.id);
      const solution = revision?.definition.solution ?? (fn.solutionKey ? findSolution(fn.solutionKey) : null) ?? START_FROM_NOTHING;
      const role = solution.roles.find(candidate => candidate.lead);
      if (role) await giveRoleSkillsWithin(tx, companyId, teamId, solution, role.key, team.leadAgentId, revision?.definition.skills, fn.id);
    }
  }

  /**
   * Each stage of the function with no skill gets the skill of the step with its key in the catalog entry. The team
   * gets its copy of the skill, as on an install. Answers the keys of the stages that got a skill.
   *
   * A stage with a skill keeps it. A stage whose skill a person or the lead changed stays as they left it: the change
   * has a row in `stage_changes`. A stage whose key is on no step of the entry stays with no skill. A copy that the
   * team turned off goes to no stage. The step changes no other part of a stage.
   */
  async function giveStageSkillsWithin(tx: Executor, fn: { id: string; companyId: string; teamId: string; pipelineId: string | null; solutionKey: string }): Promise<string[]> {
    const revision = await activePackage(tx, fn.id);
    const solution = revision?.definition.solution ?? findSolution(fn.solutionKey);
    if (!solution || !fn.pipelineId) return [];
    const skillChanged = tx.select({ id: stageChanges.id }).from(stageChanges).where(and(eq(stageChanges.stageId, pipelineStages.id), eq(stageChanges.field, "skill")));
    const stages = await tx
      .select({ id: pipelineStages.id, key: pipelineStages.key })
      .from(pipelineStages)
      .where(and(eq(pipelineStages.companyId, fn.companyId), eq(pipelineStages.pipelineId, fn.pipelineId), isNull(pipelineStages.skillId), notExists(skillChanged)))
      .orderBy(asc(pipelineStages.position));
    const given: string[] = [];
    for (const stage of stages) {
      const slug = solution.steps.find((step) => step.key === stage.key)?.skill;
      if (!slug) continue;
      const source = revision?.definition.skills[slug];
      const entry = source ? packageCatalogSkill(source) : service.entryFor(slug, solution.key);
      if (!entry) throw new NotFoundError(`${solution.identity.name} declares a skill called ${slug}, and nothing ships one`, { field: "skills", slug });
      const skillId = await installForAgentsWithin(tx, fn.companyId, fn.teamId, entry, [], null);
      const [copy] = await tx.select({ enabled: skills.enabled }).from(skills).where(eq(skills.id, skillId)).limit(1);
      if (!copy?.enabled) continue;
      await tx.update(pipelineStages).set({ skillId, updatedAt: now() }).where(eq(pipelineStages.id, stage.id));
      given.push(stage.key);
    }
    return given;
  }

  /**
   * Every agent reads each built-in skill. So nobody deletes one, turns one off or renames one. A person or an agent
   * changes its text, and that is the only change.
   */
  function refuseForABuiltInSkill(row: SkillRow, act: string): void {
    if (!isBuiltIn(row)) return;
    throw new ConflictError(`${row.slug} is a built-in skill. Every agent reads it. You can change its text. You cannot ${act}.`, { code: "built_in_skill", skillId: row.id });
  }

  /**
   * A stage gives its skill to each run of its tasks. A skill that is off or gone leaves the stage with no method, and
   * nothing would say so. So the person gives the stage another skill first.
   */
  async function refuseWhileAStageUsesIt(companyId: string, skillId: string, act: string): Promise<void> {
    const used = await db.select({ name: pipelineStages.name }).from(pipelineStages).where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.skillId, skillId))).orderBy(asc(pipelineStages.position)).limit(5);
    if (used.length === 0) return;
    const stages = used.map((stage) => JSON.stringify(stage.name)).join(", ");
    throw new ConflictError(`${used.length === 1 ? `The stage ${stages} uses` : `The stages ${stages} use`} this skill. Give ${used.length === 1 ? "the stage" : "each stage"} another skill, or none. Then ${act}.`, { code: "skill_of_a_stage", skillId });
  }

  /** The team whose skills the agent reads with its tools. Null for an agent on no team: it reads the organization's skills. */
  async function teamOfKnownAgent(companyId: string, agentId: string): Promise<string | null> {
    await requireAgent(companyId, agentId);
    return teamOfAgent(db, companyId, agentId);
  }

  /** The team that an agent's write changes. An agent on no team writes no skill. */
  async function requireTeamOfAgent(companyId: string, agentId: string, tool: SkillTool): Promise<string> {
    const teamId = await teamOfKnownAgent(companyId, agentId);
    if (!teamId) throw new ConflictError(`You are on no team. ${tool} changes the skill of 1 team, so you cannot change a skill. The boss can change the skill of the organization.`, { agentId });
    return teamId;
  }

  async function teamRow(exec: Executor, companyId: string, teamId: string, slug: string): Promise<SkillRow | null> {
    const [row] = await exec.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, slug))).limit(1);
    return row ?? null;
  }

  /**
   * The skill that an agent's write of a slug changes: the skill of the agent's team. With no skill of the team, the
   * organization's built-in skill of the slug, and the write makes the team's copy from it. Null: the write adds a skill.
   */
  async function baseOfAgentWrite(exec: Executor, companyId: string, teamId: string, slug: string): Promise<SkillRow | null> {
    const ofTeam = await teamRow(exec, companyId, teamId, slug);
    if (ofTeam || !isBuiltInSlug(catalog, slug)) return ofTeam;
    const [ofOrganization] = await exec.select().from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, slug))).limit(1);
    return ofOrganization ?? null;
  }

  /** The agents that get the skill must be agents of its team. */
  async function requireAgentsOfTeam(exec: Executor, companyId: string, teamId: string, slug: string, agentIds: readonly string[]): Promise<void> {
    if (agentIds.length === 0) return;
    const rows = await exec.select({ id: agents.id, teamId: agents.teamId }).from(agents).where(and(eq(agents.companyId, companyId), inArray(agents.id, [...agentIds])));
    if (rows.length !== agentIds.length) throw new NotFoundError("One of those agents is not in this organization", { field: "agentIds" });
    if (rows.some((agent) => agent.teamId !== teamId)) throw new ConflictError(`${slug} is a skill of your team. Give it only to the agents of your team.`, { field: "agentIds" });
  }

  /**
   * Part C1 and C2: an agent's write, on the caller's transaction. A new version of the team's skill, or a new skill
   * of the team. The author of the version is the agent, and the summary is the reason.
   *
   * A held write runs this on the yes, so it checks the files and the agents again: the team can change while the
   * request waits.
   */
  async function applyAgentWriteWithin(tx: Executor, companyId: string, write: Omit<HeldSkillWrite, "kind">): Promise<{ skillId: string; versionNumber: number; versionId: string }> {
    const meta = checkFiles(write.files);
    if (meta.slug !== write.slug) throw new ValidationError(`The frontmatter names this skill ${meta.slug}. Give the slug ${meta.slug}, or change the name in SKILL.md.`, { field: "SKILL.md.name" });
    const author: RequestActor = { kind: "agent", id: write.agentId };
    const candidate = await baseOfAgentWrite(tx, companyId, write.teamId, write.slug);
    const base = candidate ? await lockedBaseOfAgentWrite(tx, companyId, write.teamId, write.slug) : null;
    await checkAgentCatalogReview(tx, base?.id, write.agentId, write.taskId ?? null, write.reviewVersion);
    const skillId = base?.teamId ? base.id : newId();
    if (!base?.teamId) {
      // The first change of a team to a built-in skill starts from the organization's copy. The team's copy is a
      // catalog copy with that text as its version 1, so "Update" can take the shipped version. The summary of
      // version 1 is no summary of an install, because a person can have changed the organization's text. So the
      // copy counts as changed from its first version. The team's copy then wins for that team.
      try {
        await tx.insert(skills).values({ id: skillId, companyId, teamId: write.teamId, slug: meta.slug, name: meta.name, description: meta.description, origin: base ? "catalog" : "authored", originRef: base ? meta.slug : null, tags: meta.tags, license: meta.license, createdByKind: "agent", createdById: write.agentId });
      } catch (err) {
        // 2 writes that make the first skill of the slug in 1 team. The second one wrote on a text that is not the team's now.
        if (isUniqueViolation(err)) throw new ConflictError(`Another write made the skill ${meta.slug} of this team at the same time. Read the skill again. Then write the change on that text.`, { field: "slug" });
        throw err;
      }
      if (base) {
        const text = await filesOf(base.currentVersionId, tx);
        const first = await writeVersion(tx, companyId, skillId, text, checkFiles(text), COPIED_FROM_THE_ORGANIZATION, null);
        const inherited = base.origin === "catalog" ? await acceptedBase(tx, base.id) : null;
        if (inherited) await tx.update(skillVersions).set({ catalogBase: inherited }).where(eq(skillVersions.id, first.versionId));
      }
    }
    // The task of the run can be deleted while the request waits. The yes then writes the version with no task.
    const [task] = write.taskId ? await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, write.taskId))).limit(1) : [];
    // PRD 4.11: the link was checked when the agent asked. A link deleted while the request waited is cleared on the yes.
    const { versionNumber, versionId } = await writeVersion(tx, companyId, skillId, write.files, meta, write.reason, author, await keptReasonColumnsOf(tx, companyId, linkOf(write)), task?.id ?? null);
    if (await acceptCatalogReview(tx, deps, companyId, skillId, versionId, author, task?.id ?? null)) {
      const latest = await installedUpstream(tx, skillId, base?.originRef ?? write.slug);
      if (latest) await upgradeCatalogCopy(tx, deps, companyId, skillId, latest);
    }
    if (write.agentIds !== null) {
      const unique = [...new Set(write.agentIds)];
      await requireAgentsOfTeam(tx, companyId, write.teamId, write.slug, unique);
      await tx.delete(agentSkills).where(eq(agentSkills.skillId, skillId));
      if (unique.length > 0) await tx.insert(agentSkills).values(unique.map((agentId) => ({ agentId, skillId })));
    }
    return { skillId, versionNumber, versionId };
  }

  const LOCALLY_EDITED_BUILT_IN = "a built-in skill has local changes";

  /**
   * At the start: a team's copy of a built-in slug that nobody changed goes, so the team reads the organization's
   * skill. Such a copy is from an install before the built-in skills. It wins for its team, so a person's change of
   * the organization's skill did not reach that team.
   *
   * A changed copy stays: an agent or a person wrote a version after the install, or the team wrote the skill itself.
   * An unchanged copy that a stage points at stays too, because a stage cannot take a built-in skill.
   *
   * Each task and each routine that points at the copy then points at the organization's skill. The log line gives
   * the counts.
   *
   * `ensureBuiltIn` and the update to the shipped version run first, so the organization's row is there, is on, and
   * has the text that the team reads from now on.
   */
  async function removeUnchangedTeamCopies(companyId: string): Promise<void> {
    const slugs = builtInOf(catalog).map((entry) => entry.slug);
    if (slugs.length === 0) return;
    const copies = await db.select().from(skills).where(and(eq(skills.companyId, companyId), isNotNull(skills.teamId), inArray(skills.slug, slugs))).orderBy(asc(skills.slug), asc(skills.id));
    for (const copy of copies) {
      if (copy.originRef?.includes("#skills/")) continue;
      const meta = { companyId, teamId: copy.teamId, skillId: copy.id, slug: copy.slug };
      const outcome = await db.transaction(async (tx) => {
        // `editedNow` locks the row, so a write that comes now waits for this delete.
        if (copy.origin !== "catalog" || (await editedNow(tx, copy.id))) return { kind: "changed" as const };
        const [waiting] = await tx.select({ id: skillCatalogReviews.taskId }).from(skillCatalogReviews).where(eq(skillCatalogReviews.skillId, copy.id));
        if (waiting) return { kind: "changed" as const };
        const stages = Number((await tx.select({ n: count() }).from(pipelineStages).where(eq(pipelineStages.skillId, copy.id)))[0]?.n ?? 0);
        if (stages > 0) return { kind: "used" as const, stages };
        const [own] = await tx.select().from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, copy.slug))).limit(1);
        if (!own) throw new Error(`The organization has no row of the built-in skill ${copy.slug}.`);
        const tasksMoved = (await tx.update(tasks).set({ skillId: own.id }).where(eq(tasks.skillId, copy.id)).returning({ id: tasks.id })).length;
        const routinesMoved = (await tx.update(routineSkills).set({ skillId: own.id }).where(eq(routineSkills.skillId, copy.id)).returning({ id: routineSkills.routineId })).length;
        await tx.delete(skills).where(eq(skills.id, copy.id));
        return { kind: "deleted" as const, counts: { routinesMoved, tasksMoved } };
      });
      if (outcome.kind === "changed") log.warn(LOCALLY_EDITED_BUILT_IN, { ...meta, origin: copy.origin });
      else if (outcome.kind === "used") log.warn("a team's unchanged copy of a built-in skill stays, because a stage uses it", { ...meta, stages: outcome.stages });
      else log.info("the start deleted a team's unchanged copy of a built-in skill, so the team reads the organization's skill", { ...meta, ...outcome.counts });
    }
  }

  /**
   * `write_skill`: a new skill of the agent's team, or a new version of one.
   *
   * The checks are the studio's: the frontmatter, the size and a relative path. A slug of another team or of the
   * organization is refused, so an agent never changes what another team reads. With no rule, the version is
   * written at once. A rule with the act `change_skill` holds the write on an `approve` request, and the yes writes
   * it. A second write while the request waits puts the new files on the same request. The version keeps the task
   * of the run, also when the yes writes it. The lead's change of a stage skill on the task of the step
   * `how-each-stage-is-done` is not held: the sections are the team's own work.
   *
   * `files` is every file, or for `edit_skill` the change that makes them from the files it reads.
   */
  async function writeByAgentWith(companyId: string, author: { agentId: string; taskId: string | null; runId: string | null }, input: AgentWriteInput, options: { tool: SkillTool }): Promise<{ held: boolean; result: AgentSkillWriteResult }> {
    const teamId = await requireTeamOfAgent(companyId, author.agentId, options.tool);
    checkSummary(input.reason);
    const checkSlug = (files: SkillFile[]) => {
      const meta = checkFiles(files);
      if (meta.slug !== input.slug) throw new ValidationError(`The frontmatter names this skill ${meta.slug}. Give the slug ${meta.slug}, or change the name in SKILL.md.`, { field: "SKILL.md.name" });
    };
    if (Array.isArray(input.files)) checkSlug(input.files);
    // Each team owns its skills. A slug is free for the team when the team has no skill of that slug. A write of a
    // built-in slug changes the skill that the team reads, so its base is the organization's skill.
    const base = await baseOfAgentWrite(db, companyId, teamId, input.slug);
    const context = await skillContext(companyId,teamId,author.taskId);
    if (base && input.reviewVersion === undefined && !selectedFiles(base,await filesOf(base.currentVersionId),context))
      throw new NotFoundError("No such team skill.", {slug:input.slug});
    if (!Array.isArray(input.files) && !base) throw new NotFoundError(`Your team has no skill ${input.slug}. edit_skill changes a skill of your team. write_skill adds a skill.`, { slug: input.slug });
    // A new skill goes to the agent that wrote it, unless the agent gives who gets it. A built-in skill gets no
    // holder, because every agent reads it.
    const agentIds = input.agentIds ? [...new Set(input.agentIds)] : base ? null : [author.agentId];
    if (agentIds && agentIds.length > 0) {
      const verdict = evaluate(await policyOf(companyId), { slug: input.slug, origin: base?.origin ?? "authored" });
      if (!verdict.allowed) throw new ConflictError(verdict.reason ?? "Not allowed", { field: "agentIds" });
      await requireAgentsOfTeam(db, companyId, teamId, input.slug, agentIds);
    }
    const link = linkOf(input);
    await reasonColumnsOf(db, companyId, link);
    // The checkpoint of a getting-started step shows the boss the stage skills that the lead writes on its task.
    const mayHold = !(await shownAtStepCheckpoint(companyId, author, input.slug));

    const outcome = await db.transaction(async (tx) => {
      await authorizeMutation(tx, { kind: "agent", id: author.agentId, runId: author.runId ?? undefined }, { companyId, standing: true });
      // A second ask of the same write keeps the place of the request that waits.
      const waiting = await findOpenSkillWrite(tx, companyId, teamId, input.slug, true);
      const hold = mayHold && deps.requests ? await skillChangeRule(tx, companyId, teamId, waiting ? placeOfRequest(waiting.payload) : NEW_ACT) : null;
      /*
       * An edit reads the files it changes on this transaction, with the skill locked, so 2 edits at once take turns
       * and neither loses the other. A held edit changes the files of the request that waits. An edit that is not held
       * changes the current version and leaves a waiting request as it is: the boss has not approved its files.
       */
      let files: SkillFile[];
      if (Array.isArray(input.files)) files = input.files;
      else {
        const current = await lockedBaseOfAgentWrite(tx, companyId, teamId, input.slug);
        const version = await filesOf(current.currentVersionId,tx);
        const visible = input.reviewVersion === undefined ? selectedFiles(current,version,context)?.files : version;
        if (!visible) throw new NotFoundError("No such team skill.", {slug:input.slug});
        files = input.files(hold && waiting ? ((waiting.payload as unknown as ApprovePayload).effect as HeldSkillWrite).files : visible);
        checkSlug(files);
      }
      const write: HeldSkillWrite = { kind: "write_skill", ...(input.reviewVersion !== undefined ? { reviewVersion: input.reviewVersion } : {}), teamId, slug: input.slug, files, agentIds, reason: input.reason.trim(), agentId: author.agentId, ...(author.taskId ? { taskId: author.taskId } : {}), ...link };
      if (!hold || !deps.requests) return { written: await applyAgentWriteWithin(tx, companyId, write), request: null, ruleText: null };
      const proposalBase = await baseOfAgentWrite(tx, companyId, teamId, input.slug)
        ? await lockedBaseOfAgentWrite(tx, companyId, teamId, input.slug)
        : null;
      write.proposedAt = new Date().toISOString();
      write.baselineVersionId = proposalBase?.currentVersionId ?? null;
      await checkAgentCatalogReview(tx, proposalBase?.id, author.agentId, author.taskId, input.reviewVersion);
      const [agent] = await tx.select({ name: agents.name }).from(agents).where(eq(agents.id, author.agentId)).limit(1);
      const who = agent?.name ?? "An agent";
      const title = (base ? `${who} wants to change the skill ${input.slug}` : `${who} wants to add the skill ${input.slug}`).slice(0, 200);
      const detail = `${base ? "The change" : "The new skill"}: ${write.reason}\n\nThe rule says: ${hold.rule.text}`;
      const previousBody = proposalBase ? filesAsText(await filesOf(proposalBase.currentVersionId, tx)) : null;
      const payload: ApprovePayload = { title, detail, effect: write, ruleId: hold.rule.id, ...(hold.rule.samplePlace !== null ? { samplePlace: hold.rule.samplePlace } : {}), subject: { kind: "document", title: `The skill ${input.slug}`, body: filesAsText(files), previousBody, documentId: null } };
      const { interaction: request } = await deps.requests.governWithin(tx, companyId, {
        kind: "skill", open: waiting, actor: { kind: "agent", id: author.agentId }, runId: author.runId,
        businessFunctionId: hold.functionIds.length === 1 ? hold.functionIds[0]! : null, payload,
      });
      return { written: null, request, ruleText: hold.rule.text };
    });

    if (outcome.written) {
      log.info("an agent wrote a skill", { companyId, agentId: author.agentId, teamId, slug: input.slug, versionNumber: outcome.written.versionNumber });
      return { held: false, result: { skill: await written(companyId, outcome.written.skillId), request: null, message: null } };
    }
    log.info("a rule held an agent's skill change", { companyId, agentId: author.agentId, teamId, slug: input.slug, requestId: outcome.request!.id });
    const message = `The change to ${input.slug} waits for the boss. The rule says: ${outcome.ruleText} The boss reads your reason and the change on the request. You are woken when the boss decides. Go on with your other work.`;
    const { id, taskId: requestTaskId, status, title } = outcome.request!;
    return { held: true, result: { skill: base ? await written(companyId, base.id) : null, request: { id, taskId: requestTaskId, status, title }, message } };
  }

  /**
   * The skill that an agent's write of a slug changes, locked to the end of the transaction. A write that waited on
   * the lock of the organization's skill can find the team's copy that the other write made, so it reads the base
   * again after the lock and locks that row too.
   */
  async function lockedBaseOfAgentWrite(tx: Executor, companyId: string, teamId: string, slug: string): Promise<SkillRow> {
    for (;;) {
      const base = await baseOfAgentWrite(tx, companyId, teamId, slug);
      if (!base) throw new NotFoundError(`Your team has no skill ${slug}. edit_skill changes a skill of your team. write_skill adds a skill.`, { slug });
      const [locked] = await tx.select().from(skills).where(eq(skills.id, base.id)).for("update");
      const again = await baseOfAgentWrite(tx, companyId, teamId, slug);
      if (locked && again?.id === locked.id) return locked;
    }
  }

  /**
   * True when the write is the lead's change of a stage skill on the task of the getting-started step
   * `how-each-stage-is-done`. The sections are the team's own work, so no rule holds the change.
   * Each other write on that task is held as usual.
   */
  async function shownAtStepCheckpoint(companyId: string, author: { agentId: string; taskId: string | null }, slug: string): Promise<boolean> {
    if (!author.taskId) return false;
    const [step] = await db
      .select({ businessFunctionId: functionPathSteps.businessFunctionId })
      .from(functionPathSteps)
      .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.taskId, author.taskId), eq(functionPathSteps.stepKey, STEP_THAT_SHOWS_EACH_SKILL), eq(functionPathSteps.status, "open")))
      .limit(1);
    if (!step) return false;
    if ((await leadOfFunction(db, companyId, step.businessFunctionId)) !== author.agentId) return false;
    const [fn] = await db.select({ pipelineId: businessFunctions.pipelineId }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, step.businessFunctionId))).limit(1);
    const ofTypes = await db.select({ pipelineId: deliverableTypes.pipelineId }).from(deliverableTypes).where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, step.businessFunctionId)));
    const pipelineIds = [...new Set([fn?.pipelineId, ...ofTypes.map((row) => row.pipelineId)].filter((id): id is string => !!id))];
    if (pipelineIds.length === 0) return false;
    const [stage] = await db
      .select({ id: pipelineStages.id })
      .from(pipelineStages)
      .innerJoin(skills, eq(skills.id, pipelineStages.skillId))
      .where(and(eq(pipelineStages.companyId, companyId), inArray(pipelineStages.pipelineId, pipelineIds), eq(skills.slug, slug)))
      .limit(1);
    return stage !== undefined;
  }

  const service = {
    // ---- the skills an agent reads ----

    /**
     * The skills in an agent's prompt: the enabled ones it has been given, plus whatever those require,
     * in a stable order with no repeats. The run of a stage task also gets the skill of its stage. A run that writes the
     * task of a next stage gets the skill of that stage.
     *
     * `requires` is resolved here and not when the skill is given, because the required skill may be
     * installed later or updated to require something new, and a prompt built from a stale resolution is
     * a prompt with a hole in it.
     */
    async forAgent(companyId: string, agentId: string, run?: { functionId?: string | null; skillMode?: RunPolicy["skillMode"]; routineId?: string | null; stageSkillId?: string | null; nextStageSkillIds?: readonly string[] }): Promise<PromptSkill[]> {
      const teamId = await teamOfAgent(db, companyId, agentId);
      // The skills of the agent's team given to the agent, and the organization skills a person gave it.
      const given = await db
        .select({ skill: skills })
        .from(agentSkills)
        .innerJoin(skills, eq(skills.id, agentSkills.skillId))
        .where(and(eq(agentSkills.agentId, agentId), eq(skills.companyId, companyId), eq(skills.enabled, true), readableBy(teamId)));
      // Plan 2026-11-24, Part B: the run of a routine's task reads the routine's skills too. The scope is the agent's
      // team, so a skill of another team does not reach the run when a person moves the task to this agent.
      if (run?.routineId) {
        given.push(
          ...(await db
            .select({ skill: skills })
            .from(routineSkills)
            .innerJoin(skills, eq(skills.id, routineSkills.skillId))
            .where(and(eq(routineSkills.routineId, run.routineId), eq(skills.companyId, companyId), eq(skills.enabled, true), readableBy(teamId)))),
        );
      }
      // The skill of the task's stage. The run reads it from the stage each time, so an open task gets the skill that
      // the stage has today. It follows the stage: the route that sets it accepts a skill of the function's team or of
      // the organization, and the run then has it, whichever team the agent on the task is in.
      const [ofStage] = run?.stageSkillId ? await db.select().from(skills).where(and(eq(skills.id, run.stageSkillId), eq(skills.companyId, companyId), eq(skills.enabled, true))) : [];
      if (ofStage) given.push({ skill: ofStage });
      // The skills of the next stages whose task this run writes. The stage holds 1 row, so a team's edited copy is the one
      // the run reads. 2 rows of 1 slug cannot both be files of the run: the first stage keeps the slug.
      const nextIds = [...new Set(run?.nextStageSkillIds ?? [])];
      const ofNext = (nextIds.length > 0 ? await db.select().from(skills).where(and(inArray(skills.id, nextIds), eq(skills.companyId, companyId), eq(skills.enabled, true))) : [])
        .sort((a, b) => nextIds.indexOf(a.id) - nextIds.indexOf(b.id))
        .filter((row, at, rows) => rows.findIndex((first) => first.slug === row.slug) === at);
      for (const skill of ofNext) given.push({ skill });
      const ofNextIds = new Set(ofNext.map((skill) => skill.id));
      // The skills that every agent reads, beside the skills that this agent holds.
      const every = await skillsOfEveryAgent(db, companyId, teamId, catalog, log);
      for (const skill of every) given.push({ skill });
      if (given.length === 0) return [];
      const everyById = new Map(every.map((skill) => [skill.id, skill]));
      // A testing skill needs a function of the agent's team with testing on.
      const tests = teamId
        ? (await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId), eq(businessFunctions.hasArms, true))).limit(1)).length > 0
        : false;
      const all = await db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.enabled, true), readableBy(teamId)));
      // A skill of a stage's team can require another skill of that team. The agent's own team wins on a slug that both have.
      const stageTeams = new Set([ofStage, ...ofNext].flatMap((row) => (row?.teamId && row.teamId !== teamId ? [row.teamId] : [])));
      for (const stageTeam of stageTeams) all.push(...(await db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.enabled, true), eq(skills.teamId, stageTeam)))).filter((row) => !all.some((have) => have.slug === row.slug && have.teamId !== null)));
      const bySlug = bySlugFor(all);
      const ordered: SkillRow[] = [];
      const seen = new Set<string>();
      const context = await skillContext(companyId,teamId,null,run?.functionId);
      const bodies = new Map<string, { body:string; description:string; requires:string[]; files:SkillFile[]; variant:boolean }>();
      const read = async (row: SkillRow) => {
        const cached = bodies.get(row.id);
        if (cached) return cached;
        const selected = selectedFiles(row,await filesOf(row.currentVersionId),context);
        if (!selected) return null;
        const main = selected.files.find(file => file.path === "SKILL.md");
        let body = main?.body.trim() ?? "";
        let requires: string[] = [];
        if (main) {
          try {
            const parsed = parseSkillMarkdown(main.body);
            body = parsed.body.trim();
            requires = parsed.frontmatter.requires;
          } catch { /* Preserve unparsed organization text. */ }
        }
        const result = {...selected, body, requires};
        bodies.set(row.id,result);
        return result;
      };
      // Requirements come first, so a skill that builds on another reads after it.
      const visit = async (row: SkillRow, depth: number) => {
        if (seen.has(row.id) || depth > 10) return;
        seen.add(row.id);
        const data = await read(row);
        if (!data) return;
        const { requires } = data;
        for (const slug of requires) {
          const required = bySlug.get(slug);
          if (required) await visit(required, depth + 1);
        }
        ordered.push(row);
      };
      const roots = bySlugFor(given.map((entry) => entry.skill));
      // A stage's skill is the skill of its slug in this run, also when the agent holds another skill of that slug. The
      // skill of the task's own stage wins over the skill of a next stage.
      for (const row of ofNext) roots.set(row.slug, row);
      if (ofStage) roots.set(ofStage.slug, ofStage);
      for (const skill of [...roots.values()].sort((a, b) => a.slug.localeCompare(b.slug))) {
        if (!tests && TESTING_SKILLS.includes(skill.slug)) continue;
        await visit(skill, 0);
      }
      const out: PromptSkill[] = [];
      for (const row of ordered) {
        if (run?.skillMode === "lookback" && row.slug !== "reviewing-a-completed-work-product") continue;
        const {body,description,files:version,variant} = bodies.get(row.id)!;
        const files = version.filter(file => file.path !== "SKILL.md");
        const mark = everyById.get(row.id);
        out.push({ slug: row.slug, body, description, files, ...(variant ? {variant:true as const} : {}), ...(row.id === ofStage?.id ? { ofStage: true as const } : {}), ...(ofNextIds.has(row.id) ? { nextStageSkillId: row.id } : {}), ...(mark?.builtIn ? { builtIn: true as const } : {}), ...(mark?.always ? { always: true as const } : {}) });
      }
      return out;
    },

    // ---- the skills an agent changes: Part C ----

    /**
     * `list_skills`: the skills of the agent's team, each with its version and the agents that have it. Then each
     * organization skill that every agent reads, when the team has no copy of its slug. An agent on no team gets
     * only those organization skills.
     */
    async listForTeamOfAgent(companyId: string, agentId: string, taskId?: string | null): Promise<TeamSkillList> {
      const teamId = await teamOfKnownAgent(companyId, agentId);
      const own = teamId ? await db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId))) : [];
      const every = (await skillsOfEveryAgent(db, companyId, teamId, catalog, log)).filter((skill) => skill.teamId === null);
      const context = await skillContext(companyId,teamId,taskId);
      const visible: SkillRow[] = [];
      for (const row of [...own,...every]) {
        const selected = selectedFiles(row,(context.mode === "direct" || context.foreign.has(row.id)) && row.origin === "catalog" ? await filesOf(row.currentVersionId) : [],context);
        if (selected) visible.push({...row,description:selected.description});
      }
      return { items: await assemble(visible.sort((a, b) => a.slug.localeCompare(b.slug)), null) };
    },

    /**
     * `get_skill` with no path: one skill of the agent's team at the current version or at the version named. The
     * answer has the text of `SKILL.md`, and the path and the size of each other file. With no skill of the team,
     * the organization skill of that slug that every agent reads. An agent on no team reads only such an
     * organization skill.
     */
    async readForAgent(companyId: string, agentId: string, slug: string, versionNumber?: number, taskId?: string | null): Promise<TeamSkillRead> {
      const { detail, files, versionNumber: read } = await versionForAgent(companyId, agentId, slug, versionNumber, taskId);
      const { files: _files, ...skill } = detail;
      const main = files.find((file) => file.path === "SKILL.md");
      if (!main) throw new NotFoundError(`The skill ${slug} has no SKILL.md at version ${read}.`, { slug, versionNumber: read });
      return { ...skill, versionNumber: read, file: main, otherFiles: sizesOf(files.filter((file) => file !== main)) };
    },

    async catalogFileForAgent(companyId: string, agentId: string, slug: string, source: "base" | "incoming", path: string) {
      const teamId = await teamOfKnownAgent(companyId, agentId);
      const skill = teamId ? await teamRow(db, companyId, teamId, slug) : null;
      const review = skill ? await pendingReview(db, skill.id, { kind: "agent", id: agentId }) : undefined;
      const data = review?.[source];
      const file = data?.files.find(f => f.path === path);
      if (!data || !file) throw new NotFoundError("No such catalog review file is available to you.", { slug, path });
      return { source, digest: data.digest, file, paths: data.files.map(f => f.path) };
    },

    /** `get_skill` with a path: one file of the skill that `readForAgent` reads. */
    async readFileForAgent(companyId: string, agentId: string, slug: string, path: string, versionNumber?: number, taskId?: string | null): Promise<TeamSkillFileRead> {
      const { files, versionNumber: read } = await versionForAgent(companyId, agentId, slug, versionNumber, taskId);
      const file = files.find((entry) => entry.path === path);
      if (!file) throw new NotFoundError(`The skill ${slug} has no file ${path} at version ${read}. Its files: ${files.map((entry) => entry.path).join(", ")}.`, { slug, path, versionNumber: read });
      return { slug, versionNumber: read, file };
    },

    /** `write_skill`: see `writeByAgentWith`. */
    async writeByAgent(companyId: string, author: { agentId: string; taskId: string | null; runId: string | null }, input: AgentSkillWrite): Promise<{ held: boolean; result: AgentSkillWriteResult }> {
      return writeByAgentWith(companyId, author, input, { tool: "write_skill" });
    },

    /**
     * `edit_skill`: 1 change of 1 file of a skill of the agent's team, as a new version with the reason. The change
     * is made on the files of a change that waits for the boss, else on the current version. The first change of a
     * built-in slug makes the team's copy, as `write_skill` does. The written files go through `write_skill`, so a
     * rule with the act `change_skill` holds the whole skill after the change. A change made on the task of the
     * getting-started step `how-each-stage-is-done` is not held: the sections are the team's own work.
     */
    async editByAgent(companyId: string, author: { agentId: string; taskId: string | null; runId: string | null }, slug: string, input: AgentSkillEdit): Promise<{ held: boolean; result: AgentSkillWriteResult }> {
      const { file: path, mode: _mode, find: _find, text: _text, ...rest } = input;
      const edit = (files: SkillFile[]): SkillFile[] => {
        const file = files.find((one) => one.path === path);
        if (!file) throw new NotFoundError(`The skill ${slug} has no file ${path}. Its files: ${files.map((one) => one.path).join(", ")}.`, { slug, file: path });
        const body = editedBody(file.body, input);
        return files.map((one) => (one === file ? { path: one.path, body } : one));
      };
      return writeByAgentWith(companyId, author, { ...rest, slug, files: edit }, { tool: "edit_skill" });
    },

    /** Part C2: the yes to a held skill change writes it, on the deciding transaction. */
    async applyHeldWriteWithin(tx: Executor, companyId: string, write: HeldSkillWrite): Promise<string> {
      const { kind: _kind, ...rest } = write;
      return (await applyAgentWriteWithin(tx, companyId, rest)).versionId;
    },

    // ---- skills ----

    /** Every skill of the organization, or the skills of one team. */
    async list(companyId: string, userId: string | null, filter: { teamId?: string | undefined } = {}): Promise<Skill[]> {
      await requireCompany(companyId);
      const where = filter.teamId ? and(eq(skills.companyId, companyId), eq(skills.teamId, filter.teamId)) : eq(skills.companyId, companyId);
      return assemble(await db.select().from(skills).where(where).orderBy(asc(skills.slug)), userId);
    },

    async get(companyId: string, skillId: string, userId: string | null): Promise<SkillDetail> {
      const row = await loadRow(companyId, skillId);
      const summary = await one(companyId, skillId, userId);
      const given = await db.select({ agentId: agentSkills.agentId }).from(agentSkills).where(eq(agentSkills.skillId, skillId));
      const versions = await db.select({
        versionNumber: skillVersions.versionNumber, declaredVersion: skillVersions.declaredVersion, summary: skillVersions.summary,
        authorKind: skillVersions.authorKind, authorId: skillVersions.authorId, createdAt: skillVersions.createdAt,
        acceptedVersion: sql<string | null>`${skillVersions.catalogBase}->>'version'`,
        digest: sql<string | null>`${skillVersions.catalogBase}->>'digest'`,
      }).from(skillVersions).where(eq(skillVersions.skillId, skillId)).orderBy(desc(skillVersions.versionNumber));
      return {
        ...summary,
        ...(userId ? { catalogReview: await pendingReview(db, skillId, { kind: "user", id: userId }) } : {}),
        files: await filesOf(row.currentVersionId),
        agentIds: given.map((entry) => entry.agentId),
        versions: versions.map((version) => ({
          versionNumber: version.versionNumber,
          ...(version.digest ? { acceptedCatalog: { version: version.acceptedVersion, digest: version.digest } } : {}),
          declaredVersion: version.declaredVersion,
          summary: version.summary,
          author: version.authorKind && version.authorId ? ({ kind: version.authorKind, id: version.authorId } as Actor) : null,
          createdAt: version.createdAt.toISOString(),
        })),
      };
    },

    async filesAt(companyId: string, skillId: string, versionNumber: number): Promise<SkillFile[]> {
      await loadRow(companyId, skillId);
      const [version] = await db.select({ id: skillVersions.id }).from(skillVersions).where(and(eq(skillVersions.skillId, skillId), eq(skillVersions.versionNumber, versionNumber))).limit(1);
      if (!version) throw new NotFoundError("Version not found", { versionNumber });
      return filesOf(version.id);
    },

    /** Written here. The slug is the frontmatter's name, and there is no field beside it to disagree with. */
    async create(companyId: string, input: SkillWrite, actor: RequestActor | null, options: { teamId?: string | null } = {}): Promise<SkillDetail> {
      await requireCompany(companyId);
      checkSummary(input.summary);
      const meta = checkFiles(input.files);
      const id = newId();
      try {
        await db.transaction(async (tx) => {
          await tx.insert(skills).values({ id, companyId, teamId: options.teamId ?? null, slug: meta.slug, name: meta.name, description: meta.description, origin: "authored", tags: meta.tags, license: meta.license, createdByKind: actor?.kind ?? null, createdById: actor?.id ?? null });
          await writeVersion(tx, companyId, id, input.files, meta, input.summary ?? "Created", actor);
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError(`A skill called ${meta.slug} already exists`, { field: "SKILL.md.name" });
        throw err;
      }
      return service.get(companyId, id, actor?.kind === "user" ? actor.id : null);
    },

    /**
     * A new version of the files.
     *
     * The frontmatter's name must still be the skill's slug: renaming is its own act (`rename`), because a
     * rename changes the address every agent and every prompt knows the skill by and must not happen by
     * accident while editing a description.
     */
    async write(companyId: string, skillId: string, input: SkillWrite, actor: RequestActor | null): Promise<SkillDetail> {
      const row = await loadRow(companyId, skillId);
      checkSummary(input.summary);
      const meta = checkFiles(input.files);
      if (meta.slug !== row.slug) throw new ValidationError(`The frontmatter names this skill ${meta.slug}; it is ${row.slug}. Rename it first.`, { field: "SKILL.md.name" });
      await db.transaction(async (tx) => {
        const result = await writeVersion(tx, companyId, skillId, input.files, meta, input.summary ?? null, actor);
        if (await acceptCatalogReview(tx, deps, companyId, skillId, result.versionId, actor, null, input.resolveCatalogReview)) {
          const latest = await installedUpstream(tx, skillId, row.originRef ?? row.slug);
          if (latest) await upgradeCatalogCopy(tx, deps, companyId, skillId, latest);
        }
      });
      return service.get(companyId, skillId, actor?.kind === "user" ? actor.id : null);
    },

    async patch(companyId: string, skillId: string, input: { enabled?: boolean | undefined }, userId: string | null): Promise<Skill> {
      const row = await loadRow(companyId, skillId);
      if (input.enabled === false) refuseForABuiltInSkill(row, "turn it off");
      if (input.enabled === false) await refuseWhileAStageUsesIt(companyId, skillId, "turn it off");
      if (input.enabled !== undefined) await db.update(skills).set({ enabled: input.enabled, updatedAt: now() }).where(eq(skills.id, skillId));
      return one(companyId, skillId, userId);
    },

    /** The address changes, and the `SKILL.md` is rewritten to match, as a version. */
    async rename(companyId: string, skillId: string, slug: string, actor: RequestActor | null): Promise<SkillDetail> {
      const row = await loadRow(companyId, skillId);
      refuseForABuiltInSkill(row, "rename it");
      const files = await filesOf(row.currentVersionId);
      const renamed = withSkillSlug(files, slug);
      const meta = checkFiles(renamed);
      if (meta.slug !== slug) throw new ValidationError("Could not rewrite the frontmatter's name", { field: "SKILL.md.name" });
      try {
        await db.transaction(async (tx) => {
          await tx.update(skills).set({ slug, updatedAt: now() }).where(eq(skills.id, skillId));
          await writeVersion(tx, companyId, skillId, renamed, meta, `Renamed from ${row.slug}`, actor);
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError(`A skill called ${slug} already exists`, { field: "slug" });
        throw err;
      }
      return service.get(companyId, skillId, actor?.kind === "user" ? actor.id : null);
    },

    async remove(companyId: string, skillId: string): Promise<void> {
      refuseForABuiltInSkill(await loadRow(companyId, skillId), "delete it");
      await refuseWhileAStageUsesIt(companyId, skillId, "delete it");
      await db.delete(skills).where(and(eq(skills.companyId, companyId), eq(skills.id, skillId)));
    },

    /**
     * The `SKILL.md` of 2 versions of a skill, part by part. `against` is the earlier text. Each part is same,
     * changed, added or removed, and a changed part has both texts.
     */
    async compare(companyId: string, skillId: string, versionNumber: number, against: number): Promise<SkillVersionCompare> {
      const textAt = async (n: number) => (await service.filesAt(companyId, skillId, n)).find((file) => file.path === "SKILL.md")?.body ?? "";
      return { skillId, versionNumber, against, parts: compareParts(await textAt(against), await textAt(versionNumber)) };
    },

    /**
     * A person goes back to a version. The files of that version become a new version, so the history keeps each
     * step. The new version goes through the checks of an edit by a person. The current version is refused.
     */
    async reset(companyId: string, skillId: string, versionNumber: number, actor: RequestActor | null): Promise<SkillDetail> {
      const files = await service.filesAt(companyId, skillId, versionNumber);
      const row = await loadRow(companyId, skillId);
      const [current] = row.currentVersionId ? await db.select({ versionNumber: skillVersions.versionNumber }).from(skillVersions).where(eq(skillVersions.id, row.currentVersionId)).limit(1) : [];
      if (current?.versionNumber === versionNumber) throw new ConflictError(`Version ${versionNumber} is the current version. Give an earlier version.`, { field: "versionNumber", versionNumber });
      if (checkFiles(files).slug !== row.slug) throw new ConflictError("That version was written under a different name", { field: "versionNumber" });
      return service.write(companyId, skillId, { files, summary: `Reset to version ${versionNumber}` }, actor);
    },

    /**
     * A copy, written here, under a new name.
     *
     * The fork is `authored` whatever the original was: once copied it is this company's to edit, and an
     * update to the catalog entry it came from must not silently overwrite somebody's changes.
     */
    async fork(companyId: string, skillId: string, slug: string, actor: RequestActor | null): Promise<SkillDetail> {
      const row = await loadRow(companyId, skillId);
      const files = (await filesOf(row.currentVersionId)).map((file) => (file.path === "SKILL.md" ? { ...file, body: file.body.replace(/^(---\n(?:[\s\S]*?\n)?name:\s*)[^\n]+/, `$1${slug}`) } : file));
      // The copy stays in the team of the original.
      return service.create(companyId, { files, summary: `Forked from ${row.slug}` }, actor, { teamId: row.teamId });
    },

    /** Whether a fork under this name would land: the studio asks before offering the button. */
    async forkPrecheck(companyId: string, slug: string): Promise<{ ok: boolean; reason: string | null }> {
      const [taken] = await db.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, slug))).limit(1);
      return taken ? { ok: false, reason: `A skill called ${slug} already exists` } : { ok: true, reason: null };
    },

    // ---- who has it ----

    /** The whole set, like a task's labels: an add-and-remove pair would make two requests disagree. */
    async putAgents(companyId: string, skillId: string, agentIds: string[], userId: string | null): Promise<SkillDetail> {
      const row = await loadRow(companyId, skillId);
      const policy = await policyOf(companyId);
      const verdict = evaluate(policy, row);
      if (!verdict.allowed && agentIds.length > 0) throw new ConflictError(verdict.reason ?? "Not allowed", { field: "agentIds" });
      const unique = [...new Set(agentIds)];
      if (unique.length > 0) {
        const known = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.companyId, companyId), inArray(agents.id, unique)));
        if (known.length !== unique.length) throw new NotFoundError("One of those agents is not in this organization", { field: "agentIds" });
      }
      await requireTeamAgents(companyId, row, unique);
      await db.transaction(async (tx) => {
        await tx.delete(agentSkills).where(eq(agentSkills.skillId, skillId));
        if (unique.length > 0) await tx.insert(agentSkills).values(unique.map((agentId) => ({ agentId, skillId })));
      });
      return service.get(companyId, skillId, userId);
    },

    /** Everything an agent has, from the agent's side: the Skills section on the agent page. */
    async forAgentList(companyId: string, agentId: string, userId: string | null): Promise<AgentSkillList> {
      await requireAgent(companyId, agentId);
      const teamId = await teamOfAgent(db, companyId, agentId);
      const rows = await db.select({ skill: skills }).from(agentSkills).innerJoin(skills, eq(skills.id, agentSkills.skillId)).where(and(eq(agentSkills.agentId, agentId), eq(skills.companyId, companyId), readableBy(teamId)));
      const given = rows.map((entry) => entry.skill).sort((a, b) => a.slug.localeCompare(b.slug));
      // The same walk the prompt makes: an enabled skill's requirements, and theirs, up to ten deep.
      const all = await db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.enabled, true), readableBy(teamId)));
      const bySlug = bySlugFor(all);
      const givenIds = new Set(given.map((row) => row.id));
      const requiredBy = new Map<string, Set<string>>();
      const requiresOf = async (row: SkillRow): Promise<string[]> => {
        const main = (await filesOf(row.currentVersionId)).find((file) => file.path === "SKILL.md");
        if (!main) return [];
        try {
          return parseSkillMarkdown(main.body).frontmatter.requires;
        } catch {
          return [];
        }
      };
      for (const root of given.filter((row) => row.enabled)) {
        const seen = new Set<string>([root.id]);
        const walk = async (row: SkillRow, depth: number) => {
          if (depth > 10) return;
          for (const slug of await requiresOf(row)) {
            const needed = bySlug.get(slug);
            if (!needed || seen.has(needed.id)) continue;
            seen.add(needed.id);
            if (!givenIds.has(needed.id)) requiredBy.set(needed.id, (requiredBy.get(needed.id) ?? new Set()).add(root.slug));
            await walk(needed, depth + 1);
          }
        };
        await walk(root, 0);
      }
      // The skills that every agent reads. A skill that the agent also holds stays in `items`.
      const every = (await skillsOfEveryAgent(db, companyId, teamId, catalog, log)).filter((skill) => !givenIds.has(skill.id));
      const everyIds = new Set(every.map((skill) => skill.id));
      const required = [...bySlug.values()].filter((row) => requiredBy.has(row.id) && !everyIds.has(row.id)).sort((a, b) => a.slug.localeCompare(b.slug));
      const assembledRequired = await assemble(required, userId);
      return {
        items: await assemble(given, userId),
        required: assembledRequired.map((skill) => ({ skill, requiredBy: [...(requiredBy.get(skill.id) ?? [])].sort() })),
        everyAgent: await assemble(every, userId),
      };
    },

    /** Give one skill to one agent. The policy decides, as it does for the whole set. */
    async giveToAgent(companyId: string, agentId: string, skillId: string, userId: string | null): Promise<AgentSkillList> {
      await requireAgent(companyId, agentId);
      const row = await loadRow(companyId, skillId);
      const verdict = evaluate(await policyOf(companyId), row);
      if (!verdict.allowed) throw new ConflictError(verdict.reason ?? "Not allowed", { field: "skillId" });
      await requireTeamAgents(companyId, row, [agentId]);
      await db.insert(agentSkills).values({ agentId, skillId }).onConflictDoNothing();
      return service.forAgentList(companyId, agentId, userId);
    },

    /** Take one skill away from one agent. The skill stays for everyone else. */
    async takeFromAgent(companyId: string, agentId: string, skillId: string, userId: string | null): Promise<AgentSkillList> {
      await requireAgent(companyId, agentId);
      await loadRow(companyId, skillId);
      await db.delete(agentSkills).where(and(eq(agentSkills.agentId, agentId), eq(agentSkills.skillId, skillId)));
      return service.forAgentList(companyId, agentId, userId);
    },

    async audit(companyId: string): Promise<{ skillId: string; slug: string; agentIds: string[] }[]> {
      await requireCompany(companyId);
      const rows = await db.select({ skillId: skills.id, slug: skills.slug, agentId: agentSkills.agentId }).from(skills).leftJoin(agentSkills, eq(agentSkills.skillId, skills.id)).where(eq(skills.companyId, companyId)).orderBy(asc(skills.slug));
      const out = new Map<string, { skillId: string; slug: string; agentIds: string[] }>();
      for (const row of rows) {
        const entry = out.get(row.skillId) ?? { skillId: row.skillId, slug: row.slug, agentIds: [] };
        if (row.agentId) entry.agentIds.push(row.agentId);
        out.set(row.skillId, entry);
      }
      return [...out.values()];
    },

    // ---- stars and comments ----

    async star(companyId: string, skillId: string, userId: string, on: boolean): Promise<Skill> {
      await loadRow(companyId, skillId);
      if (on) await db.insert(skillStars).values({ skillId, userId }).onConflictDoNothing();
      else await db.delete(skillStars).where(and(eq(skillStars.skillId, skillId), eq(skillStars.userId, userId)));
      return one(companyId, skillId, userId);
    },

    async comments(companyId: string, skillId: string): Promise<SkillComment[]> {
      await loadRow(companyId, skillId);
      const rows = await db.select().from(skillComments).where(eq(skillComments.skillId, skillId)).orderBy(asc(skillComments.createdAt));
      return rows.map((row) => ({ id: row.id, body: row.body, author: row.authorKind && row.authorId ? ({ kind: row.authorKind, id: row.authorId } as Actor) : null, createdAt: row.createdAt.toISOString() }));
    },

    async comment(companyId: string, skillId: string, body: string, actor: RequestActor | null): Promise<SkillComment[]> {
      await loadRow(companyId, skillId);
      await db.insert(skillComments).values({ id: newId(), companyId, skillId, body, authorKind: actor?.kind ?? null, authorId: actor?.id ?? null });
      return service.comments(companyId, skillId);
    },

    async deleteComment(companyId: string, skillId: string, commentId: string): Promise<void> {
      const deleted = await db.delete(skillComments).where(and(eq(skillComments.companyId, companyId), eq(skillComments.skillId, skillId), eq(skillComments.id, commentId))).returning({ id: skillComments.id });
      if (deleted.length === 0) throw new NotFoundError("Comment not found", { commentId });
    },

    // ---- the catalog: what the product ships, and what sources offer ----

    /**
     * Everything that could be installed, from the shipped catalog and every refreshed source, each marked
     * with whether it already is and whether what is installed is behind.
     */
    async discover(companyId: string): Promise<CatalogEntry[]> {
      await requireCompany(companyId);
      // The studio installs organization skills. A team's copy is the team's, and does not count here.
      const installed = await db.select().from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId)));
      const installedBySlug = new Map(installed.map((row) => [row.slug, row]));
      const currentVersions = await db.select({ id: skillVersions.id, declaredVersion: skillVersions.declaredVersion }).from(skillVersions).where(inArray(skillVersions.id, installed.map((row) => row.currentVersionId).filter((id): id is string => id !== null)));
      const accepted = await acceptedLabels(installed.map(row => row.id));
      const declaredById = new Map(currentVersions.map((row) => [row.id, row.declaredVersion]));
      const mark = (entry: CatalogSkill, sourceId: string | null, sourceName: string | null): CatalogEntry => {
        const have = installedBySlug.get(entry.slug);
        const declared = have?.origin === "catalog" && !sourceId && accepted.has(have.id) ? accepted.get(have.id) : have?.currentVersionId ? (declaredById.get(have.currentVersionId) ?? null) : null;
        return {
          slug: entry.slug,
          name: entry.frontmatter.name,
          description: entry.frontmatter.description,
          declaredVersion: entry.frontmatter.version ?? null,
          tags: entry.frontmatter.tags,
          requires: entry.frontmatter.requires,
          installed: have !== undefined,
          updateAvailable: have !== undefined && have.origin !== "authored" && (sourceId ? (entry.frontmatter.version ?? null) !== declared : catalogUpdateAvailable(entry.frontmatter.version ?? null, declared ?? null)),
          sourceId,
          sourceName,
        };
      };
      const out = catalog().map((entry) => mark(entry, null, null));
      for (const source of await db.select().from(skillSources).where(eq(skillSources.companyId, companyId))) {
        for (const entry of await sourceSkills(source)) out.push(mark(entry, source.id, source.name));
      }
      return out;
    },

    async preview(companyId: string, slug: string, sourceId: string | null): Promise<CatalogPreview> {
      const entries = await service.discover(companyId);
      const entry = entries.find((candidate) => candidate.slug === slug && candidate.sourceId === sourceId);
      if (!entry) throw new NotFoundError("Not in the catalog", { slug });
      const skill = sourceId ? (await sourceSkills(await loadSource(companyId, sourceId))).find((candidate) => candidate.slug === slug) : catalog().find((candidate) => candidate.slug === slug);
      if (!skill) throw new NotFoundError("Not in the catalog", { slug });
      return { entry, files: skill.files };
    },

    async eligibleIds(companyId:string, teamId:string | null, taskId:string, rows:SkillRow[]) {
      const context = await skillContext(companyId, teamId, taskId);
      const ids = new Set<string>();
      for (const row of rows) {
        if (selectedFiles(row,await filesOf(row.currentVersionId),context)) ids.add(row.id);
      }
      return ids;
    },
    installForAgentsWithin,
    reconcileRoleSkillsWithin,
    giveRoleSkillsWithin,
    giveLeadSkillsWithin,

    /**
     * The catalog entry one slug names: the general catalog first, then the skills the solution ships.
     *
     * A general skill teaches a method, and every company gets it. A skill that teaches a trade names the
     * trade, so it ships under its solution and is read only when somebody picks that solution.
     */
    entryFor(slug: string, solutionKey: string | null): CatalogSkill | null {
      const general = catalog().find((entry) => entry.slug === slug);
      if (general) return general;
      if (!solutionKey) return null;
      return solutionSkills(solutionKey).find((entry) => entry.slug === slug) ?? null;
    },

    /** Install from the shipped catalog or a source, and give it to the agents named, in one act. */
    async install(companyId: string, slug: string, sourceId: string | null, agentIds: string[], actor: RequestActor | null): Promise<SkillDetail> {
      await requireCompany(companyId);
      const policy = await policyOf(companyId);
      const origin: "catalog" | "source" = sourceId ? "source" : "catalog";
      const verdict = evaluate(policy, { slug, origin });
      if (!verdict.allowed) throw new ConflictError(verdict.reason ?? "Not allowed", { field: "slug" });
      const skill = sourceId ? (await sourceSkills(await loadSource(companyId, sourceId))).find((candidate) => candidate.slug === slug) : catalog().find((candidate) => candidate.slug === slug);
      if (!skill) throw new NotFoundError("Not in the catalog", { slug });
      const skillId = await installEntry(companyId, skill, origin, sourceId, actor);
      // Requirements come with it: a skill that needs another and arrives alone is a prompt with a hole.
      for (const required of skill.frontmatter.requires) {
        const dep = sourceId ? (await sourceSkills(await loadSource(companyId, sourceId))).find((candidate) => candidate.slug === required) : catalog().find((candidate) => candidate.slug === required);
        const [have] = await db.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, required))).limit(1);
        if (dep && !have) await installEntry(companyId, dep, origin, sourceId, actor);
      }
      if (agentIds.length > 0) await service.putAgents(companyId, skillId, agentIds, actor?.kind === "user" ? actor.id : null);
      return service.get(companyId, skillId, actor?.kind === "user" ? actor.id : null);
    },

    /** Everything the catalog has, installed and given to nobody yet. The onboarding path's one call. */
    async installCatalog(companyId: string, actor: RequestActor | null): Promise<Skill[]> {
      for (const entry of catalog()) {
        const [have] = await db.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, entry.slug))).limit(1);
        if (!have) await installEntry(companyId, entry, "catalog", null, actor);
      }
      return service.list(companyId, actor?.kind === "user" ? actor.id : null);
    },

    /** The slugs of the built-in skills, in the order of the catalog. The import of a bundle reads them. */
    builtInSlugs(): string[] {
      return builtInOf(catalog).map((entry) => entry.slug);
    },

    /**
     * The start of the server reads the shipped skills once. Answers how many there are. With no catalog, a new
     * organization gets no built-in skill, and no copy takes a shipped version. So the server does not start.
     */
    readCatalogAtStart(): number {
      try {
        return catalog().length;
      } catch (err) {
        throw new Error(`The server cannot read the shipped skills, so no agent would have a method: ${err instanceof Error ? err.message : String(err)}`);
      }
    },

    /**
     * The built-in skills of a new organization, on the transaction that makes it. So no organization exists without
     * them, and a failure here makes no organization.
     */
    async writeBuiltInWithin(tx: Executor, companyId: string): Promise<void> {
      for (const entry of builtInOf(catalog)) await installEntryWithin(tx, companyId, entry, "catalog", null, null);
    },

    /**
     * The built-in skills of 1 organization. Writes each one that the organization lacks, as an organization skill
     * from the catalog. Turns on a copy that is off. A row of the slug that exists keeps its text, whoever wrote it.
     * Answers the slugs it wrote and the slugs it turned on.
     */
    async ensureBuiltIn(companyId: string): Promise<{ written: string[]; turnedOn: string[] }> {
      const entries = builtInOf(catalog);
      const written: string[] = [];
      const turnedOn: string[] = [];
      if (entries.length === 0) return { written, turnedOn };
      const rows = await db.select().from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), inArray(skills.slug, entries.map((entry) => entry.slug))));
      for (const entry of entries) {
        const own = rows.find((row) => row.slug === entry.slug);
        if (own?.enabled) continue;
        if (own) {
          await db.update(skills).set({ enabled: true, updatedAt: now() }).where(eq(skills.id, own.id));
          turnedOn.push(entry.slug);
          log.info("a built-in skill was off, and the server turned it on", { companyId, skillId: own.id, slug: entry.slug });
          continue;
        }
        try {
          const added = await db.transaction(async tx => {
            await lockCompany(tx, companyId);
            const [present] = await tx.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, entry.slug)));
            if (present) return false;
            await installEntryWithin(tx, companyId, entry, "catalog", null, null);
            return true;
          });
          if (added) written.push(entry.slug);
        } catch (err) {
          // 2 servers that start at the same time both write the row. The second one finds it.
          if (!isUniqueViolation(err)) throw err;
        }
      }
      return { written, turnedOn };
    },

    /**
     * Upgrade each scoped catalog copy from its accepted upstream files. Separate transactions let independent
     * skills advance while conflicting copies wait for their reviewers. Older redundant team copies are cleaned up last.
     */
    async bringUpToShippedAll(): Promise<void> {
      for (const companyId of await listCompanyIds(db)) {
        try {
          const { written } = await service.ensureBuiltIn(companyId);
          for (const slug of written) log.info("the start wrote a built-in skill that the organization did not have", { companyId, slug });
          const recorded = await db.selectDistinct({ skillId: skillVersions.skillId }).from(skillVersions)
            .where(and(eq(skillVersions.companyId, companyId), isNotNull(skillVersions.catalogBase)));
          const known = new Set(recorded.map(version => version.skillId));
          for (const skill of await service.list(companyId, null)) {
            if (skill.origin !== "catalog" || skill.originRef !== skill.slug || (!skill.updateAvailable && known.has(skill.id))) continue;
            const entry = upstreamEntry(skill.slug);
            if (!entry) continue;
            try {
              const updated = await db.transaction(tx => upgradeCatalogCopy(tx, deps, companyId, skill.id, entry));
              if (updated) log.info("a skill took the shipped version", { companyId, teamId: skill.teamId, skillId: skill.id, slug: skill.slug, declaredVersion: entry.frontmatter.version });
            } catch (err) {
              log.warn("a skill could not take the shipped version", { companyId, skillId: skill.id, slug: skill.slug, reason: err instanceof Error ? err.message : String(err) });
            }
          }
          await removeUnchangedTeamCopies(companyId);
          for (const skill of (await service.list(companyId, null)).filter((row) => row.builtIn && row.edited)) {
            log.warn(LOCALLY_EDITED_BUILT_IN, { companyId, teamId: null, skillId: skill.id, slug: skill.slug, origin: skill.origin });
          }
        } catch (err) {
          log.error("could not bring the skills of an organization up to the shipped version", { companyId, error: err instanceof Error ? err.message : String(err) });
        }
      }
    },

    /**
     * The start of the server: the lead of each team gets the skills of a lead. A lead skill that ships after the
     * install of a team reaches the lead of that team here. A skill that the lead holds stays as it is. 1 team that
     * fails does not stop the others.
     */
    async giveLeadSkillsAll(): Promise<void> {
      const rows = await db.select({ id: teams.id, companyId: teams.companyId }).from(teams).where(isNotNull(teams.leadAgentId));
      for (const row of rows) {
        try {
          await db.transaction((tx) => giveLeadSkillsWithin(tx, row.companyId, row.id));
        } catch (err) {
          log.error("could not give the lead of a team the skills of a lead", { companyId: row.companyId, teamId: row.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
    },

    /**
     * The start of the server: each stage with no skill gets the skill of its step in the catalog entry. A function
     * installed before its entry gave skills to its steps gets them here. 1 function that fails does not stop the others.
     */
    async giveStageSkillsAll(): Promise<void> {
      const rows = await db.select({ id: businessFunctions.id, companyId: businessFunctions.companyId, teamId: businessFunctions.teamId, pipelineId: businessFunctions.pipelineId, solutionKey: businessFunctions.solutionKey }).from(businessFunctions).where(isNotNull(businessFunctions.pipelineId));
      for (const row of rows) {
        try {
          const given = await db.transaction((tx) => giveStageSkillsWithin(tx, row));
          if (given.length > 0) log.info("the stages of a function got the skills of their steps", { companyId: row.companyId, businessFunctionId: row.id, stageKeys: given });
        } catch (err) {
          log.error("could not give the stages of a function the skills of their steps", { companyId: row.companyId, businessFunctionId: row.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
    },

    /** Bring an installed catalog or source skill up to what upstream has now. Agents keep it; the files change. */
    async installUpdate(companyId: string, skillId: string, actor: RequestActor | null, options: { onlyIfUnedited?: boolean } = {}): Promise<SkillDetail> {
      const row = await loadRow(companyId, skillId);
      if (row.origin === "authored" && !isBuiltIn(row)) throw new ConflictError("A skill written here has nothing upstream to update from", { field: "skillId" });
      const upstream = row.sourceId ? (await sourceSkills(await loadSource(companyId, row.sourceId))).find((candidate) => candidate.slug === (row.originRef ?? row.slug)) : await installedUpstream(db, row.id, row.originRef ?? row.slug);
      if (!upstream) throw new NotFoundError("The skill this came from is no longer offered", { skillId });
      await db.transaction(async (tx) => {
        // The person takes the shipped version of a built-in skill that was written here. From now on it is a catalog
        // copy. The change of the origin and the version are 1 write, so a version that fails leaves the skill as it was.
        if (row.origin === "authored") await tx.update(skills).set({ origin: "catalog", originRef: row.slug, updatedAt: now() }).where(eq(skills.id, row.id));
        await installEntryWithin(tx, companyId, upstream, row.origin === "source" ? "source" : "catalog", row.sourceId, actor, { ...options, teamId: row.teamId, existingId: row.id });
      });
      return service.get(companyId, skillId, actor?.kind === "user" ? actor.id : null);
    },

    /**
     * Updates each skill with an update that nobody changed here. A skill a person or an agent changed keeps its
     * files, and the person updates it alone, from its own page.
     */
    async updateUnedited(companyId: string, actor: RequestActor | null): Promise<{ updated: Skill[]; skipped: Skill[]; failed: { skill: Skill; reason: string }[] }> {
      const userId = actor?.kind === "user" ? actor.id : null;
      const behind = (await service.list(companyId, userId)).filter((skill) => skill.updateAvailable);
      const updated: Skill[] = [];
      const skipped: Skill[] = behind.filter((skill) => skill.edited);
      const failed: { skill: Skill; reason: string }[] = [];
      // One skill that fails does not stop the others. Each one says why it failed.
      for (const skill of behind.filter((candidate) => !candidate.edited)) {
        try {
          await service.installUpdate(companyId, skill.id, actor, { onlyIfUnedited: true });
          updated.push(await one(companyId, skill.id, userId));
        } catch (err) {
          if (err instanceof EditedMeanwhile) {
            skipped.push(await one(companyId, skill.id, userId));
            continue;
          }
          // 2 servers that start at the same time both find the update. The first one wrote it, so this one writes nothing.
          if (err instanceof UpdatedMeanwhile) continue;
          if (!(err instanceof DomainError)) log.warn("a skill update failed", { skillId: skill.id, error: err instanceof Error ? err.message : String(err) });
          failed.push({ skill, reason: err instanceof DomainError ? err.message : "The update failed. The server log has the cause." });
        }
      }
      return { updated, skipped, failed };
    },

    // ---- sources ----

    async sources(companyId: string): Promise<SkillSource[]> {
      await requireCompany(companyId);
      const rows = await db.select().from(skillSources).where(eq(skillSources.companyId, companyId)).orderBy(asc(skillSources.name));
      return Promise.all(rows.map(toSource));
    },

    async createSource(companyId: string, input: SkillSourceCreate): Promise<SkillSource> {
      await requireCompany(companyId);
      const id = newId();
      await db.insert(skillSources).values({ id, companyId, name: input.name.trim(), remoteUrl: input.remoteUrl.trim(), branch: input.branch, subpath: input.subpath.replace(/^\/+|\/+$/g, ""), credentialKey: input.credentialKey });
      return toSource(await loadSource(companyId, id));
    },

    async patchSource(companyId: string, sourceId: string, input: SkillSourcePatch): Promise<SkillSource> {
      await loadSource(companyId, sourceId);
      const changes: Record<string, unknown> = { updatedAt: now() };
      if (input.name !== undefined) changes.name = input.name.trim();
      if (input.branch !== undefined) changes.branch = input.branch;
      if (input.subpath !== undefined) changes.subpath = input.subpath.replace(/^\/+|\/+$/g, "");
      if (input.credentialKey !== undefined) changes.credentialKey = input.credentialKey;
      await db.update(skillSources).set(changes).where(eq(skillSources.id, sourceId));
      return toSource(await loadSource(companyId, sourceId));
    },

    async removeSource(companyId: string, sourceId: string): Promise<void> {
      const deleted = await db.delete(skillSources).where(and(eq(skillSources.companyId, companyId), eq(skillSources.id, sourceId))).returning({ id: skillSources.id });
      if (deleted.length === 0) throw new NotFoundError("Source not found", { sourceId });
      await deps.git.remove(sourceId);
    },

    /**
     * Clone or fetch, and remember how it went.
     *
     * The credential is read from the vault by the key the source names and handed to git for the length
     * of the call. It is never returned, never stored on the source row, and never in a log line: a failed
     * refresh records git's sentence, which git writes without the secret because it never had it as text.
     */
    async refreshSource(companyId: string, sourceId: string): Promise<SkillSource> {
      const source = await loadSource(companyId, sourceId);
      const credential = source.credentialKey ? await deps.secrets.readValue(companyId, source.credentialKey) : null;
      try {
        const { commit } = await deps.git.refresh({ sourceId, remoteUrl: source.remoteUrl, branch: source.branch, credential });
        await db.update(skillSources).set({ lastRefreshedAt: now(), lastCommit: commit, lastError: null, updatedAt: now() }).where(eq(skillSources.id, sourceId));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        log.warn("skill source refresh failed", { companyId, sourceId, error: message });
        await db.update(skillSources).set({ lastError: message, updatedAt: now() }).where(eq(skillSources.id, sourceId));
      }
      return toSource(await loadSource(companyId, sourceId));
    },

    async sourceBranches(companyId: string, sourceId: string): Promise<string[]> {
      const source = await loadSource(companyId, sourceId);
      const credential = source.credentialKey ? await deps.secrets.readValue(companyId, source.credentialKey) : null;
      return deps.git.branches({ remoteUrl: source.remoteUrl, credential });
    },

    // ---- test inputs and runs ----

    async testInputs(companyId: string, skillId: string): Promise<SkillTestInput[]> {
      await loadRow(companyId, skillId);
      const rows = await db.select().from(skillTestInputs).where(eq(skillTestInputs.skillId, skillId)).orderBy(asc(skillTestInputs.createdAt));
      return rows.map((row) => ({ id: row.id, name: row.name, prompt: row.prompt, expects: row.expects, createdAt: row.createdAt.toISOString() }));
    },

    async createTestInput(companyId: string, skillId: string, input: SkillTestInputWrite): Promise<SkillTestInput[]> {
      await loadRow(companyId, skillId);
      await db.insert(skillTestInputs).values({ id: newId(), companyId, skillId, name: input.name.trim(), prompt: input.prompt, expects: input.expects });
      return service.testInputs(companyId, skillId);
    },

    async patchTestInput(companyId: string, skillId: string, inputId: string, input: SkillTestInputWrite): Promise<SkillTestInput[]> {
      const updated = await db.update(skillTestInputs).set({ name: input.name.trim(), prompt: input.prompt, expects: input.expects, updatedAt: now() }).where(and(eq(skillTestInputs.companyId, companyId), eq(skillTestInputs.skillId, skillId), eq(skillTestInputs.id, inputId))).returning({ id: skillTestInputs.id });
      if (updated.length === 0) throw new NotFoundError("Test input not found", { inputId });
      return service.testInputs(companyId, skillId);
    },

    async deleteTestInput(companyId: string, skillId: string, inputId: string): Promise<void> {
      const deleted = await db.delete(skillTestInputs).where(and(eq(skillTestInputs.companyId, companyId), eq(skillTestInputs.skillId, skillId), eq(skillTestInputs.id, inputId))).returning({ id: skillTestInputs.id });
      if (deleted.length === 0) throw new NotFoundError("Test input not found", { inputId });
    },

    /**
     * Try the skill: a real task on the agent, through the real executor.
     *
     * The skill is given to the agent for the test if it was not already, because a test of a skill the
     * agent cannot see tests nothing. The task's description is the input's prompt; the run's summary is
     * the output, and the expected substrings are checked against it when the run finishes.
     */
    async createTestRun(companyId: string, skillId: string, inputId: string, agentId: string, actor: RequestActor | null): Promise<SkillTestRun> {
      const row = await loadRow(companyId, skillId);
      const [input] = await db.select().from(skillTestInputs).where(and(eq(skillTestInputs.skillId, skillId), eq(skillTestInputs.id, inputId))).limit(1);
      if (!input) throw new NotFoundError("Test input not found", { inputId });
      const [agent] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
      if (!agent) throw new NotFoundError("Agent not found", { agentId });
      await requireTeamAgents(companyId, row, [agentId]);
      await db.insert(agentSkills).values({ agentId, skillId }).onConflictDoNothing();
      const id = newId();
      await db.transaction(async (tx) => {
        const task = await deps.tasks.createWithin(
          tx,
          companyId,
          { title: `Skill test: ${row.slug} — ${input.name}`, description: input.prompt, status: "todo", priority: 0, assignee: { kind: "agent", id: agentId }, parentTaskId: null, dueDate: null },
          actor,
        );
        await tx.insert(skillTestRuns).values({ id, companyId, skillId, versionId: row.currentVersionId, inputId, agentId, taskId: task.id, status: "queued", startedAt: now() });
      });
      return service.getTestRun(companyId, skillId, id);
    },

    /** Status is read from the task's latest run, so the test row never goes stale while a run is in flight. */
    async getTestRun(companyId: string, skillId: string, testRunId: string): Promise<SkillTestRun> {
      const [row] = await db.select().from(skillTestRuns).where(and(eq(skillTestRuns.companyId, companyId), eq(skillTestRuns.skillId, skillId), eq(skillTestRuns.id, testRunId))).limit(1);
      if (!row) throw new NotFoundError("Test run not found", { testRunId });
      return service.settle(row);
    },

    async settle(row: typeof skillTestRuns.$inferSelect): Promise<SkillTestRun> {
      let current = row;
      if ((row.status === "queued" || row.status === "running") && row.taskId) {
        const [run] = await db.select().from(runs).where(eq(runs.taskId, row.taskId)).orderBy(desc(runs.createdAt)).limit(1);
        if (run) {
          const [input] = row.inputId ? await db.select().from(skillTestInputs).where(eq(skillTestInputs.id, row.inputId)).limit(1) : [];
          const changes: Partial<typeof skillTestRuns.$inferInsert> = { runId: run.id };
          if (run.status === "running") changes.status = "running";
          if (run.status === "completed" || run.status === "failed" || run.status === "cancelled") {
            const output = run.summary ?? "";
            const checks = (input?.expects ?? []).map((expected) => ({ expected, found: output.includes(expected) }));
            changes.output = output;
            changes.checks = checks;
            changes.finishedAt = run.finishedAt ?? now();
            changes.status = run.status === "cancelled" ? "cancelled" : run.status === "failed" ? "failed" : checks.every((check) => check.found) ? "passed" : "failed";
            if (run.status === "failed") changes.error = run.failureMessage ?? "The run failed";
          }
          const [updated] = await db.update(skillTestRuns).set(changes).where(eq(skillTestRuns.id, row.id)).returning();
          if (updated) current = updated;
        }
      }
      const [version] = current.versionId ? await db.select({ versionNumber: skillVersions.versionNumber }).from(skillVersions).where(eq(skillVersions.id, current.versionId)).limit(1) : [];
      const [input] = current.inputId ? await db.select({ name: skillTestInputs.name }).from(skillTestInputs).where(eq(skillTestInputs.id, current.inputId)).limit(1) : [];
      return {
        id: current.id,
        skillId: current.skillId,
        versionNumber: version?.versionNumber ?? null,
        inputId: current.inputId,
        inputName: input?.name ?? null,
        agentId: current.agentId,
        status: current.status,
        runId: current.runId,
        output: current.output,
        checks: current.checks,
        error: current.error,
        startedAt: current.startedAt?.toISOString() ?? null,
        finishedAt: current.finishedAt?.toISOString() ?? null,
        createdAt: current.createdAt.toISOString(),
      };
    },

    async testRuns(companyId: string, skillId: string): Promise<SkillTestRun[]> {
      await loadRow(companyId, skillId);
      const rows = await db.select().from(skillTestRuns).where(eq(skillTestRuns.skillId, skillId)).orderBy(desc(skillTestRuns.createdAt)).limit(50);
      return Promise.all(rows.map((row) => service.settle(row)));
    },

    async cancelTestRun(companyId: string, skillId: string, testRunId: string, actor: RequestActor): Promise<SkillTestRun> {
      const [row] = await db.select().from(skillTestRuns).where(and(eq(skillTestRuns.companyId, companyId), eq(skillTestRuns.skillId, skillId), eq(skillTestRuns.id, testRunId))).limit(1);
      if (!row) throw new NotFoundError("Test run not found", { testRunId });
      await db.transaction(async (tx) => {
        const [cancelled] = await tx.update(skillTestRuns).set({ status: "cancelled", finishedAt: now() })
          .where(and(eq(skillTestRuns.id, testRunId), inArray(skillTestRuns.status, ["queued", "running"])))
          .returning({ taskId: skillTestRuns.taskId });
        if (cancelled?.taskId) await deps.tasks.cancelWithin(tx, companyId, cancelled.taskId, actor);
      });
      return service.getTestRun(companyId, skillId, testRunId);
    },

    async deleteTestRun(companyId: string, skillId: string, testRunId: string, actor: RequestActor): Promise<void> {
      const [row] = await db.select().from(skillTestRuns).where(and(eq(skillTestRuns.companyId, companyId), eq(skillTestRuns.skillId, skillId), eq(skillTestRuns.id, testRunId))).limit(1);
      if (!row) throw new NotFoundError("Test run not found", { testRunId });
      await db.delete(skillTestRuns).where(eq(skillTestRuns.id, testRunId));
      // The task was made for the test and nothing else; a test task left behind would be noise in the list.
      if (row.taskId && deps.tasks.remove) await deps.tasks.remove(companyId, row.taskId, actor).catch(() => undefined);
    },

    // ---- policy ----

    policy: policyOf,

    async putPolicy(companyId: string, input: SkillPolicyPut): Promise<SkillPolicy> {
      await requireCompany(companyId);
      await db.insert(skillPolicies).values({ companyId, allowedOrigins: input.allowedOrigins, allowedSlugs: input.allowedSlugs }).onConflictDoUpdate({ target: skillPolicies.companyId, set: { allowedOrigins: input.allowedOrigins, allowedSlugs: input.allowedSlugs, updatedAt: now() } });
      return policyOf(companyId);
    },

    async deletePolicy(companyId: string): Promise<SkillPolicy> {
      await db.delete(skillPolicies).where(eq(skillPolicies.companyId, companyId));
      return policyOf(companyId);
    },

    async evaluatePolicy(companyId: string, skillId: string): Promise<SkillPolicyEvaluation> {
      const row = await loadRow(companyId, skillId);
      return evaluate(await policyOf(companyId), row);
    },
  };
  return service;
}

export type SkillService = ReturnType<typeof createSkillService>;
