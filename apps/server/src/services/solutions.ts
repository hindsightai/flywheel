import { ASSIGNMENT_CHARTER, canStartDirectly, supportsAssignmentDelivery, PLANNING_METHODS } from "./single-owner";
import { createPackageUpgradeService } from "./package-upgrades";
import { compilePackage, SolutionInstantiate as parsePick, type PackageApplyRequest, type PackagePreviewRequest, type EffectiveDefinition } from "@hindsightai/shared";
import { assignmentPackage, packageCatalogSkill, shippedPackage, shippedPackages } from "@hindsightai/skills-catalog";
import { packageApplyReceipts } from "@hindsightai/db";
import { activePackage, recordInstallation, resolvePackageRelease } from "./package-installations";
import { packageDigest, planPackage, previewPackage, readPlanContext } from "./package-plans";
import { upgradeStageOverviews } from "./catalog-stage-overviews";
import { initializeDashboardLayout } from "./dashboard-layout";
import { installEvidencePolicy } from "./work-evidence";
import { measuresOf, reportKpis, upgradeCatalogMetrics, METRIC_SOLUTIONS } from "./catalog-metrics";
import {createHash} from "node:crypto";
import { insertComment } from "../repos/task-comments";
import catalogue from "@hindsightai/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { inboxSubjects,catalogStartReceipts,tasks as taskRows, newId, agents as agentRows, businessFunctions as functionRows, deliverableTypes as typeRows, pipelineStages, routines as routineRows, teams as teamRows, users as userRows, type Database, type Executor } from "@hindsightai/db";
import {
  stableStringify,Slug,
  composeRoleCharter,
  fillRoleCharter,
  fillVariables,
  ANSWERS_DOCUMENT,
  askIsShown,
  findSolution,
  installHiresOf,
  type Hire,
  connectionWorkTitle,
  findKind,
  kindToolName,
  slugify,
  solutionSummaries, solutionSummary,
  traitsOfPreset,
  type AgentHarness,
  type AgentRole,
  type DeliverableTypeCreate,
  type PipelineTransition,
  type Solution,
  type SetupAsk,
  type SolutionAsk,
  type SolutionConnection,
  SolutionTeamChoice,
  type SolutionInstantiate,
  type SolutionInstantiated,
  type SolutionRole,
  type SolutionSummary,
  type SolutionType,
  SYSTEM_ACTOR,
  DEFAULT_AGENT_PERMISSIONS,
  withDelegation,
  CODING_HARNESS_KINDS,
  ANY_WORK_CATEGORY,
  defaultTeamName,
} from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { findAgent, setAgentPermissions } from "../repos/agents";
import { functionOfAgent } from "../repos/function-of-task";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { functionSlugsTaken, updateFunction } from "../repos/business-functions";
import { findCompanyById, lockCompany } from "../repos/companies";
import { teamTaskKeys, findTeam, listTeams, membersOfTeams, teamSlugsTaken, type TeamRow } from "../repos/teams";
import type { AccessRequestService } from "./access-requests";
import type { AgentService } from "./agents";
import type { BusinessFunctionService } from "./business-functions";
import type { OrganizationBanks } from "../slots/banks";
import type { TeamService } from "./company-teams";
import { createTeamBanks } from "./team-banks";
import type { DocumentService } from "./documents";
import type { FactService } from "./facts";
import type { KpiService } from "./kpis";
import type { InteractionService } from "./interactions";
import type { PipelineService, StageToCreate } from "./pipelines";
import { catchUpRoutines, setupRequestOf } from "./setup";
import type { GettingStartedService } from "./getting-started";
import { reach } from "./milestones";
import type { KeptRoutineHook } from "./kept-routines";
import type { RoutineService } from "./routines";
import type { SkillService } from "./skills";
import type { TaskService } from "./tasks";
import { modelForHire } from "./harness-model";
import type { RuleService } from "./rules";

/** What a harness can run, read once before the pick opens its transaction. */
export interface HarnessModels {
  ids: readonly string[];
  defaultModel: string | null;
}

export interface SolutionServiceDeps {
  assignmentDelivery: boolean;
  singleOwner: boolean;
  workProducts: Pick<import("./work-products").WorkProductService, "createWithin">;
  db: Database;
  log: Logger;
  teams: Pick<TeamService, "createWithin" | "setRosterWithin" | "addMembersWithin">;
  businessFunctions: Pick<BusinessFunctionService, "createWithin" | "addTypeWithin" | "stagesForDeclaredType">;
  pipelines: Pick<PipelineService, "createPipelineWithin" | "putTransitionsWithin" | "setPipelineFunctionWithin">;
  /** Part 3: the lead's first getting-started steps, opened at install when the function asks the person nothing. */
  gettingStarted: Pick<GettingStartedService, "openReadyWithin">;
  /** Part 3: the request each setup task carries to the person. */
  interactions: Pick<InteractionService, "raiseSetupWithin">;
  agents: Pick<AgentService, "hireWithin">;
  /** The setup tasks. */
  tasks: Pick<TaskService, "createWithin" | "openTriggered" | "cancelWithin">;
  routines: Pick<RoutineService, "createWithin">;
  documents: Pick<DocumentService, "createWithin" | "upsertWithin">;
  /** P2.5: the sign-in beside a connect task, which is what opens the browser at the sign-in page. */
  accessRequests: Pick<AccessRequestService, "raiseWithin">;
  /** P3: the measures a REPORTS line becomes, and the KPI that reads each one. */
  facts: Pick<FactService, "defineWithin">;
  kpis: Pick<KpiService, "defineWithin">;
  /** P4.1: the SKILLS lines. `entryFor` reads the general catalog and then the solution's own skills. */
  skills: Pick<SkillService, "installForAgentsWithin" | "entryFor" | "giveRoleSkillsWithin">;
  /** The rules a team starts with: the standard guardrails, then the entry's own rules. */
  rules: Pick<RuleService, "createWithin">;
  /** The harness a hire gets. The solution's model and effort ride on its config. */
  defaultHarness: () => AgentHarness | Promise<AgentHarness>;
  /**
   * The model ids a harness lists, or [] when it lists none, and the model it runs by default. A role's model the
   * harness cannot run gives way to that default.
   */
  harnessModels: (kind: string) => Promise<HarnessModels>;
  /** The bank of the team an install made or joined. Absent, an install makes none. */
  banks?: OrganizationBanks | undefined;
  /** Part C: the routines the server keeps for the lead of each function. */
  keptRoutines?: Pick<KeptRoutineHook, "ensureKeptRoutinesWithin"> | undefined;
}

/**
 * The body a pick takes.
 *
 * `without` is optional here. The route hands over a parsed body where it is always present, and every other
 * caller picks the whole solution, so making it optional keeps those callers honest rather than making them
 * write an empty list they do not mean.
 */
/** Part C5b: what the hires of a pick run on, read before its transaction. */
export interface PreparedPick {
  harness: AgentHarness;
  known: HarnessModels;
}

export type PickInput = Omit<SolutionInstantiate, "harness" | "team" | "want" | "answers" | "timezone"> & {
  harness?: SolutionInstantiate["harness"];
  team?: SolutionInstantiate["team"];
  want?: SolutionInstantiate["want"];
  answers?: SolutionInstantiate["answers"];
  timezone?: SolutionInstantiate["timezone"];
};

/** One setup task to write, and the request it carries to the person. */
interface StartingItem {
  title: string;
  description: string;
  /** The request to the person. */
  ask: SetupAsk;
  /** The connector slot a connect task came from. Its sign-in request rides beside the task. */
  connection: SolutionConnection | null;
  /** True when the item holds nothing: a recommended slot, or a job that does not block. */
  optional: boolean;
}

/** What the lead reads under a start question. The form shows the question, so a missing answer means the boss left it empty. */
function answerLine(ask: SolutionAsk, answer: string | undefined): string {
  if (answer === undefined) return LEFT_EMPTY;
  if (ask.field.kind !== "choice") return answer;
  const option = ask.field.options.find((candidate) => candidate.key === answer);
  if (!option) throw new ValidationError("That is not one of the options of this field", { field: ask.key, value: answer });
  return option.label;
}

/** What the answers document says under a question the form showed and the boss skipped. */
const LEFT_EMPTY = "The boss left this empty.";

/** The catalog form sends an empty want when it only offers the instructions box.
 * Prefer the explicit assignment when present. Never concatenate notes or connection answers. */
function welcomeWork(input: Pick<PickInput, "want" | "additionalInstructions">, functionName: string): string {
  const brief = input.want?.trim() || input.additionalInstructions?.trim();
  if (!brief) return `I’ll put together a plan for your ${functionName}.`;
  return `I’ll start with your brief: “${briefExcerpt(brief)}”\n\nI’ll research what’s involved and draft a plan.`;
}

function briefExcerpt(brief: string) {
  const assignment = brief.replace(/\s+/gu, " ");
  const chars = Array.from(assignment);
  const excerpt = chars.length <= 240 ? assignment : chars.slice(0, 239).join("").replace(/\s+\S*$/u, "") + "…";
  // This appears in a Markdown message attributed to the lead. Keep user-supplied links and formatting literal.
  const quote = excerpt.replace(/[\\`*_{}[\]()<>~|]/gu, "\\$&");
  return quote;
}

/** The heading of the entry the boss picked, in "What the boss told the team". */
const CHOSEN_HEADING = "What the boss chose";

/** The heading of the boss's own words in "What the boss told the team". */
const WANT_HEADING = "What the boss wants";

/**
 * The sections the install writes in "What the boss told the team": the entry the boss chose, the boss's own words
 * when there are any, then each start question the form showed, with what the lead does with the answer.
 *
 * An entry that asks what the team should do is refused without the words. An answer to a question the entry does
 * not ask, or to one the form did not show, is refused, so a stale form cannot write it.
 */
export function startSectionsOf(solution: Pick<Solution, "identity" | "startingWork">, input: Pick<PickInput, "want" | "answers" | "additionalInstructions">): string[] {
  const { asks, asksWhatToDo } = solution.startingWork;
  const answers = input.answers ?? {};
  for (const key of Object.keys(answers)) {
    const ask = asks.find((candidate) => candidate.key === key);
    if (!ask) throw new ValidationError("That is not one of the questions of this entry", { field: "answers", key });
    if (!askIsShown(ask, answers)) throw new ValidationError("That question is not asked with these answers", { field: "answers", key });
  }
  const want = (input.want ?? "").trim();
  if (asksWhatToDo && want === "") throw new ValidationError("Say what the team should do", { field: "want" });
  // The description of the entry is the text of the catalog. The section says so, so no lead quotes it as a wish of the boss.
  const sections = [`## ${CHOSEN_HEADING}\nThe boss picked the entry "${solution.identity.name}" from the catalog.\n\nThe catalog describes the entry like this: "${solution.identity.oneLine}" These are the words of the catalog. The boss did not write them.`];
  if (want !== "") sections.push(`## ${WANT_HEADING}\n${want}`);
  const instructions = input.additionalInstructions?.trim();
  if (instructions) sections.push(`## Additional instructions from the boss\n${instructions}`);
  for (const ask of asks) {
    if (askIsShown(ask, answers)) sections.push(`## ${ask.title}\n${answerLine(ask, answers[ask.key])}\n\nWhat the lead does with the answer: ${ask.leadDoes}`);
  }
  return sections;
}

/** The zone the browser sent when it is one the clock knows, else null. */
function knownZone(zone: string | null | undefined): string | null {
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

/** The sign-in page of a tool, by identity. Read once from the catalogue. */
const SIGN_IN_URLS = new Map((catalogue as { connectors: { identity: string; signInUrl?: string | null }[] }).connectors.flatMap((entry) => (entry.signInUrl ? [[entry.identity, entry.signInUrl] as const] : [])));

/** What a connect task says when one way is a sign-in in the browser. */
export const BROWSER_SIGN_IN = "One way is a sign-in in the browser this product opens. You sign in yourself, and we never see the password.";

/**
 * What a connect task tells the person to do: connect a tool of the slot's kind. The task lists the tools and the
 * ways to connect each one, so the sentence names the kind and the suggested tool only.
 */
export function instructionFor(connection: SolutionConnection): string {
  const phrase = findKind(connection.kind)?.phrase ?? connection.kind;
  const suggested = connection.suggested ? kindToolName(connection.suggested) : null;
  return [`Connect a tool for ${phrase}.`, ...(suggested ? [`The team suggests ${suggested}.`] : []), connection.purpose].join(" ");
}

/** The description of a connect task. It names the kind, and says when one way is a sign-in in the browser. */
export function connectionDescription(connection: SolutionConnection): string {
  const kind = findKind(connection.kind);
  const phrase = kind?.phrase ?? connection.kind;
  // One tool of the kind has a sign-in page, so one way is the browser. The person signs in there.
  const browser = kind?.tools.some((tool) => SIGN_IN_URLS.has(tool.identity)) ? ` ${BROWSER_SIGN_IN}` : "";
  return `${connection.purpose} Connect a tool for ${phrase}. The task lists the tools and the ways to connect each one.${browser}`;
}

/** The origin a saved login is matched on: the suggested tool's sign-in page. Null with no suggestion or no page. */
export function originOfSlot(connection: SolutionConnection): string | null {
  const url = connection.suggested ? SIGN_IN_URLS.get(connection.suggested) : undefined;
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * The types the function gets, from TRACKS and PRODUCES.
 *
 * A solution can track and produce the same type, as a video does, and a function names each type once. So a
 * PRODUCES entry whose key matches the tracked type marks that type a deliverable rather than adding a second
 * row. A type named only under TRACKS is a work product: the function makes it and it never leaves the company.
 */
export function typesOf(solution: Solution): DeliverableTypeCreate[] {
  const toInput = (type: SolutionType, isDeliverable: boolean): DeliverableTypeCreate => ({
    key: type.key,
    label: type.label,
    fields: type.fields,
    completedBy: type.completedBy,
    deliverableMedia: type.deliverableMedia,
    maxBytes: type.maxBytes,
    isDeliverable,
    resultAfterHours: type.resultAfterHours,
    resultReadsAtHours: type.resultReadsAtHours ?? null,
  });
  const types = solution.tracks ? [toInput(solution.tracks, false)] : [];
  for (const produced of solution.produces) {
    const tracked = types.find((type) => type.key === produced.key);
    if (!tracked) {
      types.push(toInput(produced, true));
      continue;
    }
    tracked.isDeliverable = true;
    tracked.completedBy = produced.completedBy;
    tracked.deliverableMedia = produced.deliverableMedia ?? tracked.deliverableMedia;
    tracked.maxBytes = produced.maxBytes;
    tracked.resultAfterHours = produced.resultAfterHours ?? tracked.resultAfterHours;
    tracked.resultReadsAtHours = produced.resultReadsAtHours ?? tracked.resultReadsAtHours ?? null;
    if (produced.fields.length > 0) tracked.fields = produced.fields;
  }
  return types;
}

/**
 * The key of the type that moves through the steps: the first PRODUCES entry, else the TRACKS type. Null for an
 * entry that declares no type. The install gives this type the pipeline it builds from the steps.
 */
export function lifecycleTypeKeyOf(solution: Solution): string | null {
  return solution.produces[0]?.key ?? solution.tracks?.key ?? null;
}

/** The key a REPORTS line gets. The rule lives in the shared package, so a screen derives the same key. */

/**
 * The timezone of the person who installs, and UTC when that person has none.
 *
 * A zone the clock does not know is UTC too, so a bad profile value never stops an install.
 */
async function zoneOfInstaller(tx: Executor, actor: RequestActor): Promise<string> {
  if (actor.kind !== "user") return "UTC";
  const [row] = await tx.select({ timezone: userRows.timezone }).from(userRows).where(eq(userRows.id, actor.id)).limit(1);
  const zone = row?.timezone?.trim();
  if (!zone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
}

export { measuresOf } from "./catalog-metrics";

/** The slug a function gets, derived from the name the person gave. The solution's own key is the fallback. */
export function slugFor(name: string, fallback: string): string {
  const derived = slugify(name);
  return Slug.safeParse(derived).success ? derived : fallback;
}

/**
 * The first slug in the series that nothing holds.
 *
 * `example-channel`, then `example-channel-2`, and so on. The ordinal goes back with it so the
 * function's name can carry the same number and the two never disagree.
 */
export function freeSlug(base: string, taken: ReadonlySet<string>): { slug: string; ordinal: number } {
  for (let ordinal = 1; ordinal <= 999; ordinal += 1) {
    const slug = ordinal === 1 ? base : `${base.slice(0, 59).replace(/-+$/, "")}-${ordinal}`;
    if (!taken.has(slug)) return { slug, ordinal };
  }
  throw new ConflictError("This organization has too many teams from that solution", { base });
}

/** The team's slug: the function's, with room left for the suffix, so a long name still produces a valid slug. */
export function teamSlugFor(functionSlug: string): string {
  return `${functionSlug.slice(0, 59).replace(/-+$/, "")}-team`;
}

/**
 * Picking a solution.
 *
 * One transaction. The person presses one button. Either the whole function exists or none of it does. A team
 * with four of its six agents, or a function whose stages nobody owns, gives the person a screen that cannot
 * say which half is missing.
 *
 * The company lock comes first, before anything is minted under it. `hireWithin` takes the same lock and reads
 * the slugs already taken, so two roles whose names suggest the same slug get numbered rather than colliding.
 *
 * What it writes, in order:
 *
 * 1. The team, with no members yet. A function needs a team and a hire needs no team.
 * 2. The lead, on the model and effort the solution declares. Task 9.4: the lead hires the rest after the person
 *    accepts the plan, with hire_agent and the role key.
 * 3. The team's lead and its membership, now that the ids exist, and the lead's skills. Every SKILLS line is
 *    installed; a role's agent gets its skills when the lead hires it.
 * 4. The pipeline, its lead's stages owned by the lead, and the transitions between them. A stage of another role
 *    has no owner until the lead hires that role.
 * 5. The business function, its traits expanded from the preset, its types and its promise.
 * 6. The pipeline's own link back to the function.
 * 7. The standard guardrails and the organization guardrails, which the function writes, then the entry's own rules.
 * 8. One measure per REPORTS line, and one KPI that reads each measure. No facts: something has to read one.
 * 9. The routines, one per repeating piece of work. The lead owns its own. A routine of another role has no
 *    owner until the lead hires that role, and no routine runs before the plan is accepted. A routine that
 *    reads numbers names their keys and the page they are read on, so its task says what to post.
 * 10. The documents, owned by the pipeline, each with the template the solution ships. No plan: the lead writes it.
 * 11. One task per setup question and per connection. Each carries a request, so a person owes it.
 */
/**
 * Part 9, Task 9.4: a hire by role key. The lead names a role of the entry, and the hire takes what the
 * entry knows about that role: the hire preset, the name, the model and the effort, the skills, the stages, the
 * routines and the right to delegate. The charter is the one the lead wrote. The role's own charter is the fallback.
 */
export interface CatalogRoleHire {
  businessFunctionId: string;
  /** The function's name, which the install filled into the role's texts and the routines' names. */
  functionName: string;
  teamName: string;
  pipelineId: string | null;
  solutionKey: string;
  roleKey: string;
  role: AgentRole;
  name: string;
  title: string;
  /** The charter when the lead writes none: the role's own, with what the role owns. */
  charter: string;
  harness: AgentHarness;
}

/** The two halves of a hire by role key. `prepare` reads before the hire's transaction; `applyWithin` runs inside it. */
export interface CatalogRoleSeam {
  prepare(companyId: string, hirerAgentId: string, roleKey: string): Promise<CatalogRoleHire>;
  applyWithin(tx: Executor, companyId: string, agentId: string, prepared: CatalogRoleHire): Promise<void>;
}

/** Media parity, Task B2: the keys of the roles of an entry that run programs on this machine. The install grants each one. */
export function codeAccessRolesOf(solution: Pick<Solution, "roles">): string[] {
  return solution.roles.filter((role) => role.codeAccess === true).map((role) => role.key);
}

/**
 * Media parity, Task B2: what a catalog role adds to the harness config of its hire.
 *
 * Code access comes only from the grant the install stored, and only on a kind that can change code. The rest is
 * the role's own: sub-agents, the compact window, the limits, the denied tools, the environment and the MCP servers.
 * An env row names a connection for a secret, so the config never holds a secret value.
 */
export function roleHarnessOf(role: SolutionRole, kind: string, granted: boolean): Record<string, unknown> {
  return {
    ...(granted && (CODING_HARNESS_KINDS as readonly string[]).includes(kind) ? { codeAccess: true } : {}),
    ...(role.subAgents ? { subAgents: role.subAgents } : {}),
    ...(role.compactWindow ? { compactWindow: role.compactWindow } : {}),
    ...(role.limits && Object.keys(role.limits).length > 0 ? { limits: role.limits } : {}),
    ...(role.toolsDenied.length > 0 ? { toolsDenied: role.toolsDenied } : {}),
    ...(role.env && role.env.length > 0 ? { env: role.env } : {}),
    ...(role.mcp && role.mcp.length > 0 ? { mcp: role.mcp } : {}),
  };
}

export function createSolutionService(deps: SolutionServiceDeps) {
  const { db, log } = deps;

  const defaultPackage = (key: string) => deps.singleOwner && deps.assignmentDelivery ? assignmentPackage(key) : shippedPackage(key);
  function installReleaseId(key: string) {
    return key.includes("@") ? key : defaultPackage(key)?.manifest.id ?? key;
  }

  function solutionOr404(key: string): Solution {
    const release = defaultPackage(key);
    const solution = release ? compilePackage(release).solution : findSolution(key);
    if (!solution) throw new NotFoundError("No solution with that key", { solutionKey: key });
    return solution;
  }

  /** The stages, each owned by the agent that holds that step, and each with the team's copy of the skill of its step. */
  function stagesOf(solution: Solution, agentOfRole: Map<string, string>, values: Record<string, string>, skillIdOf: ReadonlyMap<string, string>): StageToCreate[] {
    // The check of an entry refuses a step whose skill the entry does not list, and the install wrote each listed skill.
    const skillOf = (step: Solution["steps"][number]): string | null => {
      if (step.skill === null) return null;
      const skillId = skillIdOf.get(step.skill);
      if (!skillId) throw new Error(`The step ${step.key} gives the skill ${step.skill}, and the install did not write it`);
      return skillId;
    };
    return solution.steps.map((step, index) => {
      const description = fillVariables(step.description, values);
      return {
        key: step.key,
        name: fillVariables(step.name, values),
        description,
        ...(step.review ? { review: step.review } : {}),
        catalogOverview: { solutionKey: solution.key, stepKey: step.key, variables: values, body: description, revision: step.overviewRevision ?? 1 },
        position: index,
        ownerAgentId: agentOfRole.get(step.ownerRole) ?? null,
        isTerminal: step.next.length === 0,
        slaMinutes: null,
        skillId: skillOf(step),
      };
    });
  }

  /** The edges the solution drew. A step with no `next` is where the work finishes. */
  function transitionsOf(solution: Solution, stageIds: Map<string, string>): PipelineTransition[] {
    const edges: PipelineTransition[] = [];
    for (const step of solution.steps) {
      const from = stageIds.get(step.key);
      for (const next of step.next) {
        const to = stageIds.get(next);
        if (from && to) edges.push({ fromStageId: from, toStageId: to });
      }
    }
    return edges;
  }

  /**
   * Every setup task the solution starts with, in the order a person reads them.
   *
   * A connector slot carries its slot back out, because that task gets a sign-in request as well: the
   * request opens the browser at the sign-in page, and the task is what the person reads.
   *
   * Only a job that blocks holds the start. A connect task never does: the team does the work that needs no
   * account first, and the lead asks for the account when a task needs it.
   *
   * Part 9, Task 9.4: the install gives no agent a task. The work starts when the plan is accepted, and the
   * lead files the first task of each process, written for its subject.
   */
  function startingWork(solution: Solution, values: Record<string, string>): StartingItem[] {
    const { jobs, connections } = solution.startingWork;
    const items: StartingItem[] = [];
    // A job only a person can do. The questions are fields of the Start form and make no task.
    for (const job of jobs) {
      items.push({
        title: fillVariables(job.title, values),
        description: fillVariables(job.detail, values),
        ask: { instruction: fillVariables(job.instruction, values), confirmLabel: fillVariables(job.confirmLabel, values) },
        connection: null,
        optional: !job.blocks,
      });
    }
    for (const connection of connections) {
      // A suggested slot is not asked for at setup. The lead raises it later with suggest_connection.
      if (connection.level === "suggested") continue;
      // "Connect web analytics". The screen finds the task again by its slot key.
      items.push({
        title: connectionWorkTitle(connection),
        description: connectionDescription(connection),
        ask: { instruction: instructionFor(connection), confirmLabel: "I connected it" },
        connection,
        optional: true,
      });
    }
    return items;
  }

  /**
   * Functional teams, Task 8: the team the function goes into.
   *
   * The person picks an existing team or names a new one. With no choice, the entry joins the team that has its
   * category's name, or makes that team. "Build your own" always creates a separate team. A new team takes its slug
   * from its own name, and the next free number when another team holds it.
   */
  async function teamOfPick(tx: Executor, companyId: string, solution: Solution, choice: SolutionInstantiate["team"]): Promise<{ id: string; name: string; slug: string; leadAgentId: string | null; made: boolean }> {
    const found = await existingTeamOfPick(tx, companyId, solution, choice);
    if (found) return { id: found.id, name: found.name, slug: found.slug, leadAgentId: found.leadAgentId, made: false };
    const category = solution.identity.category;
    const name = choice?.kind === "new" ? choice.name : defaultTeamName(category);
    // The name takes the slug's number, so a second "New team" is "New team 2". An old slug of a team is taken too.
    const { slug, ordinal } = freeSlug(slugFor(name, solution.key), await teamSlugsTaken(tx, companyId));
    const teamName = ordinal === 1 ? name : `${name} ${ordinal}`;
    const id = await deps.teams.createWithin(tx, companyId, { name: teamName, slug, taskKey: choice?.kind === "new" ? choice.taskKey : undefined, leadAgentId: null, agentIds: [] });
    return { id, name: teamName, slug, leadAgentId: null, made: true };
  }

  /**
   * Part C5b: the existing team a pick joins, or null when the pick makes a new team. It writes nothing, so a check
   * before the pick reads the same team the pick takes.
   */
  async function existingTeamOfPick(db: Executor, companyId: string, solution: Solution, choice: SolutionInstantiate["team"]): Promise<TeamRow | null> {
    if (choice?.kind === "existing") {
      const row = await findTeam(db, companyId, choice.teamId);
      if (!row) throw new ValidationError("Pick a team of this organization", { field: "team" });
      return row;
    }
    const category = solution.identity.category;
    if (choice || category === ANY_WORK_CATEGORY) return null;
    const name = defaultTeamName(category);
    return (await listTeams(db, companyId)).find((row) => row.name === name) ?? null;
  }

  async function writeStartingItems(tx:Executor,companyId:string,businessFunctionId:string,work:StartingItem[],actor:RequestActor) {
    const taskIds:string[] = [];
    for (const { title, description, ask, connection, optional } of work) {
      // A setup task is owed to the person. Nobody is assigned: the request on it is what the person answers.
      // P24: the task carries no priority. On the task scale 1 means urgent, and nobody chose that.
      const task = await deps.tasks.createWithin(
        tx,
        companyId,
        { title, description, status: "todo", priority: 0, assignee: null, parentTaskId: null, dueDate: null, businessFunctionId },
        actor,
        // B16: the entry wrote the title and the description. The person did not, so the system signs the task.
        { silentAssign: false, createdBy: SYSTEM_ACTOR, setupOptional: optional, ...(connection ? { setupSlotKey: connection.key, setupSlot:connection } : {}) },
      );
      taskIds.push(task.id);
      await deps.interactions.raiseSetupWithin(tx, companyId, task.id, setupRequestOf(title, description, ask), { optional });
      // P2.5: the sign-in beside the connect task. It names the task, so saving the login closes it.
      const origin = connection ? originOfSlot(connection) : null;
      if (connection && origin) {
        await deps.accessRequests.raiseWithin(tx, companyId, { account: connection.label, purpose: connection.purpose, origins: [origin] }, actor, { taskId: task.id });
      }
    }

    return taskIds;
  }

  async function instantiateWithin(
    tx: Executor,
    companyId: string,
    solution: Solution,
    input: PickInput,
    actor: RequestActor,
    harness: AgentHarness,
    known: HarnessModels,
    packageDefinition?: EffectiveDefinition,
  ): Promise<SolutionInstantiated> {
    // Taken before anything is minted under it: `hireWithin` takes it too, and the agent slugs and the task
    // identifiers are all read and bumped under this one lock.
    const organization = await lockCompany(tx, companyId);
    if (!organization) throw new NotFoundError("Organization not found", { companyId });

    /*
     * A solution is a template, so an organization may build it more than once.
     *
     * Two YouTube channels are two functions from one solution. The second one needs its own slug, because a
     * company's function slugs are unique: `freeSlug` takes the next number that is free and the name follows
     * it, so the second function is "YouTube channel 2" rather than a refusal.
     */
    // UX fixes, Task 5: the entry's function name, from the work. The card title is not the function's name.
    const base = input.name || solution.identity.functionName;
    const taken = await functionSlugsTaken(tx, companyId);
    const { slug, ordinal } = freeSlug(slugFor(base, solution.key), taken);
    const name = ordinal === 1 ? base : `${base} ${ordinal}`;
    // The zone a routine or a number uses when the entry names none: the browser's, else the zone of the person who installs.
    const zone = knownZone(input.timezone) ?? (await zoneOfInstaller(tx, actor));
    // What the boss chose and each answer of the Start form, checked before anything is written.
    const told = startSectionsOf(solution, input);
    // Decide before provisioning. A harness without fresh review must retain the configured team and workflow.
    const supportsReview = harness.kind === "claude_local" || harness.kind === "fake";
    const direct = deps.singleOwner && actor.kind === "user" && (deps.assignmentDelivery
      ? supportsReview && supportsAssignmentDelivery(solution)
      : !!input.want?.trim() && canStartDirectly(solution));
    const declaredTypes = typesOf(solution);
    const separateDelivery = direct && (declaredTypes.length > 0 || solution.steps.length > 0);
    const declaredKeys = new Set(declaredTypes.map(type => type.key));
    let resultKey = "result";
    for (let suffix = 1; declaredKeys.has(resultKey); suffix++) resultKey = "assignment-result-" + suffix;
    const resultType: DeliverableTypeCreate = {
      key: resultKey,
      label: "Result", fields: [], completedBy: "internal_assignment", isDeliverable: true,
      deliverableMedia: solution.assignmentMedia ?? null, maxBytes: null, resultAfterHours: null,
    };

    let choice = input.team ?? null;
    const requestedName = input.variables.team_name?.trim();
    if (!choice && solution.identity.category === ANY_WORK_CATEGORY && requestedName) {
      const parsed = SolutionTeamChoice.safeParse({ kind: "new", name: requestedName });
      if (!parsed.success) throw new ValidationError("Give a team name of at most 120 characters", { field: "variables.team_name" });
      choice = parsed.data;
    }
    const team = await teamOfPick(tx, companyId, solution, choice);
    const values = { ...input.variables, function_name: input.variables.function_name ?? name, team_name: team.name, timezone: zone };
    const teamId = team.id;

    /*
     * What a hire runs on: the harness and model the person chose, else what the solution asks for.
     *
     * The solution knows the job, so it names a model per role. The person knows the machine, so they name the
     * harness, and one model for the whole team when they want one. Effort is never overridden: it is the job's.
     */
    const harnessFor = (hire: Hire) => {
      const model = modelForHire({ picked: input.harness?.model, role: hire.model, known: known.ids, fallback: known.defaultModel });
      // The install grants code access to each role that declares it. Nothing else gives a hire code access.
      const { codeAccess: _codeAccess, ...config } = harness.config;
      return { kind: harness.kind, config: { ...config, ...(model ? { model } : {}), effort: hire.role.effort, ...roleHarnessOf(hire.role, harness.kind, hire.role.codeAccess === true) } };
    };

    /*
     * Part 9, Task 9.4: the install hires only the lead. The lead's first task lists the other roles. The lead hires
     * them with hire_agent and their role key after the plan is accepted. The rules decide whether a person accepts it.
     */
    const agentIds: string[] = [];
    const agentOfRole = new Map<string, string>();
    // Every instance of a role, because a skill goes to all of them. Both Editors write a video.
    const agentsOfRole = new Map<string, string[]>();
    let leadAgentId: string | null = null;
    for (const preset of installHiresOf(solution, values)) {
      // Restrict both harness delegation and Flywheel delegation on this hire.
      const hire = direct ? { ...preset, role: { ...preset.role, canHire: false,
        toolsDenied: [...new Set([...preset.role.toolsDenied, "Agent"])] } } : preset;
      const agent = await deps.agents.hireWithin(
        tx,
        companyId,
        {
          role: hire.role.role,
          /*
           * The role alone, such as "Writer". Agent names are unique in a team, so the second Writer of a team is
           * "Writer 2", and the Writer of a second team is "Writer" again.
           */
          name: fillVariables(hire.role.name, values),
          title: fillVariables(hire.role.title, values),
          charter: direct ? ASSIGNMENT_CHARTER : composeRoleCharter({ roleTitle: fillVariables(hire.role.title, values), roleCharter: fillRoleCharter(hire.role.charter, values), job: fillVariables(hire.role.job, values) }),
          status: "active",
          // The entry's lead reports to the lead of the team it joins. In a new team it reports to nobody.
          reportsToAgentId: hire.role.lead ? team.leadAgentId : leadAgentId,
          /*
           * The effort the solution declares, on the harness the person chose.
           *
           * The model is the solution's own per role, unless the person named one for the whole team. A
           * solution that asks for opus on the producer and sonnet on the second editor means it, so one
           * model for everybody is a choice somebody makes, never a default.
           *
           * An adapter that reads neither key ignores them; `claude_local` declares both.
           */
          harness: harnessFor(hire),
          // The role key, so the prompt tells only the role that files a type to file it.
          solutionRoleKey: hire.role.key,
        },
        actor,
        // Part C5b: an install by an agent is one act. The create_function rule holds it, so no hire waits on its own.
        // The function does not exist yet, so the name is checked against the team the pick joins.
        { waits: false, nameTeamId: teamId },
      );
      agentIds.push(agent.id);
      /*
       * A role that may not use the harness's "Agent" tool never delegates. It may not call create_task,
       * reassign_task or hire_agent either, so its agent page shows "Can assign tasks: Off" until a person turns it on.
       */
      if (hire.role.toolsDenied.includes("Agent")) {
        const permissions = (await findAgent(tx, companyId, agent.id))?.permissions ?? { ...DEFAULT_AGENT_PERMISSIONS };
        await setAgentPermissions(tx, companyId, agent.id, { ...permissions, ...withDelegation(permissions, false) });
      }
      // Part 6: a role that must grow the team keeps the claim that hires, whatever the trust preset grants.
      if (hire.role.canHire) {
        const permissions = (await findAgent(tx, companyId, agent.id))?.permissions ?? { ...DEFAULT_AGENT_PERMISSIONS };
        await setAgentPermissions(tx, companyId, agent.id, { ...permissions, ...withDelegation(permissions, true) });
      }
      if (hire.role.lead) leadAgentId = agent.id;
      // The first instance of a role owns that role's step and its routines. The second Editor does the same
      // work and owns neither.
      if (!agentOfRole.has(hire.role.key)) agentOfRole.set(hire.role.key, agent.id);
      agentsOfRole.set(hire.role.key, [...(agentsOfRole.get(hire.role.key) ?? []), agent.id]);
    }
    /*
     * A new team takes the entry's lead as its lead. An existing team with a lead keeps it, and the hires join its
     * members. An existing team with no lead takes the entry's lead, and keeps every member it has.
     */
    if (team.made) {
      await deps.teams.setRosterWithin(tx, companyId, teamId, { leadAgentId, agentIds });
    } else if (team.leadAgentId) {
      await deps.teams.addMembersWithin(tx, companyId, teamId, agentIds);
    } else {
      const members = (await membersOfTeams(tx, companyId, [teamId])).get(teamId) ?? [];
      await deps.teams.setRosterWithin(tx, companyId, teamId, { leadAgentId, agentIds: [...members, ...agentIds] });
    }

    /**
     * P4.1: the SKILLS lines. One skill per line, given to every instance of every role the line names.
     *
     * A slug is resolved in the general catalog first and then in the skills this solution ships. A slug
     * neither holds stops the pick, naming the slug: a role that was promised eleven skills and hired with
     * ten is an agent that cannot do its job, and the person pressed one button.
     */
    const skillIds: string[] = [];
    const skillIdOf = new Map<string, string>();
    for (const declared of solution.skills) {
      const source = packageDefinition?.skills[declared.slug];
      const entry = source ? packageCatalogSkill(source) : deps.skills.entryFor(declared.slug, solution.key);
      if (!entry) throw new NotFoundError(`${solution.identity.name} declares a skill called ${declared.slug}, and nothing ships one`, { field: "skills", slug: declared.slug });
      const holders = direct && leadAgentId
        ? (PLANNING_METHODS.has(declared.slug) ? [] : [leadAgentId])
        : declared.roles.flatMap((role) => agentsOfRole.get(role) ?? []);
      const skillId = await deps.skills.installForAgentsWithin(tx, companyId, teamId, entry, holders, actor);
      skillIds.push(skillId);
      skillIdOf.set(declared.slug, skillId);
    }

    const pipeline = await deps.pipelines.createPipelineWithin(
      tx,
      companyId,
      { key: slug, name, description: fillVariables(solution.identity.oneLine, values), intakeForm: [], stages: direct && !separateDelivery ? [
        { key: "in-progress", name: "In progress", position: 0, description: "", ownerAgentId: leadAgentId, isTerminal: false, slaMinutes: null, skillId: null },
        { key: "done", name: "Done", position: 1, description: "", ownerAgentId: null, isTerminal: true, slaMinutes: null, skillId: null },
      ] : stagesOf(solution, agentOfRole, values, skillIdOf) },
      actor,
    );
    await deps.pipelines.putTransitionsWithin(tx, companyId, pipeline.id, direct && !separateDelivery
      ? [{ fromStageId: pipeline.stageIds.get("in-progress")!, toStageId: pipeline.stageIds.get("done")! }]
      : transitionsOf(solution, pipeline.stageIds));

    const { id: businessFunctionId, guardrailIds } = await deps.businessFunctions.createWithin(tx, companyId, {
      teamId,
      name,
      slug,
      solutionKey: solution.key,
      // It is setting up until the blocking questions are answered and the required tools are connected.
      // A function with nothing that blocks starts below, once its tasks exist.
      status: "setting_up",
      pipelineId: pipeline.id,
      traits: traitsOfPreset(solution.behavesLike),
      ...(direct && { kickoffPath: [] }),
      deliverableTypes: direct && !separateDelivery ? [resultType] : declaredTypes,
      // The entry gives the times and the cap. A promise that names no zone takes the zone of the person who installs.
      commitment: solution.promises ? { ...solution.promises, timezone: solution.promises.timezone ?? zone } : null,
      // An entry with no promise has no commitment, so the kept routines get the zone here.
    }, actor, { awaitsPlan: true, leadAgentId, timeZone: solution.promises?.timezone ?? zone });
    // PRD 4.12 and 8: the entry's settings, where its kind of work differs from the defaults. The person can change each one.
    // Media parity, Task B2: the grant. Each later hire of one of these roles gets code access from it.
    await tx.update(functionRows).set({ codeAccessRoles: codeAccessRolesOf(solution) }).where(and(eq(functionRows.companyId, companyId), eq(functionRows.id, businessFunctionId)));
    if (solution.pacing) await tx.update(functionRows).set({ pacing: solution.pacing }).where(and(eq(functionRows.companyId, companyId), eq(functionRows.id, businessFunctionId)));
    // Every agent the install hires works for this function. A team may hold several functions.
    if (agentIds.length > 0) await tx.update(agentRows).set({ businessFunctionId }).where(and(eq(agentRows.companyId, companyId), inArray(agentRows.id, agentIds)));
    await deps.pipelines.setPipelineFunctionWithin(tx, companyId, pipeline.id, businessFunctionId);
    // The lifecycle type moves through the steps. A type declared later gets its own stages, Open and Done.
    // Publishing and evidence policies stay on their declared types. Internal work gets its own two stages.
    if (separateDelivery) {
      const typeId = await deps.businessFunctions.addTypeWithin(tx, companyId, businessFunctionId, resultType, actor);
      await deps.businessFunctions.stagesForDeclaredType(tx, companyId, businessFunctionId, typeId, resultType, actor);
    }
    const lifecycleKey = direct && !separateDelivery ? resultType.key : lifecycleTypeKeyOf(solution);
    if (lifecycleKey) await tx.update(typeRows).set({ pipelineId: pipeline.id }).where(and(eq(typeRows.companyId, companyId), eq(typeRows.businessFunctionId, businessFunctionId), eq(typeRows.key, lifecycleKey)));

    for (const setting of solution.finalEvidence ?? []) {
      const [installedType] = await tx.select({ id: typeRows.id }).from(typeRows).where(and(
        eq(typeRows.companyId, companyId), eq(typeRows.businessFunctionId, businessFunctionId), eq(typeRows.key, setting.typeKey),
      ));
      const stageId = pipeline.stageIds.get(setting.stageKey);
      if (!installedType || !stageId) throw new Error("Installed completion rule is missing its type or stage");
      await installEvidencePolicy(tx, {
        companyId, businessFunctionId, typeId: installedType.id, stageId, key: setting.key, expectedVersion: 0,
        definition: setting.definition, reason: "Initial catalog definition", actorId: actor.id,
      });
    }

    // The rules the team starts with. The function wrote the standard guardrails and the organization guardrails. The
    // entry's own rules come next. `ruleIds` leaves out the organization guardrails, because they are not rules of this function.
    const ruleIds: string[] = [...guardrailIds];
    for (const declared of solution.rules) {
      const rule = await deps.rules.createWithin(tx, companyId, { businessFunctionId, text: declared.text, reason: null, act: declared.act ?? null, setting: declared.setting ?? null, effect: "hold", tool: null, source: "entry", status: "active" }, actor);
      ruleIds.push(rule.id);
    }
    /*
     * Part 9, Task 9.6: an entry with no rule on its deliverable holds each one for the person. The person changes
     * or drops the rule to let deliverables go out. Before this, "Build your own" sent three cards out unasked.
     */
    // An entry that declares no type may declare a deliverable later. An entry whose types all stay inside sends nothing out.
    const sendsOut = typesOf(solution).some((type) => type.isDeliverable) || (solution.tracks === null && solution.produces.length === 0);
    if ((!direct || separateDelivery) && sendsOut && !solution.rules.some((declared) => declared.act === "send_out_deliverable")) {
      const rule = await deps.rules.createWithin(tx, companyId, { businessFunctionId, text: DEFAULT_DELIVERABLE_HOLD, reason: null, act: "send_out_deliverable", setting: null, effect: "hold", tool: null, source: "entry", status: "active" }, actor);
      ruleIds.push(rule.id);
    }

    // P3: the numbers. One measure per REPORTS line, and one KPI that reads each one. No facts: a number
    // reaches a tile when something reads it, so a new function reports three numbers nobody has read yet.
    const measureIds: string[] = [];
    const kpiIds: string[] = [];
    for (const [index, input] of measuresOf(solution, zone).entries()) {
      const measure = await deps.facts.defineWithin(tx, companyId, businessFunctionId, input);
      measureIds.push(measure.id);
      const report = solution.reports[index]!;
      for (const definition of reportKpis(measure, report, index, solution.reports.length)) {
        const kpi = await deps.kpis.defineWithin(tx, companyId, businessFunctionId, definition);
        kpiIds.push(kpi.id);
      }
    }

    if (solution.dashboard) await initializeDashboardLayout(tx, companyId, businessFunctionId, solution.dashboard);

    const routineIds: string[] = [];
    for (const routine of solution.routines) {
      const runs = routine.enabled;
      const owner = agentOfRole.get(routine.ownerRole) ?? null;
      const created = await deps.routines.createWithin(
        tx,
        companyId,
        {
          name: fillVariables(routine.name, values),
          description: `Runs for ${name}.`,
          documentIds: [],
          instructions: fillVariables(routine.instruction, values),
          taskTitle: `${fillVariables(routine.name, values)}: {date}`,
          agentId: owner,
          // What holds it back while the function still waits on the person.
          businessFunctionId,
          priority: 0,
          enabled: runs,
          skipWhenOpen: true,
          onMissed: "skip",
          skipWhenQuiet: false,
          // The skills step above installed the solution's skills on the team, so each slug resolves.
          skills: routine.skills,
          trigger: { kind: "schedule", schedule: { kind: "cron", expression: routine.cron, timeZone: routine.timezone ?? zone }, enabled: runs },
        },
        // B16: the catalog entry wrote the routine, so the product signs it. The progress route leaves it out.
        SYSTEM_ACTOR,
      );
      routineIds.push(created.id);
    }
    // Part C: the routines the server keeps for the lead. The function create made them already. This call makes sure.
    await deps.keptRoutines?.ensureKeptRoutinesWithin(tx, companyId, businessFunctionId);

    // No plan document. The lead's first write_plan makes it, so revision 1 of a plan is the lead's own text.
    const documentIds: string[] = [];
    for (const document of solution.documents) {
      // Owned by the pipeline: documents have no business function owner kind, and the pipeline is the
      // function's own row in every table that names an owner.
      const row = await deps.documents.createWithin(
        tx,
        companyId,
        { ownerKind: "pipeline", ownerId: pipeline.id, key: document.key, title: fillVariables(document.title, values), body: fillVariables(document.template, values), summary: `Started by ${solution.identity.name}` },
        actor,
        { purpose: document.purpose ?? null, maxChars: document.maxChars ?? null },
      );
      documentIds.push(row.id);
    }

    /*
     * The one document every function has whatever its solution declares.
     *
     * Every answer the person gives lands here, and every run of the function reads it. Before this the answer
     * sat on the closed task, and the Watcher asked for the competitors the person had already named.
     */
    const answers = await deps.documents.createWithin(
      tx,
      companyId,
      {
        ownerKind: "pipeline",
        ownerId: pipeline.id,
        key: ANSWERS_DOCUMENT.key,
        title: ANSWERS_DOCUMENT.title,
        body: [`# ${ANSWERS_DOCUMENT.title}\n\nEach answer the boss gave, under the question that asked for it. Newest last.`, ...told].join("\n\n"),
        summary: `Started by ${solution.identity.name}`,
      },
      actor,
    );
    documentIds.push(answers.id);

    /*
     * UX fixes, Task 3: the install makes no standing task. What the person asks of every deliverable is a rule of
     * the function, so it is in the prompt of every run.
     */

    let assignmentId: string | undefined;
    let assignmentIdentifier: string | undefined;
    const taskIds: string[] = [];
    // Direct owners can request optional access when the work actually needs it.
    // Keep blocking prerequisites and the declared workflow's onboarding unchanged.
    const work = startingWork(solution, values).filter(item => !direct || !deps.assignmentDelivery || !item.optional);
    const owesThePerson = work.some((item) => !item.optional);
    taskIds.push(...await writeStartingItems(tx,companyId,businessFunctionId,work,actor));

    // Task 2.5: with nothing that blocks, no answer comes to start the function. So it starts now, and the lead
    // starts on the getting-started steps now.
    if (!owesThePerson) {
      await updateFunction(tx, companyId, businessFunctionId, { status: "running", updatedAt: new Date() });
      if (direct && leadAgentId && deps.assignmentDelivery) {
        const task = await deps.tasks.createWithin(tx, companyId, {
          title: input.name?.trim() || (solution.startingWork.asksWhatToDo ? input.want?.trim().split("\n")[0]?.slice(0, 160) : null) || name,
          description: [
            !solution.startingWork.asksWhatToDo && solution.identity.oneLine,
            input.want?.trim(), input.additionalInstructions?.trim(),
            ...solution.startingWork.asks.filter(ask => askIsShown(ask, input.answers ?? {}) && input.answers?.[ask.key] != null)
              .map(ask => ask.title + " — " + answerLine(ask, input.answers?.[ask.key])),
          ].filter(Boolean).join("\n\n"),
          businessFunctionId, teamId, status: "todo", priority: 0, assignee: { kind: "agent", id: leadAgentId },
          parentTaskId: null, dueDate: null,
        }, actor, { directAssignment: true, fromPerson: true, assignmentMode: "delivery-v1" });
        assignmentId = task.id;
        assignmentIdentifier = task.identifier;
        taskIds.push(task.id);
      } else if (direct && leadAgentId) {
        // The user's request is the assignment. No plan acceptance, hires, recurring
        // schedule or external delivery authorization is implied by starting it.
        const [type] = await tx.select({ id: typeRows.id }).from(typeRows).where(and(
          eq(typeRows.companyId, companyId), eq(typeRows.businessFunctionId, businessFunctionId), eq(typeRows.pipelineId, pipeline.id),
        ));
        if (!type) throw new Error("Missing assignment type");
        const title = input.name?.trim() || input.want!.trim().split("\n")[0]!.slice(0, 160);
        const { openedTask: task } = await deps.workProducts.createWithin(tx, {
          companyId, functionId: businessFunctionId, typeId: type.id, title, source: "person", by: actor, scheduled: null,
          task: { title, directAssignment: true, description: [input.want!.trim(), input.additionalInstructions?.trim()].filter(Boolean).join("\n\n") },
        });
        if (!task) throw new Error("Missing assignment task");
        assignmentIdentifier = task.identifier;
        taskIds.push(task.id);
      } else {
        await catchUpRoutines(tx, companyId, businessFunctionId);
        const task = await deps.gettingStarted.openReadyWithin(tx, companyId, businessFunctionId);
        if (task) taskIds.push(task.id);
      }
    }

    // Part 1: the first milestone. Its write never fails the install.
    await reach(tx, log, companyId, businessFunctionId, "installed", { solutionKey: solution.key });
    log.info("solution instantiated", { companyId, solutionKey: solution.key, businessFunctionId, teamId, agents: agentIds.length, routines: routineIds.length, tasks: taskIds.length, measures: measureIds.length, skills: skillIds.length, rules: ruleIds.length });
    let introductionTaskId: string | null = null;
    const introductionLeadId = assignmentId ? leadAgentId : team.leadAgentId ?? leadAgentId;
    if ((!direct || assignmentId) && actor.kind === "user" && introductionLeadId) {
      const unnamed = team.made && !input.team && solution.identity.category === ANY_WORK_CATEGORY;
      const teamName = unnamed ? null : team.name;
      const subject = await deps.tasks.createWithin(
        tx,
        companyId,
        {
          title: assignmentId ? name.slice(0, 160) : teamName ? "Getting started with " + teamName : "Getting started",
          description: assignmentId ? `Private conversation about assignment ${assignmentIdentifier}. Discuss the request here. Respect the assignment’s pause state. Handle feedback on the delivered revisions here without repeating the delivery or asking for approval.` : "",
          status: "in_review",
          priority: 0,
          assignee: { kind: "agent", id: introductionLeadId },
          parentTaskId: null,
          dueDate: null,
        },
        actor,
        { mailSubject: true, silentAssign: true, createdBy: SYSTEM_ACTOR },
      );
      introductionTaskId = subject.id;
      await tx.insert(inboxSubjects).values({ taskId: subject.id, companyId, userId: actor.id, origin: assignmentId ?? businessFunctionId, assignmentId: assignmentId ?? null });
      await tx.update(taskRows).set({ conversationAgentId: introductionLeadId, conversationState: "answered" }).where(eq(taskRows.id, subject.id));
      await insertComment(tx, {
        id: newId(),
        companyId,
        taskId: subject.id,
        authorKind: "agent",
        authorId: introductionLeadId,
        body: assignmentId ? [
          "I’m your team lead. I’ll get started and handle the details.",
          "> " + briefExcerpt((input.want?.trim() || input.additionalInstructions?.trim() || solution.identity.oneLine).split(/(?<=[.!?])\s/u)[0]!),
          "I’ll send the work here and ask before publishing anything outside Flywheel.",
          "Want to talk first? Reply here to pause the work.",
        ].join("\n\n") : [
          welcomeWork(input, solution.identity.functionName),
          "You don’t need to reply now. I’ll send a message to your inbox when I need your input.",
        ].join("\n\n"),
      });
    }
    const teamTaskKey = (await teamTaskKeys(tx, companyId, [teamId])).get(teamId);
    return { ...(assignmentIdentifier && { assignmentIdentifier }), introductionTaskId, teamTaskKey, teamId, businessFunctionId, organizationSlug: organization.slug, teamSlug: team.slug, businessFunctionSlug: slug, pipelineId: pipeline.id, agentIds, skillIds, routineIds, documentIds, taskIds, measureIds, kpiIds, ruleIds };
  }

  /**
   * What the hires run on.
   *
   * The person chooses it on the discovery screen. With no choice the registry probes the machine for its
   * recommendation, which is what every pick did before the screen offered one.
   */
  async function prepare(input: Pick<PickInput, "harness">): Promise<PreparedPick> {
    const harness = input.harness ? { kind: input.harness.kind, config: {} } : await deps.defaultHarness();
    return { harness, known: await deps.harnessModels(harness.kind) };
  }

  /**
   * After a pick commits, the team's bank is made or updated, with the purpose of the plan the install wrote. A
   * Hindsight failure is logged and the install stands.
   */
  async function afterPick(companyId: string, solution: Solution, installed: SolutionInstantiated): Promise<void> {
    if (!deps.banks) return;
    try {
      const organization = await findCompanyById(db, companyId);
      const team = organization ? await findTeam(db, companyId, installed.teamId) : null;
      if (organization && team) await createTeamBanks({ db, banks: deps.banks, log }).ensure(organization, team);
    } catch (err) {
      log.warn("the team's bank did not reach Hindsight", { companyId, solutionKey: solution.key, teamId: installed.teamId, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Task 9.4: the role the entry of the hirer's team has under this key, and the function it belongs to. */
  async function prepareRoleHire(companyId: string, hirerAgentId: string, roleKey: string): Promise<CatalogRoleHire> {
    const hirer = await findAgent(db, companyId, hirerAgentId);
    // Functional teams, Task 10: only the hirer's function is read. An agent with no function reads every function of its team.
    const functionId = hirer ? await functionOfAgent(db, companyId, hirer) : null;
    if (!hirer || (!functionId && !hirer.teamId)) throw new ValidationError("Give roleKey only for a role of your team's catalog entry. You are on no team.", { field: "roleKey" });
    const fns = await db
      .select({ id: functionRows.id, name: functionRows.name, solutionKey: functionRows.solutionKey, codeAccessRoles: functionRows.codeAccessRoles, pipelineId: functionRows.pipelineId, leadAgentId: functionRows.leadAgentId, teamName: teamRows.name, teamLeadAgentId: teamRows.leadAgentId })
      .from(functionRows)
      .leftJoin(teamRows, eq(teamRows.id, functionRows.teamId))
      .where(and(eq(functionRows.companyId, companyId), functionId ? eq(functionRows.id, functionId) : eq(functionRows.teamId, hirer.teamId!)));
    const suggested: string[] = [];
    for (const fn of fns) {
      const solution = (await activePackage(db,fn.id))?.definition.solution ?? (fn.solutionKey ? findSolution(fn.solutionKey) : null);
      if (!solution) continue;
      suggested.push(...solution.roles.filter((role) => !role.lead).map((role) => role.key));
      const role = solution.roles.find((candidate) => candidate.key === roleKey);
      if (!role) continue;
      if (role.lead) throw new ValidationError("The lead is already hired. Give the roleKey of another role.", { field: "roleKey" });
      const values = { function_name: fn.name, team_name: fn.teamName ?? fn.name };
      // The instance this hire is, so the second Editor runs the second Editor's model.
      const same = await db
        .select({ id: agentRows.id })
        .from(agentRows)
        .where(and(eq(agentRows.companyId, companyId), eq(agentRows.businessFunctionId, fn.id), eq(agentRows.solutionRoleKey, roleKey), ne(agentRows.status, "retired")));
      const roleModel = role.models[same.length] ?? role.models[0] ?? "";
      // The hire runs where the lead runs. A model the person chose for the whole team stays chosen.
      // The function's lead. A function made by hand has none, and its team's lead leads it.
      const leadId = fn.leadAgentId ?? fn.teamLeadAgentId;
      const lead = leadId ? await findAgent(db, companyId, leadId) : null;
      const base = lead?.harness ?? (await deps.defaultHarness());
      const known = await deps.harnessModels(base.kind);
      const leadRole = solution.roles.find((candidate) => candidate.lead);
      const leadDefault = modelForHire({ picked: null, role: leadRole?.models[0] ?? "", known: known.ids, fallback: known.defaultModel });
      const leadModel = typeof base.config.model === "string" ? base.config.model : null;
      const picked = leadModel && leadModel !== leadDefault ? leadModel : null;
      const model = modelForHire({ picked, role: roleModel, known: known.ids, fallback: known.defaultModel });
      // The lead's code access never goes with the hire. Only the grant the install stored gives it.
      const { model: _leadModel, codeAccess: _leadCode, ...config } = base.config;
      const title = fillVariables(role.title, values);
      return {
        businessFunctionId: fn.id,
        functionName: fn.name,
        teamName: values.team_name,
        pipelineId: fn.pipelineId,
        solutionKey: solution.key,
        roleKey,
        role: role.role,
        name: fillVariables(role.name, values),
        title,
        charter: composeRoleCharter({ roleTitle: title, roleCharter: fillRoleCharter(role.charter, values), job: fillVariables(role.job, values) }),
        harness: { kind: base.kind, config: { ...config, ...(model ? { model } : {}), effort: role.effort, ...roleHarnessOf(role, base.kind, fn.codeAccessRoles?.includes(roleKey) ?? false) } },
      };
    }
    throw new ValidationError(`No role called ${roleKey} in your team's catalog entry. Its roles: ${[...new Set(suggested)].join(", ") || "none"}.`, { field: "roleKey" });
  }

  /** Task 9.4: inside the hire's transaction, the new agent takes the role's skills, stages, routines and delegation. */
  async function applyRoleHireWithin(tx: Executor, companyId: string, agentId: string, prepared: CatalogRoleHire): Promise<void> {
    const installed = await activePackage(tx, prepared.businessFunctionId);
    const solution = installed?.definition.solution ?? findSolution(prepared.solutionKey);
    const role = solution?.roles.find((candidate) => candidate.key === prepared.roleKey);
    if (!solution || !role) return;
    // The hire takes the copies of its team. An agent with no team takes no catalog skill.
    const [hired] = await tx.select({ teamId: agentRows.teamId }).from(agentRows).where(and(eq(agentRows.companyId, companyId), eq(agentRows.id, agentId))).limit(1);
    if (hired?.teamId) await deps.skills.giveRoleSkillsWithin(tx, companyId, hired.teamId, solution, role.key, agentId, installed?.definition.skills);
    // The stages of the role that nobody owns yet. A stage the person or the lead gave to somebody stays theirs.
    const steps = solution.steps.filter((step) => step.ownerRole === role.key).map((step) => step.key);
    if (prepared.pipelineId && steps.length > 0) {
      await tx
        .update(pipelineStages)
        .set({ ownerAgentId: agentId, updatedAt: new Date() })
        .where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.pipelineId, prepared.pipelineId), inArray(pipelineStages.key, steps), isNull(pipelineStages.ownerAgentId)));
    }
    // The routines the install wrote for this role, found by name, that nobody owns yet.
    const values = { function_name: prepared.functionName, team_name: prepared.teamName };
    const names = solution.routines.filter((routine) => routine.ownerRole === role.key).map((routine) => fillVariables(routine.name, values));
    if (names.length > 0) {
      await tx
        .update(routineRows)
        .set({ agentId, updatedAt: new Date() })
        .where(and(eq(routineRows.companyId, companyId), eq(routineRows.businessFunctionId, prepared.businessFunctionId), inArray(routineRows.name, names), isNull(routineRows.agentId)));
    }
    if (role.toolsDenied.includes("Agent") || role.canHire) {
      const permissions = (await findAgent(tx, companyId, agentId))?.permissions ?? { ...DEFAULT_AGENT_PERMISSIONS };
      await setAgentPermissions(tx, companyId, agentId, { ...permissions, ...withDelegation(permissions, !role.toolsDenied.includes("Agent")) });
    }
    log.info("a hire took its role from the entry", { companyId, agentId, businessFunctionId: prepared.businessFunctionId, roleKey: role.key, steps: steps.length, routines: names.length });
  }

  async function installDefaultWithin(tx: Executor, companyId: string, key: string, solution: Solution, input: PickInput, actor: RequestActor, prepared: PreparedPick) {
    const release = defaultPackage(key);
    if (!release) return instantiateWithin(tx, companyId, solution, input, actor, prepared.harness, prepared.known);
    const context = await readPlanContext(tx, { releaseId:key, companyId });
    const plan = planPackage(context, release);
    if (plan.preview.blockingIssues.length) throw new ValidationError(plan.preview.blockingIssues.join(". "));
    const result = await instantiateWithin(tx, companyId, plan.definition.solution, input, actor, prepared.harness, prepared.known, plan.definition);
    await recordInstallation(tx, companyId, result, release, {}, plan, input.variables);
    return result;
  }

  return {
    upgrades:createPackageUpgradeService({...deps,
      async reconcileConnections(tx,companyId,functionId,base,incoming,actor) {
        const before = new Set(base.startingWork.connections.map(c => c.key));
        const after = new Set(incoming.startingWork.connections.map(c => c.key));
        const saved = await tx.select({id:taskRows.id,slot:taskRows.setupSlotKey,status:taskRows.status}).from(taskRows)
          .where(and(eq(taskRows.companyId,companyId),eq(taskRows.businessFunctionId,functionId)));
        for (const task of saved) if (task.slot && before.has(task.slot) && !after.has(task.slot) && task.status === "todo") {
          await deps.tasks.cancelWithin(tx,companyId,task.id,actor,"Removed from the package selection");
        }
        const added = startingWork(incoming,{}).filter(i => i.connection && !before.has(i.connection.key) && !saved.some(t => t.slot === i.connection!.key && t.status !== "cancelled"));
        await writeStartingItems(tx,companyId,functionId,added,actor);
      },
    }),
    upgradeMetrics: (companyId: string, functionId: string, options?: { dryRun?: boolean }) =>
      upgradeCatalogMetrics(deps, companyId, functionId, options?.dryRun),
    upgradeStageOverviews: () => upgradeStageOverviews(db, deps.tasks),
    async upgradeInstalledMetrics() {
      const functions = await db.select({ id: functionRows.id, companyId: functionRows.companyId }).from(functionRows).where(inArray(functionRows.solutionKey, METRIC_SOLUTIONS));
      for (const fn of functions) await upgradeCatalogMetrics(deps, fn.companyId, fn.id);
    },

    /** Task 9.4: a hire by role key, for the agent service. */
    roleHires: { prepare: prepareRoleHire, applyWithin: applyRoleHireWithin } satisfies CatalogRoleSeam,

    /** The catalog. One entry in P2. */
    list(): SolutionSummary[] {
      const represented = new Set<string>();
      const entries = solutionSummaries().map(entry => {
        const release = defaultPackage(entry.key);
        if (release) represented.add(release.manifest.id);
        return release ? solutionSummary(compilePackage(release).solution) : entry;
      });
      for (const release of shippedPackages()) {
        if (release.manifest.id === "hindsight/" + release.definition.key && findSolution(release.definition.key)) continue;
        if (!represented.has(release.manifest.id) && shippedPackage(release.manifest.id)?.digest === release.digest) {
          entries.push({ ...solutionSummary(compilePackage(release).solution), catalogPackageId: release.manifest.id });
        }
      }
      // Keep the general-purpose choice after all publisher-provided entries.
      return entries.sort((a, b) => Number(a.category === ANY_WORK_CATEGORY) - Number(b.category === ANY_WORK_CATEGORY));
    },

    get(key: string): Solution {
      const solution = solutionOr404(key);
      const release = defaultPackage(key);
      return release ? { ...solution, catalogPackageId:release.manifest.id } : solution;
    },

    /**
     * Picking a solution: a team, a function, its agents, its routines, its documents and its first work
     * items, on one transaction.
     */
    async instantiate(organization: string | ((tx:Executor) => Promise<string>), solutionKey: string, input: PickInput, actor: RequestActor): Promise<SolutionInstantiated> {
      const solution = solutionOr404(solutionKey);
      // A form opened before the catalog switched may have offered only an instructions box.
      if (solution.startingWork.asksWhatToDo && !input.want?.trim() && input.additionalInstructions?.trim()
          && shippedPackage(solutionKey)?.definition.startingWork.asksWhatToDo === false) {
        input = { ...input, want: input.additionalInstructions, additionalInstructions: undefined };
      }
      // Read before the transaction opens: a probe inside it would hold the company lock while it ran.
      const prepared = await prepare(input);
      let replay = false;
      let installedCompanyId:string | undefined;
      let installed: SolutionInstantiated;
      try {
        installed = await db.transaction(async (tx) => {
          const companyId = typeof organization === "string" ? organization : await organization(tx);
          installedCompanyId = companyId;
          if (!input.deliveryKey || actor.kind !== "user") return installDefaultWithin(tx, companyId, solutionKey, solution, input, actor, prepared);
          await lockCompany(tx, companyId);
          const inputHash = createHash("sha256")
            .update(stableStringify([solutionKey, input]))
            .digest("hex");
          const [receipt] = await tx
            .select()
            .from(catalogStartReceipts)
            .where(
              and(eq(catalogStartReceipts.companyId, companyId), eq(catalogStartReceipts.userId, actor.id), eq(catalogStartReceipts.deliveryKey, input.deliveryKey)),
            );
          if (receipt) {
            if (receipt.inputHash !== inputHash) throw new ConflictError("This start request has already been used");
            replay = true;
            return receipt.result;
          }
          const result = await installDefaultWithin(tx, companyId, solutionKey, solution, input, actor, prepared);
          await tx.insert(catalogStartReceipts).values({ companyId, userId: actor.id, deliveryKey: input.deliveryKey, inputHash, result });
          return result;
        });
      } catch (err) {
        if (err instanceof ConflictError) throw new ConflictError(`${err.message}. Nothing was created.`, err.details);
        throw err;
      }
      if (!replay && installedCompanyId) await afterPick(installedCompanyId, solution, installed);
      return installed;
    },

    async previewPackage(input: PackagePreviewRequest) {
      return previewPackage(await readPlanContext(db,input),await resolvePackageRelease(db,installReleaseId(input.releaseId)),input.selection,input.targets);
    },

    async applyPackage(request: PackageApplyRequest, actor: RequestActor, companyWithin: (tx: Executor) => Promise<{id:string;created:boolean}>) {
      const { previewDigest, requestKey, input, ...choices } = request;
      if (input?.team?.kind === "existing" && choices.teamId !== input.team.teamId) throw new ValidationError("Preview this team before applying");
      if (input?.team?.kind === "new" && choices.teamId) throw new ValidationError("Choose one destination team");
      const pick = parsePick.parse({ ...input, ...(choices.teamId ? {team:{kind:"existing",teamId:choices.teamId}} : {}) });
      const prepared = await prepare(pick);
      // A fresh preview can see the team or organization this same request already created.
      const inputDigest = packageDigest({ ...choices,input:pick });
      const outcome = await db.transaction(async tx => {
        const {id:companyId,created} = await companyWithin(tx);
        if (choices.companyId && choices.companyId !== companyId) throw new ValidationError("Invalid organization");
        if (!await lockCompany(tx,companyId)) throw new NotFoundError("Organization not found");
        const [receipt] = await tx.select().from(packageApplyReceipts).where(and(eq(packageApplyReceipts.companyId,companyId),eq(packageApplyReceipts.requestKey,requestKey)));
        if (receipt) {
          if (receipt.actorId !== actor.id || receipt.inputDigest !== inputDigest) throw new ConflictError("This request key was used for a different installation");
          return {result:receipt.result};
        }
        const release = await resolvePackageRelease(tx,installReleaseId(choices.releaseId));
        const context = await readPlanContext(tx,{...choices,companyId});
        const plan = planPackage({...context,companyId:created ? undefined : companyId},release,choices.selection,choices.targets);
        if (plan.preview.digest !== previewDigest) throw new ConflictError("The installation preview has changed. Refresh the preview.");
        if (plan.preview.blockingIssues.length) throw new ValidationError(plan.preview.blockingIssues.join(". "));
        const solution = plan.definition.solution;
        const result = await instantiateWithin(tx,companyId,solution,pick,actor,prepared.harness,prepared.known,plan.definition);
        await recordInstallation(tx,companyId,result,release,choices.selection ?? {},plan,pick.variables);
        await tx.insert(packageApplyReceipts).values({companyId,requestKey,actorId:actor.id,inputDigest,result});
        return {result,after:() => afterPick(companyId,solution,result)};
      });
      await outcome.after?.();
      return outcome.result;
    },

    /** Part C5b: what the hires run on, read before the transaction of an install by an agent. */
    prepareInstall: prepare,

    /** Part C5b: the id of the existing team this pick joins, or null when it makes a new team. */
    async teamOfInstall(companyId: string, solutionKey: string, choice: SolutionInstantiate["team"]): Promise<string | null> {
      return (await existingTeamOfPick(db, companyId, solutionOr404(solutionKey), choice))?.id ?? null;
    },

    /**
     * Part C5b: the person's pick on the caller's transaction, for an install by an agent. The steps after the pick
     * reach Hindsight, so the caller runs `after` once the transaction commits.
     */
    async installWithin(tx: Executor, companyId: string, solutionKey: string, input: PickInput, actor: RequestActor, prepared: PreparedPick): Promise<{ installed: SolutionInstantiated; after: () => Promise<void> }> {
      const solution = solutionOr404(solutionKey);
      const installed = await installDefaultWithin(tx, companyId, solutionKey, solution, input, actor, prepared);
      return { installed, after: () => afterPick(companyId, solution, installed) };
    },
  };
}

/** Part 9, Task 9.6: the rule an install writes when the entry holds no deliverable. */
export const DEFAULT_DELIVERABLE_HOLD = "Hold every deliverable for my approval before it goes out.";

/** Re-exported: the roster lives in shared so the setup screen builds the same one. */
export { hiresOf } from "@hindsightai/shared";

export type SolutionService = ReturnType<typeof createSolutionService>;
