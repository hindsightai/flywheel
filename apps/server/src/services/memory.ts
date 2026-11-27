import { agents, businessFunctions, deliverableTypes, facts, goals, lessonInputs, measures, memoryPages, newId, northStarDays, northStars, routineRevisions, routineRuns, routines, skillFiles, skillVersions, skills, taskActivity, taskComments, tasks, teams, type Database, type Executor } from "@hindsight-os/db";
import { HindsightError, type MentalModel, type MentalModelInput, type RetainItem } from "@hindsight-os/hindsight-client";
import { CHARTER_DOCUMENT, ORGANIZATION_MISSION_DOCUMENT, PLAN_DOCUMENT, PROGRESS_DEFAULT_DAYS, WORK_PRODUCT_DELIVERABLE_KEY, betterOf, deriveAgentScope, findSolution, type AgentRecall, type AgentRecallResult, type ExperimentRead, type Goal, type Hypothesis, type Lookback, type LookbackRecord, type TeamTest } from "@hindsight-os/shared";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent, listAgents, toApiStatus, type AgentRow } from "../repos/agents";
import { findDeliverableType, findFunction } from "../repos/business-functions";
import { findCompanyById, type CompanyRow } from "../repos/companies";
import { findDocumentByOwnerKey, findRevisionById, findRevisionByNumber, type DocumentRow, type RevisionRow } from "../repos/documents";
import { agentRanOnTask } from "../repos/runs";
import type { MemoryPageRow } from "../repos/memory-pages";
import { lessonInputTags } from "./lesson-tags";
import type { LibraryService } from "./library";
import { findTask, type TaskRow } from "../repos/tasks";
import { findTeam } from "../repos/teams";
import { findUserById } from "../repos/users";
import { findWorkProduct, type WorkProductRow } from "../repos/work-products";
import type { OrganizationBank, OrganizationBanks } from "../slots/banks";
import { identityFieldOf } from "./deliverable-fields";
import { findHypothesis } from "./hypotheses";
import { leadOfFunction, skillOfTaskColumn, teamOfAgentRow, teamOfFunctionId, teamOfTaskRow } from "../repos/function-of-task";
import { findGoal } from "./goals";
import { OUTCOME_TAG_KEYS, choiceTag, fnTag, goalEventTags, hypothesisEventTags, hypothesisTag, measureTag, paceEventTags, teamTestEventTags, typeTag, type GoalResult, type HypothesisResult } from "./outcome-tags";
import { createBriefs, type BriefInput } from "./brief";
import { createMemoryPages } from "./memory-pages";
import { median, newestPerDeliverable } from "./progress";
import { compareReading, comparisonText, offsetWords, unitSuffix } from "./result-maths";
import { MODEL_TOKENS, OBSERVATIONS_MISSION, idPart, whatWorksModel, whatWorksModelId } from "./bank-template";
import { createTeamBanks, purposeOfPlan } from "./team-banks";
import { activeNorthStarOf } from "./north-stars";
import { SYSTEM_SPEAKER, speakerLine, speakerOf, type Speaker } from "./speaker";
import { MODEL_REFRESH_GAP_MS, createRefreshGate } from "./model-refresh-gate";
import type { LessonInputSeam } from "./skill-loop";

export interface MemoryServiceDeps {
  db: Database;
  /** Task 7.1: the MEMORY slot gives each team its client and bank. */
  banks: OrganizationBanks;
  log: Logger;
  /** Task L3: the least time between two refreshes of one team's models after comments and answers. */
  modelRefreshGapMs?: number;
  /** Plan Part D: an evidence input counts for the skill loop. `app.ts` fills the seam once the loop is built. */
  lessonInputs?: LessonInputSeam | undefined;
  /** Plan Task E2: each look-back report goes to the library, with its team as its tag. */
  library?: Pick<LibraryService, "write"> | undefined;
}

/**
 * Part 5: what kind of event a memory records. The bank and the mental models filter on `kind:<kind>`.
 *
 * A person writes a `correction` on the team page (Task 5.6).
 */
export type EventKind =
  | "feedback"
  | "answer"
  | "verdict"
  | "review"
  | "published"
  | "change"
  | "result"
  | "supervisor"
  | "correction"
  | "lookback"
  | "experiment"
  | "hypothesis"
  | "goal"
  // PRD 4.15.1: the events of the outcome loop.
  | "north-star"
  | "pace"
  | "team-test"
  | "plan"
  | "strategy"
  | "effect"
  // PRD 4.15.4: a team page made, changed or retired.
  | "page-change"
  // Task B4: a deliverable that a person wrote, as an example of the voice and the shape.
  | "exemplar"
  // Task C2: a rule from a note of the person.
  | "rule"
  // Plan 2026-11-22, Task C1: a note of the person that is a lesson input for a skill or an agent.
  | "note"
  // Plan 2026-11-22, Task F1: an agent's reflection on its own work, as a lesson input.
  | "reflection";

/** One event, ready to retain. `retainEvent` adds `kind:<kind>`. */
export interface EventInput {
  company: CompanyRow;
  /** Part A: the team whose bank keeps the event. An event with no team is not retained. */
  teamId: string | null;
  /** Stable: a second retain with the same id replaces the first. */
  documentId: string;
  kind: EventKind;
  content: string;
  context: string;
  /** Task A4: who said the words. It sets the authority and the first line of the content. */
  speaker: Speaker;
  /** The scope and provenance tags. */
  tags: string[];
  /** One consolidation pass per inner list. The default is one pass per tag. */
  scopes?: string[][] | undefined;
  /** Entity labels, such as `competitor:mem0`. */
  entities?: string[] | undefined;
  /** When the event happened, as ISO 8601. The default is now. */
  timestamp?: string | undefined;
}

/** One event about one task. `retainTaskEvent` finds the company, the scope, the team and the entity. */
export interface TaskEventInput {
  companyId: string;
  taskId: string;
  documentId: string;
  kind: EventKind;
  content: string;
  context: string;
  /** Task A4: who said the words. */
  speaker: Speaker;
  /** Whose scope the event goes into. The default is the agent assigned to the task. */
  agentId?: string | null | undefined;
  /** Part 5, Task 5.5: the person whose words the event holds. It adds `person:<user id>`, which the person's model reads. */
  personId?: string | null | undefined;
  timestamp?: string | undefined;
  /** More tags the caller knows, such as `measure:<key>` of a reading. They are tags, not scopes. */
  tags?: string[] | undefined;
  /** Task A4: when set, these are the scopes. Then tags such as `wp:<id>` do not each start a consolidation scope. */
  scopes?: string[][] | undefined;
}

/** Part 5, Task 5.5: one model's block in the prompt. A team page has the `id` that `read_team_page` takes. */
export interface LearnedBlock {
  name: string;
  content: string;
  lastRefreshedAt: string | null;
  id?: string | undefined;
}

/** Part 5, Task 5.6: one model on the team page. A page of the function has its page id and kind. */
export interface LearnedModel extends LearnedBlock {
  id: string;
  tags: string[];
  page: { id: string; kind: MemoryPageRow["kind"]; team: boolean } | null;
}

/** PRD 4.15.4: `readBy` as the row stores it. */
export type StoredReadBy = { all: true } | { routines: string[] };
export const readByOf = (stored: Record<string, unknown>): "all" | string[] => (Array.isArray(stored.routines) ? (stored.routines as string[]) : "all");

/** Part D1: the most a `recall` answers. */
const AGENT_RECALL_TOKENS = 2000;
/** The recall at run start. With a second recall for a goal, the two share it. */
const RUN_RECALL_TOKENS = 1500;
/** Part 5: how long a run's prompt waits for one model. The three reads run together. */
export const MODEL_READ_TIMEOUT_MS = 1500;

/** Part 5, Task 5.5: the stable ids of the three models. Task I1 moved "What works" into the bank template. */
export { whatWorksModelId };
export const entityModelId = (functionId: string, value: string) => `entity-${idPart(functionId)}-${idPart(value)}`;
export const personModelId = (userId: string) => `person-${idPart(userId)}`;

/**
 * The source queries. Hindsight runs each one as a reflect on every refresh.
 *
 * Each asks for evidence counts and dates, so a reader can see how strong each point is.
 */
const entityQuery = (value: string) =>
  [
    `What does the team know about ${value}?`,
    `List the facts, results, verdicts and reviews about ${value}.`,
    "For each point, give the number of events that show it and the date of the last one.",
    "Do not guess. Leave out a point that no event shows.",
  ].join(" ");
const personQuery = (name: string) =>
  [
    `What does ${name} send back, and why?`,
    `List what ${name} approves, refuses and asks to change. Use ${name}'s own words where you can.`,
    "For each point, give the number of verdicts and comments that show it and the date of the last one.",
    "Do not guess. Leave out a point that no event shows.",
  ].join(" ");

/** A body longer than this is cut in a memory. The reason and the start of the text are what an agent learns from. */
const BODY_IN_MEMORY = 2000;
/** A field, a page query or a reason in a memory is cut at this many characters. */
const FIELD_IN_MEMORY = 500;
/** A title in a list of a memory is cut at this many characters. */
const TITLE_IN_MEMORY = 200;
const cut = (text: string, max = BODY_IN_MEMORY) => (text.length > max ? `${text.slice(0, max)}…` : text);
/** Task B4: the tag of the brief of a task that the person wrote. */
const briefTag = (taskId: string) => `brief:${taskId}`;

/**
 * Task B4: the lines a person removed from the earlier body and the lines the person added. A line that is in both
 * bodies is in neither list. The order of the lines is kept.
 */
function editedLines(previous: string, body: string): { removed: string[]; added: string[] } {
  const before = previous.split("\n");
  const after = body.split("\n");
  const inBefore = new Set(before);
  const inAfter = new Set(after);
  return { removed: before.filter((line) => line.trim() !== "" && !inAfter.has(line)), added: after.filter((line) => line.trim() !== "" && !inBefore.has(line)) };
}

/**
 * Spec §7a and Part 5: recall at run start by the agent's read scope, and retain each event once, with a stable id.
 *
 * Every retain runs after the write commits. A Hindsight failure is logged and never fails the person's write or the
 * agent's run. Nothing here retains a status change alone, a secret or raw tool output.
 */
export function createMemoryService(deps: MemoryServiceDeps) {
  const { db, banks, log } = deps;
  const teamBanks = createTeamBanks({ db, banks, log });
  /** PRD 4.15.3: the pages Hindsight writes from the facts. Each retain of an outcome event makes the pages it needs. */
  const pages = createMemoryPages({ db, log, teamBanks });
  /** Plan Part E, Task E2: the brief before work on a deliverable. */
  const briefs = createBriefs({ db, banks, log });

  async function scopeFor(companyId: string, agentId: string) {
    const chart = (await listAgents(db, companyId)).map((a) => ({ id: a.id, slug: a.slug, reportsToAgentId: a.reportsToAgentId, status: toApiStatus(a.status) }));
    return deriveAgentScope(agentId, chart);
  }
  const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

  /**
   * Part A: the team of an agent. Its own team, else the team of its function, else the team it leads.
   * Null for an agent on no team.
   */
  const teamOfAgent = (companyId: string, agent: AgentRow | null): Promise<string | null> => teamOfAgentRow(db, companyId, agent);

  /** PRD 4.15.5: the second recall of a run on a task with a goal: the goal's approach and the hypothesis title. */
  async function goalRecallOf(companyId: string, goalId: string): Promise<{ query: string; slug: string } | null> {
    const goal = await findGoal(db, companyId, goalId);
    const hypothesis = goal ? await findHypothesis(db, companyId, goal.hypothesisId) : null;
    return goal && hypothesis ? { query: `${goal.approach} ${hypothesis.title}`, slug: hypothesis.slug } : null;
  }

  /** Part A: the team of a function, or null when the organization has no such function. */
  const teamOfFunction = (companyId: string, functionId: string | null): Promise<string | null> => teamOfFunctionId(db, companyId, functionId);

  /** Part A: the team of a task's event. The team of the task's function, else the team of the agent. */
  const teamOfTask = (companyId: string, task: TaskRow, agent: AgentRow | null): Promise<string | null> => teamOfTaskRow(db, companyId, task, agent);

  /** The bank of the team. A team with no bank yet gets one now. Throws on a Hindsight failure. */
  async function bankOf(company: CompanyRow, teamId: string): Promise<OrganizationBank> {
    const target = await teamBanks.ofTeamId(company, teamId);
    if (!target) throw new NotFoundError("Team not found", { companyId: company.id, teamId });
    return target;
  }

  /** Task A4: the speaker of an event an agent wrote. */
  const agentSpeaker = (agent: { name: string } | null): Speaker => ({ kind: "agent", name: agent?.name ?? "An agent" });
  /** Task A4: the speaker of an event of an agent by id. No agent is the system, such as a job. */
  const speakerOfAgent = (companyId: string, agentId: string | null): Promise<Speaker> => speakerOf(db, companyId, agentId ? { kind: "agent", id: agentId } : null);

  /** The one retain path. Never throws. Part A: the event goes into the bank of its team. Answers whether Hindsight kept it. */
  async function retainEvent(input: EventInput): Promise<boolean> {
    if (!input.teamId) {
      log.debug("an event with no team is not retained", { companyId: input.company.id, documentId: input.documentId, kind: input.kind });
      return false;
    }
    const kindTag = `kind:${input.kind}`;
    const tags = [...new Set([...input.tags.filter((t) => !t.startsWith("kind:")), kindTag])];
    const scopes = input.scopes ?? input.tags.filter((t) => !t.startsWith("kind:") && !t.startsWith("task:")).map((t) => [t]);
    const item: RetainItem = {
      content: `${speakerLine(input.speaker)}\n${input.content}`,
      tags,
      scopes,
      context: input.context,
      documentId: input.documentId,
      metadata: { authority: input.speaker.kind, speaker: input.speaker.name },
      ...(input.entities && input.entities.length > 0 ? { entities: input.entities } : {}),
      ...(input.timestamp ? { timestamp: input.timestamp } : {}),
    };
    try {
      const target = await bankOf(input.company, input.teamId);
      await target.hindsight.retain(target.bankId, [item]);
      return true;
    } catch (err) {
      log.warn("retain event failed", { companyId: input.company.id, documentId: input.documentId, kind: input.kind, error: errorOf(err) });
      return false;
    }
  }

  /** `fn:<function slug>` for a task or document under a function. `team:` names a lead agent's scope. */
  async function teamTagOf(executor: Executor, companyId: string, functionId: string | null): Promise<string[]> {
    if (!functionId) return [];
    const fn = await findFunction(executor, companyId, functionId);
    return fn ? [`fn:${fn.slug}`] : [];
  }

  /** The identity field of a work product and the value it holds, or null. `tag` is `<field>:<value lowercased>`. */
  async function identityOfWork(companyId: string, work: { typeId: string; fields: Record<string, unknown> }): Promise<{ field: string; value: string; tag: string } | null> {
    const type = await findDeliverableType(db, companyId, work.typeId);
    if (!type) return null;
    const field = await identityFieldOf(db, companyId, type);
    const value = field ? work.fields[field] : undefined;
    if (!field || (typeof value !== "string" && typeof value !== "number") || String(value).trim() === "") return null;
    const text = String(value).trim();
    return { field, value: text, tag: `${field}:${text.toLowerCase()}` };
  }

  /** The identity of the work product a task works on, or null for a task of none. */
  async function identityOf(companyId: string, task: TaskRow): Promise<{ field: string; value: string; tag: string } | null> {
    if (!task.workProductId) return null;
    const workProduct = await findWorkProduct(db, companyId, task.workProductId);
    return workProduct ? identityOfWork(companyId, workProduct) : null;
  }

  /** `<identity field>:<value lowercased>` for a task whose work product's identity field holds a value. */
  async function entityOf(companyId: string, task: TaskRow): Promise<string[]> {
    const identity = await identityOf(companyId, task);
    return identity ? [identity.tag] : [];
  }

  const isNotFound = (err: unknown) => err instanceof HindsightError && err.status === 404;

  /** Creates the model when the bank has none with this id. True when this call created it. Throws on a Hindsight failure. */
  async function ensureModel(company: CompanyRow, teamId: string, input: MentalModelInput & { id: string }): Promise<boolean> {
    const target = await bankOf(company, teamId);
    try {
      await target.hindsight.getMentalModel(target.bankId, input.id);
      return false;
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
    try {
      await target.hindsight.createMentalModel(target.bankId, input);
    } catch (err) {
      // Another caller created the model between the read and the create. The model exists.
      if (err instanceof HindsightError && err.status === 409) return false;
      throw err;
    }
    return true;
  }

  /**
   * The model, or null when the team's bank has none with this id. Throws on any other Hindsight failure.
   * `timeoutMs` replaces the client's request timeout. A run's prompt uses it, so a slow Hindsight cannot hold the run.
   * A team with no bank holds no model, so this makes no bank.
   */
  async function modelOrNull(company: CompanyRow, teamId: string, id: string, timeoutMs?: number): Promise<MentalModel | null> {
    try {
      const target = await teamBanks.existing(company, teamId);
      if (!target) return null;
      return await target.hindsight.getMentalModel(target.bankId, id, timeoutMs === undefined ? {} : { timeoutMs });
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  /**
   * The person whose model a run of this function reads: the last person who decided an `approve` request on a
   * task of the function. Null when no person decided one yet, so no person's model exists for it.
   */
  async function deciderOf(companyId: string, functionId: string): Promise<string | null> {
    const [row] = await db
      .select({ userId: taskActivity.actorId })
      .from(taskActivity)
      .innerJoin(tasks, eq(tasks.id, taskActivity.taskId))
      .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.kind, "approval_decided"), eq(taskActivity.actorKind, "user"), eq(tasks.businessFunctionId, functionId)))
      .orderBy(desc(taskActivity.createdAt))
      .limit(1);
    return row?.userId ?? null;
  }

  /**
   * The tags, scopes and entities of an event about one task.
   *
   * The entity is a tag too. A mental model reads only the memories that carry all its tags, so the model
   * "What we know about <value>" needs the tag. A person's words carry `person:<user id>` for the person's model.
   * Neither is a scope: consolidation runs per team and per agent, never per entity or per person.
   *
   * Part A: a task that a routine run wrote carries `routine:<routine id>`. It is a tag, so a read can filter on it.
   * It is not a scope, so each routine adds no consolidation pass.
   */
  async function taskTags(company: CompanyRow, task: TaskRow, agentId: string | null, personId: string | null = null) {
    const agentTags = agentId ? (await scopeFor(company.id, agentId)).readTags : ["company"];
    const team = await teamTagOf(db, company.id, task.businessFunctionId);
    const scopeTags = [...new Set([...agentTags, ...team])];
    const entities = await entityOf(company.id, task);
    const routine = await routineTagOf(company.id, task.id);
    const person = personId ? [`person:${personId}`] : [];
    const goal = await goalTagsOf(company.id, task.goalId);
    return { tags: [...scopeTags, `task:${task.identifier}`, ...routine, ...entities, ...person, ...goal], scopes: scopeTags.map((t) => [t]), entities };
  }

  /**
   * PRD 4.15.1: the tags of the goal a task serves, `goal:`, `hypothesis:` and `measure:`, with no `fn:` tag. Empty
   * for a task with no goal. They are tags, not scopes, so a goal adds no consolidation pass.
   */
  async function goalTagsOf(companyId: string, goalId: string | null): Promise<string[]> {
    if (!goalId) return [];
    const goal = await findGoal(db, companyId, goalId);
    const hypothesis = goal ? await findHypothesis(db, companyId, goal.hypothesisId) : null;
    if (!goal || !hypothesis) return [];
    return goalEventTags({ slug: "" }, goal, hypothesis).filter((tag) => !tag.startsWith("fn:"));
  }

  /**
   * The read tags of the actor of an outcome event. An agent's own read tags. With no agent, such as the daily job or
   * a person, the read tags of the function's lead, who acts on the event. With no lead, `company`.
   */
  async function actorReadTags(companyId: string, agentId: string | null, businessFunctionId: string): Promise<string[]> {
    const id = agentId ?? (await leadOfFunction(db, companyId, businessFunctionId));
    return id ? (await scopeFor(companyId, id)).readTags : ["company"];
  }

  /** The last comment of an agent on a task: the reason the agent gave in its own words. Null with none. */
  async function lastAgentComment(companyId: string, taskId: string): Promise<string | null> {
    const [row] = await db
      .select({ body: taskComments.body })
      .from(taskComments)
      .where(and(eq(taskComments.companyId, companyId), eq(taskComments.taskId, taskId), eq(taskComments.authorKind, "agent")))
      .orderBy(desc(taskComments.createdAt))
      .limit(1);
    return row?.body ?? null;
  }

  /**
   * Part D1: the tags an agent may give to `recall`. The function tags of its team, the routine tags of its team's
   * routines, the entity tags of its team's deliverable types, every kind tag, and the agent's own read tags.
   */
  async function readableTagsOf(companyId: string, teamId: string, readTags: readonly string[]): Promise<{ accepts: (tag: string) => boolean; sentence: string }> {
    const fns = await db.select({ id: businessFunctions.id, slug: businessFunctions.slug }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId)));
    const fnIds = fns.map((fn) => fn.id);
    const [team] = await db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, teamId))).limit(1);
    const ofTeam = or(eq(agents.teamId, teamId), ...(fnIds.length > 0 ? [inArray(agents.businessFunctionId, fnIds)] : []), ...(team?.leadAgentId ? [eq(agents.id, team.leadAgentId)] : []));
    const members = (await db.select({ id: agents.id }).from(agents).where(and(eq(agents.companyId, companyId), ofTeam))).map((agent) => agent.id);
    const owners = [...(fnIds.length > 0 ? [inArray(routines.businessFunctionId, fnIds)] : []), ...(members.length > 0 ? [inArray(routines.agentId, members)] : [])];
    const routineIds = owners.length > 0 ? (await db.select({ id: routines.id }).from(routines).where(and(eq(routines.companyId, companyId), or(...owners)))).map((routine) => routine.id) : [];
    const types = fnIds.length > 0 ? await db.select().from(deliverableTypes).where(and(eq(deliverableTypes.companyId, companyId), inArray(deliverableTypes.businessFunctionId, fnIds))) : [];
    const fields = [...new Set((await Promise.all(types.map((type) => identityFieldOf(db, companyId, type)))).filter((field): field is string => Boolean(field)))];
    const exact = new Set([...readTags, ...fns.map((fn) => `fn:${fn.slug}`), ...routineIds.map((id) => `routine:${id}`), ...types.map((type) => typeTag(type.key))]);
    // PRD 4.15.5: a key of the outcome tags with a value. One filter finds the static tag and the label of the same key.
    const outcome = (tag: string) => OUTCOME_TAG_KEYS.some((key) => tag.startsWith(`${key}:`) && tag.length > key.length + 1);
    const accepts = (tag: string) => exact.has(tag) || /^kind:.+/.test(tag) || outcome(tag) || fields.some((field) => tag.startsWith(`${field}:`) && tag.length > field.length + 1);
    const parts = [
      ...fns.map((fn) => `fn:${fn.slug}`),
      "kind:<kind>",
      "a routine of your team as routine:<routine id>",
      "a deliverable type of your team as type:<key>",
      "the outcome as goal:<goal id>, hypothesis:<slug>, measure:<key>, test:<test id>, effect:<value>, cause:<value>, choice:<field>=<value> or pace:<status>",
    ];
    const work = fields.map((field) => `${field}:<value>`).join(" or ");
    const sentence = work ? `Give tags of your team: ${parts.join(", ")}, or a piece of work as ${work}.` : `Give tags of your team: ${parts.join(", ")}.`;
    return { accepts, sentence };
  }

  /** Part D2: the purpose of the plan of the agent's function, else the purposes of the plans of its team. */
  async function purposeForCheckIn(companyId: string, agent: AgentRow, teamId: string | null): Promise<string> {
    const fn = agent.businessFunctionId ? await findFunction(db, companyId, agent.businessFunctionId) : null;
    if (fn?.pipelineId) {
      const doc = await findDocumentByOwnerKey(db, companyId, "pipeline", fn.pipelineId, PLAN_DOCUMENT.key);
      const revision = doc?.currentRevisionId ? await findRevisionById(db, companyId, doc.currentRevisionId) : null;
      const purpose = revision ? purposeOfPlan(revision.body, (await activeNorthStarOf(db, companyId, fn.id))?.statement ?? null) : "";
      if (purpose) return purpose.slice(0, 500);
    }
    return teamId ? (await teamBanks.missionOf(db, companyId, teamId)).slice(0, 500) : "";
  }

  /** Part A: `routine:<routine id>` for a task that a routine run wrote. Empty for any other task. */
  async function routineTagOf(companyId: string, taskId: string): Promise<string[]> {
    const [row] = await db.select({ routineId: routineRuns.routineId }).from(routineRuns).where(and(eq(routineRuns.companyId, companyId), eq(routineRuns.taskId, taskId))).limit(1);
    return row ? [`routine:${row.routineId}`] : [];
  }

  /**
   * Plan 2026-11-22, Task C4: the skills a hypothesis names. They are the skills of the tasks that served its goals.
   * Plan Part W2, the person's answer of 2026-11-23: the skills of every team count. The work of two teams is
   * evidence for the skills of both. Each skill comes with the team its input goes to: the team of the skill, or the
   * team of the hypothesis for a skill of the organization.
   */
  async function skillsOfHypothesis(companyId: string, hypothesisId: string, hypothesisTeamId: string): Promise<Array<{ skillId: string; teamId: string }>> {
    const rows = await db
      .selectDistinct({ id: skills.id, teamId: skills.teamId })
      .from(tasks)
      .innerJoin(goals, eq(goals.id, tasks.goalId))
      .innerJoin(skills, eq(skills.id, skillOfTaskColumn))
      .where(and(eq(tasks.companyId, companyId), eq(goals.hypothesisId, hypothesisId)));
    return rows.map((row) => ({ skillId: row.id, teamId: row.teamId ?? hypothesisTeamId })).sort((a, b) => a.skillId.localeCompare(b.skillId));
  }

  /** Spec §6.4: one evidence input for each skill, on the team of the skill. A second retain of the same result writes none. */
  async function writeEvidence(companyId: string, targets: ReadonlyArray<{ skillId: string; teamId: string }>, documentId: string, text: string): Promise<void> {
    const wrote = await db.transaction(async (tx) => {
      const [done] = await tx.select({ id: lessonInputs.id }).from(lessonInputs).where(and(eq(lessonInputs.companyId, companyId), eq(lessonInputs.sourceRef, documentId), eq(lessonInputs.kind, "evidence"))).limit(1);
      if (done) return false;
      await tx.insert(lessonInputs).values(targets.map(({ skillId, teamId }) => ({ id: newId(), companyId, teamId, skillId, agentId: null, kind: "evidence" as const, authority: "evidence" as const, sourceRef: documentId, memoryDocumentId: documentId, text })));
      return true;
    });
    if (wrote) for (const { skillId } of targets) deps.lessonInputs?.added(companyId, { skillId });
  }

  async function retainTaskEvent(input: TaskEventInput): Promise<void> {
    try {
      const [company, task] = await Promise.all([findCompanyById(db, input.companyId), findTask(db, input.companyId, input.taskId)]);
      if (!company || !task) return;
      const assignee = task.assigneeKind === "agent" ? task.assigneeId : null;
      const agentId = input.agentId === undefined ? assignee : input.agentId;
      const agent = agentId ? await findAgent(db, company.id, agentId) : null;
      const { tags, scopes, entities } = await taskTags(company, task, agent?.id ?? null, input.personId ?? null);
      const teamId = await teamOfTask(company.id, task, agent);
      const all = [...new Set([...tags, ...(input.tags ?? [])])];
      await retainEvent({ company, teamId, documentId: input.documentId, kind: input.kind, content: input.content, context: input.context, speaker: input.speaker, tags: all, scopes: input.scopes ?? scopes, entities, timestamp: input.timestamp });
    } catch (err) {
      log.warn("retain event skipped", { companyId: input.companyId, taskId: input.taskId, documentId: input.documentId, error: errorOf(err) });
    }
  }

  /**
   * Run six, fault 7: the team's models after a verdict or a look-back on a task, refreshed now.
   *
   * Each model refreshes after a consolidation. The consolidation queued at the send-back ran 18 minutes later, so
   * the next run read a "What works" that said no card was sent back. The verdict is retained before this runs, and
   * a refresh reads the retained facts. The models are "What works", the model of the task's identity value and the
   * model of the person. A model the bank does not hold yet is skipped. This never throws.
   */
  async function refreshModelsOf(companyId: string, taskId: string, personId: string | null = null): Promise<void> {
    try {
      const [company, task] = await Promise.all([findCompanyById(db, companyId), findTask(db, companyId, taskId)]);
      if (!company || !task?.businessFunctionId) return;
      const identity = await identityOf(companyId, task);
      const person = personId ?? (await deciderOf(companyId, task.businessFunctionId));
      const ids = [whatWorksModelId(task.businessFunctionId), ...(identity ? [entityModelId(task.businessFunctionId, identity.value)] : []), ...(person ? [personModelId(person)] : [])];
      const teamId = await teamOfFunction(companyId, task.businessFunctionId);
      const target = teamId ? await teamBanks.existing(company, teamId) : null;
      if (!target) return;
      await Promise.all(
        ids.map(async (id) => {
          try {
            await target.hindsight.refreshMentalModel(target.bankId, id);
          } catch (err) {
            if (!isNotFound(err)) log.warn("a model was not refreshed", { companyId, taskId, modelId: id, error: errorOf(err) });
          }
        }),
      );
    } catch (err) {
      log.warn("the models were not refreshed", { companyId, taskId, error: errorOf(err) });
    }
  }

  /**
   * Task L3: one gate for each set of models a refresh picks: the function and the person. Two functions of one team
   * have their own models, so a comment on one never replaces the waiting refresh of the other.
   */
  const refreshGate = createRefreshGate<{ companyId: string; taskId: string; personId: string | null }>({
    gapMs: deps.modelRefreshGapMs ?? MODEL_REFRESH_GAP_MS,
    run: ({ companyId, taskId, personId }) => refreshModelsOf(companyId, taskId, personId),
  });

  /**
   * Memory that learns, Task L3: a person's comment or answer refreshes the team's models, like a verdict does. A burst
   * of comments must not make a burst of LLM calls, so the gate allows one refresh of one function's models, for one
   * person, in each 10 minutes. A later call in the gap makes one refresh at the end of the gap. This never throws.
   */
  async function refreshModelsSoon(companyId: string, taskId: string, personId: string | null = null): Promise<void> {
    try {
      const task = await findTask(db, companyId, taskId);
      if (!task?.businessFunctionId) return;
      await refreshGate.request(`${task.businessFunctionId}:${personId ?? "-"}`, { companyId, taskId, personId });
    } catch (err) {
      log.warn("the models were not refreshed", { companyId, taskId, error: errorOf(err) });
    }
  }

  /**
   * Plan Part D, Task D2: the models of one function, refreshed now: "What works" and the model of the person who
   * decides for the function. A model the bank does not hold yet is skipped. This never throws.
   */
  async function refreshModelsOfFunction(companyId: string, functionId: string): Promise<void> {
    try {
      const company = await findCompanyById(db, companyId);
      const teamId = company ? await teamOfFunction(companyId, functionId) : null;
      const target = company && teamId ? await teamBanks.existing(company, teamId) : null;
      if (!target) return;
      const person = await deciderOf(companyId, functionId);
      const ids = [whatWorksModelId(functionId), ...(person ? [personModelId(person)] : [])];
      for (const id of ids) {
        try {
          await target.hindsight.refreshMentalModel(target.bankId, id);
        } catch (err) {
          if (!isNotFound(err)) log.warn("a model was not refreshed", { companyId, businessFunctionId: functionId, modelId: id, error: errorOf(err) });
        }
      }
    } catch (err) {
      log.warn("the models of a function were not refreshed", { companyId, businessFunctionId: functionId, error: errorOf(err) });
    }
  }

  /** Part E1: the `routine:<routine id>` tags of the tasks of a piece: the task that created it and the tasks of its stages. */
  async function routineTagsOfWork(companyId: string, work: WorkProductRow): Promise<string[]> {
    const ofPiece = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, work.id)));
    const taskIds = [...new Set([...(work.createdByTaskId ? [work.createdByTaskId] : []), ...ofPiece.map((task) => task.id)])];
    if (taskIds.length === 0) return [];
    const rows = await db.select({ routineId: routineRuns.routineId }).from(routineRuns).where(and(eq(routineRuns.companyId, companyId), inArray(routineRuns.taskId, taskIds)));
    return [...new Set(rows.map((row) => `routine:${row.routineId}`))];
  }

  /**
   * Plan Task E2: a look-back report goes to the library with kind `lookback`. Its team is its team tag. A second
   * report from the same document replaces the first. A failed write is logged, and the agent still gets its answer.
   */
  async function lookbackToLibrary(input: { companyId: string; teamId: string | null; documentId: string; title: string; body: string; taskId: string | null; workProductId: string | null }): Promise<void> {
    if (!deps.library || !input.teamId) return;
    try {
      await deps.library.write({ companyId: input.companyId, teamId: input.teamId, kind: "lookback", title: input.title, body: input.body, sourceRef: input.documentId, taskId: input.taskId, workProductId: input.workProductId });
    } catch (err) {
      log.warn("a look-back did not reach the library", { companyId: input.companyId, documentId: input.documentId, error: errorOf(err) });
    }
  }

  /**
   * Part E1: a look-back on the result of one piece of work, `result:<work product id>:<measure key>`.
   *
   * The piece must belong to a function of the agent's team, and it must have a reading. The server adds the
   * piece's readings with their dates and the team's median. The median is over the newest reading of each other
   * piece of the function in the last 30 days, the window progress reads by default. A piece better than the median
   * is `result:high`, worse is `result:low`. For a number where lower is better, such as a position, a reading under
   * the median is better. The server decides this from the numbers, so the tag
   * always agrees with the readings in the memory. The kind is `result`. A second look-back on the same piece and
   * number replaces the first.
   */
  async function recordResultLookback(companyId: string, agentId: string, input: LookbackRecord & { workProductId: string }): Promise<Lookback> {
    const [company, agent, work] = await Promise.all([findCompanyById(db, companyId), findAgent(db, companyId, agentId), findWorkProduct(db, companyId, input.workProductId)]);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    if (!agent) throw new NotFoundError("Agent not found", { agentId });
    if (!work) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId: input.workProductId });
    const fn = await findFunction(db, companyId, work.businessFunctionId);
    const teamId = await teamOfAgent(companyId, agent);
    if (!fn || !teamId || fn.teamId !== teamId) throw new ForbiddenError("You can look back only on a piece of your team's work.", { code: "not_your_team", workProductId: work.id });
    const own = await db
      .select({ measureId: facts.measureId, key: measures.key, name: measures.name, unit: measures.unit, value: facts.value, readAt: facts.readAt })
      .from(facts)
      .innerJoin(measures, eq(measures.id, facts.measureId))
      .where(and(eq(facts.companyId, companyId), eq(facts.workProductId, work.id)))
      .orderBy(desc(facts.readAt));
    if (own.length === 0) throw new ValidationError(`${work.title} has no reading yet. Record its number with record_reading first, then look back on it.`, { field: "workProductId", code: "no_reading" });
    const keys = [...new Set(own.map((row) => row.key))];
    if (!input.measureKey && keys.length > 1) throw new ValidationError(`${work.title} has readings of more than one number. Give measureKey: ${keys.join(", ")}.`, { field: "measureKey" });
    const key = input.measureKey ?? keys[0]!;
    const readings = own.filter((row) => row.key === key);
    if (readings.length === 0) throw new ValidationError(`${work.title} has no reading of ${key}. Record it with record_reading first, or give measureKey: ${keys.join(", ")}.`, { field: "measureKey", code: "no_reading" });
    const measure = readings[0]!;
    const latest = Number(measure.value);
    const since = new Date(Date.now() - PROGRESS_DEFAULT_DAYS * 24 * 60 * 60 * 1000);
    const others = await db
      .select({ taskId: facts.taskId, workProductId: facts.workProductId, value: facts.value, readAt: facts.readAt, dimensions: facts.dimensions })
      .from(facts)
      .where(and(eq(facts.companyId, companyId), eq(facts.measureId, measure.measureId), isNotNull(facts.workProductId), ne(facts.workProductId, work.id), gte(facts.readAt, since)))
      .orderBy(asc(facts.readAt));
    const newest = newestPerDeliverable(others.map((row) => ({ ...row, value: Number(row.value) })));
    const mid = newest.length > 0 ? median(newest.map((reading) => reading.value)) : null;
    const lowerIsBetter = betterOf(findSolution(fn.solutionKey), key) === "lower";
    const result: "high" | "low" | null = mid === null || latest === mid ? null : latest > mid !== lowerIsBetter ? "high" : "low";

    const identity = await identityOfWork(companyId, work);
    const scope = await scopeFor(companyId, agentId);
    const tags = [...new Set([...scope.readTags, `fn:${fn.slug}`, ...(identity ? [identity.tag] : []), ...(await routineTagsOfWork(companyId, work)), ...(result ? [`result:${result}`] : [])])];
    const unit = measure.unit && measure.unit !== "count" ? ` ${measure.unit}` : "";
    const shown = readings.slice(0, 10).map((row) => `${Number(row.value)}${unit} on ${row.readAt.toISOString()}`);
    const comparison =
      mid === null
        ? `No other piece has a reading of ${measure.name} in the last ${PROGRESS_DEFAULT_DAYS} days, so there is no median to compare with.`
        : `The median of ${measure.name} is ${mid}${unit}, over the newest reading of ${newest.length} other ${newest.length === 1 ? "piece" : "pieces"} in the last ${PROGRESS_DEFAULT_DAYS} days. This piece is ${latest > mid ? "above" : latest < mid ? "below" : "at"} the median${lowerIsBetter ? ", and a lower number is better" : ""}, so it is ${result === "high" ? "better than" : result === "low" ? "worse than" : "at"} the median.`;
    const documentId = `result:${work.id}:${key}`;
    const content = [
      `Look-back on the result of ${work.title}${identity ? ` (${identity.field}: ${identity.value})` : ""} by ${agent.name}.`,
      `${measure.name}, newest first: ${shown.join(", ")}.`,
      comparison,
      `The parts that explain the number: ${cut(input.parts ?? "")}`,
      `Next time: ${cut(input.nextTime)}`,
    ].join("\n");
    await lookbackToLibrary({ companyId, teamId, documentId, title: `Look-back on the result of ${work.title}`, body: content, taskId: work.createdByTaskId, workProductId: work.id });
    await retainEvent({ company, teamId, documentId, kind: "result", content, context: `look-back on the result of ${work.title}`, speaker: agentSpeaker(agent), tags, scopes: [...new Set([...scope.readTags, `fn:${fn.slug}`])].map((tag) => [tag]), entities: identity ? [identity.tag] : [] });
    // Run six: the team's models read the look-back now, not after the next consolidation.
    // Team pages PRD 3.5: a team page whose tags are all on the look-back reads it now.
    const onLookback = new Set([...tags, "kind:result"]);
    const pageModels = (await activeTeamPages(fn.id)).filter((row) => row.modelId && row.tags.every((tag) => onLookback.has(tag))).map((row) => row.modelId!);
    void refreshModelIds(company, teamId, [whatWorksModelId(fn.id), ...(identity ? [entityModelId(fn.id, identity.value)] : []), ...pageModels]);
    return { taskId: work.createdByTaskId, documentId, workProductId: work.id, measureKey: key, median: mid, result };
  }

  /**
   * PRD 4.15.5: the bodies of pages, by row id. Each page is read by its model id, with the short timeout of the
   * models of the run. A page with no body yet, or one that fails to load, is left out and logged. This never throws.
   */
  async function readPagesOf(company: CompanyRow, rows: ReadonlyArray<Pick<MemoryPageRow, "id" | "teamId" | "modelId" | "slug">>): Promise<Map<string, { content: string; lastRefreshedAt: string | null }>> {
    const read = async (row: (typeof rows)[number]) => {
      if (!row.modelId) return null;
      try {
        const model = await modelOrNull(company, row.teamId, row.modelId, MODEL_READ_TIMEOUT_MS);
        if (!model?.content?.trim()) {
          log.info("a page is left out: it has no body yet", { companyId: company.id, slug: row.slug });
          return null;
        }
        return [row.id, { content: model.content, lastRefreshedAt: model.lastRefreshedAt }] as const;
      } catch (err) {
        log.warn("a page is left out: Hindsight failed", { companyId: company.id, slug: row.slug, error: errorOf(err) });
        return null;
      }
    };
    return new Map((await Promise.all(rows.map(read))).filter((entry) => entry !== null));
  }

  /** PRD 4.15.4: the team pages of a function that are not retired, oldest first. */
  async function activeTeamPages(businessFunctionId: string): Promise<MemoryPageRow[]> {
    return db
      .select()
      .from(memoryPages)
      .where(and(eq(memoryPages.businessFunctionId, businessFunctionId), eq(memoryPages.kind, "team"), isNull(memoryPages.retiredAt)))
      .orderBy(asc(memoryPages.createdAt), asc(memoryPages.id));
  }

  /** Refreshes these models of the team's bank now. A model the bank does not hold is skipped. This never throws. */
  async function refreshModelIds(company: CompanyRow, teamId: string, ids: string[]): Promise<void> {
    try {
      const target = await teamBanks.existing(company, teamId);
      if (!target) return;
      await Promise.all(
        ids.map(async (id) => {
          try {
            await target.hindsight.refreshMentalModel(target.bankId, id);
          } catch (err) {
            if (!isNotFound(err)) log.warn("a model was not refreshed", { companyId: company.id, modelId: id, error: errorOf(err) });
          }
        }),
      );
    } catch (err) {
      log.warn("the models were not refreshed", { companyId: company.id, error: errorOf(err) });
    }
  }

  return {
    retainEvent,
    retainTaskEvent,

    /**
     * Part 5, Task 5.5: the install's model "What works", `what-works-<function id>`, tagged `fn:<function slug>`.
     *
     * Hindsight refreshes it after each consolidation. A Hindsight failure is logged and never fails the install.
     */
    async createWhatWorks(companyId: string, functionId: string): Promise<void> {
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, companyId), findFunction(db, companyId, functionId)]);
        if (!company || !fn) return;
        await ensureModel(company, fn.teamId, whatWorksModel(fn));
      } catch (err) {
        log.warn("the model What works was not created", { companyId, functionId, error: errorOf(err) });
      }
    },

    /**
     * Task I1: a function made outside an install gets what `afterPick` gives an install. The team's bank takes the
     * template, which holds "What works" of each function of the team. The function's scopes get the observation
     * strategy of the template. A Hindsight failure is logged and never fails the create.
     */
    async prepareFunctionBank(companyId: string, functionId: string): Promise<void> {
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, companyId), findFunction(db, companyId, functionId)]);
        const team = company && fn ? await findTeam(db, companyId, fn.teamId) : null;
        if (!company || !fn || !team) return;
        const { hindsight, bankId } = await teamBanks.ensure(company, team);
        await hindsight.setObservationStrategy(bankId, { tags: [`fn:${fn.slug}`], mission: OBSERVATIONS_MISSION });
      } catch (err) {
        log.warn("the bank of a new function did not reach Hindsight", { companyId, functionId, error: errorOf(err) });
      }
    },

    /** Task I1, at boot: every team bank gets the template. This never throws. */
    syncAllTemplates: () => teamBanks.syncAllTemplates(),

    /**
     * Part 5, Task 5.5: the first work product for an identity value creates "What we know about <value>".
     *
     * The id is `entity-<function id>-<value>`. The tags are `fn:<function slug>` and `<field>:<value>`, and each
     * event of a task of the work product carries both. A later work product for the same value finds the model
     * and creates nothing. A Hindsight failure is logged and never fails the create.
     *
     * The work product create calls this inside its transaction, so this reads only the type and the function.
     */
    async createEntityModel(companyId: string, work: { functionId: string; typeId: string; fields: Record<string, unknown> }): Promise<void> {
      try {
        const [company, identity, fn] = await Promise.all([findCompanyById(db, companyId), identityOfWork(companyId, work), findFunction(db, companyId, work.functionId)]);
        if (!company || !identity || !fn) return;
        await ensureModel(company, fn.teamId, {
          id: entityModelId(fn.id, identity.value),
          name: `What we know about ${identity.value}`,
          sourceQuery: entityQuery(identity.value),
          tags: [`fn:${fn.slug}`, identity.tag],
          maxTokens: MODEL_TOKENS,
          trigger: { refreshAfterConsolidation: true },
        });
      } catch (err) {
        log.warn("the entity model was not created", { companyId, functionId: work.functionId, typeId: work.typeId, error: errorOf(err) });
      }
    },

    /**
     * Part 5, Task 5.5: the first verdict of a person creates "What <person> sends back, and why", `person-<user id>`.
     *
     * The tag is `person:<user id>`. The person's verdicts, comments and answers carry it. A Hindsight failure is
     * logged and never fails the verdict. Part A: the model is in the bank of the task's team, so there is one model
     * for each person and team.
     */
    async createPersonModel(companyId: string, userId: string, taskId: string): Promise<void> {
      try {
        const [company, user, task] = await Promise.all([findCompanyById(db, companyId), findUserById(db, userId), findTask(db, companyId, taskId)]);
        if (!company || !user || !task) return;
        const assignee = task.assigneeKind === "agent" && task.assigneeId ? await findAgent(db, companyId, task.assigneeId) : null;
        const teamId = await teamOfTask(companyId, task, assignee);
        if (!teamId) return;
        const name = user.displayName.trim() || "The person";
        await ensureModel(company, teamId, { id: personModelId(user.id), name: `What ${name} sends back, and why`, sourceQuery: personQuery(name), tags: [`person:${user.id}`], maxTokens: MODEL_TOKENS, trigger: { refreshAfterConsolidation: true } });
      } catch (err) {
        log.warn("the person's model was not created", { companyId, userId, error: errorOf(err) });
      }
    },

    /**
     * Part 5, Task 5.5: what a run of the function reads under "What the team learned".
     *
     * In order: "What works", then the model of the task's identity value. A model that is missing or has no content
     * yet is left out. A Hindsight failure leaves that model out and is logged. This never throws. Plan Part E, Task
     * E1: the model of the person who decided is not read. The Rules section holds what the person said.
     */
    async learnedForRun(input: { company: CompanyRow; functionId: string; task: TaskRow | null }): Promise<LearnedBlock[]> {
      const ids: string[] = [whatWorksModelId(input.functionId)];
      // Part A: the models are in the bank of the function's team.
      const teamId = await teamOfFunction(input.company.id, input.functionId).catch(() => null);
      if (!teamId) return [];
      try {
        const identity = input.task ? await identityOf(input.company.id, input.task) : null;
        if (identity) ids.push(entityModelId(input.functionId, identity.value));
      } catch (err) {
        log.warn("the models of the run were not all found", { companyId: input.company.id, functionId: input.functionId, error: errorOf(err) });
      }
      // The reads run together, each with its own short timeout. A slow Hindsight delays a run by one timeout at most.
      const read = async (id: string): Promise<LearnedBlock | null> => {
        try {
          const model = await modelOrNull(input.company, teamId, id, MODEL_READ_TIMEOUT_MS);
          if (!model) {
            log.info("a model is left out of the prompt: the bank has none", { companyId: input.company.id, modelId: id });
            return null;
          }
          if (!model.content?.trim()) {
            log.info("a model is left out of the prompt: it has no content yet", { companyId: input.company.id, modelId: id });
            return null;
          }
          return { name: model.name, content: model.content, lastRefreshedAt: model.lastRefreshedAt };
        } catch (err) {
          log.warn("a model is left out of the prompt: Hindsight failed", { companyId: input.company.id, modelId: id, error: errorOf(err) });
          return null;
        }
      };
      const fixed = (await Promise.all(ids.map(read))).filter((block): block is LearnedBlock => block !== null);
      // PRD 4.15.5, first row: the team pages whose readBy matches the run, oldest first, after the fixed models.
      try {
        const routine = input.task ? (await routineTagOf(input.company.id, input.task.id))[0]?.slice("routine:".length) : undefined;
        const rows = (await activeTeamPages(input.functionId)).filter((row) => {
          const readBy = readByOf(row.readBy);
          return readBy === "all" || (routine !== undefined && readBy.includes(routine));
        });
        const bodies = await readPagesOf(input.company, rows);
        const pages = rows.flatMap((row) => {
          const body = bodies.get(row.id);
          return body ? [{ id: row.id, name: row.name, content: body.content, lastRefreshedAt: body.lastRefreshedAt }] : [];
        });
        return [...fixed, ...pages];
      } catch (err) {
        log.warn("the team pages of the run were not read", { companyId: input.company.id, functionId: input.functionId, error: errorOf(err) });
        return fixed;
      }
    },

    /**
     * PRD 4.15.5: the bodies of the pages a run reads, by row id. Each page is read by its model id, with the short
     * timeout of the models of the run. A page with no body yet, or one that fails to load, is left out and logged.
     * This never throws.
     */
    /** Plan Part E, Task E2: the brief before work on a deliverable, or null. This never throws. */
    briefForRun: (input: BriefInput) => briefs.forRun(input),

    readPagesForRun: (company: CompanyRow, rows: ReadonlyArray<Pick<MemoryPageRow, "id" | "teamId" | "modelId" | "slug">>) => readPagesOf(company, rows),

    /**
     * Part 5, Task 5.6: the models the team page shows. "What works", the entity models of the function, and the
     * caller's own model. A Hindsight failure throws, so the page says it could not read them.
     */
    async listLearned(companyId: string, functionId: string, userId: string): Promise<LearnedModel[]> {
      const [company, fn] = await Promise.all([findCompanyById(db, companyId), findFunction(db, companyId, functionId)]);
      if (!company) throw new NotFoundError("Company not found", { companyId });
      if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId: functionId });
      const whatWorks = whatWorksModelId(fn.id);
      const entityPrefix = `entity-${idPart(fn.id)}-`;
      const target = await teamBanks.existing(company, fn.teamId);
      if (!target) return [];
      const ofTeam = await target.hindsight.listMentalModels(target.bankId, { tags: [`fn:${fn.slug}`] });
      const entities = ofTeam.filter((m) => m.id.startsWith(entityPrefix)).sort((a, b) => a.name.localeCompare(b.name));
      const person = await modelOrNull(company, fn.teamId, personModelId(userId));
      const ordered = [...ofTeam.filter((m) => m.id === whatWorks), ...entities, ...(person ? [person] : [])];
      const models: LearnedModel[] = ordered.map((m) => ({ id: m.id, name: m.name, content: m.content ?? "", lastRefreshedAt: m.lastRefreshedAt, tags: [...m.tags], page: null }));
      // PRD 4.15.3 and 4.15.4: then every page of the function that is not retired, oldest first.
      const rows = await db
        .select()
        .from(memoryPages)
        .where(and(eq(memoryPages.businessFunctionId, fn.id), isNull(memoryPages.retiredAt), isNotNull(memoryPages.modelId)))
        .orderBy(asc(memoryPages.createdAt), asc(memoryPages.id));
      const pageModels = await Promise.all(
        rows.map(async (row): Promise<LearnedModel> => {
          const model = await modelOrNull(company, row.teamId, row.modelId!);
          return { id: row.modelId!, name: row.name, content: model?.content ?? "", lastRefreshedAt: model?.lastRefreshedAt ?? null, tags: [...row.tags], page: { id: row.id, kind: row.kind, team: row.kind === "team" } };
        }),
      );
      return [...models, ...pageModels];
    },

    /**
     * Part 5, Task 5.6: a person corrects a model. The words are retained as `correction:<id>`, with `fn:<slug>` and
     * the model's own tags, so the model reads them. Then the model is refreshed.
     *
     * The model must be one the team page shows to this person. A Hindsight failure throws: the person must know
     * that the correction did not land.
     */
    async correct(companyId: string, userId: string, input: { businessFunctionId: string; modelId: string; text: string }): Promise<{ documentId: string; modelId: string }> {
      const [company, fn] = await Promise.all([findCompanyById(db, companyId), findFunction(db, companyId, input.businessFunctionId)]);
      if (!company) throw new NotFoundError("Company not found", { companyId });
      if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId: input.businessFunctionId });
      // PRD 4.15.3: any page of the function that is not retired, by its model id, as the list gives it.
      const [page] = await db
        .select({ id: memoryPages.id })
        .from(memoryPages)
        .where(and(eq(memoryPages.businessFunctionId, fn.id), eq(memoryPages.modelId, input.modelId), isNull(memoryPages.retiredAt)))
        .limit(1);
      const allowed = page !== undefined || input.modelId === whatWorksModelId(fn.id) || input.modelId.startsWith(`entity-${idPart(fn.id)}-`) || input.modelId === personModelId(userId);
      const model = allowed ? await modelOrNull(company, fn.teamId, input.modelId) : null;
      if (!model) throw new NotFoundError("Model not found", { modelId: input.modelId });
      const documentId = `correction:${newId()}`;
      const team = `fn:${fn.slug}`;
      // A page reads facts with all its tags, so the correction of a page carries them all, `kind:` tags too. A
      // fixed model keeps the earlier rule: its `kind:` tags stay off, so the correction counts as no other kind.
      const modelTags = page ? model.tags : model.tags.filter((t) => !t.startsWith("kind:"));
      const tags = [...new Set([team, ...modelTags, `person:${userId}`, "kind:correction"])];
      const target = await bankOf(company, fn.teamId);
      // Task A4: the person who wrote the correction is its speaker.
      const speaker = await speakerOf(db, companyId, { kind: "user", id: userId });
      const content = `${speakerLine(speaker)}\n${input.text.trim()}`;
      const metadata = { authority: speaker.kind, speaker: speaker.name };
      await target.hindsight.retain(target.bankId, [{ content, tags, scopes: [[team]], context: `a person's correction of ${JSON.stringify(model.name)}`, documentId, metadata }]);
      await target.hindsight.refreshMentalModel(target.bankId, model.id);
      return { documentId, modelId: model.id };
    },

    refreshModelsOf,
    refreshModelsSoon,
    refreshModelsOfFunction,

    /**
     * Part A: the recall reads the bank of the agent's team. With no team, it reads nothing.
     *
     * Part D2: a run with no task, such as a check-in, searches by the purpose of the plan of the agent's function,
     * else by the purposes of the plans of the agent's team.
     *
     * Plan 2026-11-22, Task F3 (spec §8.5): a run on a task no longer recalls by the task's title. The lessons of its
     * skills, its own lessons and the team's instructions reach the prompt with no recall. The goal recall of a task
     * is `recallForGoal`.
     */
    async recallForRun(input: { company: CompanyRow; agent: AgentRow; task: TaskRow | null }): Promise<string[]> {
      if (input.task) return [];
      const scope = await scopeFor(input.company.id, input.agent.id);
      const groups = [{ tags: scope.readTags, match: "any_strict" as const }];
      const teamId = await teamOfAgent(input.company.id, input.agent);
      const query = await purposeForCheckIn(input.company.id, input.agent, teamId);
      if (!query) return [];
      const target = teamId ? await teamBanks.existing(input.company, teamId) : null;
      if (!target) return [];
      return (await target.hindsight.recall(target.bankId, { query, tagGroups: groups, maxTokens: RUN_RECALL_TOKENS })).map((h) => h.text);
    },

    /**
     * PRD 4.15.5 and plan Task F3: the recall of a run on a task with a goal, by the goal's approach and the hypothesis
     * title, with the tag of the hypothesis. It keeps the token budget it had beside the title recall. The task's own
     * brief is left out, because the prompt already holds the task. A task with no goal recalls nothing.
     */
    async recallForGoal(input: { company: CompanyRow; agent: AgentRow; task: TaskRow }): Promise<string[]> {
      const goal = input.task.goalId ? await goalRecallOf(input.company.id, input.task.goalId) : null;
      if (!goal) return [];
      const scope = await scopeFor(input.company.id, input.agent.id);
      const teamId = await teamOfTask(input.company.id, input.task, input.agent);
      const target = teamId ? await teamBanks.existing(input.company, teamId) : null;
      if (!target) return [];
      const own = briefTag(input.task.id);
      const hits = await target.hindsight.recall(target.bankId, { query: goal.query, tagGroups: [{ tags: scope.readTags, match: "any_strict" as const }, { tags: [hypothesisTag(goal.slug)], match: "all_strict" as const }], maxTokens: RUN_RECALL_TOKENS / 2 });
      return [...new Set(hits.filter((hit) => !hit.tags.includes(own)).map((h) => h.text))];
    },

    /**
     * Part D1: `recall`. The agent searches its team's bank. The search keeps the agent's read scope, and each tag the
     * agent gives narrows it: a memory must carry every tag. A tag outside the team is refused, so the agent cannot
     * widen what it reads. A Hindsight failure throws, so the agent knows that the search did not run.
     */
    async recallForAgent(companyId: string, agentId: string, input: AgentRecall): Promise<AgentRecallResult> {
      const [company, agent] = await Promise.all([findCompanyById(db, companyId), findAgent(db, companyId, agentId)]);
      if (!company) throw new NotFoundError("Company not found", { companyId });
      if (!agent) throw new NotFoundError("Agent not found", { agentId });
      const teamId = await teamOfAgent(companyId, agent);
      if (!teamId) throw new ConflictError("You are on no team, so you have no team memory.", { agentId });
      const scope = await scopeFor(companyId, agentId);
      const tags = [...new Set(input.tags)];
      if (tags.length > 0) {
        const allowed = await readableTagsOf(companyId, teamId, scope.readTags);
        const refused = tags.find((tag) => !allowed.accepts(tag));
        if (refused) throw new ValidationError(`You cannot search by ${refused}. ${allowed.sentence}`, { field: "tags", tag: refused });
      }
      const target = await teamBanks.existing(company, teamId);
      if (!target) return { items: [] };
      const groups = [{ tags: scope.readTags, match: "any_strict" as const }, ...(tags.length > 0 ? [{ tags, match: "all_strict" as const }] : [])];
      const hits = await target.hindsight.recall(target.bankId, { query: input.query, tagGroups: groups, maxTokens: AGENT_RECALL_TOKENS });
      return { items: hits.map((hit) => ({ id: hit.id, text: hit.text, date: hit.occurredAt ?? hit.mentionedAt, tags: hit.tags })) };
    },

    /**
     * Part 5, Task 5.3: an agent's look-back, `lookback:<task id>:<agent id>`, in the agent's own scope.
     *
     * The agent may look back only on a task it worked or filed. It worked a task it holds, or one it ran on.
     * A Hindsight failure is logged and the agent still gets its answer.
     *
     * Part E1: with `workProductId`, the look-back is about the result of that piece. See `recordResultLookback`.
     */
    async recordLookback(companyId: string, agentId: string, input: LookbackRecord): Promise<Lookback> {
      if (input.workProductId) return recordResultLookback(companyId, agentId, { ...input, workProductId: input.workProductId });
      if (!input.taskId) throw new ValidationError("Give taskId, or give workProductId for a look-back on a result.", { field: "taskId" });
      const task = await findTask(db, companyId, input.taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId: input.taskId });
      const holds = task.assigneeKind === "agent" && task.assigneeId === agentId;
      const filed = task.createdByKind === "agent" && task.createdById === agentId;
      if (!holds && !filed && !(await agentRanOnTask(db, companyId, task.id, agentId))) {
        throw new ForbiddenError("You can look back only on a task you worked or filed.", { code: "not_your_task", taskId: task.id });
      }
      const agent = await findAgent(db, companyId, agentId);
      const documentId = `lookback:${task.id}:${agentId}`;
      const content = [
        `Look-back on ${task.identifier} (${task.title}) by ${agent?.name ?? "an agent"}.`,
        `What went wrong: ${cut(input.whatWentWrong ?? "")}`,
        `Why: ${cut(input.why ?? "")}`,
        `Next time: ${cut(input.nextTime)}`,
      ].join("\n");
      await lookbackToLibrary({ companyId, teamId: await teamOfTask(companyId, task, agent), documentId, title: `Look-back on ${task.identifier}: ${task.title}`, body: content, taskId: task.id, workProductId: task.workProductId });
      await retainTaskEvent({ companyId, taskId: task.id, agentId, documentId, kind: "lookback", content, context: `look-back on ${task.identifier}`, speaker: agentSpeaker(agent) });
      // Run six: the team's models read the look-back now, not after the next consolidation.
      void refreshModelsOf(companyId, task.id);
      return { taskId: task.id, documentId };
    },

    /**
     * A work product went out: `deliverable:<work product id>`. A work product goes out once.
     *
     * The content is the work product's title and fields, and the resolution of the task that sent it out. With a
     * task, the event carries the task's tags. With none, it carries the function's tag and the identity value. It
     * runs after the commit. `taskId` alone names the work product of that task.
     */
    async retainPublished(companyId: string, ref: { workProductId?: string; taskId?: string | null }): Promise<void> {
      try {
        const task = ref.taskId ? await findTask(db, companyId, ref.taskId) : null;
        const workProductId = ref.workProductId ?? task?.workProductId ?? null;
        const workProduct = workProductId ? await findWorkProduct(db, companyId, workProductId) : null;
        if (!workProduct?.sentOutAt) return;
        const fields = Object.entries(workProduct.fields)
          .filter(([, value]) => value !== null && value !== undefined && value !== "")
          .map(([name, value]) => `${name}: ${typeof value === "string" ? cut(value, FIELD_IN_MEMORY) : JSON.stringify(value)}`);
        const content = [`${workProduct.title} went out${task ? ` with ${task.identifier}` : ""}.`, ...fields, ...(task?.resolution ? ["", cut(task.resolution)] : [])].join("\n");
        // Task A4: the server records that the work went out, so the system is the speaker.
        const event = { documentId: `deliverable:${workProduct.id}`, kind: "published" as const, content, context: `${workProduct.title} went out`, speaker: SYSTEM_SPEAKER };
        if (task) {
          await retainTaskEvent({ companyId, taskId: task.id, ...event });
          return;
        }
        const company = await findCompanyById(db, companyId);
        if (!company) return;
        const team = await teamTagOf(db, companyId, workProduct.businessFunctionId);
        const identity = await identityOfWork(companyId, workProduct);
        const entities = identity ? [identity.tag] : [];
        const teamId = await teamOfFunction(companyId, workProduct.businessFunctionId);
        await retainEvent({ company, teamId, ...event, tags: ["company", ...team, ...entities], scopes: [["company"], ...team.map((tag) => [tag])], entities, timestamp: workProduct.sentOutAt.toISOString() });
      } catch (err) {
        log.warn("retain published skipped", { companyId, ...ref, error: errorOf(err) });
      }
    },

    /**
     * A plan, the organization's mission or a charter changed: `change:<document id>:r<revision>`, with the reason.
     *
     * Revision 1 is the text the install wrote, so it is not a change. Any other document is not a change either.
     * Part A: a plan change goes to its team's bank, and the bank takes the plan's new purpose. A charter change goes
     * to the agent's team bank. A change of the organization's mission goes to every team bank, so each team keeps
     * the reason.
     */
    async retainChange(doc: DocumentRow, revision: RevisionRow): Promise<void> {
      try {
        const plan = doc.key === PLAN_DOCUMENT.key && doc.ownerKind === "pipeline";
        const organization = doc.key === ORGANIZATION_MISSION_DOCUMENT.key && doc.ownerKind === "company";
        const charter = doc.key === CHARTER_DOCUMENT.key && doc.ownerKind === "agent";
        if (!plan && !organization && !charter) return;
        const company = await findCompanyById(db, doc.companyId);
        if (!company) return;
        let tags = ["company"];
        let teamIds: string[] = [];
        if (plan) {
          const fns = await db.select({ slug: businessFunctions.slug, teamId: businessFunctions.teamId }).from(businessFunctions).where(and(eq(businessFunctions.companyId, doc.companyId), eq(businessFunctions.pipelineId, doc.ownerId)));
          tags = [...tags, ...fns.map((fn) => `fn:${fn.slug}`)];
          teamIds = [...new Set(fns.map((fn) => fn.teamId))];
          for (const teamId of teamIds) {
            try {
              await teamBanks.syncMission(company, teamId);
            } catch (err) {
              log.warn("the team bank did not take the plan's purpose", { companyId: doc.companyId, teamId, error: errorOf(err) });
            }
          }
        } else if (organization) {
          teamIds = (await teamBanks.teamsOf(company)).map((team) => team.id);
        } else {
          const agent = await findAgent(db, doc.companyId, doc.ownerId);
          if (!agent) return;
          const teamId = await teamOfAgent(doc.companyId, agent);
          const fns = teamId ? await db.select({ slug: businessFunctions.slug }).from(businessFunctions).where(and(eq(businessFunctions.companyId, doc.companyId), eq(businessFunctions.teamId, teamId))) : [];
          tags = [...new Set([...(await scopeFor(doc.companyId, agent.id)).readTags, ...fns.map((fn) => `fn:${fn.slug}`)])];
          teamIds = teamId ? [teamId] : [];
        }
        if (revision.revisionNumber <= 1) return;
        if (teamIds.length === 0) log.debug("a change with no team is not retained", { companyId: doc.companyId, documentId: doc.id });
        const reason = revision.summary?.trim() ? revision.summary.trim() : "No reason was given.";
        const content = [`${doc.title} changed (revision ${revision.revisionNumber}).`, `Reason: ${reason}`, "", cut(revision.body)].join("\n");
        const speaker = await speakerOf(db, doc.companyId, revision.authorKind ? { kind: revision.authorKind, id: revision.authorId } : null);
        for (const teamId of teamIds) {
          await retainEvent({ company, teamId, documentId: `change:${doc.id}:r${revision.revisionNumber}`, kind: "change", content, context: `${doc.title} revision ${revision.revisionNumber}`, speaker, tags, timestamp: revision.createdAt.toISOString() });
        }
      } catch (err) {
        log.warn("retain change skipped", { companyId: doc.companyId, documentId: doc.id, error: errorOf(err) });
      }
    },

    /**
     * Part C3: a skill version that an agent or a person wrote: `change:skill:<skill id>:v<version>`, with the reason.
     *
     * The version is the current version when the caller names none. A version by an install has no author, so it is
     * not retained. The memory goes to the bank of the skill's team. An agent's version has the agent's read tags and
     * `fn:` of each function of the team. Task B4: a person's version has `fn:` of each function and
     * `person:<user id>`. Its scopes are the `fn:` tags, or `company` for a team with no function.
     */
    async retainSkillChange(companyId: string, ref: { skillId: string; versionNumber?: number } | { teamId: string; slug: string }): Promise<void> {
      try {
        const [skill] =
          "skillId" in ref
            ? await db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.id, ref.skillId))).limit(1)
            : await db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, ref.teamId), eq(skills.slug, ref.slug))).limit(1);
        if (!skill?.teamId) return;
        const number = "skillId" in ref ? ref.versionNumber : undefined;
        const [version] = await db
          .select()
          .from(skillVersions)
          .where(number === undefined ? eq(skillVersions.id, skill.currentVersionId ?? "") : and(eq(skillVersions.skillId, skill.id), eq(skillVersions.versionNumber, number)))
          .limit(1);
        if (!version?.authorId || (version.authorKind !== "agent" && version.authorKind !== "user")) return;
        const company = await findCompanyById(db, companyId);
        const agent = version.authorKind === "agent" ? await findAgent(db, companyId, version.authorId) : null;
        if (!company || (version.authorKind === "agent" && !agent)) return;
        const speaker = agent ? agentSpeaker(agent) : await speakerOf(db, companyId, { kind: "user", id: version.authorId });
        const [main] = await db.select({ body: skillFiles.body }).from(skillFiles).where(and(eq(skillFiles.versionId, version.id), eq(skillFiles.path, "SKILL.md"))).limit(1);
        const fns = await db.select({ slug: businessFunctions.slug }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, skill.teamId)));
        const fnTags = fns.map((fn) => fnTag(fn.slug));
        // Task B4: a person's version scopes to the team's functions. `person:` is a tag, so it starts no consolidation pass.
        const personScopes = fnTags.length > 0 ? fnTags : ["company"];
        const tags = agent ? [...new Set([...(await scopeFor(companyId, agent.id)).readTags, ...fnTags])] : [...personScopes, `person:${version.authorId}`];
        const scopes = agent ? undefined : personScopes.map((tag) => [tag]);
        const reason = version.summary?.trim() ? version.summary.trim() : "No reason was given.";
        const what = version.versionNumber === 1 ? `${speaker.name} added the skill ${skill.slug}.` : `${speaker.name} changed the skill ${skill.slug} (version ${version.versionNumber}).`;
        const content = [what, `Reason: ${reason}`, "", cut(main?.body ?? "")].join("\n");
        await retainEvent({ company, teamId: skill.teamId, documentId: `change:skill:${skill.id}:v${version.versionNumber}`, kind: "change", content, context: `skill ${skill.slug} version ${version.versionNumber}`, speaker, tags, scopes, timestamp: version.createdAt.toISOString() });
      } catch (err) {
        log.warn("retain skill change skipped", { companyId, ...ref, error: errorOf(err) });
      }
    },

    /**
     * Task C2: one row of a person's rule, as `rule:<key>:v<n>`. The speaker is the person and the one scope is
     * `fn:<slug>`. Hindsight consolidation then updates the beliefs that conflict with it. This never throws.
     */
    async retainRule(companyId: string, rule: { key: string; version: number; text: string; checkQuestion: string | null; stageKey: string | null; businessFunctionId: string | null; personId: string; status: string }): Promise<void> {
      try {
        const company = await findCompanyById(db, companyId);
        const fn = rule.businessFunctionId ? await findFunction(db, companyId, rule.businessFunctionId) : null;
        if (!company || !fn) return;
        const speaker = await speakerOf(db, companyId, { kind: "user", id: rule.personId });
        const lines = [rule.status === "dropped" ? `The person removed this rule of the team: ${rule.text}` : `A rule of the team: ${rule.text}`];
        if (rule.checkQuestion) lines.push(`Check: ${rule.checkQuestion}`);
        if (rule.stageKey) lines.push(`Stage: ${rule.stageKey}.`);
        const tags = [fnTag(fn.slug), `person:${rule.personId}`, `rule:${rule.key}`];
        await retainEvent({ company, teamId: fn.teamId, documentId: `rule:${rule.key}:v${rule.version}`, kind: "rule", content: lines.join("\n"), context: `a rule from the person, version ${rule.version}`, speaker, tags, scopes: [[fnTag(fn.slug)]] });
      } catch (err) {
        log.warn("retain rule skipped", { companyId, ruleKey: rule.key, error: errorOf(err) });
      }
    },

    /**
     * Task B4: a task that a person created: `brief:<task id>`, with the title and the description. The tags are the
     * task's tags, `person:<user id>` and `brief:<task id>`. A run on the task leaves out its own brief by that tag. A
     * task of a function scopes to `fn:<slug>`. A task of no function keeps the task's scopes. This never throws.
     */
    async retainBrief(companyId: string, taskId: string, userId: string): Promise<void> {
      try {
        const task = await findTask(db, companyId, taskId);
        if (!task) return;
        const fn = task.businessFunctionId ? await findFunction(db, companyId, task.businessFunctionId) : null;
        const description = task.description?.trim() ? ["", cut(task.description.trim())] : [];
        const content = [`${task.identifier}: ${task.title}`, ...description].join("\n");
        const speaker = await speakerOf(db, companyId, { kind: "user", id: userId });
        await retainTaskEvent({ companyId, taskId, documentId: `brief:${task.id}`, kind: "feedback", content, context: `a task the person created, ${task.identifier}`, speaker, personId: userId, tags: [briefTag(task.id)], ...(fn ? { scopes: [[fnTag(fn.slug)]] } : {}), timestamp: task.createdAt.toISOString() });
      } catch (err) {
        log.warn("retain brief skipped", { companyId, taskId, error: errorOf(err) });
      }
    },

    /**
     * Task B4: a deliverable revision that a person wrote.
     *
     * When the revision before it was also a person's, or there was none, the person wrote all the text. That is an
     * example: `exemplar:<work product id>:r<revision>`, with `kind:exemplar`. The content tells the team to copy
     * the voice and the shape, and not the facts. The body is cut at 2,000 characters.
     *
     * When the revision before it was not a person's, the person edited the text of another author. That is
     * feedback: `edit:<work product id>:r<revision>`, with `kind:feedback`. The content holds the lines the person
     * removed and added, cut at 2,000 characters.
     *
     * The tags of both are `fn:<slug>`, `type:<type key>`, `wp:<id>` and `person:<user id>`. The one scope is
     * `fn:<slug>`. A revision by an agent, or of any other document, is not retained here. This never throws.
     */
    async retainExemplar(doc: DocumentRow, revision: RevisionRow): Promise<void> {
      try {
        if (doc.ownerKind !== "work_product" || doc.key !== WORK_PRODUCT_DELIVERABLE_KEY) return;
        if (revision.authorKind !== "user" || !revision.authorId) return;
        const [company, workProduct] = await Promise.all([findCompanyById(db, doc.companyId), findWorkProduct(db, doc.companyId, doc.ownerId)]);
        if (!company || !workProduct) return;
        const [fn, type] = await Promise.all([findFunction(db, doc.companyId, workProduct.businessFunctionId), findDeliverableType(db, doc.companyId, workProduct.typeId)]);
        if (!fn || !type) {
          log.debug("an exemplar with no function or no type is not retained", { companyId: doc.companyId, workProductId: workProduct.id });
          return;
        }
        const speaker = await speakerOf(db, doc.companyId, { kind: "user", id: revision.authorId });
        const tags = [fnTag(fn.slug), typeTag(type.key), `wp:${workProduct.id}`, `person:${revision.authorId}`];
        const common = { company, teamId: fn.teamId, context: `${type.label} ${workProduct.title} revision ${revision.revisionNumber}`, speaker, tags, scopes: [[fnTag(fn.slug)]], timestamp: revision.createdAt.toISOString() };
        const previous = revision.revisionNumber > 1 ? await findRevisionByNumber(db, doc.companyId, doc.id, revision.revisionNumber - 1) : null;
        if (!previous || previous.authorKind === "user") {
          const content = [`An example the person wrote of a good ${type.label}. Copy its voice and its shape. Do not copy its facts.`, "", cut(revision.body)].join("\n");
          await retainEvent({ ...common, documentId: `exemplar:${workProduct.id}:r${revision.revisionNumber}`, kind: "exemplar", content });
          return;
        }
        const { removed, added } = editedLines(previous.body, revision.body);
        const lines = [...(removed.length > 0 ? ["Removed:", ...removed.map((line) => `- ${line}`)] : []), ...(added.length > 0 ? ["Added:", ...added.map((line) => `+ ${line}`)] : [])];
        const content = [`${speaker.name} edited ${workProduct.title}, version ${revision.revisionNumber}.`, ...(lines.length > 0 ? ["", cut(lines.join("\n"))] : [])].join("\n");
        await retainEvent({ ...common, documentId: `edit:${workProduct.id}:r${revision.revisionNumber}`, kind: "feedback", content });
      } catch (err) {
        log.warn("retain exemplar skipped", { companyId: doc.companyId, documentId: doc.id, error: errorOf(err) });
      }
    },

    /**
     * Part C3: a routine revision that an agent wrote: `change:routine:<routine id>:r<revision>`, with the reason.
     *
     * Revision 1 is the routine the agent created. Its reason is the reason the agent gave for the routine. A revision
     * by a person is not retained. The tags are the agent's read tags, `fn:` of the routine's function and
     * `routine:<routine id>`.
     */
    async retainRoutineChange(companyId: string, routineId: string, revisionNumber: number): Promise<void> {
      try {
        const [routine] = await db.select().from(routines).where(and(eq(routines.companyId, companyId), eq(routines.id, routineId))).limit(1);
        if (!routine) return;
        const [revision] = await db.select().from(routineRevisions).where(and(eq(routineRevisions.routineId, routineId), eq(routineRevisions.revisionNumber, revisionNumber))).limit(1);
        if (!revision || revision.authorKind !== "agent" || !revision.authorId) return;
        const company = await findCompanyById(db, companyId);
        const agent = await findAgent(db, companyId, revision.authorId);
        if (!company || !agent) return;
        const fn = routine.businessFunctionId ? await findFunction(db, companyId, routine.businessFunctionId) : null;
        const teamId = fn?.teamId ?? (await teamOfAgent(companyId, agent));
        const tags = [...new Set([...(await scopeFor(companyId, agent.id)).readTags, ...(fn ? [`fn:${fn.slug}`] : []), `routine:${routine.id}`])];
        const given = revisionNumber === 1 ? routine.reason : revision.summary;
        const reason = given?.trim() ? given.trim() : "No reason was given.";
        const definition = revision.definition as { name?: unknown; instructions?: unknown };
        const name = typeof definition.name === "string" ? definition.name : routine.name;
        const instructions = typeof definition.instructions === "string" ? definition.instructions : routine.instructions;
        const what = revisionNumber === 1 ? `${agent.name} created the routine ${name}.` : `${agent.name} changed the routine ${name} (revision ${revisionNumber}).`;
        const content = [what, `Reason: ${reason}`, "", cut(instructions)].join("\n");
        await retainEvent({ company, teamId, documentId: `change:routine:${routine.id}:r${revisionNumber}`, kind: "change", content, context: `routine ${name} revision ${revisionNumber}`, speaker: agentSpeaker(agent), tags, timestamp: revision.createdAt.toISOString() });
      } catch (err) {
        log.warn("retain routine change skipped", { companyId, routineId, revisionNumber, error: errorOf(err) });
      }
    },

    /**
     * Part E2: a decided test, `experiment:<test id>`, in the bank of the function's team.
     *
     * The content holds the question, the choice and its two values, the median and the sample size of each value,
     * the weeks the test ran, the winner and the reason. The tags are the deciding agent's read tags,
     * `fn:<function slug>`, and `hypothesis:<slug>` when the test names a hypothesis. The kind is `experiment`. An
     * extension is no decision, so the caller retains only `kept` and `dropped`. This never throws.
     */
    async retainExperiment(input: { companyId: string; agentId: string; experiment: ExperimentRead; decidedOn: string }): Promise<void> {
      const { experiment } = input;
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, input.companyId), findFunction(db, input.companyId, experiment.businessFunctionId)]);
        if (!company || !fn) return;
        const scope = await scopeFor(input.companyId, input.agentId);
        const days = Math.max(0, Math.round((Date.parse(`${input.decidedOn}T00:00:00.000Z`) - Date.parse(`${experiment.startedAt}T00:00:00.000Z`)) / (24 * 60 * 60 * 1000)));
        const weeks = Math.round((days / 7) * 10) / 10;
        const pieces = (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`;
        const groups = experiment.readout.map((entry) => (entry.median === null ? `${entry.value}: no median, ${pieces(entry.sampleSize)}.` : `${entry.value}: median ${entry.median} over ${pieces(entry.sampleSize)}.`));
        const winner = experiment.status === "kept" && experiment.keptValue ? experiment.keptValue : "none";
        const content = [
          `The test "${experiment.question}" was decided: ${experiment.status}.`,
          `Choice: ${experiment.choiceField}. Values: ${experiment.values.join(" and ")}. Number: ${experiment.measureKey}.`,
          ...groups,
          `It ran ${weeks} ${weeks === 1 ? "week" : "weeks"} (${days} days), from ${experiment.startedAt} to ${input.decidedOn}.`,
          `Winner: ${winner}.`,
          `Reason: ${cut(experiment.result ?? "No reason was given.")}`,
        ].join("\n");
        // PRD 4.15.1: a test that names a hypothesis carries its tag.
        const hypothesis = experiment.hypothesisId ? await findHypothesis(db, input.companyId, experiment.hypothesisId) : null;
        const tags = [...new Set([...scope.readTags, `fn:${fn.slug}`, ...(hypothesis ? [hypothesisTag(hypothesis.slug)] : [])])];
        await retainEvent({ company, teamId: fn.teamId, documentId: `experiment:${experiment.id}`, kind: "experiment", content, context: `test on ${experiment.choiceField} decided`, speaker: await speakerOfAgent(input.companyId, input.agentId), tags });
      } catch (err) {
        log.warn("retain experiment skipped", { companyId: input.companyId, experimentId: experiment.id, error: errorOf(err) });
      }
    },

    /**
     * PRD 4.2 and 4.15.1: a goal that is proposed, made active, declined, changed or ended, in the bank of the
     * function's team. The content holds the measure, the line from the start value to the target, the approach, the
     * status and the reason in the agent's words. The tags are the agent's read tags and `goalEventTags`, with
     * `result:<status>` for met, missed and dropped. The kind is `goal`. A status gives one document. A change gives
     * one document for each time of change. This never throws.
     */
    async retainGoal(input: { companyId: string; agentId: string; goal: Goal; event: "status" | "changed"; reason: string }): Promise<void> {
      const { goal } = input;
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, input.companyId), findFunction(db, input.companyId, goal.businessFunctionId)]);
        if (!company || !fn) return;
        const hypothesis = await findHypothesis(db, input.companyId, goal.hypothesisId);
        if (!hypothesis) return;
        const scope = await scopeFor(input.companyId, input.agentId);
        const ended = goal.status === "met" || goal.status === "missed" || goal.status === "dropped";
        const content = [
          input.event === "changed" ? `The goal on ${goal.measureKey} changed. It is ${goal.status}.` : `The goal on ${goal.measureKey} is ${goal.status}.`,
          `From ${goal.startValue} on ${goal.startOn} to ${goal.target} on ${goal.endOn}, ${goal.shape}.`,
          `Hypothesis: ${hypothesis.title} (${hypothesis.slug}).`,
          `Approach: ${cut(goal.approach)}`,
          `Reason: ${cut(input.reason)}`,
        ].join("\n");
        const tags = [...new Set([...scope.readTags, ...goalEventTags(fn, goal, hypothesis, ended ? (goal.status as GoalResult) : undefined)])];
        const documentId = input.event === "changed" ? `goal:${goal.id}:changed:${Date.parse(goal.updatedAt)}` : `goal:${goal.id}:${goal.status}`;
        await retainEvent({ company, teamId: fn.teamId, documentId, kind: "goal", content, context: `goal ${goal.id} ${input.event === "changed" ? "changed" : goal.status}`, speaker: await speakerOfAgent(input.companyId, input.agentId), tags });
        // PRD 4.15.3: an active goal has a page of its own.
        if (goal.status === "active") await pages.goalPage(input.companyId, goal.id);
      } catch (err) {
        log.warn("retain goal skipped", { companyId: input.companyId, goalId: goal.id, error: errorOf(err) });
      }
    },

    /**
     * PRD 4.9 and 4.15.1: a hypothesis that is proposed or changes status, `hypothesis:<id>:<status>`, in the bank of
     * the function's team. The content holds the title, the statement, the measure, the expected effect, the status,
     * the decision with its numbers, and the reason in the agent's words. The tags are the agent's read tags and
     * `hypothesisEventTags`, with `result:<status>` for held, failed and dropped. The kind is `hypothesis`. This never
     * throws.
     */
    async retainHypothesis(input: { companyId: string; agentId: string; hypothesis: Hypothesis; reason: string }): Promise<void> {
      const { hypothesis } = input;
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, input.companyId), findFunction(db, input.companyId, hypothesis.businessFunctionId)]);
        if (!company || !fn) return;
        const scope = await scopeFor(input.companyId, input.agentId);
        const decided = hypothesis.status === "held" || hypothesis.status === "failed" || hypothesis.status === "dropped";
        const { expected } = hypothesis;
        const content = [
          decided ? `The hypothesis "${hypothesis.title}" was decided: ${hypothesis.status}.` : `The hypothesis "${hypothesis.title}" is ${hypothesis.status}.`,
          `Statement: ${cut(hypothesis.statement)}`,
          `Number: ${hypothesis.measureKey}. Expected: ${expected.direction}, ${expected.size}, by ${expected.showsBy}. Scope: ${hypothesis.scope}.`,
          ...(hypothesis.decision ? [`Decision: ${cut(hypothesis.decision)}`] : []),
          ...(hypothesis.decidedOn ? [`Decided on ${hypothesis.decidedOn}.`] : []),
          `Evidence links: ${hypothesis.evidence.length}.`,
          `Reason: ${cut(input.reason)}`,
        ].join("\n");
        const documentId = `hypothesis:${hypothesis.id}:${hypothesis.status}`;
        // Plan 2026-11-22, Task C4 and Part W2: a held or failed hypothesis is evidence for the skills it names, of every team.
        const evidenceFor = hypothesis.status === "held" || hypothesis.status === "failed" ? await skillsOfHypothesis(input.companyId, hypothesis.id, hypothesis.teamId) : [];
        const otherTeamTags = [...new Set(evidenceFor.map((target) => target.teamId))].filter((id) => id !== hypothesis.teamId).map((id) => `team:${id}`);
        const evidenceTags = evidenceFor.length > 0 ? [...lessonInputTags({ teamId: hypothesis.teamId, targets: evidenceFor.map(({ skillId }) => ({ skillId })), authority: "evidence" }), ...otherTeamTags] : [];
        const tags = [...new Set([...scope.readTags, ...hypothesisEventTags(fn, hypothesis, decided ? (hypothesis.status as HypothesisResult) : undefined), ...evidenceTags])];
        await retainEvent({ company, teamId: fn.teamId, documentId, kind: "hypothesis", content, context: `hypothesis ${hypothesis.slug} ${hypothesis.status}`, speaker: await speakerOfAgent(input.companyId, input.agentId), tags });
        if (evidenceFor.length > 0) await writeEvidence(input.companyId, evidenceFor, documentId, content);
        // PRD 4.15.3: a proposed hypothesis gets its page, and the first one makes "What we tried".
        if (!decided) await pages.hypothesisPages(input.companyId, hypothesis.id);
      } catch (err) {
        log.warn("retain hypothesis skipped", { companyId: input.companyId, hypothesisId: hypothesis.id, error: errorOf(err) });
      }
    },

    /** PRD 4.15.3: the pages of the function whose hypothesis is decided or whose goal review ended stop their refresh. */
    freezePages: (companyId: string, businessFunctionId: string, now: Date) => pages.freezeDue(companyId, businessFunctionId, now),

    /** PRD 4.15.3: "Decisions and their effects", for the first settled decision. */
    effectsPage: (companyId: string, businessFunctionId: string) => pages.effectsPage(companyId, businessFunctionId),

    /**
     * PRD 4.15.2: the label groups of the team, written again after a hypothesis, a measure or a test is added or
     * decided. The caller calls it after its commit. A failure is logged and does not fail the caller.
     */
    async syncLabels(companyId: string, teamId: string): Promise<void> {
      try {
        const company = await findCompanyById(db, companyId);
        if (company) await teamBanks.syncLabels(company, teamId);
      } catch (err) {
        log.warn("the label groups did not reach Hindsight", { companyId, teamId, error: errorOf(err) });
      }
    },

    /** `syncLabels` for the team of a function. A function the organization no longer has writes nothing. */
    async syncLabelsOf(companyId: string, businessFunctionId: string): Promise<void> {
      try {
        const [company, teamId] = await Promise.all([findCompanyById(db, companyId), teamOfFunction(companyId, businessFunctionId)]);
        if (company && teamId) await teamBanks.syncLabels(company, teamId);
      } catch (err) {
        log.warn("the label groups did not reach Hindsight", { companyId, businessFunctionId, error: errorOf(err) });
      }
    },

    /**
     * At server start: every team bank gets its label groups, so a bank made before the labels has them too. A team
     * that fails is logged, and the others go on. Answers how many banks took the groups.
     */
    async syncAllLabels(): Promise<number> {
      const rows = await db.select({ id: teams.id, companyId: teams.companyId }).from(teams).where(isNotNull(teams.hindsightBankId));
      let written = 0;
      for (const row of rows) {
        try {
          const company = await findCompanyById(db, row.companyId);
          if (!company) continue;
          await teamBanks.syncLabels(company, row.id);
          written += 1;
        } catch (err) {
          log.warn("the label groups of a team bank did not reach Hindsight", { companyId: row.companyId, teamId: row.id, error: errorOf(err) });
        }
      }
      return written;
    },

    /** PRD 4.15.4: Hindsight's part of a team page. Each call throws on a Hindsight failure. */
    teamPageHindsight: pages.teamPage,

    /** PRD 4.15.4: the tags an agent may give a team page: the tags its `recall` accepts. */
    async readableTagsFor(companyId: string, agentId: string, teamId: string): Promise<{ accepts: (tag: string) => boolean; sentence: string }> {
      const scope = await scopeFor(companyId, agentId);
      return readableTagsOf(companyId, teamId, scope.readTags);
    },

    /**
     * Team pages PRD 3.6: a create, change or retire of a team page, `page-change:<id>`, with `kind:page-change` and
     * `fn:<slug>`. The content holds the actor, the reason, and the recipe before and after. This never throws.
     */
    async retainPageChange(input: {
      companyId: string;
      businessFunctionId: string;
      actor: { kind: "agent" | "user"; id: string };
      op: "create" | "change" | "retire";
      reason: string | null;
      before: { name: string; sourceQuery: string; tags: string[]; readBy: "all" | string[] } | null;
      after: { name: string; sourceQuery: string; tags: string[]; readBy: "all" | string[] } | null;
    }): Promise<void> {
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, input.companyId), findFunction(db, input.companyId, input.businessFunctionId)]);
        if (!company || !fn) return;
        const words = (page: NonNullable<typeof input.before>) => `name ${JSON.stringify(page.name)}, query ${JSON.stringify(cut(page.sourceQuery, FIELD_IN_MEMORY))}, tags ${page.tags.join(", ") || "none"}, read by ${page.readBy === "all" ? "every run" : `the routines ${page.readBy.join(", ")}`}`;
        const name = input.after?.name ?? input.before?.name ?? "a page";
        const content = [
          `${input.actor.kind === "agent" ? "An agent of the team" : "The person"} ${input.op === "create" ? "made" : input.op === "change" ? "changed" : "retired"} the team page ${JSON.stringify(name)} of ${fn.name}.`,
          ...(input.reason ? [`Reason: ${cut(input.reason)}`] : []),
          ...(input.before ? [`Before: ${words(input.before)}.`] : []),
          ...(input.after ? [`After: ${words(input.after)}.`] : []),
        ].join("\n");
        await retainEvent({ company, teamId: fn.teamId, documentId: `page-change:${newId()}`, kind: "page-change", content, context: `team page of ${fn.slug} ${input.op}`, speaker: await speakerOf(db, input.companyId, input.actor), tags: [fnTag(fn.slug)] });
      } catch (err) {
        log.warn("retain page change skipped", { companyId: input.companyId, businessFunctionId: input.businessFunctionId, error: errorOf(err) });
      }
    },

    /**
     * PRD 4.15.1: the north star is set or changed, `north-star:<north star id>`. The content holds the statement, the
     * measure, the done value and the reason. The tags are the actor's read tags, `fn:<slug>` and `measure:<key>`. A
     * person has no read tags, so a person's change uses the lead's. This never throws.
     */
    async retainNorthStar(input: { companyId: string; agentId: string | null; personId?: string | null | undefined; northStar: { id: string; businessFunctionId: string; statement: string; measureKey: string; doneValue: number | null }; reason: string | null }): Promise<void> {
      const { northStar } = input;
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, input.companyId), findFunction(db, input.companyId, northStar.businessFunctionId)]);
        if (!company || !fn) return;
        const readTags = await actorReadTags(input.companyId, input.agentId, fn.id);
        const content = [
          `The north star of ${fn.name} is set: ${cut(northStar.statement)}`,
          `Measure: ${northStar.measureKey}. Done value: ${northStar.doneValue ?? "none"}.`,
          `Set by ${input.agentId ? "an agent of the team" : "the person"}.`,
          ...(input.reason ? [`Reason: ${cut(input.reason)}`] : []),
        ].join("\n");
        const tags = [...new Set([...readTags, fnTag(fn.slug), measureTag(northStar.measureKey)])];
        // Task A4: an agent, else the person who set it, else the install.
        const speaker = await speakerOf(db, input.companyId, input.agentId ? { kind: "agent", id: input.agentId } : input.personId ? { kind: "user", id: input.personId } : null);
        await retainEvent({ company, teamId: fn.teamId, documentId: `north-star:${northStar.id}`, kind: "north-star", content, context: `north star of ${fn.slug} set`, speaker, tags });
        await pages.northStarPage(input.companyId, fn.id);
      } catch (err) {
        log.warn("retain north star skipped", { companyId: input.companyId, northStarId: northStar.id, error: errorOf(err) });
      }
    },

    /**
     * PRD 4.15.1: the pace status of a goal changed, `pace:<goal id>:<day>`. The daily job is the actor, so the tags
     * are the lead's read tags and `paceEventTags`. The content holds both statuses and the numbers of the day. This
     * never throws.
     */
    async retainPace(input: { companyId: string; goalId: string; from: string; pace: { day: string; status: string; current: number | null; expectedNow: number | null; projected: number | null } }): Promise<void> {
      try {
        const goal = await findGoal(db, input.companyId, input.goalId);
        if (!goal) return;
        const [company, fn, hypothesis] = await Promise.all([findCompanyById(db, input.companyId), findFunction(db, input.companyId, goal.businessFunctionId), findHypothesis(db, input.companyId, goal.hypothesisId)]);
        if (!company || !fn || !hypothesis) return;
        const readTags = await actorReadTags(input.companyId, null, fn.id);
        const { pace } = input;
        const content = [
          `The pace of goal ${goal.id} changed from ${input.from} to ${pace.status} on ${pace.day}.`,
          `The goal: ${goal.measureKey} from ${goal.startValue} to ${goal.target} by ${goal.endOn}. Hypothesis: ${hypothesis.title} (${hypothesis.slug}).`,
          `Current: ${pace.current ?? "no reading"}. Expected now: ${pace.expectedNow ?? "not known"}. Projected: ${pace.projected ?? "not known"}.`,
        ].join("\n");
        const tags = [...new Set([...readTags, ...paceEventTags(fn, goal, hypothesis, pace.status as Parameters<typeof paceEventTags>[3])])];
        await retainEvent({ company, teamId: fn.teamId, documentId: `pace:${goal.id}:${pace.day}`, kind: "pace", content, context: `pace of goal ${goal.id} ${pace.status}`, speaker: SYSTEM_SPEAKER, tags });
      } catch (err) {
        log.warn("retain pace skipped", { companyId: input.companyId, goalId: input.goalId, error: errorOf(err) });
      }
    },

    /**
     * PRD 4.15.1: a team test starts or is decided, `team-test:<test id>:<status>`. The tags are the agent's read tags
     * and `teamTestEventTags`. The content holds the change, the periods, and on decision the result and the reason.
     * This never throws.
     */
    /**
     * PRD AC 28: the measured effect of one settled decision, `effect:<kind>:<id>`, in the bank of the function's
     * team. The caller gives the tags. This adds `kind:effect`. Answers whether Hindsight kept it. This never throws.
     */
    async retainEffect(input: { companyId: string; businessFunctionId: string; documentId: string; content: string; context: string; tags: string[] }): Promise<boolean> {
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, input.companyId), findFunction(db, input.companyId, input.businessFunctionId)]);
        if (!company || !fn) return false;
        return await retainEvent({ company, teamId: fn.teamId, documentId: input.documentId, kind: "effect", content: input.content, context: input.context, speaker: SYSTEM_SPEAKER, tags: input.tags });
      } catch (err) {
        log.warn("retain effect skipped", { companyId: input.companyId, documentId: input.documentId, error: errorOf(err) });
        return false;
      }
    },

    async retainTeamTest(input: { companyId: string; agentId: string; test: TeamTest }): Promise<void> {
      const { test } = input;
      try {
        const [company, fn, hypothesis] = await Promise.all([findCompanyById(db, input.companyId), findFunction(db, input.companyId, test.businessFunctionId), findHypothesis(db, input.companyId, test.hypothesisId)]);
        if (!company || !fn || !hypothesis) return;
        const readTags = await actorReadTags(input.companyId, input.agentId, fn.id);
        const decided = test.status === "decided";
        const periods = (test.result?.periods ?? []).map((period) => `${period.withChange ? "With the change" : "Without the change"}, ${period.startOn} to ${period.endOn}: median ${period.median ?? "none"}, spread ${period.spread ?? "none"}, ${period.count} days.`);
        const content = [
          decided ? `The team test of ${hypothesis.title} (${hypothesis.slug}) was decided: ${test.decision}.` : `A team test of ${hypothesis.title} (${hypothesis.slug}) started.`,
          `Change: ${cut(test.change)}`,
          `Measure: ${test.measureKey}. Start: ${test.startOn}. Period: ${test.periodDays} days${test.alternate ? ", alternating" : ""}. Review on ${test.reviewOn}.`,
          ...periods,
          ...(test.otherCausesChecked ? [`Other causes checked: ${cut(test.otherCausesChecked)}`] : []),
          ...(test.reason ? [`Reason: ${cut(test.reason)}`] : []),
        ].join("\n");
        const tags = [...new Set([...readTags, ...teamTestEventTags(fn, test, hypothesis)])];
        await retainEvent({ company, teamId: fn.teamId, documentId: `team-test:${test.id}:${decided ? "decided" : "running"}`, kind: "team-test", content, context: `team test ${test.id} ${decided ? "decided" : "started"}`, speaker: await speakerOfAgent(input.companyId, input.agentId), tags });
      } catch (err) {
        log.warn("retain team test skipped", { companyId: input.companyId, teamTestId: test.id, error: errorOf(err) });
      }
    },

    /**
     * PRD 4.15.1: an agent answers "Plan the schedule" with work or with `hold_plan`. One event for each goal named,
     * `plan:<goal id>:<kind>:<time>`, with `goal:` and `hypothesis:`. Work for no goal gives one event with no goal
     * tag. The content holds the reason, or the work with its start days. This never throws.
     */
    async retainPlan(input: { companyId: string; agentId: string; businessFunctionId: string; at: Date; hold?: { goalId: string; reason: string } | undefined; work?: ReadonlyArray<{ title: string; startsAt: string; goalId: string | null }> | undefined }): Promise<void> {
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, input.companyId), findFunction(db, input.companyId, input.businessFunctionId)]);
        if (!company || !fn) return;
        const readTags = await actorReadTags(input.companyId, input.agentId, fn.id);
        const groups = new Map<string | null, string[]>();
        if (input.hold) groups.set(input.hold.goalId, [`The plan for goal ${input.hold.goalId} is on hold. No work is added now.`, `Reason: ${cut(input.hold.reason)}`]);
        for (const item of input.work ?? []) {
          const lines = groups.get(item.goalId) ?? [item.goalId ? `Work was put on the schedule for goal ${item.goalId}:` : "Work was put on the schedule for no goal:"];
          lines.push(`- ${item.startsAt.slice(0, 10)}: ${cut(item.title, TITLE_IN_MEMORY)}`);
          groups.set(item.goalId, lines);
        }
        const what = input.hold ? "hold" : "work";
        const speaker = await speakerOfAgent(input.companyId, input.agentId);
        for (const [goalId, lines] of groups) {
          const goal = goalId ? await findGoal(db, input.companyId, goalId) : null;
          const hypothesis = goal ? await findHypothesis(db, input.companyId, goal.hypothesisId) : null;
          const tags = [...new Set([...readTags, fnTag(fn.slug), ...(goal ? [`goal:${goal.id}`] : []), ...(hypothesis ? [hypothesisTag(hypothesis.slug)] : [])])];
          await retainEvent({ company, teamId: fn.teamId, documentId: `plan:${goalId ?? "none"}:${what}:${input.at.getTime()}`, kind: "plan", content: lines.join("\n"), context: `plan of ${fn.slug}: ${what}`, speaker, tags });
        }
      } catch (err) {
        log.warn("retain plan skipped", { companyId: input.companyId, businessFunctionId: input.businessFunctionId, error: errorOf(err) });
      }
    },

    /**
     * PRD 4.15.1: the end of a review task. "Review the strategy" gives `strategy:<task id>` with `measure:<north star
     * key>`. "Review the goal" gives `goal:<goal id>:review:<task id>` with the goal's tags. The content holds the
     * agent's last comment on the task, its reason in its own words, and the numbers of the north star. Any other task
     * gives nothing. This never throws.
     */
    async retainReviewEnd(input: { companyId: string; taskId: string }): Promise<void> {
      try {
        const [company, task] = await Promise.all([findCompanyById(db, input.companyId), findTask(db, input.companyId, input.taskId)]);
        if (!company || !task?.businessFunctionId || (task.openedWith !== "strategy_review" && task.openedWith !== "goal_ended")) return;
        const fn = await findFunction(db, input.companyId, task.businessFunctionId);
        if (!fn) return;
        const agentId = task.assigneeKind === "agent" ? task.assigneeId : null;
        const readTags = await actorReadTags(input.companyId, agentId, fn.id);
        const speaker = await speakerOfAgent(input.companyId, agentId);
        const reason = await lastAgentComment(input.companyId, task.id);
        const [northStar] = await db.select().from(northStars).where(and(eq(northStars.businessFunctionId, fn.id), eq(northStars.status, "active"))).limit(1);
        const [day] = northStar ? await db.select().from(northStarDays).where(eq(northStarDays.northStarId, northStar.id)).orderBy(desc(northStarDays.day)).limit(1) : [];
        const numbers = northStar ? [`North star: ${northStar.measureKey} is ${day?.current ?? "not read yet"}. Trend: ${day?.trend ?? "not known"} a day. Done value: ${northStar.doneValue ?? "none"}.`] : [];
        const said = `Reason: ${reason ? cut(reason) : "The agent gave no reason on the task."}`;
        if (task.openedWith === "strategy_review") {
          const tags = [...new Set([...readTags, fnTag(fn.slug), ...(northStar ? [measureTag(northStar.measureKey)] : [])])];
          const content = [`The strategy review ${task.identifier} of ${fn.name} ended.`, ...numbers, said].join("\n");
          await retainEvent({ company, teamId: fn.teamId, documentId: `strategy:${task.id}`, kind: "strategy", content, context: `strategy review of ${fn.slug} ended`, speaker, tags });
          return;
        }
        const goal = task.goalId ? await findGoal(db, input.companyId, task.goalId) : null;
        const hypothesis = goal ? await findHypothesis(db, input.companyId, goal.hypothesisId) : null;
        if (!goal || !hypothesis) return;
        const content = [`The review of goal ${goal.id} (${task.identifier}) ended. The goal is ${goal.status}.`, `The goal: ${goal.measureKey} from ${goal.startValue} to ${goal.target} by ${goal.endOn}.`, ...numbers, said].join("\n");
        const tags = [...new Set([...readTags, ...goalEventTags(fn, goal, hypothesis)])];
        await retainEvent({ company, teamId: fn.teamId, documentId: `goal:${goal.id}:review:${task.id}`, kind: "goal", content, context: `review of goal ${goal.id} ended`, speaker, tags });
      } catch (err) {
        log.warn("retain review end skipped", { companyId: input.companyId, taskId: input.taskId, error: errorOf(err) });
      }
    },

    /**
     * A reading for a deliverable: `reading:<fact id>`. The content names the measure, the value, the read time and
     * the deliverable's choices, so "What works" can tie a number to the choices behind it.
     *
     * Each reading carries `measure:<key>`, `fn:<slug>`, `wp:<id>` when it has a work product, and one
     * `choice:<field>=<value>` for each choice. A reading with a task also carries the tags of the task. A reading of
     * a work product with no task also carries the identity tag. A reading of a work product with no task has one
     * scope, `fn:<slug>`, and the system is its speaker. A reading with a task takes the agent's scopes and names the
     * agent. A reading with neither gives nothing. This never throws.
     */
    async retainReading(input: { companyId: string; fact: { id: string; taskId: string | null; workProductId: string | null; value: number | string; readAt: string; dimensions: Record<string, string> }; measure: { key: string; name: string; unit: string | null }; agentId: string | null }): Promise<void> {
      try {
        const unit = unitSuffix(input.measure.unit);
        const choices = Object.entries(input.fact.dimensions).map(([name, value]) => `${name}: ${value}`);
        // Task G2: the server compares a reading of a work product with the type's other deliverables at the same offset.
        const compared = async (workProductId: string | null) => {
          if (!workProductId) return null;
          const [row] = await db.select({ measureId: facts.measureId }).from(facts).where(and(eq(facts.companyId, input.companyId), eq(facts.id, input.fact.id)));
          const value = Number(input.fact.value);
          if (!row || !Number.isFinite(value)) return null;
          return compareReading(db, input.companyId, { measureId: row.measureId, workProductId, value, readAt: new Date(input.fact.readAt) });
        };
        const contentOf = (subject: string, comparison: Awaited<ReturnType<typeof compared>>) =>
          [
            // Task G2: one line. The read time is the item's timestamp.
            [`${input.measure.name} for ${subject}${comparison ? ` at ${offsetWords(comparison.offsetHours)}` : ""}: ${input.fact.value}${unit}.`, ...(comparison ? [comparisonText(comparison.comparison, input.measure.unit)] : [])].join(" "),
            ...(choices.length > 0 ? ["Choices of this deliverable:", ...choices] : []),
          ].join("\n");
        // PRD 4.15.1: a reading carries the tag of its measure. "What works" links the choices to the number.
        const choiceTags = Object.entries(input.fact.dimensions).map(([name, value]) => choiceTag(name, value));
        if (input.fact.taskId) {
          const task = await findTask(db, input.companyId, input.fact.taskId);
          if (!task) {
            log.debug("a reading of a task that is not found is not retained", { companyId: input.companyId, factId: input.fact.id, taskId: input.fact.taskId });
            return;
          }
          const subject = `${task.identifier} (${task.title})`;
          const workProductId = input.fact.workProductId ?? task.workProductId;
          const tags = [measureTag(input.measure.key), ...(await teamTagOf(db, input.companyId, task.businessFunctionId)), ...(workProductId ? [`wp:${workProductId}`] : []), ...choiceTags];
          await retainTaskEvent({ companyId: input.companyId, taskId: task.id, agentId: input.agentId, documentId: `reading:${input.fact.id}`, kind: "result", content: contentOf(subject, await compared(workProductId)), context: `reading of ${input.measure.key} for ${task.identifier}`, speaker: await speakerOfAgent(input.companyId, input.agentId), timestamp: input.fact.readAt, tags });
          return;
        }
        if (!input.fact.workProductId) return;
        const [company, workProduct] = await Promise.all([findCompanyById(db, input.companyId), findWorkProduct(db, input.companyId, input.fact.workProductId)]);
        if (!company || !workProduct) {
          log.debug("a reading with no company or no work product is not retained", { companyId: input.companyId, factId: input.fact.id, workProductId: input.fact.workProductId });
          return;
        }
        const fn = await findFunction(db, input.companyId, workProduct.businessFunctionId);
        if (!fn) {
          log.debug("a reading of a work product with no function is not retained", { companyId: input.companyId, factId: input.fact.id, workProductId: workProduct.id });
          return;
        }
        const identity = await identityOfWork(input.companyId, workProduct);
        const entities = identity ? [identity.tag] : [];
        const tags = [...new Set([measureTag(input.measure.key), fnTag(fn.slug), `wp:${workProduct.id}`, ...choiceTags, ...entities])];
        await retainEvent({ company, teamId: fn.teamId, documentId: `reading:${input.fact.id}`, kind: "result", content: contentOf(workProduct.title, await compared(workProduct.id)), context: `reading of ${input.measure.key} for ${workProduct.title}`, speaker: SYSTEM_SPEAKER, tags, scopes: [[fnTag(fn.slug)]], entities, timestamp: input.fact.readAt });
      } catch (err) {
        log.warn("retain reading skipped", { companyId: input.companyId, factId: input.fact.id, error: errorOf(err) });
      }
    },

    /**
     * P7: what the supervisor found and did, kept twice over: in the subject agent's scope (so the agent that was
     * corrected recalls it on its next run) and in the supervisor's (so the next supervision starts from the answer).
     * The content is the finding's own sentence plus a structured trailer a reader or a test can parse; the task is
     * nullable because a finding may be about an agent alone.
     */
    async retainFinding(input: { company: CompanyRow; supervisor: AgentRow; subject: AgentRow | null; task: TaskRow | null; finding: { id: string; summary: string; cause: string | null; severity: string; resolution: string | null; createdAt: Date } }): Promise<void> {
      try {
        const supervisorScope = await scopeFor(input.company.id, input.supervisor.id);
        const subjectScope = input.subject ? await scopeFor(input.company.id, input.subject.id) : null;
        const team = input.task ? await teamTagOf(db, input.company.id, input.task.businessFunctionId) : [];
        const scopeTags = [...new Set([...supervisorScope.readTags, ...(subjectScope?.readTags ?? []), ...team])];
        const entities = input.task ? await entityOf(input.company.id, input.task) : [];
        const tags = [...scopeTags, ...(input.task ? [`task:${input.task.identifier}`] : []), ...entities];
        // Part A: the team of the task, else the team of the agent the finding is about, else the supervisor's team.
        const teamId = (input.task ? await teamOfTask(input.company.id, input.task, input.subject) : null) ?? (await teamOfAgent(input.company.id, input.subject)) ?? (await teamOfAgent(input.company.id, input.supervisor));
        const trailer = [`task=${input.task?.identifier ?? "-"}`, `agent=${input.subject?.slug ?? "-"}`, `cause=${input.finding.cause ?? "-"}`, `severity=${input.finding.severity}`, `resolution=${input.finding.resolution ?? "-"}`, `at=${input.finding.createdAt.toISOString()}`].join(" | ");
        await retainEvent({
          company: input.company,
          teamId,
          documentId: `finding:${input.finding.id}`,
          kind: "supervisor",
          content: `${input.finding.summary}\nsupervisor | ${trailer}`,
          context: `supervisor finding${input.task ? ` on ${input.task.identifier}` : ""}`,
          speaker: agentSpeaker(input.supervisor),
          tags,
          scopes: scopeTags.map((t) => [t]),
          entities,
        });
      } catch (err) {
        log.warn("retain finding failed", { companyId: input.company.id, taskId: input.task?.id ?? null, error: errorOf(err) });
      }
    },

    /** P7: what the supervisor found before, for its next supervision run. An explicit query: a company-scope run has no task title to build one from. */
    async recallForSupervision(input: { company: CompanyRow; supervisor: AgentRow; stalls: Array<{ taskIdentifier: string; cause: string }> }): Promise<string[]> {
      const scope = await scopeFor(input.company.id, input.supervisor.id);
      const query = ["what the supervisor found and fixed before", ...input.stalls.map((s) => `${s.taskIdentifier} ${s.cause}`)].join("\n");
      // Part A: the supervisor reads the bank of its own team. A supervisor on no team reads nothing.
      const teamId = await teamOfAgent(input.company.id, input.supervisor);
      const target = teamId ? await teamBanks.existing(input.company, teamId) : null;
      if (!target) return [];
      const hits = await target.hindsight.recall(target.bankId, { query, tagGroups: [{ tags: ["kind:supervisor"], match: "all_strict" }, { tags: scope.readTags, match: "any_strict" }], maxTokens: 1500 });
      return hits.map((h) => h.text);
    },
  };
}
export type MemoryService = ReturnType<typeof createMemoryService>;
