import { functionDefinition } from "../repos/function-definition";
import { and, desc, eq, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { agents, agentWakeupRequests, businessFunctions, documentRevisions, documents, functionPathSteps, newId, northStars, runs, taskInteractions, tasks, workProducts, type Database, type Executor } from "@hindsight-os/db";
import { ANSWERS_DOCUMENT, PLAN_DOCUMENT, SYSTEM_ACTOR, findSolution, type Actor, type Solution, type SolutionGettingStartedStep, type Task } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { ConflictError } from "../errors";
import { findFunction, findFunctionForUpdate, type BusinessFunctionRow } from "../repos/business-functions";
import { leadOfFunction } from "../repos/function-of-task";
import { holdsTaskSql } from "../repos/interactions";
import { lockTask } from "../repos/tasks";
import { activeNorthStarOf } from "./north-stars";
import { PLAN_TASK_TITLE } from "./setup";
import type { WakeService } from "./wakes";
import type { TaskService } from "./tasks";
import type { Fact } from "./triggered-tasks";

/**
 * Part 3: the getting-started steps of a function.
 *
 * The function's entry lists the steps from install to the team's first approved work. The server opens a task for
 * the lead for each step whose earlier steps are done, and keeps one row per step in `function_path_steps`. The
 * lead does the step, or creates a task for an agent it hired.
 *
 * An entry with no steps has one: the plan. So every entry without a path starts as it did before, with the lead's
 * plan task.
 */

/** The one step of an entry that declares none. */
const IMPLICIT_PLAN_STEP: SolutionGettingStartedStep = { key: "plan", goal: "Write the plan", enough: "The boss accepted the plan and the team is hired.", after: [], kind: "plan" };

/** The most of the person's answers the plan task quotes. The whole document stays on the team. */
const ANSWERS_QUOTED_MAX_CHARS = 8000;

/** The skill of a step task whose step names none. Every agent holds it. */
const STEP_SKILL_FALLBACK = "starting-and-ending-a-task";

export const PILOT_COMES_LATER = "The pilot comes later in the getting-started steps. Hire the team and close this task. Schedule no work and create no work item.";
export const STEP_TASK_CANCELLED = "The task of this step was cancelled.";
const WHO_DOES_IT = "You do this step yourself, or you create a task for an agent you hired.";
const DISCOVERY_CONFIRMED = "The boss confirmed the north star.";
const PILOT_WENT_OUT = "The pilot went out.";

/** The steps of an entry, in order. An entry with none has the plan step. */
export function pathOf(solution: Pick<Solution, "gettingStarted"> | null): readonly SolutionGettingStartedStep[] {
  const steps = solution?.gettingStarted ?? [];
  return steps.length > 0 ? steps : [IMPLICIT_PLAN_STEP];
}

type PathSource = Pick<BusinessFunctionRow, "solutionKey" | "kickoffPath">;
export function declaredKickoffPath(fn: PathSource | null): SolutionGettingStartedStep[] {
  return fn?.kickoffPath ?? (fn?.solutionKey ? findSolution(fn.solutionKey)?.gettingStarted : null) ?? [];
}

function installedPath(fn: PathSource | null) {
  return pathOf({ gettingStarted: declaredKickoffPath(fn) });
}

type StepRow = typeof functionPathSteps.$inferSelect;

async function rowsOf(tx: Executor, companyId: string, businessFunctionId: string): Promise<StepRow[]> {
  return tx.select().from(functionPathSteps).where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, businessFunctionId)));
}

/** The current body of the function's answers document, or null when it has none. */
async function answersBodyWithin(tx: Executor, companyId: string, pipelineId: string): Promise<string | null> {
  const [row] = await tx
    .select({ body: documentRevisions.body })
    .from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, pipelineId), eq(documents.key, ANSWERS_DOCUMENT.key)))
    .limit(1);
  return row?.body ?? null;
}

/**
 * What the discovery left for the plan: the north star the boss confirmed, and each document of the function that
 * was written or revised while the discovery was open. The plan and the answers are not listed: the plan task names them already.
 */
async function discoveryFactsWithin(tx: Executor, companyId: string, fn: BusinessFunctionRow, discovery: StepRow): Promise<Fact[]> {
  const facts: Fact[] = [];
  const star = await activeNorthStarOf(tx, companyId, fn.id);
  if (star) facts.push(["The north star the boss confirmed in the discovery", star.statement]);
  if (fn.pipelineId) {
    const written = await tx
      .selectDistinct({ key: documents.key, title: documents.title })
      .from(documents)
      .innerJoin(documentRevisions, eq(documentRevisions.documentId, documents.id))
      .where(
        and(
          eq(documents.companyId, companyId),
          eq(documents.ownerKind, "pipeline"),
          eq(documents.ownerId, fn.pipelineId),
          notInArray(documents.key, [PLAN_DOCUMENT.key, ANSWERS_DOCUMENT.key]),
          // Revised since the discovery opened. A document first written in the discovery counts too.
          // The time is read in SQL. A JavaScript date drops the microseconds, and the install's own revisions would
          // then count as later than the step that the same transaction opened.
          sql`${documentRevisions.createdAt} > (select ${functionPathSteps.openedAt} from ${functionPathSteps} where ${functionPathSteps.id} = ${discovery.id})`,
        ),
      );
    if (written.length > 0) facts.push(["Documents you wrote in the discovery. Read them before you write the plan", written.map((doc) => `${doc.title} (${doc.key})`).sort()]);
  }
  return facts;
}

/**
 * The facts of the plan task. The function's own answers, deliveries, roles, suggested measures and routines, then
 * the skills to read before the plan. A path with a discovery adds what the discovery found. A path with a pilot
 * tells the lead to hire and stop.
 */
async function planFactsWithin(tx: Executor, companyId: string, fn: BusinessFunctionRow, pipelineId: string, solution: Solution | null, path: readonly SolutionGettingStartedStep[], rows: readonly StepRow[]): Promise<Fact[]> {
  const answers = await answersBodyWithin(tx, companyId, pipelineId);
  const quoted = answers?.trim() ? answers.trim().slice(0, ANSWERS_QUOTED_MAX_CHARS) : null;
  const deliveries = solution?.deliveries ?? [];
  // The roles the lead can hire by key.
  const roles = (solution?.roles ?? []).filter((role) => !role.lead);
  const suggested = solution?.northStar?.measures ?? [];
  // The routines the install did not create. The lead creates the ones the plan calls for.
  const roleName = (key: string) => solution?.roles.find((role) => role.key === key)?.name ?? key;
  const routines = (solution?.suggestedRoutines ?? []).map((routine) => `${routine.name} (${roleName(routine.ownerRole)}): ${routine.purpose}`);
  const discoveryStep = path.find((step) => step.kind === "discovery");
  const discoveryRow = discoveryStep ? rows.find((row) => row.stepKey === discoveryStep.key && row.status === "done") : undefined;
  return [
    ["Answers document", '"What the boss told the team"'],
    ...(quoted ? [["What the boss told the team", quoted] as const] : []),
    ...(discoveryRow ? await discoveryFactsWithin(tx, companyId, fn, discoveryRow) : []),
    ...(deliveries.length > 0 ? [["Deliveries", deliveries.map((delivery) => `${delivery.label} (kind ${delivery.kinds.join(" or ")}): ${delivery.purpose}`)] as const] : []),
    ...(roles.length > 0 ? [["Roles you can hire with roleKey", roles.map((role) => `${role.key}: ${role.name}${role.count > 1 ? `, ${role.count} agents` : ""}. ${[role.job, role.why].filter(Boolean).join(" ")}`)] as const] : []),
    ...(suggested.length > 0 ? [["Numbers the entry suggests for the north star", suggested.map((measure) => `${measure.key}: ${measure.definition}`)] as const] : []),
    ...(routines.length > 0 ? [["Routines the entry suggests and did not create", routines] as const] : []),
    ...(path.some((step) => step.kind === "pilot") ? [["Pilot", PILOT_COMES_LATER] as const] : []),
    // The lead researches first, then gets the north star confirmed. The skill of the plan follows as the last fact.
    ...(solution?.knowledge ? [["Skill", solution.knowledge] as const] : []),
    ["Skill", "researching-before-the-plan"],
    ["Skill", "writing-the-north-star"],
  ];
}

/** The facts a declared step gives its task: its goal, when it is enough, and what the boss sees and is asked. */
function stepFacts(step: SolutionGettingStartedStep): Fact[] {
  return [
    ["Goal", step.goal],
    ["Enough when", step.enough],
    ...(step.checkpoint ? [["Checkpoint", `show ${step.checkpoint.shows.join(", ")}, ask ${step.checkpoint.asks}`] as const] : []),
  ];
}

/** The key of the open discovery step of the function, or null when its discovery is done or it has none. */
export async function openDiscoveryWithin(tx: Executor, companyId: string, businessFunctionId: string): Promise<string | null> {
  const fn = await findFunction(tx, companyId, businessFunctionId);
  if (!fn) return null;
  const keys = installedPath(fn).filter((step) => step.kind === "discovery").map((step) => step.key);
  if (keys.length === 0) return null;
  const [row] = await tx
    .select({ stepKey: functionPathSteps.stepKey })
    .from(functionPathSteps)
    .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, businessFunctionId), inArray(functionPathSteps.stepKey, keys), eq(functionPathSteps.status, "open")))
    .limit(1);
  return row?.stepKey ?? null;
}

/** SQL equivalent of setup.isPlanTask for functions that predate recorded path steps.
 * Read the setup constant at query time because the services can load in either order. */
function legacyPlanTask() {
  return and(eq(tasks.title, PLAN_TASK_TITLE), isNull(tasks.parentTaskId), eq(tasks.createdByKind, SYSTEM_ACTOR.kind));
}

/**
 * The task of the function's plan step. A function from before the steps has no row, so its plan task is found by
 * its title.
 */
export async function planTaskIdWithin(tx: Executor, companyId: string, fn: Pick<BusinessFunctionRow, "id" | "solutionKey" | "kickoffPath">): Promise<string | null> {
  const plan = installedPath(fn).find((step) => step.kind === "plan");
  if (plan) {
    const [row] = await tx
      .select({ taskId: functionPathSteps.taskId })
      .from(functionPathSteps)
      .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, fn.id), eq(functionPathSteps.stepKey, plan.key)))
      .limit(1);
    if (row) return row.taskId;
  }
  const [byTitle] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), legacyPlanTask()))
    .orderBy(desc(tasks.createdAt))
    .limit(1);
  return byTitle?.id ?? null;
}

/** Part 3: why the server refuses a checkpoint ask. */
export const CHECKPOINT_NOT_THE_LEAD = "Only the lead of the function asks for a checkpoint of a getting-started step.";
export const checkpointNoSuchStep = (key: string) => `The function has no open getting-started step called ${key}.`;
export const checkpointNotThatTask = (key: string) => `Ask for the checkpoint of ${key} on the open task of that step.`;
export const checkpointForThePerson = (key: string) => `This step ends when you answer the lead's checkpoint request for ${key}.`;
export const checkpointBeforeReview = (key: string, kinds: readonly string[]) => `This step ends with the boss. Ask with request_approval and checkpoint set to ${key}, show the boss ${kinds.join(", ")}, and wait for the answer.`;
export const checkpointFirst = (key: string, kinds: readonly string[]) => `This step ends with the boss. Ask with checkpoint set to ${key}, show the boss ${kinds.join(", ")}, and wait for the answer.`;

/**
 * Why an agent may not ask for the checkpoint of this step on this task, or null when it may. Only the function's
 * lead asks, on the open task of the step.
 */
export async function checkpointRefusalWithin(tx: Executor, companyId: string, agentId: string, taskId: string, key: string): Promise<{ message: string; forbidden: boolean } | null> {
  const [task] = await tx.select({ businessFunctionId: tasks.businessFunctionId }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
  const businessFunctionId = task?.businessFunctionId ?? null;
  if (!businessFunctionId) return { message: checkpointNoSuchStep(key), forbidden: false };
  if ((await leadOfFunction(tx, companyId, businessFunctionId)) !== agentId) return { message: CHECKPOINT_NOT_THE_LEAD, forbidden: true };
  const [row] = await tx
    .select({ taskId: functionPathSteps.taskId })
    .from(functionPathSteps)
    .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, businessFunctionId), eq(functionPathSteps.stepKey, key), eq(functionPathSteps.status, "open")));
  if (!row) return { message: checkpointNoSuchStep(key), forbidden: false };
  if (row.taskId !== taskId) return { message: checkpointNotThatTask(key), forbidden: false };
  return null;
}

/** The request is the step's checkpoint now. A later checkpoint request on the same step takes its place. */
export async function recordCheckpointWithin(tx: Executor, companyId: string, taskId: string, key: string, interactionId: string): Promise<void> {
  await tx
    .update(functionPathSteps)
    .set({ checkpointInteractionId: interactionId })
    .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.taskId, taskId), eq(functionPathSteps.stepKey, key), eq(functionPathSteps.status, "open")));
}

/**
 * The checkpoint the task of a step still waits for, or null. A step whose entry gives it a checkpoint ends only after the
 * boss answered its checkpoint question or approved its checkpoint request, on this task. The discovery and the
 * pilot end by other events, so they have no checkpoint here.
 */
export async function checkpointOwedWithin(tx: Executor, companyId: string, task: { id: string; businessFunctionId: string | null }): Promise<{ key: string; shows: readonly string[] } | null> {
  if (!task.businessFunctionId) return null;
  const [row] = await tx
    .select()
    .from(functionPathSteps)
    .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.taskId, task.id), eq(functionPathSteps.status, "open")));
  if (!row) return null;
  const fn = await findFunction(tx, companyId, row.businessFunctionId);
  const step = installedPath(fn).find((candidate) => candidate.key === row.stepKey);
  if (!step?.checkpoint || step.kind === "discovery" || step.kind === "pilot") return null;
  if (row.checkpointInteractionId) {
    const [asked] = await tx
      .select({ kind: taskInteractions.kind, status: taskInteractions.status, taskId: taskInteractions.taskId })
      .from(taskInteractions)
      .where(eq(taskInteractions.id, row.checkpointInteractionId));
    const answered = asked?.taskId === task.id && ((asked.kind === "approve" && asked.status === "accepted") || (asked.kind === "questions" && asked.status === "answered"));
    if (answered) return null;
  }
  return { key: step.key, shows: step.checkpoint.shows };
}

/**
 * Why the task of a step may not be done yet, or null. An agent is told how to ask. A person is told that the step
 * waits for their answer.
 */
export async function stepDoneRefusalWithin(tx: Executor, companyId: string, task: { id: string; businessFunctionId: string | null }, by: { kind: string }): Promise<string | null> {
  const owed = await checkpointOwedWithin(tx, companyId, task);
  if (!owed) return null;
  return by.kind === "user" ? checkpointForThePerson(owed.key) : checkpointFirst(owed.key, owed.shows);
}

export const pilotNotYet = (noun: string) => `The team makes no ${noun} before the pilot step.`;
export const pilotOpen = (noun: string) => `The team makes one ${noun} until the boss approves the pilot.`;
export const SCHEDULE_NOT_YET = "The team schedules no work before the boss approves the pilot.";

/**
 * The pilot holds the work of a function whose entry has a pilot step. It holds only the types the function makes
 * and sends out, not the ones it only tracks. Before the pilot step opens, no such work product is made. While it is
 * open, one is: the pilot. It locks the function row, so two creates at once see each other.
 *
 * The boss's own work product is never refused. Made while the pilot step is open and has no pilot yet, it is the
 * pilot. Returns the open pilot row to record the new work product on, or null. A function whose entry has no pilot
 * is left as it was.
 */
/**
 * True when the function has started its getting-started path. A function installed before the path existed has no
 * row of any step. It already makes its work, so the pilot checks below leave it alone.
 */
async function onThePathWithin(tx: Executor, companyId: string, businessFunctionId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: functionPathSteps.id })
    .from(functionPathSteps)
    .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, businessFunctionId)))
    .limit(1);
  return row !== undefined;
}

export async function pilotGateWithin(tx: Executor, companyId: string, businessFunctionId: string, type: { label: string; isDeliverable: boolean }, fromThePerson: boolean): Promise<string | null> {
  if (!type.isDeliverable) return null;
  const fn = await findFunction(tx, companyId, businessFunctionId);
  const pilot = installedPath(fn).find((step) => step.kind === "pilot");
  if (!fn || !pilot) return null;
  // NO KEY UPDATE serializes two creates on the function. It does not conflict with the KEY SHARE that a row which
  // points to the function takes (see `findFunctionForUpdate`).
  await findFunctionForUpdate(tx, companyId, fn.id, "no key update");
  const [row] = await tx
    .select({ id: functionPathSteps.id, status: functionPathSteps.status, workProductId: functionPathSteps.workProductId })
    .from(functionPathSteps)
    .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, fn.id), eq(functionPathSteps.stepKey, pilot.key)));
  if (row?.status === "done") return null;
  if (fromThePerson) return row && !row.workProductId ? row.id : null;
  const noun = type.label.toLowerCase();
  if (!row) {
    if (!(await onThePathWithin(tx, companyId, fn.id))) return null;
    throw new ConflictError(pilotNotYet(noun), { code: "pilot_not_yet" });
  }
  if (row.workProductId) throw new ConflictError(pilotOpen(noun), { code: "pilot_open", workProductId: row.workProductId });
  return row.id;
}

/** The work product is the pilot of its function. */
export async function recordPilotWithin(tx: Executor, rowId: string, workProductId: string): Promise<void> {
  await tx.update(functionPathSteps).set({ workProductId }).where(and(eq(functionPathSteps.id, rowId), eq(functionPathSteps.status, "open")));
}

/** schedule_work: a function whose entry has a pilot schedules nothing until the pilot step is done. */
export async function refuseScheduleBeforePilotWithin(tx: Executor, companyId: string, businessFunctionId: string): Promise<void> {
  const fn = await findFunction(tx, companyId, businessFunctionId);
  const pilot = installedPath(fn).find((step) => step.kind === "pilot");
  if (!fn || !pilot) return;
  const [row] = await tx
    .select({ status: functionPathSteps.status })
    .from(functionPathSteps)
    .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, fn.id), eq(functionPathSteps.stepKey, pilot.key)));
  if (!row && !(await onThePathWithin(tx, companyId, fn.id))) return;
  if (row?.status !== "done") throw new ConflictError(SCHEDULE_NOT_YET, { code: row ? "pilot_open" : "pilot_not_yet" });
}

/**
 * True while the function's entry has a pilot step that is not done. The routines of such a function wait for it, as
 * its schedule does: a routine that read numbers or made work before the boss approved the pilot had nothing to read.
 */
export async function pilotPendingWithin(tx: Executor, companyId: string, businessFunctionId: string, fn: PathSource): Promise<boolean> {
  const pilot = installedPath(fn).find((step) => step.kind === "pilot");
  if (!pilot) return false;
  const [row] = await tx
    .select({ status: functionPathSteps.status })
    .from(functionPathSteps)
    .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, businessFunctionId), eq(functionPathSteps.stepKey, pilot.key)));
  if (!row) return onThePathWithin(tx, companyId, businessFunctionId);
  return row.status !== "done";
}

/** A stopped pilot frees the pilot step, so the team makes a new one. */
export async function pilotStoppedWithin(tx: Executor, companyId: string, workProductId: string): Promise<void> {
  await tx
    .update(functionPathSteps)
    .set({ workProductId: null })
    .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.workProductId, workProductId), eq(functionPathSteps.status, "open")));
}

function planTaskReady(parkedCode?: string | null) {
  return and(
    inArray(tasks.status, ["todo", "in_progress"]), isNull(tasks.waitingOn),
    or(isNull(tasks.blockedReasonCode), inArray(tasks.blockedReasonCode, ["awaiting_reply", "deferred", "coalesced", ...(parkedCode ? [parkedCode] : [])])),
    sql`not exists (select 1 from ${taskInteractions} where ${taskInteractions.taskId} = ${tasks.id}
      and ${taskInteractions.status} = 'pending' and ${holdsTaskSql}
      and coalesce(${taskInteractions.payload}->>'optional', '') <> 'true')`,
  );
}

/** A later run on the plan has already received the confirmed prerequisite, whatever woke it. */
async function outstandingPlanSteps(db: Executor, filter: { functionId?: string; taskId?: string; parkedCode?: string | null }) {
  const rows = await db.select({
    companyId: tasks.companyId, taskId: tasks.id, agentId: agents.id, starId: northStars.id,
    id: businessFunctions.id, stepKey: functionPathSteps.stepKey, kickoffPath: businessFunctions.kickoffPath, solutionKey: businessFunctions.solutionKey,
  }).from(tasks)
    .innerJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
    .innerJoin(northStars, eq(northStars.businessFunctionId, businessFunctions.id))
    .leftJoin(functionPathSteps, eq(functionPathSteps.taskId, tasks.id))
    .innerJoin(agents, eq(agents.id, tasks.assigneeId))
    .where(and(
      filter.functionId ? eq(businessFunctions.id, filter.functionId) : undefined,
      filter.taskId ? eq(tasks.id, filter.taskId) : undefined,
      or(eq(functionPathSteps.status, "open"), and(
        isNull(functionPathSteps.id), legacyPlanTask(),
        sql`not exists (select 1 from ${functionPathSteps} where ${functionPathSteps.businessFunctionId} = ${businessFunctions.id})`,
      )),
      eq(northStars.status, "active"),
      ne(businessFunctions.status, "paused"), isNull(businessFunctions.planAcceptedAt),
      sql`${tasks.createdAt} <= ${northStars.createdAt}`,
      eq(tasks.assigneeKind, "agent"), eq(agents.status, "active"), isNull(agents.pausedAt),
      planTaskReady(filter.parkedCode),
      sql`not exists (select 1 from ${runs} where ${runs.taskId} = ${tasks.id} and ${runs.createdAt} > ${northStars.createdAt})`,
    ));
  const plans = [];
  for (const row of rows) {
    const isPlan = row.stepKey === null
      ? row.taskId === await planTaskIdWithin(db, row.companyId, row)
      : installedPath(row).some(step => step.kind === "plan" && step.key === row.stepKey);
    if (isPlan) plans.push(row);
  }
  return plans;
}

type PlanQueue = Pick<WakeService, "enqueue" | "promoteDeferred">;

async function resumePlanWithin(tx: Executor, queue: PlanQueue, companyId: string, taskId: string) {
  await lockTask(tx, companyId, taskId);
  const [plan] = await outstandingPlanSteps(tx, { taskId });
  if (!plan) return 0;
  // An imminent assignment, answer, or previously queued continuation will read the new north star too.
  const [queued] = await tx.select({ status: agentWakeupRequests.status }).from(agentWakeupRequests).where(and(
    eq(agentWakeupRequests.taskId, taskId), eq(agentWakeupRequests.agentId, plan.agentId),
    inArray(agentWakeupRequests.status, ["pending", "deferred"]),
    or(ne(agentWakeupRequests.reason, "scheduled"), sql`${agentWakeupRequests.notBefore} <= now()`, isNull(agentWakeupRequests.notBefore)),
  )).orderBy(sql`${agentWakeupRequests.status} = 'deferred' desc`).limit(1);
  if (queued?.status === "deferred") return queue.promoteDeferred(tx, companyId, taskId);
  if (queued) return 0;
  const outcome = await queue.enqueue(tx, {
    companyId, taskId, agentId: plan.agentId, reason: "continuation", requestedBy: null,
    detail: `north-star:${plan.starId}`, payload: { confirmedNorthStarId: plan.starId },
  });
  return outcome.kind === "enqueued" || outcome.kind === "deferred" ? 1 : 0;
}

/** Recover the same handoff after an interruption, including approvals recorded before this handler existed. */
export async function recoverPlanContinuations(db: Database, queue: PlanQueue) {
  let resumed = 0;
  for (const plan of await outstandingPlanSteps(db, {})) {
    resumed += await db.transaction(tx => resumePlanWithin(tx, queue, plan.companyId, plan.taskId));
  }
  return resumed;
}

/** The scheduler already holds the task lock and its ordinary admission gates passed. */
export async function planContinuationAdmission(tx: Executor, taskId: string, parkedCode: string | null, merged: boolean) {
  // A coalesced wake also carries another cause. Preserve it until the task's hold clears,
  // even if a different run has meanwhile read the confirmed north star.
  if (merged) {
    const [ready] = await tx.select({ id: tasks.id }).from(tasks)
      .innerJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
      .where(and(eq(tasks.id, taskId), ne(businessFunctions.status, "paused"), planTaskReady(parkedCode)));
    return ready ? "admit" : "wait";
  }
  return (await outstandingPlanSteps(tx, { taskId, parkedCode })).length ? "admit" : "obsolete";
}

export interface GettingStartedDeps {
  wakes: PlanQueue;
  log: Logger;
  tasks: Pick<TaskService, "openTriggered" | "doneWithin">;
}

export function createGettingStartedService(deps: GettingStartedDeps) {
  const { log } = deps;

  /**
   * The task of one step, for the lead. The plan step keeps the plan task's title and facts. A cancelled step's new
   * task says so first. Null when the function has no pipeline for the plan.
   */
  async function openStepTaskWithin(tx: Executor, companyId: string, fn: BusinessFunctionRow, leadAgentId: string, solution: Solution | null, path: readonly SolutionGettingStartedStep[], rows: readonly StepRow[], step: SolutionGettingStartedStep, cancelled: boolean): Promise<Task | null> {
    const declared = step !== IMPLICIT_PLAN_STEP;
    const earlier: Fact[] = cancelled ? [["Earlier task", STEP_TASK_CANCELLED]] : [];
    if (step.kind === "plan") {
      if (!fn.pipelineId) {
        log.warn("no plan task: the function has no pipeline", { companyId, businessFunctionId: fn.id });
        return null;
      }
      const facts = await planFactsWithin(tx, companyId, fn, fn.pipelineId, solution, path, rows);
      return deps.tasks.openTriggered(tx, {
        companyId,
        businessFunctionId: fn.id,
        agentId: leadAgentId,
        title: PLAN_TASK_TITLE,
        start: { wake: "assigned" },
        facts: [...earlier, ...(declared ? stepFacts(step) : []), ...facts, ...(declared && step.skill ? [["Skill", step.skill] as const] : [])],
        skill: "writing-the-first-plan",
      });
    }
    return deps.tasks.openTriggered(tx, {
      companyId,
      businessFunctionId: fn.id,
      agentId: leadAgentId,
      title: step.goal,
      start: { wake: "assigned" },
      facts: [...earlier, ...stepFacts(step), ["Who does it", WHO_DOES_IT]],
      skill: step.skill ?? STEP_SKILL_FALLBACK,
    });
  }

  /**
   * Opens each step whose earlier steps are all done and that has no row yet. It writes the row first, so a second
   * call at the same moment finds it and opens nothing. Returns the first task it opened, or null.
   *
   * A function with no lead gets the rows and no task. Setting a lead on its team opens their tasks. A plan step on a
   * function with no pipeline has no plan document to write, so its row is written done and the later steps open.
   */
  async function openReadyWithin(tx: Executor, companyId: string, businessFunctionId: string): Promise<Task | null> {
    const fn = await findFunction(tx, companyId, businessFunctionId);
    if (!fn) return null;
    const leadAgentId = await leadOfFunction(tx, companyId, businessFunctionId);
    if (!leadAgentId) {
      // Nobody gets the step tasks. The warning names the function, so the person can find the team.
      log.warn("no plan task and no step task: the function has no lead", { companyId, businessFunctionId, leadAgentId: null });
    }
    const solution = await functionDefinition(tx, fn.id, fn.solutionKey);
    const path = installedPath(fn);
    const rows = await rowsOf(tx, companyId, businessFunctionId);
    const done = new Set(rows.filter((row) => row.status === "done").map((row) => row.stepKey));
    const has = new Set(rows.map((row) => row.stepKey));
    let first: Task | null = null;
    for (const step of path) {
      if (has.has(step.key) || !step.after.every((key) => done.has(key))) continue;
      if (step.kind === "plan" && !fn.pipelineId) {
        const [skipped] = await tx.insert(functionPathSteps).values({ id: newId(), companyId, businessFunctionId, stepKey: step.key, status: "done", doneAt: new Date() }).onConflictDoNothing().returning({ id: functionPathSteps.id });
        if (skipped) {
          log.warn("no plan task: the function has no pipeline, so the plan step is passed", { companyId, businessFunctionId, stepKey: step.key });
          done.add(step.key);
        }
        continue;
      }
      const [row] = await tx.insert(functionPathSteps).values({ id: newId(), companyId, businessFunctionId, stepKey: step.key, status: "open" }).onConflictDoNothing().returning({ id: functionPathSteps.id });
      if (!row || !leadAgentId) continue;
      const task = await openStepTaskWithin(tx, companyId, fn, leadAgentId, solution, path, rows, step, false);
      if (!task) continue;
      await tx.update(functionPathSteps).set({ taskId: task.id }).where(eq(functionPathSteps.id, row.id));
      log.info("a getting-started step opened", { companyId, businessFunctionId, stepKey: step.key, taskId: task.id });
      first ??= task;
    }
    return first;
  }

  /**
   * A task closed. When it is the task of an open step: done marks the step done and opens the steps after it,
   * except the discovery and the pilot, which other events close. A cancel of an ordinary step skips it: the step is
   * done and the steps after it open (2 Dec 2026: the boss cancelled first-topics and got the same step back). A cancel
   * of the discovery, the plan or the pilot opens a new task for it, since the path cannot pass them. A task that was
   * done before the cancel opens nothing: its step already had its work.
   */
  async function stepTaskClosedWithin(tx: Executor, companyId: string, closed: { id: string; status: string; businessFunctionId: string | null }, before?: string): Promise<void> {
    if (!closed.businessFunctionId) return;
    const [row] = await tx
      .select()
      .from(functionPathSteps)
      .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.taskId, closed.id), eq(functionPathSteps.status, "open")))
      .for("update");
    if (!row) return;
    const fn = await findFunction(tx, companyId, row.businessFunctionId);
    if (!fn) return;
    const solution = await functionDefinition(tx, fn.id, fn.solutionKey);
    const path = installedPath(fn);
    const step = path.find((candidate) => candidate.key === row.stepKey);
    if (!step) {
      // The entry no longer has this step, such as first-topics after 2 Dec 2026. Its task closing ends it, and the
      // steps that no longer wait on it open.
      await tx.update(functionPathSteps).set({ status: "done", doneAt: new Date() }).where(eq(functionPathSteps.id, row.id));
      log.info("a getting-started step the entry no longer has is closed", { companyId, businessFunctionId: fn.id, stepKey: row.stepKey, taskId: closed.id });
      await openReadyWithin(tx, companyId, fn.id);
      return;
    }
    if (closed.status === "done") {
      if (step.kind === "discovery" || step.kind === "pilot") return;
      await tx.update(functionPathSteps).set({ status: "done", doneAt: new Date() }).where(eq(functionPathSteps.id, row.id));
      log.info("a getting-started step is done", { companyId, businessFunctionId: fn.id, stepKey: step.key, taskId: closed.id });
      await openReadyWithin(tx, companyId, fn.id);
      return;
    }
    if (closed.status !== "cancelled" || before === "done") return;
    // A function being deleted is paused first. Its steps open nothing.
    if (fn.status === "paused") return;
    if (step.kind === "step") {
      await tx.update(functionPathSteps).set({ status: "done", doneAt: new Date() }).where(eq(functionPathSteps.id, row.id));
      log.info("a getting-started step was skipped: its task was cancelled", { companyId, businessFunctionId: fn.id, stepKey: step.key, taskId: closed.id });
      await openReadyWithin(tx, companyId, fn.id);
      return;
    }
    const leadAgentId = await leadOfFunction(tx, companyId, fn.id);
    // With no lead the row keeps the cancelled task. Setting a lead on the team opens the step again.
    if (!leadAgentId) return;
    await reopenWithin(tx, companyId, fn, leadAgentId, solution, path, row, step, closed.id);
  }

  async function reopenWithin(tx: Executor, companyId: string, fn: BusinessFunctionRow, leadAgentId: string, solution: Solution | null, path: readonly SolutionGettingStartedStep[], row: StepRow, step: SolutionGettingStartedStep, cancelledTaskId: string | null): Promise<void> {
    const task = await openStepTaskWithin(tx, companyId, fn, leadAgentId, solution, path, await rowsOf(tx, companyId, fn.id), step, cancelledTaskId !== null);
    if (!task) return;
    await tx.update(functionPathSteps).set({ taskId: task.id }).where(eq(functionPathSteps.id, row.id));
    log.info("a getting-started step opened again", { companyId, businessFunctionId: fn.id, stepKey: step.key, cancelledTaskId, taskId: task.id });
  }

  /**
   * The team got a lead. Each running function of the team that has getting-started rows gets a task for each open
   * step with no task or a cancelled one, then the steps that are ready. A step whose task is done waits for its own
   * event, as the discovery and the pilot do. A function from before the steps has no rows and is left alone.
   */
  async function teamLeadSetWithin(tx: Executor, companyId: string, teamId: string): Promise<void> {
    const functions = await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId), eq(businessFunctions.status, "running")));
    for (const { id } of functions) {
      const rows = await rowsOf(tx, companyId, id);
      if (rows.length === 0) continue;
      const fn = await findFunction(tx, companyId, id);
      const leadAgentId = await leadOfFunction(tx, companyId, id);
      if (!fn || !leadAgentId) continue;
      const solution = await functionDefinition(tx, fn.id, fn.solutionKey);
      const path = installedPath(fn);
      for (const row of rows) {
        if (row.status !== "open") continue;
        const step = path.find((candidate) => candidate.key === row.stepKey);
        if (!step) continue;
        const [task] = row.taskId ? await tx.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, row.taskId)) : [];
        if (task && task.status !== "cancelled") continue;
        await reopenWithin(tx, companyId, fn, leadAgentId, solution, path, row, step, task ? row.taskId : null);
      }
      await openReadyWithin(tx, companyId, id);
    }
  }

  /**
   * The north star was confirmed. The open discovery step is done: its task closes when still open, and the steps
   * after it open.
   */
  async function northStarConfirmedWithin(tx: Executor, companyId: string, businessFunctionId: string, by: Actor): Promise<void> {
    const fn = await findFunction(tx, companyId, businessFunctionId);
    if (!fn) return;
    for (const plan of await outstandingPlanSteps(tx, { functionId: fn.id })) {
      await resumePlanWithin(tx, deps.wakes, companyId, plan.taskId);
    }
    const discovery = installedPath(fn).filter((step) => step.kind === "discovery").map((step) => step.key);
    if (discovery.length === 0) return;
    const [row] = await tx
      .select()
      .from(functionPathSteps)
      .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, businessFunctionId), inArray(functionPathSteps.stepKey, discovery), eq(functionPathSteps.status, "open")))
      .orderBy(desc(functionPathSteps.openedAt))
      .for("update");
    if (!row) return;
    await tx.update(functionPathSteps).set({ status: "done", doneAt: new Date() }).where(eq(functionPathSteps.id, row.id));
    if (row.taskId) await deps.tasks.doneWithin(tx, companyId, row.taskId, DISCOVERY_CONFIRMED, by);
    log.info("the discovery is done: the north star was confirmed", { companyId, businessFunctionId, stepKey: row.stepKey });
    await openReadyWithin(tx, companyId, businessFunctionId);
  }

  /**
   * The work product went out. When it is the pilot, the pilot step is done: its task closes when still open, and the
   * steps after it open. The send-out itself calls this, with or without the boss's yes before it.
   */
  async function pilotWentOutWithin(tx: Executor, companyId: string, workProductId: string, by: Actor): Promise<void> {
    const [row] = await tx
      .select()
      .from(functionPathSteps)
      .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.workProductId, workProductId), eq(functionPathSteps.status, "open")))
      .for("update");
    if (!row) return;
    const fn = await findFunction(tx, companyId, row.businessFunctionId);
    const step = installedPath(fn).find((candidate) => candidate.key === row.stepKey);
    if (!fn || step?.kind !== "pilot") return;
    await tx.update(functionPathSteps).set({ status: "done", doneAt: new Date() }).where(eq(functionPathSteps.id, row.id));
    if (row.taskId) await deps.tasks.doneWithin(tx, companyId, row.taskId, PILOT_WENT_OUT, by);
    log.info("the pilot is done: it went out", { companyId, businessFunctionId: fn.id, stepKey: row.stepKey, workProductId });
    await openReadyWithin(tx, companyId, fn.id);
  }

  /** The boss approved a send-out or a review. It ends the pilot when the approval sent the pilot out. */
  async function pilotApprovedWithin(tx: Executor, companyId: string, taskId: string, by: Actor): Promise<void> {
    const [task] = await tx
      .select({ workProductId: tasks.workProductId, sentOutAt: workProducts.sentOutAt, closedAt: workProducts.closedAt, stopReason: workProducts.stopReason })
      .from(tasks)
      .innerJoin(workProducts, eq(workProducts.id, tasks.workProductId))
      .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
    // Only the end that sends out or completes the type counts: a review of an earlier stage moves nothing out.
    if (!task?.workProductId || !(task.sentOutAt || (task.closedAt && task.stopReason === null))) return;
    await pilotWentOutWithin(tx, companyId, task.workProductId, by);
  }

  return { openReadyWithin, stepTaskClosedWithin, northStarConfirmedWithin, teamLeadSetWithin, pilotApprovedWithin, pilotWentOutWithin };
}

export type GettingStartedService = ReturnType<typeof createGettingStartedService>;
