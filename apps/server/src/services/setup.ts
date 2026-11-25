import { and, eq, notInArray, sql } from "drizzle-orm";
import { businessFunctions, documentRevisions, documents, routineTriggers, routines, taskInteractions, tasks, type Executor } from "@hindsight-os/db";
import type { Actor, InteractionStatus, SetupAsk, Solution, SolutionDelivery, Task, TaskComment, TaskCommentCreate, TaskCreateArgs } from "@hindsight-os/shared";
import { InteractionCreate, NorthStarAnswer, PLAN_HEADINGS, SYSTEM_ACTOR, findSolution, skippedResolution } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { ValidationError } from "../errors";
import type { Logger } from "../log";
import { decideAccessRequest, lockPendingByTask, type AccessRequestRow } from "../repos/access-requests";
import { findFunction, updateFunction } from "../repos/business-functions";
import { leadOfFunction } from "../repos/function-of-task";
import * as interactionRepo from "../repos/interactions";
import { findTask, openTasksOfFunction } from "../repos/tasks";
import type { MemoryService } from "./memory";
import { waitsForStage } from "./work-products";
import { activeNorthStarOf, setNorthStarWithin } from "./north-stars";
import { nextDueAt, oneDayBefore, type RoutineSchedule } from "./routine-schedule";

/**
 * Setup: the requests a new team makes of the person, and what happens when the last one is answered.
 *
 * An install makes one task per setup question and one per connection. Each task carries one request to the
 * person, as a task interaction marked `setup`. The answer goes into "What the person told the team" and closes
 * the task. When no setup task of the function is still open, the function starts.
 */

export const SETUP_DONE = 'Setup is done. Every answer is in "What the person told the team".';

/** Part 9, Task 9.2: the lead's first task once the person has answered. The method is in the skill writing-a-plan. */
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

/** The one question a `decide` ask becomes. The answer names it by this id. */
export const SETUP_QUESTION_ID = "answer";

/** The most of the person's answers the plan task quotes. The whole document stays on the team. */
const ANSWERS_QUOTED_MAX_CHARS = 8000;

/**
 * The lead's plan task. An entry that names its deliveries gets one line for each, with its kind, so the lead
 * looks up the tools of that kind with list_connections and names one home for each. With no tool of a kind
 * connected, the home is "handed over": the team hands over each finished piece, and the lead suggests the tool.
 *
 * Part 1, Task 8: before acceptance the lead works alone, hires nobody and fires no routine. So the cheap work comes
 * first: the entry's first look, posted as a comment, then what the plan needs from what the lead can reach now.
 * The text names no domain. The first look is the entry's own. A team from nothing has none.
 */
function planTaskDescription(businessFunctionId: string, answers: string | null, deliveries: readonly SolutionDelivery[], firstLook: string | null, strategy: { key: string; title: string } | null = null): string {
  const quoted = answers?.trim() ? answers.trim().slice(0, ANSWERS_QUOTED_MAX_CHARS) : null;
  return [
    'Read the document "What the person told the team". It holds every answer the person gave.',
    // Part 6: the answer is the lead's first task, so the task carries it. A team from nothing has nothing else.
    ...(quoted ? [`What the person told the team:\n\n${quoted}`] : []),
    ...(firstLook ? ["Before you write the plan, do the first look below. Post what you found as a comment on this task.", `First look: ${firstLook}`] : []),
    "Before you write the plan, read each number this function reports that you can reach. Record each one with record_reading, with the day it covers.",
    "For a number you cannot reach, call request_access for its tool. Say what goes unmeasured without it.",
    "Build what the plan needs from what you can reach now. Do not wait for a tool.",
    "When a tool would make the work better, say so with suggest_connection. Then go on without it.",
    ...(strategy
      ? [
          `Before you write the plan, do the research and write the document "${strategy.title}" with the skill ${strategy.key}. Write every section of it from figures you read, and name the source of each figure.`,
          `The person reads "${strategy.title}" with the plan and accepts the two together. The plan's processes carry out the strategy.`,
        ]
      : []),
    `Write the plan of this business function from those answers and the plan's current text. Use the seven headings: ${PLAN_HEADINGS.map((heading) => JSON.stringify(heading)).join(", ")}.`,
    ...(deliveries.length > 0
      ? [
          `Name where the work is delivered, one home for each of these. Call list_connections with each kind:\n\n${deliveries.map((delivery) => `- ${delivery.label} (kind ${delivery.kinds.join(" or ")}): ${delivery.purpose}`).join("\n")}`,
          // Spec sections 7.1 and 8: make do, and suggest, never ask. A missing tool is a suggestion, not a question.
          [
            "When the organization connects no tool of a kind, do not ask the person which tool they use.",
            'Name that home "handed over".',
            "The team hands over each finished piece with hand_over, as a document the person can paste or publish.",
            "Raise suggest_connection for that kind. Then go on without it.",
          ].join(" "),
          // Part C5b: the lead picks the repository. The choose_repository guardrail holds the pick, because it hires an engineer.
          ...(deliveries.some((delivery) => delivery.kinds.includes("code")) ? ["A home with the kind code can be a repository. Pick the repository with choose_repository. The rules decide whether a person approves the pick. Do not wait for the approval."] : []),
        ]
      : []),
    `Save it with write_plan and businessFunctionId ${businessFunctionId}. Give the reason for the change.`,
    `Then propose a rule with propose_rule for each limit the person stated. Give businessFunctionId ${businessFunctionId} and a reason for each one.`,
    "Then ask to accept the plan with request_plan_approval. The rules decide whether a person accepts the plan. While a rule holds the plan, nobody is hired before the plan is accepted.",
    "When the plan is accepted, hire the agents the plan names, each with a charter you write for this job. Give hire_agent the roleKey of a role the plan's team suggests. The hire then gets that role's skills, stages and routines.",
    "Then file the first task of each process that needs no other result. File the rest when the results come back. Write each task for its subject: what to find out, from which sources, and which inputs to use.",
    "When new research or a new reading comes back, read your open work against it. Stop the work it does not support, and say why.",
    "Follow the skill writing-a-plan.",
  ].join("\n\n");
}

/** The document the entry names as its strategy, with its title, or null. */
function strategyDocumentOf(solution: Pick<Solution, "plan" | "documents"> | null | undefined): { key: string; title: string } | null {
  const key = solution?.plan?.strategy;
  const doc = key ? solution?.documents.find((row) => row.key === key) : undefined;
  return doc ? { key: doc.key, title: doc.title } : null;
}

/**
 * The request a setup job or a connection becomes, on its task.
 *
 * A `decide` is one question with the options. The person may also answer in their own words, so the question
 * allows free text. A `do` is a confirmation: the instruction, the confirm label, and a decline. A `do` the person
 * answers in words carries `inWords`, so the card shows a text field.
 * The interaction service adds `setup: true` to the payload. That mark is how the answer path and the start find it.
 *
 * No install makes the north star question now. The answer path still reads one an older install made.
 */
export function setupRequestOf(title: string, detail: string, ask: SetupAsk): InteractionCreate {
  if (ask.verb === "decide") {
    return InteractionCreate.parse({
      kind: "questions",
      title,
      payload: {
        questions: [
          {
            id: SETUP_QUESTION_ID,
            prompt: detail || title,
            selectionMode: "single",
            required: true,
            allowOther: true,
            options: ask.options.map((option) => ({ id: option.key, label: option.label, ...(option.detail ? { description: option.detail } : {}) })),
          },
        ],
      },
    });
  }
  return InteractionCreate.parse({ kind: "confirmation", title, payload: { prompt: ask.instruction, details: detail, acceptLabel: ask.confirmLabel, inWords: ask.inWords } });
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

/** Plan 2026-11-22, Task C1: see `requestBlocksTask`. */
export const blocksTask = interactionRepo.requestBlocksTask;

interface QuestionPayload {
  questions: { id: string; options: { id: string; label: string }[] }[];
  northStar?: boolean;
}

/** True for the setup question that sets the north star. */
const isNorthStarQuestion = (row: Pick<interactionRepo.InteractionRow, "kind" | "payload">) => row.kind === "questions" && row.payload.northStar === true;

/**
 * The north star in the answer to the north star question. The measure must be one the question offers. Null for any
 * other request.
 */
export function northStarOfAnswer(row: Pick<interactionRepo.InteractionRow, "kind" | "payload">, result: Record<string, unknown>): { fields: NorthStarAnswer; label: string } | null {
  if (!isNorthStarQuestion(row)) return null;
  const parsed = NorthStarAnswer.safeParse(result.northStar);
  if (!parsed.success) throw new ValidationError("Write the north star, pick its measure, and give the done value if it has one.", { field: "northStar" });
  const option = (row.payload as unknown as QuestionPayload).questions[0]?.options.find((candidate) => candidate.id === parsed.data.measureKey);
  if (!option) throw new ValidationError("That is not one of the measures this setup question offers", { field: "measureKey", measureKey: parsed.data.measureKey });
  return { fields: parsed.data, label: option.label };
}

/**
 * The answer to one setup request, as the sentence the task closes with.
 *
 * A question takes one of the options it offered, or the person's own words, or both. A confirmation takes a yes,
 * with the person's words when they gave some, or a decline. Any other verb on a setup request is refused.
 */
export function setupResolutionOf(row: Pick<interactionRepo.InteractionRow, "kind" | "payload">, status: InteractionStatus, result: Record<string, unknown>): string {
  return setupAnswerOf(row, status, result).resolution;
}

/** The resolution of a setup answer, and the north star it sets. The answer is parsed once. */
function setupAnswerOf(row: Pick<interactionRepo.InteractionRow, "kind" | "payload">, status: InteractionStatus, result: Record<string, unknown>): { resolution: string; northStar: ReturnType<typeof northStarOfAnswer> } {
  if (row.kind === "questions" && status === "answered") {
    const northStar = northStarOfAnswer(row, result);
    if (northStar) {
      const { statement, doneValue } = northStar.fields;
      const said = /[.!?]$/.test(statement) ? statement : `${statement}.`;
      return { resolution: `The north star: ${said} The measure: ${northStar.label}. The done value: ${doneValue === null ? "none" : doneValue}.`, northStar };
    }
  }
  return { resolution: resolutionOf(row, status, result), northStar: null };
}

/** The resolution of a setup answer that sets no north star. */
function resolutionOf(row: Pick<interactionRepo.InteractionRow, "kind" | "payload">, status: InteractionStatus, result: Record<string, unknown>): string {
  if (row.kind === "questions") {
    if (status !== "answered") throw new ValidationError("Answer it with one of the options or your own words.", { field: "answers" });
    const payload = row.payload as unknown as QuestionPayload;
    const question = payload.questions[0];
    const answers = (result.answers ?? []) as { questionId: string; optionIds?: string[]; otherText?: string }[];
    const answer = answers.find((item) => item.questionId === question?.id);
    const note = (answer?.otherText ?? "").trim();
    const picked = answer?.optionIds ?? [];
    if (picked.length === 0) {
      if (note === "") throw new ValidationError("Say what you want, or pick one of the options", { field: "otherText" });
      return note;
    }
    const chosen = question?.options.find((option) => option.id === picked[0]);
    if (!chosen || picked.length > 1) throw new ValidationError("That is not one of the options this setup question offers", { field: "optionIds", optionIds: picked });
    return note ? `${chosen.label}. ${note}` : chosen.label;
  }
  if (row.kind === "confirmation") {
    const payload = row.payload as { acceptLabel?: string; inWords?: boolean };
    if (status === "accepted") {
      const note = typeof result.note === "string" ? result.note.trim() : "";
      // Run five: a yes with no words saved the button label as the answer. A question answered in words needs them.
      if (payload.inWords === true && note === "") throw new ValidationError("Write the answer.", { field: "note" });
      // The person's words are the answer. The button label stands in only when they said nothing.
      return note || (payload.acceptLabel ?? "Done");
    }
    if (status === "rejected") return skippedResolution(typeof result.reason === "string" ? result.reason.trim() : "");
    throw new ValidationError("Confirm that it is done, or decline it", { field: "status" });
  }
  throw new ValidationError("A setup request is a question or a confirmation", { kind: row.kind });
}

/** What a setup answer did: the plan task it started, or null when it started nothing. */
export interface SetupAnswerOutcome {
  startedTaskId: string | null;
  /** What runs after the answer's commit: the memory of a new north star (PRD 4.15.1, 4.15.3). */
  afterCommit?: () => void;
}

export interface SetupServiceDeps {
  log: Logger;
  tasks: {
    createWithin(tx: Executor, companyId: string, input: TaskCreateArgs, actor: RequestActor | null, extra?: { silentAssign?: boolean; createdBy?: Actor }): Promise<Task>;
    /** The same comment on the caller's transaction. It wakes the assignee and does not publish or retain. */
    addCommentInTx(tx: Executor, companyId: string, taskId: string, input: TaskCommentCreate, actor: RequestActor | null): Promise<TaskComment>;
    /** backlog -> todo on the caller's transaction, with one wake for the agent that holds it. */
    releaseFromBacklogWithin(tx: Executor, companyId: string, taskId: string, actor: RequestActor | null): Promise<void>;
    doneWithin(tx: Executor, companyId: string, taskId: string, resolution: string, by: Actor): Promise<boolean>;
  };
  /** The function's answers document, written in the same transaction as the close. */
  documents: { appendWithin(tx: Executor, companyId: string, id: string, text: string, summary: string, actor: RequestActor): Promise<void> };
  /** Closes the setup request a sign-in answered, and lifts the code it put on the task. */
  interactions: { settleWithin(tx: Executor, companyId: string, id: string, status: "accepted" | "rejected", result: Record<string, unknown>, by: Actor): Promise<void> };
  /** PRD 4.15.1: a north star set by the answer goes to the team's memory after the commit, as the person's PUT does. */
  memory?: Pick<MemoryService, "retainNorthStar"> | undefined;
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
  const { log } = deps;
  const now = deps.now ?? (() => new Date());

  /**
   * The answer, into the function's answers document.
   *
   * Work under no function, or a function with no answers document (made before this), writes nothing. A close
   * with no actor writes nothing and logs it, so a future caller cannot drop an answer in silence.
   */
  async function recordAnswerWithin(tx: Executor, companyId: string, work: { id: string; title: string; businessFunctionId: string | null }, resolution: string, actor: RequestActor | null): Promise<void> {
    if (!work.businessFunctionId) return;
    if (!actor) {
      log.warn("answer not recorded: no actor", { companyId, workId: work.id });
      return;
    }
    const fn = await findFunction(tx, companyId, work.businessFunctionId);
    if (!fn?.pipelineId) return;
    const [doc] = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, fn.pipelineId), eq(documents.key, "answers")))
      .limit(1);
    if (!doc) return;
    const stamp = now().toISOString().slice(0, 16).replace("T", " ");
    await deps.documents.appendWithin(tx, companyId, doc.id, `## ${work.title}\n${resolution}\n\n_Answered ${stamp} UTC_`, `Answered: ${work.title}`, actor);
  }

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
   * each one. A task held in the backlog for the answers moves to todo instead, and that move is its one wake.
   * The comment carries no author, because the person did not write it. So it goes to no channel and into no
   * memory. It is on this transaction: the start and the wakes commit together, or neither does.
   */
  async function startFunctionIfNothingOwed(tx: Executor, companyId: string, businessFunctionId: string | null): Promise<boolean> {
    return (await startFunctionWithin(tx, companyId, businessFunctionId)) !== false;
  }

  /** The start itself. False when the function does not start; else the plan task it made, or null when it made none. */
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
      // Work held until setup was done: the move to todo is its wake, so it gets no comment as well.
      if (task.status === "backlog") await deps.tasks.releaseFromBacklogWithin(tx, companyId, task.id, null);
      else await deps.tasks.addCommentInTx(tx, companyId, task.id, { body: SETUP_DONE }, null);
    }
    return assignPlanWithin(tx, companyId, businessFunctionId);
  }

  /** The current body of the function's answers document, or null when it has none. */
  async function answersBodyWithin(tx: Executor, companyId: string, pipelineId: string): Promise<string | null> {
    const [row] = await tx
      .select({ body: documentRevisions.body })
      .from(documents)
      .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, pipelineId), eq(documents.key, "answers")))
      .limit(1);
    return row?.body ?? null;
  }

  /**
   * Part 9, Task 9.2: the lead writes the plan, proposes rules and asks to accept the plan.
   *
   * It runs once per function. The last answer calls it as the function starts, and a later answer finds the
   * function running and does not come here. A function that asks the person nothing gets it at install.
   * A function with no pipeline has no plan document, and a function with no lead has nobody to write it.
   *
   * Functional teams, Task 9: the function's lead gets the plan task. In a team with two functions, each function's
   * lead writes its own plan.
   */
  async function assignPlanWithin(tx: Executor, companyId: string, businessFunctionId: string): Promise<Task | null> {
    const fn = await findFunction(tx, companyId, businessFunctionId);
    const row = { pipelineId: fn?.pipelineId ?? null, leadAgentId: fn ? await leadOfFunction(tx, companyId, businessFunctionId) : null };
    if (!row.pipelineId || !row.leadAgentId) {
      // Nobody gets the plan task. The warning names the function, so the person can find the team.
      log.warn("no plan task: the function has no pipeline or no lead", { companyId, businessFunctionId, pipelineId: row.pipelineId, leadAgentId: row.leadAgentId });
      return null;
    }
    const answers = await answersBodyWithin(tx, companyId, row.pipelineId);
    const solution = fn?.solutionKey ? findSolution(fn.solutionKey) : null;
    return deps.tasks.createWithin(
      tx,
      companyId,
      {
        title: PLAN_TASK_TITLE,
        description: planTaskDescription(businessFunctionId, answers, solution?.deliveries ?? [], solution?.plan?.firstLook ?? null, strategyDocumentOf(solution)),
        status: "todo",
        priority: 0,
        assignee: { kind: "agent", id: row.leadAgentId },
        parentTaskId: null,
        projectId: null,
        dueDate: null,
        businessFunctionId,
      },
      null,
      // The product wrote this task. The person did not, so the system signs it.
      { createdBy: SYSTEM_ACTOR },
    );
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
   * The answer goes into "What the person told the team". The task closes with the answer as its resolution. A
   * decline on a connect task declines its sign-in too, so nothing reads the account as still owed. Then the
   * function starts, if this was the last thing anybody owed it.
   *
   * The answer names the plan task it started. The answer's activity row keeps that id, so the question's page can
   * show what the answer started.
   */
  async function answeredWithin(tx: Executor, row: interactionRepo.InteractionRow, status: InteractionStatus, result: Record<string, unknown>, by: Actor, request: AccessRequestRow | null): Promise<SetupAnswerOutcome> {
    if (!isSetupRequest(row)) return { startedTaskId: null };
    const { resolution, northStar } = setupAnswerOf(row, status, result);
    const task = await findTask(tx, row.companyId, row.taskId);
    if (!task) return { startedTaskId: null };
    // The locked sign-in is still pending, so nobody decided it in between.
    if (request && status === "rejected") await decideAccessRequest(tx, request.id, "declined", by, null);
    // Before the task update: the answers document takes the company lock, and the company row comes first.
    await recordAnswerWithin(tx, row.companyId, task, resolution, by);
    // PRD 4.1: the answer to the north star question sets it. The function lock comes after the company lock and before the task update.
    // NO KEY UPDATE, as in startFunctionWithin: a sign-in at the same time holds KEY SHARE on the function row.
    let afterCommit: (() => void) | undefined;
    if (northStar && task.businessFunctionId) {
      const before = await activeNorthStarOf(tx, row.companyId, task.businessFunctionId);
      const set = await setNorthStarWithin(tx, row.companyId, task.businessFunctionId, northStar.fields, "no key update");
      const memory = deps.memory;
      if (set && set.id !== before?.id && memory) afterCommit = () => void memory.retainNorthStar({ companyId: row.companyId, agentId: null, personId: by.kind === "user" ? by.id : null, northStar: set, reason: null });
    }
    await deps.tasks.doneWithin(tx, row.companyId, task.id, resolution, by);
    // An optional request is never the last thing owed, so its answer starts nothing. It also takes no lock on the
    // function: a blocking answer at the same moment may hold that lock and wait on this transaction.
    const started = isOptionalRequest(row.payload) ? false : await startFunctionWithin(tx, row.companyId, task.businessFunctionId);
    log.info("setup request answered", { companyId: row.companyId, taskId: task.id, businessFunctionId: task.businessFunctionId, kind: row.kind, started: started !== false });
    return { startedTaskId: started ? started.id : null, ...(afterCommit ? { afterCommit } : {}) };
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

  return { recordAnswerWithin, startFunctionIfNothingOwed, assignPlanWithin, lockDeclineWithin, answeredWithin, signInDecidedWithin };
}

export type SetupService = ReturnType<typeof createSetupService>;
