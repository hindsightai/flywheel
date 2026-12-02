import { and, eq, notInArray, sql } from "drizzle-orm";
import { businessFunctions, routineTriggers, routines, taskInteractions, tasks, type Executor } from "@hindsight-os/db";
import type { Actor, InteractionStatus, SetupAsk, Task, TaskComment, TaskCommentCreate } from "@hindsight-os/shared";
import { InteractionCreate, SYSTEM_ACTOR, skippedResolution } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { ValidationError } from "../errors";
import type { Logger } from "../log";
import { decideAccessRequest, lockPendingByTask, type AccessRequestRow } from "../repos/access-requests";
import { updateFunction } from "../repos/business-functions";
import * as interactionRepo from "../repos/interactions";
import { findTask, openTasksOfFunction } from "../repos/tasks";
import type { RecordAnswer } from "./answers-document";
import type { GettingStartedService } from "./getting-started";
import { waitsForStage } from "./stage-graph";
import { nextDueAt, oneDayBefore, type RoutineSchedule } from "./routine-schedule";

/**
 * Setup: the requests a new team makes of the person, and what happens when the last one is answered.
 *
 * An install makes one task per setup question and one per connection. Each task carries one request to the
 * person, as a task interaction marked `setup`. The answer goes into "What the boss told the team" and closes
 * the task. When no setup task of the function is still open, the function starts.
 */

export const SETUP_DONE = 'Setup is done. Every answer is in "What the boss told the team".';

/**
 * The lead's first task once the boss has answered. The lead researches with the skill researching-before-the-plan,
 * gets the north star confirmed with writing-the-north-star, then writes the plan with writing-the-first-plan.
 */
export const PLAN_TASK_TITLE = "Write the plan";

/**
 * UX fixes, Task 2: whether a task is the lead's plan task, which the system files with no parent.
 *
 * The plan task is never the default parent of new work. Work that repeats runs on routines, and each first task
 * has no parent.
 */
export function isPlanTask(task: { title: string; parentTaskId: string | null; createdByKind: string | null }): boolean {
  return task.title === PLAN_TASK_TITLE && task.parentTaskId === null && task.createdByKind === SYSTEM_ACTOR.kind;
}

/**
 * The request a setup job or a connection becomes, on its task.
 *
 * It is a confirmation: the instruction, the confirm label, and a decline.
 * The interaction service adds `setup: true` to the payload. That mark is how the answer path and the start find it.
 */
export function setupRequestOf(title: string, detail: string, ask: SetupAsk): InteractionCreate {
  return InteractionCreate.parse({ kind: "confirmation", title, payload: { prompt: ask.instruction, details: detail, acceptLabel: ask.confirmLabel } });
}

/** True for a request an install made of the person. */
export function isSetupRequest(row: Pick<interactionRepo.InteractionRow, "payload">): boolean {
  return row.payload.setup === true;
}

/**
 * Part 1: true for a request that holds nothing: a recommended tool, or an ask that does not block.
 *
 * It does not start the function, it is not in "Waiting on you", and it is not in the inbox. It takes the payload
 * so that an access request can ask it of the request on its task.
 */
export function isOptionalRequest(payload: Record<string, unknown> | null | undefined): boolean {
  return payload?.optional === true;
}

/** See `requestBlocksTask`. */
export const blocksTask = interactionRepo.requestBlocksTask;

/** The resolution of a setup answer. */
function resolutionOf(row: Pick<interactionRepo.InteractionRow, "kind" | "payload">, status: InteractionStatus, result: Record<string, unknown>): string {
  if (row.kind === "confirmation") {
    const payload = row.payload as { acceptLabel?: string };
    if (status === "accepted") {
      const note = typeof result.note === "string" ? result.note.trim() : "";
      // The person's words are the answer. The button label stands in only when they said nothing.
      return note || (payload.acceptLabel ?? "Done");
    }
    if (status === "rejected") return skippedResolution(typeof result.reason === "string" ? result.reason.trim() : "");
    throw new ValidationError("Confirm that it is done, or decline it", { field: "status" });
  }
  throw new ValidationError("A setup request is a confirmation", { kind: row.kind });
}

/** What a setup answer did: the plan task it started, or null when it started nothing. */
export interface SetupAnswerOutcome {
  startedTaskId: string | null;
}

export interface SetupServiceDeps {
  log: Logger;
  tasks: {
    /** The same comment on the caller's transaction. It wakes the assignee and does not publish. */
    addCommentInTx(tx: Executor, companyId: string, taskId: string, input: TaskCommentCreate, actor: RequestActor | null): Promise<TaskComment>;
    doneWithin(tx: Executor, companyId: string, taskId: string, resolution: string, by: Actor): Promise<boolean>;
  };
  /** Writes the answer into the function's answers document, in the same transaction as the close. */
  recordAnswerWithin: RecordAnswer;
  /** Closes the setup request a sign-in answered, and lifts the code it put on the task. */
  interactions: { settleWithin(tx: Executor, companyId: string, id: string, status: "accepted" | "rejected", result: Record<string, unknown>, by: Actor): Promise<void> };
  /** Part 3: opens the getting-started steps of a function that starts. */
  gettingStarted: Pick<GettingStartedService, "openReadyWithin">;
  now?: () => Date;
}

/**
 * A function that starts does today's work now, instead of waiting for tomorrow's first cron.
 *
 * A person answers the last setup question in the evening. Every routine's next time is then tomorrow
 * morning, so the team sat still until 05:00. So each routine that would already have fired since this time
 * yesterday is made due now, and the sweep picks it up on its next tick. A weekly routine is left alone.
 * "Yesterday" is read on the routine's own clock. On the day the clocks go back, 24 hours is not a day.
 *
 * It only ever moves a time backwards. A routine already due stays due, and the sweep's own advance is
 * untouched, so nothing here can push a schedule later or fire it twice.
 *
 * Exported for the install: a function with nothing that blocks starts there.
 */
export async function catchUpRoutines(tx: Executor, companyId: string, businessFunctionId: string, at: Date = new Date()): Promise<void> {
  const due = await tx
    .select({ id: routineTriggers.id, schedule: routineTriggers.schedule, nextDueAt: routineTriggers.nextDueAt })
    .from(routineTriggers)
    .innerJoin(routines, eq(routines.id, routineTriggers.routineId))
    .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, businessFunctionId), eq(routines.enabled, true), eq(routineTriggers.enabled, true)));
  for (const trigger of due) {
    const schedule = trigger.schedule as RoutineSchedule | null;
    if (!schedule) continue;
    if (trigger.nextDueAt !== null && trigger.nextDueAt.getTime() <= at.getTime()) continue;
    const missed = nextDueAt(schedule, oneDayBefore(schedule, at));
    if (!missed || missed.getTime() > at.getTime()) continue;
    await tx.update(routineTriggers).set({ nextDueAt: at }).where(eq(routineTriggers.id, trigger.id));
  }
}

export function createSetupService(deps: SetupServiceDeps) {
  const { log, recordAnswerWithin } = deps;
  const now = deps.now ?? (() => new Date());

  /**
   * The function starts when nothing is owed to a person.
   *
   * A function installed from a solution is `setting_up`. It stays that way while any of its tasks still holds a
   * pending setup request that is not optional. The last such answer moves it to `running`.
   *
   * It runs on the answering transaction, after the task closes. So the task just answered is already out of the
   * count.
   *
   * The agents on the function's first tasks started before the answers existed. One comment per open task wakes
   * each one.
   * The comment carries no author, because the person did not write it. So it goes to no channel. It is on this
   * transaction: the start and the wakes commit together, or neither does.
   */
  async function startFunctionIfNothingOwed(tx: Executor, companyId: string, businessFunctionId: string | null): Promise<boolean> {
    return (await startFunctionWithin(tx, companyId, businessFunctionId)) !== false;
  }

  /** The start itself. False when the function does not start; else the first step task it opened, or null when it opened none. */
  async function startFunctionWithin(tx: Executor, companyId: string, businessFunctionId: string | null): Promise<Task | null | false> {
    if (!businessFunctionId) return false;
    // The lock serializes two last answers. The second reads the first's close, so the function starts once.
    // NO KEY UPDATE. Each answer updates its task twice before this point. In Postgres, a second update of a row
    // in one transaction checks the foreign key again, and that takes KEY SHARE on the function row. FOR UPDATE
    // conflicts with KEY SHARE, so two last answers deadlocked. NO KEY UPDATE does not.
    const [row] = await tx
      .select({ status: businessFunctions.status })
      .from(businessFunctions)
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId)))
      .for("no key update");
    if (!row || row.status !== "setting_up") return false;
    const [owed] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .innerJoin(taskInteractions, eq(taskInteractions.taskId, tasks.id))
      .where(
        and(
          eq(tasks.companyId, companyId),
          eq(tasks.businessFunctionId, businessFunctionId),
          notInArray(tasks.status, ["done", "cancelled"]),
          eq(taskInteractions.status, "pending"),
          sql`${taskInteractions.payload}->>'setup' = 'true'`,
          // Part 1: an optional request (a recommended tool, an ask that does not block) holds nothing.
          sql`coalesce(${taskInteractions.payload}->>'optional', 'false') <> 'true'`,
        ),
      )
      .limit(1);
    if (owed) return false;
    await updateFunction(tx, companyId, businessFunctionId, { status: "running", updatedAt: now() });
    await catchUpRoutines(tx, companyId, businessFunctionId, now());
    for (const task of await openTasksOfFunction(tx, companyId, businessFunctionId)) {
      // Part E: a task written for the next stage waits for that stage. Entry to the stage starts it and wakes its agent.
      if (waitsForStage(task)) continue;
      await deps.tasks.addCommentInTx(tx, companyId, task.id, { body: SETUP_DONE }, null);
    }
    // Part 3: the lead's first getting-started steps. An entry with no steps has one, the plan.
    return deps.gettingStarted.openReadyWithin(tx, companyId, businessFunctionId);
  }

  /**
   * Before the request is locked: the sign-in a declined connect task carries, locked first.
   *
   * The sign-in path locks the access request and then the request on the task. A decline takes the two in the
   * same order, so the two paths cannot deadlock.
   */
  async function lockDeclineWithin(tx: Executor, companyId: string, interactionId: string): Promise<AccessRequestRow | null> {
    const row = await interactionRepo.findInteraction(tx, companyId, interactionId);
    if (!row || !isSetupRequest(row) || row.kind !== "confirmation") return null;
    return lockPendingByTask(tx, companyId, row.taskId);
  }

  /**
   * The person answered a setup request. It runs on the answer's transaction, before the request is written.
   *
   * The answer goes into "What the boss told the team". The task closes with the answer as its resolution. A
   * decline on a connect task declines its sign-in too, so nothing reads the account as still owed. Then the
   * function starts, if this was the last thing anybody owed it.
   *
   * The answer names the plan task it started. The answer's activity row keeps that id, so the question's page can
   * show what the answer started.
   */
  async function answeredWithin(tx: Executor, row: interactionRepo.InteractionRow, status: InteractionStatus, result: Record<string, unknown>, by: Actor, request: AccessRequestRow | null): Promise<SetupAnswerOutcome> {
    if (!isSetupRequest(row)) return { startedTaskId: null };
    const resolution = resolutionOf(row, status, result);
    const task = await findTask(tx, row.companyId, row.taskId);
    if (!task) return { startedTaskId: null };
    // The locked sign-in is still pending, so nobody decided it in between.
    if (request && status === "rejected") await decideAccessRequest(tx, request.id, "declined", by, null);
    // Before the task update: the answers document takes the company lock, and the company row comes first.
    await recordAnswerWithin(tx, row.companyId, task, resolution, by);
    await deps.tasks.doneWithin(tx, row.companyId, task.id, resolution, by);
    // An optional request is never the last thing owed, so its answer starts nothing. It also takes no lock on the
    // function: a blocking answer at the same moment may hold that lock and wait on this transaction.
    const started = isOptionalRequest(row.payload) ? false : await startFunctionWithin(tx, row.companyId, task.businessFunctionId);
    log.info("setup request answered", { companyId: row.companyId, taskId: task.id, businessFunctionId: task.businessFunctionId, kind: row.kind, started: started !== false });
    return { startedTaskId: started ? started.id : null };
  }

  /**
   * A sign-in was saved or declined. The task it names closes, on the sign-in's transaction.
   *
   * When that task is a connect task, its setup request closes too and the answer is written like any other.
   * Then the function starts, if this was the last thing anybody owed it.
   */
  async function signInDecidedWithin(tx: Executor, companyId: string, taskId: string, resolution: string, connected: boolean, by: Actor): Promise<void> {
    const task = await findTask(tx, companyId, taskId);
    if (!task) return;
    const pending = await interactionRepo.findPendingForTask(tx, companyId, taskId);
    const setup = pending && isSetupRequest(pending) ? pending : null;
    if (setup && task.status !== "done" && task.status !== "cancelled") await recordAnswerWithin(tx, companyId, task, resolution, by);
    // The request settles before the task closes. A close withdraws every request still pending on the task.
    if (setup) await deps.interactions.settleWithin(tx, companyId, setup.id, connected ? "accepted" : "rejected", { resolution }, by);
    await deps.tasks.doneWithin(tx, companyId, taskId, resolution, by);
    if (setup && isOptionalRequest(setup.payload)) return;
    await startFunctionIfNothingOwed(tx, companyId, task.businessFunctionId);
  }

  return { startFunctionIfNothingOwed, lockDeclineWithin, answeredWithin, signInDecidedWithin };
}

export type SetupService = ReturnType<typeof createSetupService>;
