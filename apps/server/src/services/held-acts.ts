import { and, asc, eq, notInArray } from "drizzle-orm";
import { businessFunctions, goals, newId, routines, tasks, teams, type Database, type Executor } from "@hindsight-os/db";
import {
  ApprovePayload,
  BusinessFunctionCreate,
  pacingWords,
  mergePacing,
  PacingChange,
  pacingOf,
  SolutionInstantiate,
  SYSTEM_ACTOR,
  type ActKind,
  type Actor,
  type AgentRetireByAgent,
  type FunctionCreateByAgent,
  type GoalChange,
  type GoalCreate,
  type GoalDecide,
  type GoalSetResult,
  GOAL_WARNING_WORDS,
  type GoalWarning,
  type HeldActResult,
  type HypothesisDecide,
  type NorthStarChange,
  type PacingChangeByAgent,
  type RepositoryChoose,
  type RequestEffect,
  type ScheduleChange,
  type ScheduleCreate,
  type ScheduleResult,
  type SolutionInstallByAgent,
  type TaskCancelByAgent,
  type TaskInteraction,
  type TeamCreateByAgent,
  type TeamPageAsked,
  type TeamPageWriteResult,
  type TestingChange,
} from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { findAgent, type AgentRow } from "../repos/agents";
import { findFunction, findFunctionForUpdate, functionSlugsTaken, type BusinessFunctionRow } from "../repos/business-functions";
import { findTeam, findTeamBySlug } from "../repos/teams";
import { findCompanyById, lockCompany } from "../repos/companies";
import type { Logger } from "../log";
import { functionOfAgent, functionOfTask, leadOfFunction } from "../repos/function-of-task";
import { findInteraction, findOpenApproveForEffect, lockInteraction, personOwesOnTask, toTaskInteraction, type InteractionRow } from "../repos/interactions";
import { listHoldingRules, NO_RULES, type RuleRow } from "../repos/rules";
import { findTask, lockTask, toTask, updateTask, type TaskRow } from "../repos/tasks";
import type { AgentService } from "./agents";
import type { BusinessFunctionService } from "./business-functions";
import type { TeamService } from "./company-teams";
import { ensureOrganizationGuardrailsWithin } from "./guardrail-rules";
import type { RuleService } from "./rules";
import type { PreparedPick, SolutionService } from "./solutions";
import type { CodeDeliveryService, ReachedRepository } from "./code-delivery";
import type { InteractionService } from "./interactions";
import { decideHypothesisWithin, dayOf, findHypothesis, requireDecisionFits, requireEvidenceRoom, sameDecision, type HypothesisChange } from "./hypotheses";
import type { PlanHook } from "./outcome-loop";
import { applyGoalWithin, declineGoalWithin, endGoalWithin, findGoal, goalWarningsOf, mergeFields, requireActive, requireEndAfterStart, requireOpenHypothesis, requireRoomForGoal, sameFields, startValueOf, toGoal, type GoalEnd, type GoalFields, type GoalRow, type GoalWritten } from "./goals";
import type { MemoryService } from "./memory";
import { backlogWorkOfClosedGoalsWithin, checkItems, goalScheduleInWords, requireFuture, requireScheduled, scheduleWithin, startWords } from "./schedule";
import { activeNorthStarOf, requireDeclaredMeasure, sameNorthStar, setNorthStarWithin, type NorthStarFields } from "./north-stars";
import { holdsHire, NEW_ACT, newActForEveryTry, placeOfRequest, RULE_SAYS, sampledHold, strictestOf, type SampledRule, type SamplePlace } from "./rule-holds";
import type { TaskService } from "./tasks";
import { findPageRow, teamRowSlug, toTeamPage, type TeamPageService } from "./team-pages";
import { requireLeadWhenAgent, requireOnTeam } from "./team-lead";

/** Part C5: the acts this service holds. Each one is an effect of an `approve` request. */
type HeldActEffect = Extract<RequestEffect, { kind: "cancel_task" | "change_testing" | "change_pacing" | "change_north_star" | "decide_hypothesis" | "keep_page" | "set_goal" | "decide_goal" | "schedule_work" | "choose_repository" | "retire_agent" | "create_function" }>;

/** Part C5b: what a creation makes. It is the `create` field of a `create_function` effect. */
type Creation = Extract<RequestEffect, { kind: "create_function" }>["create"];

/**
 * The 409 of a yes whose request changed after the read before the deciding transaction. The act needs that read, and
 * it must not wait on GitHub or a harness under the locks of the deciding transaction.
 */
const REQUEST_CHANGED = "The request changed. Open it again.";

/** Work that runs after the deciding transaction commits, because it reaches Hindsight. */
type AfterCommit = () => Promise<void>;

/**
 * Part C5b: what the yes to a held act reads before the deciding transaction opens. A read that waits on GitHub or on a
 * harness must hold no lock. `failed` carries the sentence of a read that failed, and the yes keeps it as its error.
 */
export type PreparedAct = { kind: "install"; ready: PreparedPick } | { kind: "choose_repository"; reached: ReachedRepository } | { kind: "failed"; error: string };

/** The rule a held request quotes, with the place of the act in its sample. A hire rule can hold an install, so it is not always a `create_function` row. */
type HoldingRule = Pick<RuleRow, "id" | "text"> & { samplePlace: number | null; act?: ActKind | null };

/**
 * The effect of a request that waits, when it is of this kind. Null for no request, another kind, or a payload that
 * does not parse. A second ask reads the first one through this.
 */
export function waitingEffectOf<K extends RequestEffect["kind"]>(open: InteractionRow | null, kind: K): Extract<RequestEffect, { kind: K }> | null {
  if (!open) return null;
  const effect = ApprovePayload.safeParse(open.payload).data?.effect;
  return effect?.kind === kind ? (effect as Extract<RequestEffect, { kind: K }>) : null;
}

/** The place of a new ask, or the place of the request that waits for it. */
const placeOf = (open: InteractionRow | null): SamplePlace => (open ? placeOfRequest(open.payload) : NEW_ACT);

/** The agent that asks, on its run. */
interface ActingAgent {
  companyId: string;
  agentId: string;
  runId: string;
}

const ONLY_THE_LEAD_CANCELS = "Only the lead of the task's function cancels a task another agent or a person created. Ask the lead.";
const CANCELLED_NOW = "The task is cancelled. No rule holds the cancel.";
const TASK_CLOSED = "This task is closed already. Nothing is left to cancel.";
const WAITS_ON_PERSON = "This task waits on the person. You cannot cancel it.";
const testingNow = (tests: boolean) => (tests ? "Testing is on now. No rule holds the change." : "Testing is off now. No rule holds the change.");
const testingAlready = (tests: boolean) => (tests ? "Testing is on already. Nothing changed." : "Testing is off already. Nothing changed.");

/** What the agent reads when a rule holds its act. */
const heldSentence = (act: string, rule: { text: string }) => `${act} waits for a person. ${RULE_SAYS}${rule.text} You are woken when the person decides. Do not block your task for it. Go on with your other work.`;

/**
 * The rule that holds this act in these functions now, or null. It is the strictest active rule of the act.
 *
 * Part E1: a rule with a sample of one in N holds the Nth act. `place` says where the act sits. See `sampledHold`.
 */
export async function actHold(db: Executor, companyId: string, functionIds: string | readonly string[] | null, act: ActKind, place: SamplePlace, ignore: ReadonlySet<string> = NO_RULES): Promise<SampledRule | null> {
  return sampledHold(db, companyId, strictestOf(await listHoldingRules(db, companyId, functionIds, act, ignore)), place);
}

/** The function a task works for: its own, else the one its routine or its team names. */
async function functionIdOfTask(db: Executor, companyId: string, task: Pick<TaskRow, "id" | "businessFunctionId">): Promise<string | null> {
  return task.businessFunctionId ?? (await functionOfTask(db, companyId, task.id))?.functionId ?? null;
}

/**
 * Part C5: the rule that holds a cancel of this task by this agent, or null. An agent that created the task cancels it
 * with no hold. Every other cancel reads the `cancel_task` rules of the task's function.
 */
export async function cancelHold(db: Executor, companyId: string, task: Pick<TaskRow, "id" | "businessFunctionId" | "createdByKind" | "createdById">, agentId: string, place: SamplePlace, ignore: ReadonlySet<string> = NO_RULES): Promise<SampledRule | null> {
  if (task.createdByKind === "agent" && task.createdById === agentId) return null;
  return actHold(db, companyId, await functionIdOfTask(db, companyId, task), "cancel_task", place, ignore);
}

/**
 * Part C5: what the person's switch writes. Testing takes the value, and a choice the lead wrote into the plan before
 * acceptance is dropped, so the acceptance does not undo it.
 */
async function setTestingWithin(tx: Executor, companyId: string, businessFunctionId: string, tests: boolean): Promise<void> {
  await tx.update(businessFunctions).set({ hasArms: tests, testsAsked: null, updatedAt: new Date() }).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId)));
}

const NOT_YOUR_TEAM = "This function is not the work of your team.";
const PACING_CHANGED = "The pacing is changed. No rule holds the change.";
const PACING_SAME = "The pacing has these values already. Nothing changed.";
/** The 409 when the open request changed three times while an agent asked. */
const ASK_AGAIN = "Another ask changed the request at the same time. Ask again.";
const TRIES = 3;

/**
 * The write of an agent's change of the pacing, at once or on the person's yes. The change goes over the function's
 * stored values under the row lock, so a value the person set in between stays. `mergePacing` checks the result, so a
 * value out of range is never written.
 */
export async function setPacingWithin(tx: Executor, companyId: string, businessFunctionId: string, change: PacingChange): Promise<boolean> {
  const fn = await findFunctionForUpdate(tx, companyId, businessFunctionId);
  if (!fn) return false;
  await tx.update(businessFunctions).set({ pacing: mergePacing(PacingChange, fn.pacing, change), updatedAt: new Date() }).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId)));
  return true;
}

/**
 * One try of an act on a function that a request of `effectKind` may hold, with the open request and the function row
 * locked. A yes and a rule change lock the request first and the function second. This takes them in the same order,
 * so it cannot deadlock with them. The function lock makes two asks on one function run one after the other. Under it
 * the lookup of the open request runs again. When it finds another request than the one locked, the try starts again.
 * After three tries the agent gets a 409.
 *
 * `key` names the effect field that finds the open request. The default is the function, so one request waits for each
 * function. An act on one record of the function, such as a hypothesis, names the record instead.
 */
export async function withOpenRequestAndFunction<T>(
  db: Database,
  companyId: string,
  businessFunctionId: string,
  effectKind: RequestEffect["kind"],
  act: (tx: Executor, fn: BusinessFunctionRow, open: InteractionRow | null) => Promise<T>,
  key: { field: string; value: string } = { field: "businessFunctionId", value: businessFunctionId },
): Promise<T> {
  const AGAIN = Symbol("again");
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const result = await db.transaction(async (tx) => {
      const seen = await findOpenApproveForEffect(tx, companyId, effectKind, key.field, key.value);
      if (seen) await lockInteraction(tx, companyId, seen.id);
      const fn = await findFunctionForUpdate(tx, companyId, businessFunctionId);
      if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId });
      const open = await findOpenApproveForEffect(tx, companyId, effectKind, key.field, key.value);
      if ((open?.id ?? null) !== (seen?.id ?? null)) return AGAIN;
      return { value: await act(tx, fn, open) };
    });
    if (result !== AGAIN) return result.value;
  }
  throw new ConflictError(ASK_AGAIN, { code: "request_changed", businessFunctionId });
}

/** The most characters in the detail of a held request. */
const REQUEST_DETAIL_MAX = 18_000;
const LEFT_THE_TEAM = "An agent that left the team";

/** The name of each agent that asks, by id. An agent that no longer exists gets a sentence. */
async function askerNames(tx: Executor, companyId: string, asks: ReadonlyArray<{ agentId: string }>): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const id of new Set(asks.map((ask) => ask.agentId))) names.set(id, (await findAgent(tx, companyId, id))?.name ?? LEFT_THE_TEAM);
  return names;
}

/** The detail of a held change of the pacing: each ask that waits, with the agent's name, the keys and the reason. */
async function asksInWords(tx: Executor, companyId: string, functionName: string, asks: ReadonlyArray<{ agentId: string; change: PacingChange; reason: string }>): Promise<string> {
  const names = await askerNames(tx, companyId, asks);
  const lines = asks.map((ask) => `- ${names.get(ask.agentId)} asks to set ${pacingWords(ask.change)}. The reason: ${ask.reason}`);
  return `Agents of the team ask to change the pacing of ${functionName}.\n\n${lines.join("\n")}`.slice(0, REQUEST_DETAIL_MAX);
}

const NORTH_STAR_CHANGED = "The north star is changed. No rule holds the change.";
const NORTH_STAR_SAME = "The north star has these values already. Nothing changed.";

/** The north star in words, such as "More sign-ups, read on sign-ups, done at 300". */
const northStarWords = (fields: NorthStarFields) => `"${fields.statement}", read on ${fields.measureKey}${fields.doneValue === null ? ", with no done value" : `, done at ${fields.doneValue}`}`;

/** The detail of a held change of the north star: each ask that waits, with the agent's name, the north star and the reason. */
async function northStarAsksInWords(tx: Executor, companyId: string, functionName: string, asks: ReadonlyArray<{ agentId: string; change: NorthStarFields; reason: string }>): Promise<string> {
  const names = await askerNames(tx, companyId, asks);
  const lines = asks.map((ask) => `- ${names.get(ask.agentId)} asks to set the north star to ${northStarWords(ask.change)}. The reason: ${ask.reason}`);
  return `Agents of the team ask to change the north star of ${functionName}. A yes sets the last ask.\n\n${lines.join("\n")}`.slice(0, REQUEST_DETAIL_MAX);
}

const HYPOTHESIS_DECIDED = "The hypothesis has its new status. No rule holds the decision.";
const HYPOTHESIS_SAME = "The hypothesis has these values already. Nothing changed.";

/** A decision in words, such as "held, with the decision: ...". */
const decisionWords = (change: HypothesisChange) =>
  `${change.status}${change.decision ? `, with the decision: ${change.decision}` : ""}${change.evidence.length > 0 ? `, with ${change.evidence.length} new ${change.evidence.length === 1 ? "link" : "links"} of evidence` : ""}`;

/** The detail of a held decision on a hypothesis: each ask that waits, with the agent's name, the decision and the reason. */
async function hypothesisAsksInWords(tx: Executor, companyId: string, title: string, asks: ReadonlyArray<{ agentId: string; change: HypothesisChange; reason: string }>): Promise<string> {
  const names = await askerNames(tx, companyId, asks);
  const lines = asks.map((ask) => `- ${names.get(ask.agentId)} asks to set the hypothesis to ${decisionWords(ask.change)}. The reason: ${ask.reason}`);
  return `Agents of the team ask to decide the hypothesis "${title}". A yes writes the last ask.\n\n${lines.join("\n")}`.slice(0, REQUEST_DETAIL_MAX);
}

const GOAL_SET = "The goal is active. No rule holds it.";
const GOAL_CHANGED = "The goal is changed. No rule holds the change.";
const GOAL_SAME = "The goal has these values already. Nothing changed.";
const goalEnded = (status: GoalEnd) => `The goal is ${status} now. No rule holds the end.`;
const NOT_OPEN_GOAL = (status: string) => `The goal is ${status}. Only a proposed or an active goal changes.`;
/** The sentence of the warning, in the request and for the agent (PRD 4.2). */
export const ENDS_BEFORE_RESULTS = GOAL_WARNING_WORDS["ends-before-results"];

/** A goal in words: the approach, the line from the start to the target, and the hypothesis it tests. */
async function goalInWords(tx: Executor, companyId: string, goal: Pick<GoalRow, "id" | "measureKey" | "startValue" | "startOn" | "target" | "endOn" | "shape" | "approach" | "hypothesisId">): Promise<string> {
  const hypothesis = await findHypothesis(tx, companyId, goal.hypothesisId);
  return [
    `The goal: ${goal.approach}`,
    `The measure ${goal.measureKey} goes from ${goal.startValue} on ${goal.startOn} to ${goal.target} on ${goal.endOn}, on a ${goal.shape} line.`,
    `It tests the hypothesis "${hypothesis?.title ?? "that no longer exists"}".`,
    await goalScheduleInWords(tx, companyId, goal.id),
  ].join("\n\n");
}

/** A change of a goal in words, such as "the target to 300 and the end day to 2026-12-31". */
const fieldsInWords = (fields: GoalFields | null) => {
  const parts = [fields?.target !== undefined ? `the target to ${fields.target}` : null, fields?.endOn !== undefined ? `the end day to ${fields.endOn}` : null, fields?.approach !== undefined ? `the approach to "${fields.approach}"` : null].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" and ") : null;
};

/** The detail of a held goal: the goal, each ask that waits with the agent's name and the reason, and the warnings. */
async function goalAsksInWords(tx: Executor, companyId: string, goal: GoalRow, asks: ReadonlyArray<{ agentId: string; change: GoalFields | null; reason: string }>, warnings: readonly GoalWarning[]): Promise<string> {
  const names = await askerNames(tx, companyId, asks);
  const lines = asks.map((ask) => {
    const change = fieldsInWords(ask.change);
    return `- ${names.get(ask.agentId)} asks to ${change ? `change ${change}` : "set this goal"}. The reason: ${ask.reason}`;
  });
  const lead = goal.status === "proposed" ? "Agents of the team ask to set a goal. A yes makes it active, and a no declines it." : "Agents of the team ask to change an active goal. The goal keeps its values until the yes.";
  const warned = warnings.includes("ends-before-results") ? [`Warning: ${ENDS_BEFORE_RESULTS}`] : [];
  // A blank line between the parts, so the card shows each part as its own paragraph.
  return [lead, await goalInWords(tx, companyId, goal), ...warned, lines.join("\n")].join("\n\n").slice(0, REQUEST_DETAIL_MAX);
}

/** The detail of a held end of a goal: each ask that waits, with the agent's name, the end and the reason. */
async function goalEndAsksInWords(tx: Executor, companyId: string, goal: GoalRow, asks: ReadonlyArray<{ agentId: string; status: GoalEnd; reason: string }>): Promise<string> {
  const names = await askerNames(tx, companyId, asks);
  const lines = asks.map((ask) => `- ${names.get(ask.agentId)} asks to mark the goal ${ask.status}. The reason: ${ask.reason}`);
  return ["Agents of the team ask to end a goal. A yes writes the last ask.", await goalInWords(tx, companyId, goal), lines.join("\n")].join("\n\n").slice(0, REQUEST_DETAIL_MAX);
}

const SCHEDULED = (count: number) => `${count === 1 ? "The task is" : `The ${count} tasks are`} on the schedule. No rule holds the change. Each one starts at its time.`;
const MOVED = "The task starts at its new time. No rule holds the change.";
const CANCELLED_ON_SCHEDULE = "The task is cancelled. No rule holds the change.";

/** One ask of `schedule_work`, as the effect keeps it. */
type ScheduleAsk = Extract<RequestEffect, { kind: "schedule_work" }>["asks"][number];

/** The detail of a held change of the schedule: each ask that waits, with the agent's name, each item with its start, and each move. */
async function scheduleAsksInWords(tx: Executor, companyId: string, functionName: string, asks: readonly ScheduleAsk[]): Promise<string> {
  const names = new Map<string, string>();
  const nameOf = async (id: string) => {
    if (!names.has(id)) names.set(id, (await findAgent(tx, companyId, id))?.name ?? LEFT_THE_TEAM);
    return names.get(id)!;
  };
  const lines: string[] = [];
  for (const ask of asks) {
    const asker = await nameOf(ask.agentId);
    if ("items" in ask) {
      lines.push(`- ${asker} asks to put ${ask.items.length === 1 ? "this work" : `these ${ask.items.length} items`} on the schedule:`);
      for (const item of ask.items) {
        const who = item.assignee.kind === "agent" ? await nameOf(item.assignee.id) : "a person";
        lines.push(`  - ${item.title}, for ${who}, starts ${startWords(new Date(item.startsAt))}`);
      }
    } else {
      const task = await findTask(tx, companyId, ask.taskId);
      const title = task?.title ?? "a task that no longer exists";
      lines.push(ask.startsAt === null ? `- ${asker} asks to cancel "${title}".` : `- ${asker} asks to move "${title}" to start ${startWords(new Date(ask.startsAt))}.`);
    }
  }
  return `Agents of the team ask to change the schedule of ${functionName}. A yes does each ask.\n\n${lines.join("\n")}`.slice(0, REQUEST_DETAIL_MAX);
}

const ONLY_THE_LEAD_RETIRES = "Only the lead of the agent's function retires it. Ask the lead.";
const NOT_YOURSELF = "An agent does not retire itself. Ask the lead of your function.";

/**
 * Part C5: the functions whose rules hold a retirement of this agent, and its lead. The function is the one the agent
 * leads or works for. An agent with no function is read through its team: every function of the team, and the team's lead.
 */
async function retireScopeOf(db: Executor, companyId: string, target: Pick<AgentRow, "id" | "businessFunctionId" | "teamId">): Promise<{ functionIds: string[]; leadId: string | null }> {
  const functionId = await functionOfAgent(db, companyId, target);
  if (functionId) return { functionIds: [functionId], leadId: await leadOfFunction(db, companyId, functionId) };
  if (!target.teamId) return { functionIds: [], leadId: null };
  const [team] = await db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, target.teamId))).limit(1);
  const rows = await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, target.teamId)));
  return { functionIds: rows.map((row) => row.id), leadId: team?.leadAgentId ?? null };
}

const LEADS_SOMETHING = "This agent leads a team or a function. Name another lead first, then retire it.";
/** Part C5: the reason a rule change gives when it refuses a held retirement. */
export const ASKER_NO_LONGER_LEADS = "The agent that asked no longer leads this agent's function, so the retirement was refused.";

/** Part C5: true while the asker is the lead of the agent's function, and the agent leads nothing. */
export async function retireAskerLeads(db: Executor, companyId: string, target: Pick<AgentRow, "id" | "businessFunctionId" | "teamId">, askerId: string): Promise<boolean> {
  if (await leadsAny(db, companyId, target.id)) return false;
  return (await retireScopeOf(db, companyId, target)).leadId === askerId;
}

/**
 * Part C5: the work a retirement would leave with nobody: the agent's open tasks and its routines that are on. The
 * person's retire path expects them handed on first. Null when there is none.
 */
async function workToHandOn(db: Executor, companyId: string, agentId: string): Promise<string | null> {
  const open = await db
    .select({ title: tasks.title })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId), notInArray(tasks.status, ["done", "cancelled"])))
    .orderBy(asc(tasks.createdAt));
  const on = await db
    .select({ name: routines.name })
    .from(routines)
    .where(and(eq(routines.companyId, companyId), eq(routines.agentId, agentId), eq(routines.enabled, true)))
    .orderBy(asc(routines.name));
  const names = [...open.map((row) => `the task "${row.title}"`), ...on.map((row) => `the routine "${row.name}"`)];
  return names.length === 0 ? null : `Hand these on first: ${names.join(", ")}.`;
}

/** Part C5: the rule that holds a retirement of this agent now, or null. */
export async function retireHold(db: Executor, companyId: string, target: Pick<AgentRow, "id" | "businessFunctionId" | "teamId">, place: SamplePlace, ignore: ReadonlySet<string> = NO_RULES): Promise<SampledRule | null> {
  const { functionIds } = await retireScopeOf(db, companyId, target);
  return actHold(db, companyId, functionIds, "retire_agent", place, ignore);
}

const ONLY_A_LEAD_CREATES = "Only the lead of a team or a function, or a supervisor, creates a team or a function. Ask your lead.";
export const ONLY_THE_TEAM_LEAD_ADDS = "Only the lead of this team or of one of its functions, or a supervisor, adds a function to it. Ask that lead.";

/** Part C5b: true when the agent leads a team or a function of the organization. */
async function leadsAny(db: Executor, companyId: string, agentId: string): Promise<boolean> {
  const [team] = await db.select({ id: teams.id }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.leadAgentId, agentId))).limit(1);
  if (team) return true;
  const [fn] = await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.leadAgentId, agentId))).limit(1);
  return fn !== undefined;
}

/**
 * Part C5b: whether this agent may grow the organization. A supervisor may. A lead of a team or a function may. With a
 * team, the agent must lead that team or one of its functions.
 */
async function requireMayCreate(db: Executor, companyId: string, agentId: string, teamId: string | null): Promise<void> {
  if ((await findAgent(db, companyId, agentId))?.role === "supervisor") return;
  if (teamId === null) {
    if (!(await leadsAny(db, companyId, agentId))) throw new ForbiddenError(ONLY_A_LEAD_CREATES, { code: "forbidden", agentId });
    return;
  }
  const team = await findTeam(db, companyId, teamId);
  if (!team) throw new NotFoundError("Team not found", { teamId });
  if (team.leadAgentId === agentId) return;
  const fns = await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId)));
  for (const fn of fns) if ((await leadOfFunction(db, companyId, fn.id)) === agentId) return;
  throw new ForbiddenError((await leadsAny(db, companyId, agentId)) ? ONLY_THE_TEAM_LEAD_ADDS : ONLY_A_LEAD_CREATES, { code: "forbidden", agentId, teamId });
}

/**
 * Part C5b: the rule that holds a creation by this agent now, or null. The rules for every team hold it, and so do the
 * rules of the function the agent works for.
 */
async function createHold(db: Executor, companyId: string, agentId: string, place: SamplePlace, ignore: ReadonlySet<string> = NO_RULES): Promise<SampledRule | null> {
  const agent = await findAgent(db, companyId, agentId);
  const functionId = agent ? await functionOfAgent(db, companyId, agent) : null;
  return actHold(db, companyId, functionId, "create_function", place, ignore);
}

/**
 * Part C5b: the rule that holds this creation now, or null. An install hires a team. So when no creation rule holds an
 * install, a hire rule of the agent holds the whole install, as one request. The install never hires half a team.
 */
export async function creationHold(db: Executor, companyId: string, agentId: string, what: Creation["what"], place: SamplePlace, ignore: ReadonlySet<string> = NO_RULES): Promise<{ id: string; text: string; act: ActKind; samplePlace: number | null } | null> {
  const rule = await createHold(db, companyId, agentId, place, ignore);
  if (rule) return { id: rule.id, text: rule.text, act: "create_function", samplePlace: rule.samplePlace };
  if (what !== "install") return null;
  const hire = await holdsHire(db, { companyId, agentId, taskId: null, place, ignore });
  return hire ? { id: hire.ruleId, text: hire.text, act: "hire_agent", samplePlace: hire.samplePlace } : null;
}

/** Part C5b: what names one held install, so a repeat ask writes the same request again. The name is left out. */
function installTarget(solutionKey: string, team: SolutionInstantiate["team"]): string {
  const where = team?.kind === "existing" ? `team:${team.teamId}` : team?.kind === "new" ? `new:${team.name}` : "default";
  return `install:${solutionKey}:${where}`;
}

interface HeldActServiceDeps {
  db: Database;
  log: Logger;
  tasks: Pick<TaskService, "patch" | "cancelWithin" | "createWithin">;
  requests: Pick<InteractionService, "requestOnNewTaskWithin" | "refreshApprovalWithin">;
  /** Part C5: the pick of a repository goes through the person's path. */
  codeDelivery: Pick<CodeDeliveryService, "reachForAgent" | "reachRepository" | "deliverWithin">;
  /** Part C5: a retirement goes through the person's path. */
  agents: Pick<AgentService, "retireWithin">;
  /** Part C5b: a new team, a new function and an install go through the person's paths. */
  teams: Pick<TeamService, "createWithin" | "ensureBankAfterCreate">;
  businessFunctions: Pick<BusinessFunctionService, "createWithin">;
  rules: Pick<RuleService, "createWithin">;
  /** A decided hypothesis and each event of a goal go to the team's memory after the commit. */
  memory?: Pick<MemoryService, "retainHypothesis" | "retainGoal" | "retainNorthStar" | "retainPlan" | "syncLabelsOf" | "prepareFunctionBank">;
  /** PRD 4.6 and Task C4: runs "Plan the schedule" soon when a declined or dropped goal had scheduled work. */
  plan?: PlanHook | undefined;
  /** PRD 4.15.4: the checks and the write of a team page. */
  teamPages?: Pick<TeamPageService, "checkWithin" | "applyWithin"> | undefined;
  /** Built after this service, so it is late-bound in `app.ts`. */
  solutions: { current: Pick<SolutionService, "get" | "prepareInstall" | "installWithin" | "teamOfInstall"> | null };
}

/**
 * Part C5: acts that a lead asks for, each held by a rule the person can remove.
 *
 * With no active rule of the act, the server does the act at once. With one, it opens an `approve` request that
 * quotes the rule, on a task of its own. A person's yes runs the act through `applyHeldWithin`.
 */
export function createHeldActService(deps: HeldActServiceDeps) {
  const { db, log } = deps;

  /**
   * Opens the request for a held act, or writes again the one that waits. The request sits on a task of its own, as a
   * held hire does, so the work the act names does not wait on the person.
   */
  async function openWithin(tx: Executor, companyId: string, agentId: string, input: { title: string; detail: string; businessFunctionId: string | null; effect: HeldActEffect; rule: HoldingRule; subject?: ApprovePayload["subject"] }, open: InteractionRow | null): Promise<TaskInteraction> {
    const payload: ApprovePayload = { title: input.title.slice(0, 200), detail: `${input.detail}\n\n${RULE_SAYS}${input.rule.text}`, effect: input.effect, ruleId: input.rule.id, ...(input.rule.act && input.rule.act !== input.effect.kind ? { ruleAct: input.rule.act } : {}), ...(input.rule.samplePlace !== null ? { samplePlace: input.rule.samplePlace } : {}), ...(input.subject ? { subject: input.subject } : {}) };
    if (open) {
      await deps.requests.refreshApprovalWithin(tx, companyId, open.id, { ...payload, closesTask: true });
      return toTaskInteraction((await findInteraction(tx, companyId, open.id))!);
    }
    return deps.requests.requestOnNewTaskWithin(tx, companyId, { title: payload.title, description: payload.detail ?? "", businessFunctionId: input.businessFunctionId }, payload, { kind: "agent", id: agentId });
  }

  /** The retains of a write of a goal, after the commit: the goal event, and the hypothesis that moved to testing. */
  function retainWritten(companyId: string, agentId: string, written: GoalWritten, reason: string): void {
    if (written.event) void deps.memory?.retainGoal({ companyId, agentId, goal: written.goal, event: written.event, reason });
    if (written.testing) void deps.memory?.retainHypothesis({ companyId, agentId, hypothesis: written.testing, reason });
  }

  /**
   * The request of a proposed goal lists the goal's scheduled work (PRD 5.2). A change of the schedule writes the request
   * of each goal it touched again, after its commit. Each write locks that request alone. A failure is logged and does
   * not undo the change of the schedule.
   */
  async function refreshGoalCards(companyId: string, goalIds: Iterable<string>): Promise<void> {
    for (const goalId of new Set(goalIds)) {
      try {
        await db.transaction(async (tx) => {
          const open = await findOpenApproveForEffect(tx, companyId, "set_goal", "goalId", goalId);
          const effect = waitingEffectOf(open, "set_goal");
          const payload = open ? ApprovePayload.safeParse(open.payload).data : undefined;
          const goal = await findGoal(tx, companyId, goalId);
          if (!open || !effect || !payload || !goal) return;
          const warnings = await goalWarningsOf(tx, companyId, { id: goal.id, endOn: effect.change?.endOn ?? goal.endOn });
          const detail = await goalAsksInWords(tx, companyId, goal, effect.asks, warnings);
          const at = payload.detail?.lastIndexOf(`\n\n${RULE_SAYS}`) ?? -1;
          await deps.requests.refreshApprovalWithin(tx, companyId, open.id, { ...payload, detail: `${detail}${at >= 0 ? payload.detail!.slice(at) : ""}` });
        });
      } catch (err) {
        log.warn("the request of a goal did not take its scheduled work", { companyId, goalId, reason: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  /** The person's retire path, on the caller's transaction: the organization lock, then the retirement. */
  async function retireWithin(tx: Executor, companyId: string, agentId: string): Promise<void> {
    if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
    await deps.agents.retireWithin(tx, companyId, agentId);
  }

  function solutionsOrThrow(): Pick<SolutionService, "get" | "prepareInstall" | "installWithin" | "teamOfInstall"> {
    if (!deps.solutions.current) throw new ConflictError("The catalog is not ready on this server.", { code: "no_catalog" });
    return deps.solutions.current;
  }

  /**
   * Part C5b: the person's path for each creation, on the caller's transaction. It takes the organization lock first,
   * as a rule change does. A new function gets the standard guardrails, as an install gives. Returns the sentence the
   * agent reads, and the work after the commit.
   */
  async function createWithin(tx: Executor, companyId: string, create: Creation, actor: Actor, ready?: PreparedPick): Promise<{ message: string; after: AfterCommit | null }> {
    // The caller probes the harness before its transaction opens, and passes `ready`. A probe under the locks would hold
    // them while the harness answers, so a caller with none is refused.
    const pick = create.what === "install" ? SolutionInstantiate.parse(create.pick) : null;
    if (pick && !ready) throw new ConflictError(REQUEST_CHANGED, { code: "request_changed" });
    const prepared = pick ? ready! : null;
    if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
    switch (create.what) {
      case "team": {
        const teamId = await deps.teams.createWithin(tx, companyId, { name: create.name, slug: create.slug, leadAgentId: null, agentIds: [] });
        return { message: `The team ${create.name} exists now.`, after: () => deps.teams.ensureBankAfterCreate(companyId, teamId) };
      }
      case "function": {
        const { id } = await deps.businessFunctions.createWithin(tx, companyId, BusinessFunctionCreate.parse({ teamId: create.teamId, name: create.name, slug: create.slug }), actor);
        // Task I1: the team's bank gets the template and the function's observation strategy, as an install does.
        const memory = deps.memory;
        return { message: `The function ${create.name} exists now, with the standard guardrails.`, after: memory ? () => memory.prepareFunctionBank(companyId, id) : null };
      }
      case "install": {
        const { installed, after } = await solutionsOrThrow().installWithin(tx, companyId, create.solutionKey, pick!, actor, prepared!);
        return { message: `The catalog entry is installed as the function ${installed.businessFunctionSlug}. Its lead writes the plan.`, after };
      }
    }
  }

  /**
   * Part C5b: one creation by an agent. With no rule it is made at once. With a rule it waits for a person.
   *
   * Each try takes the organization lock and writes the organization guardrails first, so an organization made before
   * them gets them on its first ask. A held ask probes nothing. An install with no hold probes the harness with no lock
   * held, then tries again, because a rule can come into force in between.
   */
  async function createByAgent(agent: ActingAgent, create: Creation, reason: string, words: { act: string; title: string; detail: string }): Promise<HeldActResult> {
    const { companyId, agentId } = agent;
    const pick = create.what === "install" ? SolutionInstantiate.parse(create.pick) : null;
    const target = create.what === "install" ? installTarget(create.solutionKey, pick!.team) : `${create.what}:${create.slug}`;
    // The probe try and the try after it are one act, so both read the place that the first try took.
    const place = newActForEveryTry();
    const attempt = (ready?: PreparedPick) =>
      db.transaction(async (tx) => {
        // The lock comes first, so a rule change waits for this check and its act.
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        await ensureOrganizationGuardrailsWithin(deps.rules, tx, companyId, SYSTEM_ACTOR);
        const open = await findOpenApproveForEffect(tx, companyId, "create_function", "target", target);
        const rule = await creationHold(tx, companyId, agentId, create.what, open ? placeOfRequest(open.payload) : place);
        if (rule) {
          const made = await openWithin(tx, companyId, agentId, { title: words.title, detail: `${words.detail} The reason: ${reason}`, businessFunctionId: null, effect: { kind: "create_function", agentId, reason, target, create }, rule }, open);
          return { kind: "held" as const, made, rule };
        }
        if (pick && !ready) return { kind: "probe" as const };
        return { kind: "done" as const, ...(await createWithin(tx, companyId, create, { kind: "agent", id: agentId }, ready)) };
      });
    let outcome = await attempt();
    if (outcome.kind === "probe") outcome = await attempt(await solutionsOrThrow().prepareInstall(pick!));
    if (outcome.kind === "probe") throw new Error("The install probed the harness and did not run.");
    if (outcome.kind === "done") {
      log.info("an agent created a part of the organization", { companyId, agentId, target, reason });
      if (outcome.after) await outcome.after();
      return { held: false, request: null, message: `${outcome.message} No rule holds the creation.` };
    }
    log.info("a rule held a creation", { companyId, agentId, target, ruleId: outcome.rule.id, requestId: outcome.made.id });
    return { held: true, request: outcome.made, message: heldSentence(words.act, outcome.rule) };
  }

  /** GitHub read again for a held pick of a repository. */
  async function reachAgain(companyId: string, effect: Extract<RequestEffect, { kind: "choose_repository" }>): Promise<ReachedRepository> {
    return deps.codeDelivery.reachRepository(companyId, effect.businessFunctionId, effect.deliveryKey, { endpointId: effect.endpointId, owner: effect.owner, name: effect.name });
  }

  /** Part C5b: the read before the deciding transaction for each held act that needs one. Null for the others. */
  async function prepareHeld(companyId: string, effect: RequestEffect): Promise<PreparedAct | null> {
    try {
      if (effect.kind === "create_function" && effect.create.what === "install") return { kind: "install", ready: await solutionsOrThrow().prepareInstall(SolutionInstantiate.parse(effect.create.pick)) };
      // GitHub is read again: the App's reach and the default branch can change while the request waits.
      if (effect.kind === "choose_repository") return { kind: "choose_repository", reached: await reachAgain(companyId, effect) };
      return null;
    } catch (err) {
      return { kind: "failed", error: err instanceof Error && err.message !== "" ? err.message : "The read before the act failed." };
    }
  }

  return {
    prepareHeld,

    /** Part C5b: create_function, for a team. A lead or a supervisor asks. The new team has no lead and no members. */
    async createTeam(agent: ActingAgent, input: TeamCreateByAgent): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      await requireMayCreate(db, companyId, agentId, null);
      if (await findTeamBySlug(db, companyId, input.slug)) throw new ConflictError(`A team with the slug ${input.slug} exists already.`, { field: "slug" });
      return createByAgent(agent, { what: "team", name: input.name, slug: input.slug }, input.reason.trim(), {
        act: "The new team",
        title: `Create the team ${input.name}`,
        detail: `An agent asks to create the team ${input.name}. The team starts with no lead and no members.`,
      });
    },

    /** Part C5b: create_function, for a business function in a team. The lead of that team or of one of its functions asks. */
    async createFunction(agent: ActingAgent, input: FunctionCreateByAgent): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      await requireMayCreate(db, companyId, agentId, input.teamId);
      if ((await functionSlugsTaken(db, companyId)).has(input.slug)) throw new ConflictError(`A function with the slug ${input.slug} exists already.`, { field: "slug" });
      const team = await findTeam(db, companyId, input.teamId);
      return createByAgent(agent, { what: "function", teamId: input.teamId, name: input.name, slug: input.slug }, input.reason.trim(), {
        act: "The new function",
        title: `Create the function ${input.name}`,
        detail: `An agent asks to create the function ${input.name} in the team ${team?.name ?? "it names"}. The function starts with the standard guardrails.`,
      });
    },

    /** Part C5b: create_function, for an install of a catalog entry. It takes what a person's pick takes. */
    async installCatalogEntry(agent: ActingAgent, input: SolutionInstallByAgent): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      const { solutionKey, reason, ...pick } = input;
      const solution = solutionsOrThrow().get(solutionKey);
      // With no team, the pick can join the entry's default team. The agent must lead some part of the team it joins.
      await requireMayCreate(db, companyId, agentId, await solutionsOrThrow().teamOfInstall(companyId, solutionKey, pick.team ?? null));
      return createByAgent(agent, { what: "install", solutionKey, pick }, reason.trim(), {
        act: "The install",
        title: `Install ${solution.identity.name}`,
        detail: `An agent asks to install the catalog entry ${solution.identity.name}${pick.name ? ` as ${pick.name}` : ""}. The install hires its team and writes its standard guardrails.`,
      });
    },

    /**
     * cancel_task. An agent cancels a task it created at once. The lead of the task's function cancels any open task
     * of the function. An active `cancel_task` rule holds that cancel for a person.
     */
    async cancelTask(agent: ActingAgent, taskId: string, input: TaskCancelByAgent): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      if (task.status === "done" || task.status === "cancelled") throw new ConflictError(TASK_CLOSED, { code: "task_closed", taskId });
      const reason = input.reason.trim();
      if (task.createdByKind === "agent" && task.createdById === agentId) {
        await deps.tasks.patch(companyId, taskId, { status: "cancelled", resolution: reason }, { kind: "agent", id: agentId, runId: agent.runId });
        return { held: false, request: null, message: CANCELLED_NOW };
      }
      const functionId = await functionIdOfTask(db, companyId, task);
      if (!functionId || (await leadOfFunction(db, companyId, functionId)) !== agentId) throw new ForbiddenError(ONLY_THE_LEAD_CANCELS, { code: "forbidden", taskId });
      const request = await db.transaction(async (tx) => {
        const open = await findOpenApproveForEffect(tx, companyId, "cancel_task", "taskId", taskId);
        const rule = await cancelHold(tx, companyId, task, agentId, placeOf(open));
        if (!rule) {
          if (await personOwesOnTask(tx, companyId, taskId)) throw new ConflictError(WAITS_ON_PERSON, { code: "waits_on_person", taskId });
          if (!(await deps.tasks.cancelWithin(tx, companyId, taskId, { kind: "agent", id: agentId }, reason))) throw new ConflictError(TASK_CLOSED, { code: "task_closed", taskId });
          return null;
        }
        const action = "Cancel the task";
        return openWithin(
          tx,
          companyId,
          agentId,
          {
            title: `${action}: ${task.identifier}`,
            detail: `The lead asks to cancel ${task.identifier} "${task.title}". The reason: ${reason}`,
            businessFunctionId: functionId,
            effect: { kind: "cancel_task", taskId, agentId, reason },
            rule,
            subject: { kind: "task_action", action, taskIdentifier: task.identifier, taskTitle: task.title, taskId },
          },
          open,
        ).then((made) => ({ made, rule }));
      });
      if (!request) {
        log.info("the lead cancelled a task", { companyId, taskId, agentId });
        return { held: false, request: null, message: CANCELLED_NOW };
      }
      log.info("a rule held a cancel", { companyId, taskId, agentId, ruleId: request.rule.id, requestId: request.made.id });
      return { held: true, request: request.made, message: heldSentence("The cancel", request.rule) };
    },

    /**
     * change_testing. The lead turns testing of its function on or off at any time, also after the plan is accepted
     * and on a catalog function. An active `change_testing` rule holds the change for a person.
     */
    async changeTesting(agent: ActingAgent, input: TestingChange): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      const reason = input.reason.trim();
      await requireLeadWhenAgent(db, companyId, input.businessFunctionId, { kind: "agent", id: agentId }, reason);
      const fn = await findFunction(db, companyId, input.businessFunctionId);
      if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId: input.businessFunctionId });
      const outcome = await db.transaction(async (tx) => {
        const open = await findOpenApproveForEffect(tx, companyId, "change_testing", "businessFunctionId", fn.id);
        if (!open && fn.hasArms === input.tests && fn.testsAsked === null) return { kind: "same" as const };
        const rule = await actHold(tx, companyId, fn.id, "change_testing", placeOf(open));
        if (!rule) {
          await setTestingWithin(tx, companyId, fn.id, input.tests);
          return { kind: "done" as const };
        }
        const action = input.tests ? "Turn testing on" : "Turn testing off";
        const made = await openWithin(tx, companyId, agentId, { title: `${action}: ${fn.name}`, detail: `The lead asks to ${input.tests ? "turn testing on" : "turn testing off"} for ${fn.name}. The reason: ${reason}`, businessFunctionId: fn.id, effect: { kind: "change_testing", businessFunctionId: fn.id, tests: input.tests, agentId, reason }, rule }, open);
        return { kind: "held" as const, made, rule };
      });
      if (outcome.kind === "same") return { held: false, request: null, message: testingAlready(input.tests) };
      if (outcome.kind === "done") {
        log.info("the lead changed testing", { companyId, businessFunctionId: fn.id, agentId, tests: input.tests, reason });
        return { held: false, request: null, message: testingNow(input.tests) };
      }
      log.info("a rule held a change of testing", { companyId, businessFunctionId: fn.id, agentId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The change of testing", outcome.rule) };
    },

    /**
     * change_pacing. An agent of the function's team changes some of its pacing settings. Any agent of the team may ask.
     * An active `change_pacing` rule holds the change for a person. A second ask while one waits adds its keys and its
     * reason to that request.
     */
    async changePacing(agent: ActingAgent, input: PacingChangeByAgent): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      const { businessFunctionId, reason: rawReason, ...change } = input;
      const reason = rawReason.trim();
      const found = await findFunction(db, companyId, businessFunctionId);
      if (!found) throw new NotFoundError("Business function not found", { businessFunctionId });
      await requireOnTeam(db, companyId, found.id, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.id, agentId }));
      const organization = await findCompanyById(db, companyId);
      const outcome = await withOpenRequestAndFunction(db, companyId, found.id, "change_pacing", async (tx, fn, open) => {
        const now = pacingOf(fn.pacing, organization?.pacing) as Record<string, number>;
        if (!open && Object.entries(change).every(([key, value]) => now[key] === value)) return { kind: "same" as const };
        const rule = await actHold(tx, companyId, fn.id, "change_pacing", placeOf(open));
        if (!rule) {
          await setPacingWithin(tx, companyId, fn.id, change);
          return { kind: "done" as const };
        }
        const waiting = waitingEffectOf(open, "change_pacing");
        const before = waiting ? (waiting.asks ?? [{ agentId: waiting.agentId, change: waiting.change, reason: waiting.reason }]) : [];
        const asks = [...before, { agentId, change, reason }];
        const asked = PacingChange.parse({ ...(waiting?.change ?? {}), ...change });
        const made = await openWithin(tx, companyId, agentId, { title: `Change the pacing: ${fn.name}`, detail: await asksInWords(tx, companyId, fn.name, asks), businessFunctionId: fn.id, effect: { kind: "change_pacing", businessFunctionId: fn.id, change: asked, agentId, reason, asks }, rule }, open);
        return { kind: "held" as const, made, rule };
      });
      if (outcome.kind === "same") return { held: false, request: null, message: PACING_SAME };
      if (outcome.kind === "done") {
        log.info("an agent changed the pacing", { companyId, businessFunctionId: found.id, agentId, change, reason });
        return { held: false, request: null, message: PACING_CHANGED };
      }
      log.info("a rule held a change of the pacing", { companyId, businessFunctionId: found.id, agentId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The change of the pacing", outcome.rule) };
    },

    /**
     * change_north_star. An agent of the function's team changes its north star. Any agent of the team may ask. An
     * active `change_north_star` rule holds the change for a person. A second ask while one waits replaces the north
     * star of that request and adds its reason to the asks.
     */
    async changeNorthStar(agent: ActingAgent, input: NorthStarChange): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      const reason = input.reason.trim();
      const change: NorthStarFields = { statement: input.statement.trim(), measureKey: input.measureKey, doneValue: input.doneValue ?? null };
      const found = await findFunction(db, companyId, input.businessFunctionId);
      if (!found) throw new NotFoundError("Business function not found", { businessFunctionId: input.businessFunctionId });
      await requireOnTeam(db, companyId, found.id, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.id, agentId }));
      await requireDeclaredMeasure(db, companyId, found.id, change.measureKey);
      const outcome = await withOpenRequestAndFunction(db, companyId, found.id, "change_north_star", async (tx, fn, open) => {
        if (!open && sameNorthStar(await activeNorthStarOf(tx, companyId, fn.id), change)) return { kind: "same" as const };
        const rule = await actHold(tx, companyId, fn.id, "change_north_star", placeOf(open));
        if (!rule) return { kind: "done" as const, set: await setNorthStarWithin(tx, companyId, fn.id, change) };
        const waiting = waitingEffectOf(open, "change_north_star");
        const asks = [...(waiting?.asks ?? []), { agentId, change, reason }];
        const made = await openWithin(tx, companyId, agentId, { title: `Change the north star: ${fn.name}`, detail: await northStarAsksInWords(tx, companyId, fn.name, asks), businessFunctionId: fn.id, effect: { kind: "change_north_star", businessFunctionId: fn.id, change, agentId, reason, asks }, rule }, open);
        return { kind: "held" as const, made, rule };
      });
      if (outcome.kind === "same") return { held: false, request: null, message: NORTH_STAR_SAME };
      if (outcome.kind === "done") {
        log.info("an agent changed the north star", { companyId, businessFunctionId: found.id, agentId, measureKey: change.measureKey, reason });
        if (outcome.set) void deps.memory?.retainNorthStar({ companyId, agentId, northStar: outcome.set, reason });
        return { held: false, request: null, message: NORTH_STAR_CHANGED };
      }
      log.info("a rule held a change of the north star", { companyId, businessFunctionId: found.id, agentId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The change of the north star", outcome.rule) };
    },

    /**
     * decide_hypothesis. An agent of the function's team changes the status of a hypothesis. Any agent of the team may
     * do it. No standard guardrail holds it. A person's rule on `decide_hypothesis` holds it. A second ask on the same
     * hypothesis while one waits replaces the decision of that request and adds its reason to the asks.
     */
    async decideHypothesis(agent: ActingAgent, hypothesisId: string, input: HypothesisDecide): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      const reason = input.reason.trim();
      const change: HypothesisChange = { status: input.status, decision: input.decision?.trim() ?? null, evidence: (input.evidence ?? []).map((link) => ({ kind: link.kind, ref: link.ref, note: link.note ?? "" })) };
      const found = await findHypothesis(db, companyId, hypothesisId);
      if (!found) throw new NotFoundError("Hypothesis not found", { hypothesisId });
      await requireOnTeam(db, companyId, found.businessFunctionId, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.businessFunctionId, agentId }));
      requireEvidenceRoom(found.evidence as HypothesisChange["evidence"], change.evidence);
      const today = dayOf(new Date());
      const outcome = await withOpenRequestAndFunction(
        db,
        companyId,
        found.businessFunctionId,
        "decide_hypothesis",
        async (tx, fn, open) => {
          const row = await findHypothesis(tx, companyId, hypothesisId, true);
          if (!row) throw new NotFoundError("Hypothesis not found", { hypothesisId });
          if (!open && sameDecision(row, change)) return { kind: "same" as const };
          await requireDecisionFits(tx, companyId, fn, row, change);
          const rule = await actHold(tx, companyId, fn.id, "decide_hypothesis", placeOf(open));
          if (!rule) {
            const decided = await decideHypothesisWithin(tx, companyId, hypothesisId, change, today);
            if (!decided) throw new NotFoundError("Hypothesis not found", { hypothesisId });
            return { kind: "done" as const, decided };
          }
          const waiting = waitingEffectOf(open, "decide_hypothesis");
          const asks = [...(waiting?.asks ?? []), { agentId, change, reason }];
          const made = await openWithin(tx, companyId, agentId, { title: `Decide the hypothesis: ${row.title}`, detail: await hypothesisAsksInWords(tx, companyId, row.title, asks), businessFunctionId: fn.id, effect: { kind: "decide_hypothesis", businessFunctionId: fn.id, hypothesisId, change, agentId, reason, asks }, rule }, open);
          return { kind: "held" as const, made, rule };
        },
        { field: "hypothesisId", value: hypothesisId },
      );
      if (outcome.kind === "same") return { held: false, request: null, message: HYPOTHESIS_SAME };
      if (outcome.kind === "done") {
        log.info("an agent decided a hypothesis", { companyId, businessFunctionId: found.businessFunctionId, agentId, hypothesisId, status: change.status, reason });
        if (outcome.decided.changed) {
          void deps.memory?.retainHypothesis({ companyId, agentId, hypothesis: outcome.decided.hypothesis, reason });
          void deps.memory?.syncLabelsOf(companyId, outcome.decided.hypothesis.businessFunctionId);
        }
        return { held: false, request: null, message: HYPOTHESIS_DECIDED };
      }
      log.info("a rule held a decision on a hypothesis", { companyId, businessFunctionId: found.businessFunctionId, agentId, hypothesisId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The decision on the hypothesis", outcome.rule) };
    },

    /**
     * keep_page (PRD 4.15.4). Any agent of the function's team makes, changes or retires a team page, with a reason.
     * No standard guardrail holds it. A person's rule on `keep_page` holds it. One request waits for each page. A
     * second ask on the same page while one waits replaces the change of that request and adds its reason to the asks.
     */
    async keepPage(agent: ActingAgent, input: { businessFunctionId?: string; change: TeamPageAsked; reason: string }): Promise<TeamPageWriteResult> {
      const { companyId, agentId } = agent;
      const teamPages = deps.teamPages;
      if (!teamPages) throw new Error("The team page service is not built.");
      const reason = input.reason.trim();
      const { change } = input;
      const page = change.op === "create" ? null : await findPageRow(db, companyId, change.pageId);
      if (change.op !== "create" && !page) throw new NotFoundError("Page not found", { pageId: change.pageId });
      const businessFunctionId = page?.businessFunctionId ?? input.businessFunctionId!;
      await requireOnTeam(db, companyId, businessFunctionId, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId, agentId }));
      const pageKey = `${businessFunctionId}:${page ? page.slug : teamRowSlug((change as Extract<TeamPageAsked, { op: "create" }>).slug)}`;
      const outcome = await withOpenRequestAndFunction(
        db,
        companyId,
        businessFunctionId,
        "keep_page",
        async (tx, fn, open) => {
          await teamPages.checkWithin(tx, companyId, agentId, fn, change);
          const rule = await actHold(tx, companyId, fn.id, "keep_page", placeOf(open));
          if (!rule) return { kind: "done" as const, kept: await teamPages.applyWithin(tx, companyId, fn, change, { kind: "agent", id: agentId }, reason) };
          const waiting = waitingEffectOf(open, "keep_page");
          const asks = [...(waiting?.asks ?? []), { agentId, change, reason }];
          const name = change.op === "create" ? change.name : page!.name;
          const words = change.op === "create" ? `make the team page ${JSON.stringify(name)}` : change.op === "change" ? `change the team page ${JSON.stringify(name)}` : `retire the team page ${JSON.stringify(name)}`;
          const made = await openWithin(tx, companyId, agentId, { title: `Team page: ${name}`, detail: `An agent of the team asks to ${words}. ${asks.map((ask) => `Reason: ${ask.reason}`).join(" ")}`, businessFunctionId: fn.id, effect: { kind: "keep_page", businessFunctionId: fn.id, pageKey, change, agentId, reason, asks }, rule }, open);
          return { kind: "held" as const, made, rule };
        },
        { field: "pageKey", value: pageKey },
      );
      if (outcome.kind === "done") {
        void outcome.kept.after();
        const words = change.op === "create" ? "The page is made" : change.op === "change" ? "The page is changed" : "The page is retired";
        return { held: false, request: null, message: `${words} now. Its id is ${outcome.kept.row.id}. No rule holds it.`, page: toTeamPage(outcome.kept.row, undefined) };
      }
      log.info("a rule held a change of a team page", { companyId, businessFunctionId, agentId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The change of the team page", outcome.rule), page: null };
    },

    /**
     * set_goal, for a new goal. Any agent of the function's team may ask. The start value comes from the measure on the
     * start day, and from the body only when the measure has none. A goal past `maxActiveGoals` gets 409. With an active
     * `set_goal` rule, the goal is `proposed` and a request opens. With none, the goal is `active` at once.
     */
    async setGoal(agent: ActingAgent, input: GoalCreate): Promise<GoalSetResult> {
      const { companyId, agentId } = agent;
      const reason = input.reason.trim();
      const found = await findFunction(db, companyId, input.businessFunctionId);
      if (!found) throw new NotFoundError("Business function not found", { businessFunctionId: input.businessFunctionId });
      await requireOnTeam(db, companyId, found.id, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.id, agentId }));
      await requireDeclaredMeasure(db, companyId, found.id, input.measureKey);
      await requireOpenHypothesis(db, companyId, found.id, input.hypothesisId);
      const start = await startValueOf(db, companyId, input, new Date());
      const goalId = newId();
      const outcome = await withOpenRequestAndFunction(
        db,
        companyId,
        found.id,
        "set_goal",
        async (tx, fn, open) => {
          await requireRoomForGoal(tx, companyId, fn);
          const rule = await actHold(tx, companyId, fn.id, "set_goal", placeOf(open));
          const now = new Date();
          const [row] = await tx
            .insert(goals)
            .values({ id: goalId, companyId, businessFunctionId: fn.id, hypothesisId: input.hypothesisId, measureKey: input.measureKey, startValue: start.value, startMeasured: start.measured, target: input.target, startOn: input.startOn, endOn: input.endOn, shape: input.shape, approach: input.approach.trim(), status: "proposed", createdByKind: "agent", createdById: agentId, createdAt: now, updatedAt: now })
            .returning();
          const warnings = await goalWarningsOf(tx, companyId, row!);
          if (!rule) return { kind: "done" as const, written: await applyGoalWithin(tx, companyId, goalId, null), warnings };
          const asks = [{ agentId, change: null, reason }];
          const made = await openWithin(tx, companyId, agentId, { title: `Set a goal: ${fn.name}`, detail: await goalAsksInWords(tx, companyId, row!, asks, warnings), businessFunctionId: fn.id, effect: { kind: "set_goal", businessFunctionId: fn.id, goalId, change: null, agentId, reason, asks }, rule }, open);
          return { kind: "held" as const, made, rule, goal: toGoal(row!), warnings };
        },
        { field: "goalId", value: goalId },
      );
      if (outcome.kind === "done") {
        log.info("an agent set a goal", { companyId, businessFunctionId: found.id, agentId, goalId, reason });
        retainWritten(companyId, agentId, outcome.written, reason);
        return { held: false, request: null, message: GOAL_SET, goal: outcome.written.goal, warnings: outcome.warnings };
      }
      log.info("a rule held a goal", { companyId, businessFunctionId: found.id, agentId, goalId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      void deps.memory?.retainGoal({ companyId, agentId, goal: outcome.goal, event: "status", reason });
      return { held: true, request: outcome.made, message: heldSentence("The goal", outcome.rule), goal: outcome.goal, warnings: outcome.warnings };
    },

    /**
     * set_goal, for a change of `target`, `endOn` or `approach`. The same rule holds it as a new goal. While the change
     * waits, the goal keeps its values. A second ask while one waits adds its fields and its reason to the request.
     */
    async changeGoal(agent: ActingAgent, goalId: string, input: GoalChange): Promise<GoalSetResult> {
      const { companyId, agentId } = agent;
      const reason = input.reason.trim();
      const fields: GoalFields = { ...(input.target !== undefined ? { target: input.target } : {}), ...(input.endOn !== undefined ? { endOn: input.endOn } : {}), ...(input.approach !== undefined ? { approach: input.approach.trim() } : {}) };
      const found = await findGoal(db, companyId, goalId);
      if (!found) throw new NotFoundError("Goal not found", { goalId });
      await requireOnTeam(db, companyId, found.businessFunctionId, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.businessFunctionId, agentId }));
      requireEndAfterStart(found, fields);
      const outcome = await withOpenRequestAndFunction(
        db,
        companyId,
        found.businessFunctionId,
        "set_goal",
        async (tx, fn, open) => {
          const row = await findGoal(tx, companyId, goalId, true);
          if (!row) throw new NotFoundError("Goal not found", { goalId });
          if (row.status !== "proposed" && row.status !== "active") throw new ConflictError(NOT_OPEN_GOAL(row.status), { code: "conflict", goalId, status: row.status });
          if (!open && row.status === "active" && sameFields(row, fields)) return { kind: "same" as const, goal: toGoal(row) };
          const rule = await actHold(tx, companyId, fn.id, "set_goal", placeOf(open));
          if (!rule) return { kind: "done" as const, written: await applyGoalWithin(tx, companyId, goalId, fields) };
          const waiting = waitingEffectOf(open, "set_goal");
          const asks = [...(waiting?.asks ?? []), { agentId, change: fields, reason }];
          const change = mergeFields(waiting ? waiting.change : null, fields);
          const warnings = await goalWarningsOf(tx, companyId, { id: row.id, endOn: change?.endOn ?? row.endOn });
          const made = await openWithin(tx, companyId, agentId, { title: `${row.status === "proposed" ? "Set" : "Change"} a goal: ${fn.name}`, detail: await goalAsksInWords(tx, companyId, row, asks, warnings), businessFunctionId: fn.id, effect: { kind: "set_goal", businessFunctionId: fn.id, goalId, change, agentId, reason, asks }, rule }, open);
          return { kind: "held" as const, made, rule, goal: toGoal(row), warnings };
        },
        { field: "goalId", value: goalId },
      );
      if (outcome.kind === "same") return { held: false, request: null, message: GOAL_SAME, goal: outcome.goal, warnings: await goalWarningsOf(db, companyId, found) };
      if (outcome.kind === "done") {
        log.info("an agent changed a goal", { companyId, businessFunctionId: found.businessFunctionId, agentId, goalId, reason });
        retainWritten(companyId, agentId, outcome.written, reason);
        return { held: false, request: null, message: outcome.written.event === "status" ? GOAL_SET : GOAL_CHANGED, goal: outcome.written.goal, warnings: await goalWarningsOf(db, companyId, outcome.written.goal) };
      }
      log.info("a rule held a change of a goal", { companyId, businessFunctionId: found.businessFunctionId, agentId, goalId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The change of the goal", outcome.rule), goal: outcome.goal, warnings: outcome.warnings };
    },

    /**
     * decide_goal. Any agent of the function's team ends an active goal: met, missed or dropped, with the reason. No
     * standard guardrail holds it. A person's rule on `decide_goal` holds it. A second ask while one waits replaces the
     * end of that request and adds its reason to the asks.
     */
    async decideGoal(agent: ActingAgent, goalId: string, input: GoalDecide): Promise<GoalSetResult> {
      const { companyId, agentId } = agent;
      const reason = input.reason.trim();
      const found = await findGoal(db, companyId, goalId);
      if (!found) throw new NotFoundError("Goal not found", { goalId });
      await requireOnTeam(db, companyId, found.businessFunctionId, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.businessFunctionId, agentId }));
      const outcome = await withOpenRequestAndFunction(
        db,
        companyId,
        found.businessFunctionId,
        "decide_goal",
        async (tx, fn, open) => {
          const row = await findGoal(tx, companyId, goalId, true);
          if (!row) throw new NotFoundError("Goal not found", { goalId });
          requireActive(row);
          const rule = await actHold(tx, companyId, fn.id, "decide_goal", placeOf(open));
          if (!rule) return { kind: "done" as const, goal: await endGoalWithin(tx, companyId, goalId, input.status, reason, deps.plan, log) };
          const waiting = waitingEffectOf(open, "decide_goal");
          const asks = [...(waiting?.asks ?? []), { agentId, status: input.status, reason }];
          const made = await openWithin(tx, companyId, agentId, { title: `End a goal: ${fn.name}`, detail: await goalEndAsksInWords(tx, companyId, row, asks), businessFunctionId: fn.id, effect: { kind: "decide_goal", businessFunctionId: fn.id, goalId, status: input.status, agentId, reason, asks }, rule }, open);
          return { kind: "held" as const, made, rule, goal: toGoal(row) };
        },
        { field: "goalId", value: goalId },
      );
      if (outcome.kind === "done") {
        log.info("an agent ended a goal", { companyId, businessFunctionId: found.businessFunctionId, agentId, goalId, status: input.status, reason });
        void deps.memory?.retainGoal({ companyId, agentId, goal: outcome.goal, event: "status", reason });
        return { held: false, request: null, message: goalEnded(input.status), goal: outcome.goal, warnings: [] };
      }
      log.info("a rule held the end of a goal", { companyId, businessFunctionId: found.businessFunctionId, agentId, goalId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The end of the goal", outcome.rule), goal: outcome.goal, warnings: [] };
    },

    /**
     * schedule_work. Any agent of the function's team puts dated work on the schedule (PRD 4.4). Each item becomes a
     * task with status `scheduled`, and it wakes nobody until it starts. No standard guardrail holds it. A person's rule
     * on `schedule_work` holds the whole list in one request. A second ask while one waits adds its items to it.
     */
    async scheduleWork(agent: ActingAgent, input: ScheduleCreate): Promise<ScheduleResult> {
      const { companyId, agentId } = agent;
      const found = await findFunction(db, companyId, input.businessFunctionId);
      if (!found) throw new NotFoundError("Business function not found", { businessFunctionId: input.businessFunctionId });
      await requireOnTeam(db, companyId, found.id, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.id, agentId }));
      const items = await checkItems(db, companyId, found, input.items, new Date());
      const outcome = await withOpenRequestAndFunction(db, companyId, found.id, "schedule_work", async (tx, fn, open) => {
        const rule = await actHold(tx, companyId, fn.id, "schedule_work", placeOf(open));
        if (!rule) return { kind: "done" as const, made: await scheduleWithin(tx, deps.tasks, companyId, fn, items, agentId, { kind: "agent", id: agentId }) };
        const asks = [...(waitingEffectOf(open, "schedule_work")?.asks ?? []), { agentId, items }];
        const made = await openWithin(tx, companyId, agentId, { title: `Change the schedule: ${fn.name}`, detail: await scheduleAsksInWords(tx, companyId, fn.name, asks), businessFunctionId: fn.id, effect: { kind: "schedule_work", businessFunctionId: fn.id, agentId, asks }, rule }, open);
        return { kind: "held" as const, made, rule };
      });
      if (outcome.kind === "done") {
        log.info("an agent put work on the schedule", { companyId, businessFunctionId: found.id, agentId, count: outcome.made.length });
        void deps.memory?.retainPlan({ companyId, agentId, businessFunctionId: found.id, at: new Date(), work: items });
        await refreshGoalCards(companyId, items.flatMap((item) => (item.goalId ? [item.goalId] : [])));
        return { held: false, request: null, message: SCHEDULED(outcome.made.length), items: outcome.made };
      }
      log.info("a rule held a change of the schedule", { companyId, businessFunctionId: found.id, agentId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The change of the schedule", outcome.rule), items: [] };
    },

    /**
     * schedule_work, for one scheduled task. Any agent of the function's team moves it to a new start time, or cancels
     * it. The same rule holds it as a new item. A task that is not scheduled gets 409.
     */
    async changeScheduledWork(agent: ActingAgent, taskId: string, input: ScheduleChange): Promise<ScheduleResult> {
      const { companyId, agentId } = agent;
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      if (task.status !== "scheduled" || !task.businessFunctionId) throw new ConflictError(`The task is ${task.status}. Only a scheduled task moves on the schedule.`, { code: "conflict", taskId, status: task.status });
      const functionId = task.businessFunctionId;
      await requireOnTeam(db, companyId, functionId, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: functionId, agentId }));
      if (input.startsAt !== undefined) requireFuture(input.startsAt, new Date(), "startsAt");
      const startsAt = input.cancel ? null : input.startsAt!;
      const outcome = await withOpenRequestAndFunction(db, companyId, functionId, "schedule_work", async (tx, fn, open) => {
        // The lock order of a yes: the request, the function, then the task.
        await requireScheduled(tx, companyId, taskId);
        const rule = await actHold(tx, companyId, fn.id, "schedule_work", placeOf(open));
        if (!rule) {
          if (startsAt === null) await deps.tasks.cancelWithin(tx, companyId, taskId, { kind: "agent", id: agentId });
          else await updateTask(tx, companyId, taskId, { startsAt: new Date(startsAt) });
          return { kind: "done" as const, task: toTask((await findTask(tx, companyId, taskId))!) };
        }
        const asks = [...(waitingEffectOf(open, "schedule_work")?.asks ?? []), { agentId, taskId, startsAt }];
        const made = await openWithin(tx, companyId, agentId, { title: `Change the schedule: ${fn.name}`, detail: await scheduleAsksInWords(tx, companyId, fn.name, asks), businessFunctionId: fn.id, effect: { kind: "schedule_work", businessFunctionId: fn.id, agentId, asks }, rule }, open);
        return { kind: "held" as const, made, rule };
      });
      if (outcome.kind === "done") {
        log.info("an agent changed scheduled work", { companyId, businessFunctionId: functionId, agentId, taskId, startsAt });
        if (task.goalId) await refreshGoalCards(companyId, [task.goalId]);
        return { held: false, request: null, message: startsAt === null ? CANCELLED_ON_SCHEDULE : MOVED, items: [outcome.task] };
      }
      log.info("a rule held a change of the schedule", { companyId, businessFunctionId: functionId, agentId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The change of the schedule", outcome.rule), items: [] };
    },

    /**
     * The no to a held act that leaves a record behind. A no to a new goal declines it. A no to a change of an active
     * goal changes nothing. Null when nothing is left to do after the commit.
     */
    async declineHeldWithin(tx: Executor, companyId: string, effect: RequestEffect): Promise<AfterCommit | null> {
      if (effect.kind !== "set_goal") return null;
      await findFunctionForUpdate(tx, companyId, effect.businessFunctionId);
      const declined = await declineGoalWithin(tx, companyId, effect.goalId, deps.plan);
      const memory = deps.memory;
      return declined && memory ? () => memory.retainGoal({ companyId, agentId: effect.agentId, goal: declined, event: "status", reason: effect.reason }) : null;
    },

    /**
     * choose_repository. The lead picks the repository of its function through the person's path. GitHub is read
     * first, so a repository the App cannot reach is refused before any rule asks. An active `choose_repository` rule
     * holds the pick for a person. The person's path refuses a second repository, because open pull requests stay with
     * the first one.
     */
    async chooseRepository(agent: ActingAgent, input: RepositoryChoose): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      const reason = input.reason.trim();
      await requireLeadWhenAgent(db, companyId, input.businessFunctionId, { kind: "agent", id: agentId }, reason);
      const reached = await deps.codeDelivery.reachForAgent(companyId, input.businessFunctionId, input);
      const full = `${reached.owner}/${reached.name}`;
      const outcome = await db.transaction(async (tx) => {
        const open = await findOpenApproveForEffect(tx, companyId, "choose_repository", "businessFunctionId", input.businessFunctionId);
        const rule = await actHold(tx, companyId, input.businessFunctionId, "choose_repository", placeOf(open));
        if (!rule) return { kind: "done" as const, delivered: await deps.codeDelivery.deliverWithin(tx, companyId, input.businessFunctionId, reached, { kind: "agent", id: agentId }) };
        const fn = await findFunction(tx, companyId, input.businessFunctionId);
        const made = await openWithin(
          tx,
          companyId,
          agentId,
          {
            title: `Deliver to ${full}: ${fn?.name ?? "the function"}`,
            detail: `The lead asks to deliver the work of ${fn?.name ?? "the function"} to ${full}. The server then hires an engineer and adds the Preview and In pull request stages. The reason: ${reason}`,
            businessFunctionId: input.businessFunctionId,
            effect: { kind: "choose_repository", businessFunctionId: input.businessFunctionId, deliveryKey: reached.deliveryKey, endpointId: reached.endpointId, owner: reached.owner, name: reached.name, agentId, reason },
            rule,
          },
          open,
        );
        return { kind: "held" as const, made, rule };
      });
      if (outcome.kind === "done") {
        log.info("the lead picked the repository", { companyId, businessFunctionId: input.businessFunctionId, agentId, full, changed: outcome.delivered.changed });
        return { held: false, request: null, message: outcome.delivered.changed ? `The function delivers to ${full} now. No rule holds the pick.` : `The function delivers to ${full} already. Nothing changed.` };
      }
      log.info("a rule held a pick of a repository", { companyId, businessFunctionId: input.businessFunctionId, agentId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The pick of the repository", outcome.rule) };
    },

    /**
     * retire_agent. The lead retires an agent of its function through the person's path. An active `retire_agent`
     * rule holds the retirement for a person.
     */
    async retireAgent(agent: ActingAgent, targetId: string, input: AgentRetireByAgent): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      const reason = input.reason.trim();
      if (targetId === agentId) throw new ForbiddenError(NOT_YOURSELF, { code: "forbidden" });
      const target = await findAgent(db, companyId, targetId);
      if (!target) throw new NotFoundError("Agent not found", { agentId: targetId });
      if (target.status === "retired") return { held: false, request: null, message: `${target.name} is retired already. Nothing changed.` };
      if (await leadsAny(db, companyId, targetId)) throw new ForbiddenError(LEADS_SOMETHING, { code: "forbidden", agentId: targetId });
      const scope = await retireScopeOf(db, companyId, target);
      if (scope.leadId !== agentId) throw new ForbiddenError(ONLY_THE_LEAD_RETIRES, { code: "forbidden", agentId: targetId });
      const work = await workToHandOn(db, companyId, targetId);
      if (work) throw new ConflictError(work, { code: "work_to_hand_on", agentId: targetId });
      const outcome = await db.transaction(async (tx) => {
        const open = await findOpenApproveForEffect(tx, companyId, "retire_agent", "retireAgentId", targetId);
        const rule = await actHold(tx, companyId, scope.functionIds, "retire_agent", placeOf(open));
        if (!rule) {
          await retireWithin(tx, companyId, targetId);
          return { kind: "done" as const };
        }
        const made = await openWithin(
          tx,
          companyId,
          agentId,
          {
            title: `Retire ${target.name}`,
            detail: `The lead asks to retire ${target.name}, ${target.title}. A retired agent takes no more work and gives up its key. The reason: ${reason}`,
            businessFunctionId: scope.functionIds.length === 1 ? scope.functionIds[0]! : null,
            effect: { kind: "retire_agent", retireAgentId: targetId, agentId, reason },
            rule,
          },
          open,
        );
        return { kind: "held" as const, made, rule };
      });
      if (outcome.kind === "done") {
        log.info("the lead retired an agent", { companyId, agentId, retiredAgentId: targetId, reason });
        return { held: false, request: null, message: `${target.name} is retired now. No rule holds the retirement.` };
      }
      log.info("a rule held a retirement", { companyId, agentId, retiredAgentId: targetId, ruleId: outcome.rule.id, requestId: outcome.made.id });
      return { held: true, request: outcome.made, message: heldSentence("The retirement", outcome.rule) };
    },

    /**
     * The yes to a held act, on the deciding transaction. A throw becomes the request's error. A creation returns the
     * work that runs after the commit.
     */
    async applyHeldWithin(tx: Executor, companyId: string, effect: HeldActEffect, by: Actor, prepared: PreparedAct | null = null): Promise<AfterCommit | null> {
      if (prepared?.kind === "failed") throw new Error(prepared.error);
      switch (effect.kind) {
        case "create_function":
          return (await createWithin(tx, companyId, effect.create, by, prepared?.kind === "install" ? prepared.ready : undefined)).after;
        case "cancel_task":
          if (!(await deps.tasks.cancelWithin(tx, companyId, effect.taskId, by, effect.reason))) throw new Error("That task is already closed, so it was not cancelled.");
          return null;
        case "change_testing":
          if (!(await findFunction(tx, companyId, effect.businessFunctionId))) throw new Error("That business function no longer exists, so testing did not change.");
          await setTestingWithin(tx, companyId, effect.businessFunctionId, effect.tests);
          return null;
        case "change_pacing":
          if (!(await setPacingWithin(tx, companyId, effect.businessFunctionId, effect.change))) throw new Error("That business function no longer exists, so the pacing did not change.");
          return null;
        case "change_north_star": {
          const set = await setNorthStarWithin(tx, companyId, effect.businessFunctionId, effect.change);
          if (!set) throw new Error("That business function no longer exists, so the north star did not change.");
          const memory = deps.memory;
          return memory ? () => memory.retainNorthStar({ companyId, agentId: effect.agentId, northStar: set, reason: effect.reason }) : null;
        }
        case "decide_hypothesis": {
          const decided = await decideHypothesisWithin(tx, companyId, effect.hypothesisId, effect.change, dayOf(new Date()));
          if (!decided) throw new Error("That hypothesis no longer exists, so its status did not change.");
          const memory = deps.memory;
          return decided.changed && memory
            ? async () => {
                await memory.retainHypothesis({ companyId, agentId: effect.agentId, hypothesis: decided.hypothesis, reason: effect.reason });
                await memory.syncLabelsOf(companyId, decided.hypothesis.businessFunctionId);
              }
            : null;
        }
        case "keep_page": {
          const teamPages = deps.teamPages;
          if (!teamPages) throw new Error("The team page service is not built.");
          const fn = await findFunctionForUpdate(tx, companyId, effect.businessFunctionId);
          if (!fn) throw new Error("That business function no longer exists, so the page did not change.");
          await teamPages.checkWithin(tx, companyId, null, fn, effect.change);
          const kept = await teamPages.applyWithin(tx, companyId, fn, effect.change, { kind: "agent", id: effect.agentId }, effect.reason);
          return kept.after;
        }
        case "set_goal": {
          // The function lock first, as the agent's path takes it: function, goal, hypothesis.
          if (!(await findFunctionForUpdate(tx, companyId, effect.businessFunctionId))) throw new Error("That business function no longer exists, so the goal did not change.");
          const written = await applyGoalWithin(tx, companyId, effect.goalId, effect.change, deps.plan);
          return () => {
            retainWritten(companyId, effect.agentId, written, effect.reason);
            return Promise.resolve();
          };
        }
        case "decide_goal": {
          if (!(await findFunctionForUpdate(tx, companyId, effect.businessFunctionId))) throw new Error("That business function no longer exists, so the goal did not end.");
          const goal = await endGoalWithin(tx, companyId, effect.goalId, effect.status, effect.reason, deps.plan, log);
          const memory = deps.memory;
          return memory ? () => memory.retainGoal({ companyId, agentId: effect.agentId, goal, event: "status", reason: effect.reason }) : null;
        }
        case "schedule_work": {
          const fn = await findFunctionForUpdate(tx, companyId, effect.businessFunctionId);
          if (!fn) throw new Error("That business function no longer exists, so the schedule did not change.");
          const touched: string[] = [];
          const planned: Array<{ agentId: string; items: ReadonlyArray<{ title: string; startsAt: string; goalId: string | null }> }> = [];
          for (const ask of effect.asks) {
            if ("items" in ask) {
              planned.push({ agentId: ask.agentId, items: ask.items });
              const made = await scheduleWithin(tx, deps.tasks, companyId, fn, ask.items, ask.agentId, by);
              const goalIds = made.flatMap((task) => (task.goalId ? [task.goalId] : []));
              // A goal declined or dropped while the request waited gets no scheduled work.
              await backlogWorkOfClosedGoalsWithin(tx, companyId, goalIds, new Date(), deps.plan);
              touched.push(...goalIds);
              continue;
            }
            // A task that started or closed after the ask keeps its state. The yes does the other asks.
            const task = await lockTask(tx, companyId, ask.taskId);
            if (task?.status !== "scheduled") continue;
            if (ask.startsAt === null) await deps.tasks.cancelWithin(tx, companyId, task.id, by);
            else await updateTask(tx, companyId, task.id, { startsAt: new Date(ask.startsAt) });
            if (task.goalId) touched.push(task.goalId);
          }
          const memory = deps.memory;
          return async () => {
            await refreshGoalCards(companyId, touched);
            const at = new Date();
            for (const ask of planned) await memory?.retainPlan({ companyId, agentId: ask.agentId, businessFunctionId: fn.id, at, work: ask.items });
          };
        }
        case "retire_agent": {
          // The yes can come long after the ask, so the agent may lead something or hold work again.
          if (await leadsAny(tx, companyId, effect.retireAgentId)) throw new Error(LEADS_SOMETHING);
          const work = await workToHandOn(tx, companyId, effect.retireAgentId);
          if (work) throw new Error(work);
          await retireWithin(tx, companyId, effect.retireAgentId);
          return null;
        }
        case "choose_repository": {
          // `prepareHeld` read GitHub before this transaction. A repository the App no longer reaches is a failed read,
          // and the request keeps GitHub's words as its error. A read under the locks would hold them while GitHub
          // answers, so a caller with no read is refused.
          if (prepared?.kind !== "choose_repository") throw new ConflictError(REQUEST_CHANGED, { code: "request_changed" });
          const reached = prepared.reached;
          await deps.codeDelivery.deliverWithin(tx, companyId, effect.businessFunctionId, reached, by);
          return null;
        }
      }
    },
  };
}

export type HeldActService = ReturnType<typeof createHeldActService>;
