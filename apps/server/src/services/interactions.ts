import { newId, workProducts, type Database, type Executor } from "@hindsight-os/db";
import { and, eq } from "drizzle-orm";
import type {
  AnswerOutcome,
  Actor,
  ApprovePayload,
  InteractionAccept,
  InteractionCreate,
  InteractionReject,
  InteractionRequestChange,
  InteractionRespond,
  InteractionVerdicts,
  SuggestedTasksPayload,
  TaskCreateArgs,
  TaskInteraction,
  TaskInteractionList,
} from "@hindsight-os/shared";
import { SYSTEM_ACTOR, TAKES_A_CHANGE } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findRun } from "../repos/runs";
import * as repo from "../repos/interactions";
import { countActivityOfKind, insertActivity } from "../repos/task-activity";
import { listOpenBlockersForTask } from "../repos/task-relations";
import { findTask } from "../repos/tasks";
import { findWorkProduct } from "../repos/work-products";
import { currentDeliverableRevisionOfTask } from "../repos/work-product-reads";
import type { AccessRequestRow } from "../repos/access-requests";
import type { ApprovalDecision, RequestEffectsSeam } from "./approval-effects";
import type { GovernanceBlockers } from "./governance-blockers";
import { declineUndecidedGoalsWithin } from "./goals";
import type { PlanHook } from "./outcome-loop";
import type { MemoryService } from "./memory";
import { countDecisionWithin } from "./rule-holds";
import { sentences } from "./sentences";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";
import { answerOutcomeOf } from "./answer-outcome";
import { speakerOf } from "./speaker";
import type { NoteSeam } from "./person-rules";
import type { ReflectionSeam } from "./trace-summary";
import { verdictSubject, type VerdictSubject } from "./verdict-subject";
import { assertChangedFile, assertSignOffMediaWithin, assertVersionMediaWithin } from "./version-media";

export interface InteractionServiceDeps {
  db: Database;
  log: Logger;
  /** PRD 4.6 and Task C4: runs "Plan the schedule" soon when a declined goal had scheduled work. */
  plan?: PlanHook | undefined;
  wakes: Pick<WakeService, "enqueue">;
  /**
   * `createWithin` and not `create`: the suggested tasks the operator ticked must commit with the accept. A held
   * tool call or hire gets a task of its own, and its decision closes that task with `doneWithin` or `cancelWithin`.
   */
  tasks: Pick<TaskService, "createWithin" | "doneWithin" | "cancelWithin" | "unblockStatus" | "reworkWithin" | "reworkerOf" | "sendBackWithin" | "approvalRefusalWithin" | "reviewRefusalWithin" | "lookBackOnEndWithin" | "recordPreviewApprovalWithin">;
  /** Reads GitHub for a pull request's live head. The pull request service is built later, so `app.ts` binds this. */
  previewHead?: { liveHeadOf(companyId: string, workProductId: string): Promise<{ headSha: string; open: boolean }> } | undefined;
  /**
   * Part C3: a held merge or close acts on GitHub before the decision takes the request's lock, as a held tool call does.
   * `after` moves the work product once the decision is written.
   */
  pullActs?: { actHeld(companyId: string, act: Extract<NonNullable<ApprovePayload["effect"]>, { kind: "merge_pull_request" | "close_pull_request" }>, by: Actor): Promise<{ effectState: "done" | "failed"; effectError: string | null; after: () => Promise<void> }> } | undefined;
  governance: GovernanceBlockers;
  /**
   * Part 3: an answer to a setup request closes its task and may start the function. The setup service is built
   * after this one, so the seam is filled in later. It does nothing until then.
   */
  setup?: SetupAnswerSeam;
  /**
   * Part 3, Task 3.14: what a decision on an `approve` request does. The effects act through services built after
   * this one, so `app.ts` fills the seam in late.
   */
  effects: RequestEffectsSeam;
  /**
   * Task 3.16: a held tool call is decided by the tool layer, which checks the signature and makes the call. The
   * layer is built after this service, so the seam is filled in late.
   */
  toolCalls?: HeldCallSeam;
  /** Part 5: a person's answers and verdicts, and a deliverable a yes sent out, go to memory after the commit. */
  memory?: Pick<MemoryService, "retainTaskEvent" | "retainPublished" | "createPersonModel" | "refreshModelsOf" | "refreshModelsSoon" | "retainSkillChange" | "retainGoal"> | undefined;
  /** Task C2: a person's verdict or answer with a note becomes a rule after the commit. The service is built later. */
  personRules?: NoteSeam | undefined;
  /** Plan Task C3: the person's approval of a work product opens the reflections. `app.ts` fills it in late. */
  reflections?: Pick<ReflectionSeam, "open"> | undefined;
}

/** Where a decision on a held tool call goes. The tool layer marks the request when it has made or refused the call. */
export interface HeldCallSeam {
  decide(companyId: string, toolActionRequestId: string, next: "approved" | "rejected", by: Actor, body: { rememberForThisTool: boolean; allowTool: boolean; allowConnection: boolean; note?: string }): Promise<void>;
}

/** What the server writes to open an `approve` request. */
export type ApproveRequestInput = ApprovePayload;

/** What the setup service does when the person answers one of its requests. */
export interface SetupAnswerSeam {
  /** Before the request is locked: the sign-in a declined connect task carries. */
  lockDeclineWithin(tx: Executor, companyId: string, interactionId: string): Promise<AccessRequestRow | null>;
  /** After the request is locked and before it is written. It throws to refuse an answer that does not fit. */
  answeredWithin(tx: Executor, row: repo.InteractionRow, status: "answered" | "accepted" | "rejected", result: Record<string, unknown>, by: Actor, request: AccessRequestRow | null): Promise<{ startedTaskId: string | null; afterCommit?: () => void } | void>;
}

/** The two codes an open interaction can put on a task: a question asks for a choice, a confirmation for a yes or no. */
const CODE_FOR_KIND = {
  questions: "question_pending",
  item_verdicts: "question_pending",
  suggested_tasks: "question_pending",
  confirmation: "confirmation_pending",
  checkbox_confirmation: "confirmation_pending",
  approve: "approval_pending",
} as const;

/** The answer to `allowTool` on a request that holds no tool call. */
const ONLY_A_HELD_CALL_ALLOWS = "Only a held tool call can allow its tool.";

/** Every code an open request can put on a task. Answering one releases these. */
const REQUEST_CODES = ["question_pending", "confirmation_pending", "approval_pending"] as const;

/** The act in words, from the subject the request carries. The resolution of a sent-out task starts with it. */
const actionOf = (payload: ApprovePayload): string | null => (payload.subject?.kind === "task_action" ? payload.subject.action : null);

/** The delivery retry: an answer whose wake was refused is tried again every minute, at most five times. */
export const DELIVERY_MAX_ATTEMPTS = 5;
export const DELIVERY_RETRY_AFTER_MS = 60_000;

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** The label of an option id in a list of `{ id, label }`, or the id when the list no longer holds it. */
const labelOf = (options: unknown, id: string): string => {
  const hit = arr(options).find((o) => typeof o === "object" && o !== null && str((o as { id?: unknown }).id) === id) as { label?: unknown } | undefined;
  return hit ? str(hit.label) || id : id;
};

/**
 * Part 5: a person's answer in words, for memory. The question and what the person chose or wrote.
 *
 * It reads the payload and the result defensively, because both are JSON on the row.
 */
export function answerInWords(row: Pick<repo.InteractionRow, "kind" | "title" | "payload">, status: string, result: Record<string, unknown>): string {
  const payload = row.payload as Record<string, unknown>;
  const out = [`A person answered "${row.title}".`];
  switch (row.kind) {
    case "questions":
      for (const raw of arr(payload.questions)) {
        const q = raw as { id?: unknown; prompt?: unknown; options?: unknown };
        const given = arr(result.answers).find((x) => str((x as { questionId?: unknown }).questionId) === str(q.id)) as { optionIds?: unknown; otherText?: unknown } | undefined;
        const chosen = arr(given?.optionIds).map((id) => labelOf(q.options, str(id)));
        const other = str(given?.otherText).trim();
        out.push(`Question: ${str(q.prompt)}`, `Answer: ${[chosen.join(", "), other].filter(Boolean).join(". ") || "no answer"}`);
      }
      break;
    case "confirmation":
    case "checkbox_confirmation": {
      out.push(`Question: ${str(payload.prompt)}`, status === "rejected" ? "Answer: declined" : "Answer: confirmed");
      if (row.kind === "checkbox_confirmation") out.push(`Ticked: ${arr(result.selectedOptionIds).map((id) => labelOf(payload.options, str(id))).join(", ") || "nothing"}`);
      break;
    }
    case "item_verdicts":
      out.push(`Question: ${str(payload.prompt)}`);
      for (const raw of arr(result.verdicts)) {
        const v = raw as { id?: unknown; verdict?: unknown; reason?: unknown };
        const why = str(v.reason).trim();
        out.push(`- ${labelOf(payload.items, str(v.id))}: ${str(v.verdict)}${why ? `. ${why}` : ""}`);
      }
      break;
    case "suggested_tasks": {
      const keys = result.selectedClientKeys === undefined ? null : arr(result.selectedClientKeys).map(str);
      const taken = arr(payload.tasks)
        .filter((t) => keys === null || keys.includes(str((t as { clientKey?: unknown }).clientKey)))
        .map((t) => str((t as { title?: unknown }).title));
      out.push(status === "rejected" || taken.length === 0 ? "They created none of the suggested tasks." : `They created: ${taken.join(", ")}`);
      break;
    }
    default:
      out.push(`Answer: ${status}`);
  }
  const note = str(result.note).trim() || str(result.reason).trim();
  if (note) out.push("", note);
  return out.join("\n");
}

/** Part C3: what a decision reads while a person's yes to a merge or a close is being carried out. */
const ACTING_NOW = "A person's yes to this request is being carried out on GitHub now. Read the request again in a minute.";
const HEAD_CHANGED = "The pull request has a newer commit than the one you saw. Open the request again, then approve.";
/** Thrown inside the decision when a newer version of the deliverable exists than the one the person saw. */
class DeliverableChanged extends Error {
  constructor(readonly revisionId: string) {
    super("deliverable changed");
  }
}
const DELIVERABLE_CHANGED = "This work changed after you opened this request. The page now shows the newest version. Look at it, then approve again.";
const { actingNow, withoutActing } = repo;

/** The word for a decision on an `approve` request, in a memory. */
const VERDICT_WORDS = { approved: "approved", rejected: "refused", revision_requested: "sent back for a change" } as const;

/**
 * Plan Part B, Task B1: the words of a verdict in a memory. The speaker line before it names the person.
 * A verdict on a document names the version and the part the note is about. Any other verdict names the card only.
 */
function verdictInWords(verb: string, title: string, note: string, subject: VerdictSubject | null): string {
  if (!subject) return [`A person ${verb} "${title}".`, ...(note ? ["", note] : [])].join("\n");
  const head = `${verb.charAt(0).toUpperCase()}${verb.slice(1)} "${title}" on ${subject.workProductTitle}, version ${subject.revisionNumber}.`;
  return [head, ...(note ? [`The note: ${note}`, `The part the note is about: ${subject.excerpt}`] : [])].join("\n");
}

export function createInteractionService(deps: InteractionServiceDeps) {
  const { db } = deps;

  const provider = async (tx: Executor, companyId: string, taskId: string) => {
    // Part 1: an optional request holds nothing, so it does not block its task. The task is not in "Needs you".
    // Task C1: the question about a note of the person does not block its task either. The oldest request that
    // blocks gives the cause, so a request that does not block never hides one that does.
    const row = await repo.findBlockingPendingForTask(tx, companyId, taskId);
    if (!row) return null;
    const agent = row.requestedByAgentId ? await findAgent(tx, companyId, row.requestedByAgentId) : null;
    return { code: CODE_FOR_KIND[row.kind as keyof typeof CODE_FOR_KIND], params: { title: row.title, agent: agent?.name ?? "The agent" }, since: row.createdAt };
  };
  deps.governance.register(provider);

  async function load(tx: Executor, companyId: string, id: string) {
    const row = await repo.lockInteraction(tx, companyId, id);
    if (!row) throw new NotFoundError("Interaction not found", { interactionId: id });
    if (row.status !== "pending") throw new ConflictError(`This was already ${row.status}`, { status: row.status });
    return row;
  }

  /** An `approve` request takes approve, refuse and ask for a change. An answer to questions does not fit it. */
  function refuseApprove(row: repo.InteractionRow): void {
    if (row.kind === "approve") throw new ConflictError("This request asks for an approval. Approve it, refuse it, or ask for a change.", { code: "approve_request" });
  }

  /**
   * The answer is delivered by waking the asking agent; `delivery` remembers whether that worked.
   *
   * A closed task wakes nobody. Admission drops every wake on it, so the delivery is `not_applicable`. The retry
   * sweep then stops. Before this, each retry made a new wake on the closed task, and admission dropped each one.
   */
  async function deliver(tx: Executor, row: repo.InteractionRow, by: Actor): Promise<"pending" | "failed" | "not_applicable"> {
    if (!row.requestedByAgentId) return "failed";
    const task = await findTask(tx, row.companyId, row.taskId);
    if (!task || task.status === "done" || task.status === "cancelled") return "not_applicable";
    /*
     * The agent that has the task does the work the answer is for. On 2026-11-19 the Producer, as lead, asked the
     * person a question on the Publisher's task. The answer woke the Producer, admission refused the wake because
     * the task is the Publisher's, and nobody was woken. An answer on another agent's task wakes that agent.
     */
    const agentId = task.assigneeKind === "agent" && task.assigneeId ? task.assigneeId : row.requestedByAgentId;
    const outcome = await deps.wakes.enqueue(tx, {
      companyId: row.companyId,
      agentId,
      taskId: row.taskId,
      reason: "question_answered",
      detail: `interaction:${row.id}`,
      requestedBy: by,
      payload: { interactionId: row.id },
    });
    return outcome.kind === "enqueued" || outcome.kind === "coalesced" || outcome.kind === "deferred" || outcome.kind === "duplicate" ? "pending" : "failed";
  }

  /** Suggested tasks the operator ticked become real tasks, parented to the asking task, in the same transaction. */
  const createSuggested = (selected: readonly string[] | undefined) => async (tx: Executor, row: repo.InteractionRow, by: Actor) => {
    if (row.kind !== "suggested_tasks") return;
    const payload = row.payload as unknown as SuggestedTasksPayload;
    const keys = selected ?? payload.tasks.map((t) => t.clientKey);
    // The asking agent is the author where it still exists (`requested_by_agent_id` is ON DELETE SET NULL); otherwise
    // the operator who accepted is. Never `id: ""` — the task create validates the actor and would answer its own 404.
    const author: Actor = row.requestedByAgentId ? { kind: "agent", id: row.requestedByAgentId } : by;
    for (const suggestion of payload.tasks) {
      if (!keys.includes(suggestion.clientKey)) continue;
      await deps.tasks.createWithin(
        tx,
        row.companyId,
        {
          title: suggestion.title,
          description: suggestion.description,
          status: "todo",
          priority: suggestion.priority,
          assignee: suggestion.assignee,
          projectId: suggestion.projectId,
          parentTaskId: row.taskId,
          dueDate: null,
        },
        author,
      );
    }
  };

  /** Every verb lands here: record the result, release the sentence, deliver, write the activity. */
  async function resolve(
    companyId: string,
    id: string,
    status: "answered" | "accepted" | "rejected",
    result: Record<string, unknown>,
    by: Actor,
    onAccept?: (tx: Executor, row: repo.InteractionRow, by: Actor) => Promise<void>,
  ): Promise<TaskInteraction> {
    let answered: repo.InteractionRow | null = null;
    let afterCommit: (() => void) | undefined;
    const done = await db.transaction(async (tx) => {
      const request = status === "rejected" && deps.setup ? await deps.setup.lockDeclineWithin(tx, companyId, id) : null;
      const row = await load(tx, companyId, id);
      refuseApprove(row);
      const setupOutcome = deps.setup ? await deps.setup.answeredWithin(tx, row, status, result, by, request) : undefined;
      const startedTaskId = setupOutcome ? setupOutcome.startedTaskId : null;
      afterCommit = setupOutcome ? setupOutcome.afterCommit : undefined;
      if (onAccept) await onAccept(tx, row, by);
      // A request the install made has no agent to wake. Nothing is owed a delivery.
      const delivery = row.requestedByAgentId ? await deliver(tx, row, by) : "not_applicable";
      const updated = (await repo.updateInteraction(tx, id, {
        status,
        result,
        resolvedByKind: by.kind,
        resolvedById: by.id,
        resolvedAt: new Date(),
        delivery,
        deliveryAttempts: delivery === "not_applicable" ? 0 : 1,
        ...(delivery === "pending" ? { deliveredAt: new Date() } : {}),
      }))!;
      // The task the answer started goes on the answer's row, so the question's page can name it.
      await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "question_answered", data: { interactionId: id, status, kind: row.kind, ...(startedTaskId ? { startedTaskId } : {}) } });
      if (row.requestedByAgentId && (row.payload as { setup?: unknown }).setup !== true) await releaseAgentTask(tx, row, by);
      else await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "operator" });
      answered = row;
      return repo.toTaskInteraction(updated);
    });
    afterCommit?.();
    // Part 5: a person's answer, once, as `answer:<request id>`. In the asking agent's scope when an agent asked.
    const asked = answered as repo.InteractionRow | null;
    if (asked && by.kind === "user" && deps.memory) {
      const memory = deps.memory;
      void speakerOf(db, companyId, by)
        .then((speaker) =>
          memory.retainTaskEvent({
            companyId,
            taskId: asked.taskId,
            ...(asked.requestedByAgentId ? { agentId: asked.requestedByAgentId } : {}),
            personId: by.id,
            documentId: `answer:${asked.id}`,
            kind: "answer",
            content: answerInWords(asked, status, result),
            context: (asked.payload as { setup?: unknown }).setup === true ? "a person answered a setup question" : "a person answered an agent's question",
            speaker,
          }),
        )
        // Task L3: the team's models read the answer now. The gate keeps a burst of answers to one refresh.
        .then(() => memory.refreshModelsSoon(companyId, asked.taskId, by.id))
        .catch((err: unknown) => deps.log.warn("the answer was not retained", { companyId, interactionId: asked.id, error: err instanceof Error ? err.message : String(err) }));
    }
    // Task C2: an answer with the person's own words can become a rule. The distiller reads the answer and skips one with no words.
    if (asked && by.kind === "user" && deps.personRules) void deps.personRules.fromNote({ companyId, sourceId: `answer:${asked.id}` });
    return done;
  }

  /**
   * The person answered an agent's request. The task goes back to `todo` when nothing else holds it.
   *
   * The agent blocked the task to ask. The answer is the reason it waited, so the answer also clears the agent's
   * own `agent_blocked` sentence. A task that waits on another request or on an open blocker task stays blocked.
   * The wake from `deliver` names the task, so the next run is on the task and reads the answer.
   */
  async function releaseAgentTask(tx: Executor, row: repo.InteractionRow, by: Actor): Promise<void> {
    const { companyId, taskId } = row;
    const left = await deps.governance.release(tx, { companyId, taskId, codes: [...REQUEST_CODES, "agent_blocked"], resolvedBy: "operator" });
    if (left) return;
    // Task C1: `findPendingForTask` reads only requests that hold the task. The question about a note does not.
    if (await repo.findPendingForTask(tx, companyId, taskId)) return;
    if ((await listOpenBlockersForTask(tx, companyId, taskId)).length > 0) return;
    await deps.tasks.unblockStatus(tx, companyId, taskId, by);
  }

  /**
   * A request that finishes or sends out a work product names the version of the deliverable it shows: the newest one.
   * A yes then approves that version and no other (MYORGA-818).
   */
  async function withShownRevision(tx: Executor, companyId: string, payload: ApproveRequestInput): Promise<ApproveRequestInput> {
    const effect = payload.effect;
    if (effect?.kind !== "complete_task" && effect?.kind !== "send_out") return payload;
    const current = await currentDeliverableRevisionOfTask(tx, companyId, effect.taskId);
    return current ? { ...payload, revisionId: current.revisionId } : payload;
  }

  /**
   * Part 3, Task 3.14: open an `approve` request on a task, on the caller's transaction.
   *
   * The server makes every one: a rule hold, an agent's own request, a held tool call, a held hire. The payload
   * carries what a yes does. The request is pending from now, and the overdue sweep counts from `pendingSince`.
   */
  async function requestApprovalWithin(tx: Executor, companyId: string, taskId: string, input: ApproveRequestInput, requestedBy: Actor | null, runId: string | null = null): Promise<TaskInteraction> {
    if (!(await findTask(tx, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
    input = await withShownRevision(tx, companyId, input);
    const row = await repo.insertInteraction(tx, {
      id: newId(),
      companyId,
      taskId,
      kind: "approve",
      status: "pending",
      title: input.title,
      payload: input as unknown as Record<string, unknown>,
      requestedByAgentId: requestedBy?.kind === "agent" ? requestedBy.id : null,
      sourceRunId: runId,
      idempotencyKey: null,
      delivery: "not_applicable",
      pendingSince: new Date(),
    });
    await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: requestedBy?.kind ?? null, actorId: requestedBy?.id ?? null, kind: "approval_requested", data: { interactionId: row.id, title: input.title } });
    await deps.governance.recompute(tx, companyId, taskId);
    return repo.toTaskInteraction(row);
  }

  /**
   * A request sent back for a change goes back to the person, on the caller's transaction.
   *
   * The next try is the change made. The request is pending again, and the wait counts again from now. A
   * request that is not sent back is left as it is.
   */
  async function reopenWithin(tx: Executor, companyId: string, id: string, changes: { title?: string; payload?: ApprovePayload } = {}): Promise<TaskInteraction> {
    const row = await repo.lockInteraction(tx, companyId, id);
    if (!row) throw new NotFoundError("Interaction not found", { interactionId: id });
    if (row.status !== "change_requested") return repo.toTaskInteraction(row);
    // The person sent back one version. Asking again needs a new file, or a version that says sameFile (MYORGA-801).
    await assertChangedFile(tx, companyId, row.taskId);
    const shown = await withShownRevision(tx, companyId, (changes.payload ?? row.payload) as unknown as ApprovePayload);
    changes = { ...changes, payload: shown as ApprovePayload };
    const updated = (await repo.updateInteraction(tx, id, {
      status: "pending",
      pendingSince: new Date(),
      result: null,
      resolvedByKind: null,
      resolvedById: null,
      resolvedAt: null,
      ...(changes.title !== undefined ? { title: changes.title } : {}),
      ...(changes.payload !== undefined ? { payload: changes.payload as unknown as Record<string, unknown> } : {}),
    }))!;
    await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: null, actorId: null, kind: "approval_requested", data: { interactionId: id, title: updated.title, again: true } });
    await deps.governance.recompute(tx, companyId, row.taskId);
    return repo.toTaskInteraction(updated);
  }

  /**
   * Task 3.16: a task that exists only for its request closes with the decision.
   *
   * A yes whose act was done marks it done. A refusal cancels it. A yes whose act failed leaves it open, so the
   * person sees the reason on the task.
   */
  async function closeOwnTaskWithin(tx: Executor, row: repo.InteractionRow, outcome: "done" | "failed" | "pending" | "refused", by: Actor, note: string | null = null): Promise<void> {
    if ((row.payload as unknown as ApprovePayload).closesTask !== true) return;
    if (outcome === "refused") await deps.tasks.cancelWithin(tx, row.companyId, row.taskId, by);
    // A system decision carries its reason in the note. No person approved it.
    else if (outcome !== "failed") await deps.tasks.doneWithin(tx, row.companyId, row.taskId, by.kind === "system" && note ? note : "A person approved it.", by);
  }

  /**
   * Task 3.16: a request with no task of its own (a held tool call, a held hire) gets one, on the caller's
   * transaction. The task names the act. The decision closes it.
   */
  /** Writes the words of a request that still waits, on the caller's transaction. Its wait does not start again. */
  async function refreshApprovalWithin(tx: Executor, companyId: string, id: string, payload: ApprovePayload): Promise<void> {
    const row = await repo.lockInteraction(tx, companyId, id);
    // A request whose yes is being carried out keeps what the person approved.
    if (row?.status === "pending" && !actingNow(row.payload)) await repo.updateInteraction(tx, id, { title: payload.title, payload: (await withShownRevision(tx, companyId, payload)) as unknown as Record<string, unknown> }, "pending");
  }

  async function requestOnNewTaskWithin(tx: Executor, companyId: string, task: { title: string; description: string; businessFunctionId: string | null }, input: ApproveRequestInput, requestedBy: Actor): Promise<TaskInteraction> {
    const args: TaskCreateArgs = { title: task.title, description: task.description, status: "todo", priority: 0, assignee: null, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: task.businessFunctionId };
    const made = await deps.tasks.createWithin(tx, companyId, args, requestedBy);
    return requestApprovalWithin(tx, companyId, made.id, { ...input, closesTask: true }, requestedBy);
  }

  /**
   * Task 3.16: the tool layer made or refused a held call. It marks the request, on its own transaction.
   *
   * `executed` and `failed` are a yes: the act was done or it failed upstream. `rejected` is a no. `expired` is
   * nobody answering in a day, so the request is withdrawn by nobody.
   */
  async function settleHeldCallWithin(tx: Executor, companyId: string, toolActionRequestId: string, outcome: "executed" | "failed" | "rejected" | "expired", by: Actor | null, effectError: string | null, note: string | null = null, allowsTool = false): Promise<void> {
    const found = await repo.findRequestOfToolAction(tx, companyId, toolActionRequestId);
    if (!found) return;
    const row = await repo.lockInteraction(tx, companyId, found.id);
    if (!row || row.status !== "pending") return;
    const status = outcome === "rejected" ? "rejected" : outcome === "expired" ? "withdrawn" : "accepted";
    const result =
      outcome === "executed"
        ? { effectState: "done", effectError: null }
        : outcome === "failed"
          ? { effectState: "failed", effectError: effectError ?? "The call failed." }
          : outcome === "rejected"
            ? { effectState: "failed", effectError: by?.kind === "system" && effectError ? effectError : "A person refused it, so the call was not made." }
            : { effectState: "failed", effectError: "Nobody answered in a day, so the call was not made." };
    // A rule change that released the call says so on the request and on the timeline.
    const released = note !== null ? { note, releasedByRule: true } : {};
    // Part E1: a person's yes counts clean, also when the call then failed upstream. A no counts a change.
    // Part E2: a clean yes keeps the allow rule that this call could write, or none, so the rule can offer it. A yes
    // that writes the allow rule keeps none: the person took that offer already.
    const held = row.payload as unknown as ApprovePayload;
    if (outcome !== "expired") await countDecisionWithin(tx, deps.log, companyId, held.ruleId, outcome === "rejected" ? "change" : "clean", by, outcome === "rejected" ? undefined : allowsTool ? null : (held.call?.allowTool ?? null));
    await repo.updateInteraction(tx, row.id, { status, result: { ...result, ...(note !== null ? { note } : {}) }, resolvedByKind: by?.kind ?? null, resolvedById: by?.id ?? null, resolvedAt: new Date(), delivery: "not_applicable" });
    await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by?.kind ?? null, actorId: by?.id ?? null, kind: "approval_decided", data: { interactionId: row.id, status, ...released } });
    await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: outcome === "expired" ? "superseded" : "operator" });
    const closer = by ?? SYSTEM_ACTOR;
    await closeOwnTaskWithin(tx, row, outcome === "executed" ? "done" : outcome === "failed" ? "failed" : "refused", closer, note);
  }

  /**
   * Task 3.16: a person decided a held hire on the agent's own page, not on the request. The request records the
   * same answer and its task closes. The hire itself is already done by the caller.
   */
  async function settleHireWithin(tx: Executor, companyId: string, agentId: string, outcome: "approved" | "rejected", by: Actor): Promise<void> {
    const found = await repo.findOpenHireRequest(tx, companyId, agentId);
    if (!found) return;
    const row = await repo.lockInteraction(tx, companyId, found.id);
    if (!row || row.status !== "pending") return;
    const status = outcome === "approved" ? "accepted" : "rejected";
    const result = outcome === "approved" ? { effectState: "done", effectError: null } : { effectState: "failed", effectError: "A person refused it, so the act did not happen." };
    // Part E1: a decision on the agent's page counts on the rule that held the hire, as a decision on the request does.
    await countDecisionWithin(tx, deps.log, companyId, (row.payload as unknown as ApprovePayload).ruleId, outcome === "approved" ? "clean" : "change", by);
    const delivery = row.requestedByAgentId ? await deliver(tx, row, by) : "not_applicable";
    await repo.updateInteraction(tx, row.id, { status, result, resolvedByKind: by.kind, resolvedById: by.id, resolvedAt: new Date(), delivery, deliveryAttempts: delivery === "not_applicable" ? 0 : 1, ...(delivery === "pending" ? { deliveredAt: new Date() } : {}) });
    await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "approval_decided", data: { interactionId: row.id, status } });
    await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "operator" });
    await closeOwnTaskWithin(tx, row, outcome === "approved" ? "done" : "refused", by);
  }

  /**
   * A person decides an `approve` request: approve, refuse, or ask for a change.
   *
   * The row is locked first. `onlyIfPending` decides only a row that is still pending under the lock, so the
   * overdue sweep never overrides a change a person asked a moment ago. The decision counts on the rule, and a yes
   * runs the act, on this one transaction.
   *
   * A held tool call goes to the tool layer whole, which checks the signature and makes the call.
   */
  async function decideApprove(companyId: string, id: string, next: ApprovalDecision, note: string, by: Actor, options: { onlyIfPending?: boolean; rememberForThisTool?: boolean; allowTool?: boolean; allowConnection?: boolean; shownCommit?: string | undefined; shownHead?: string | undefined; shownRevision?: string | undefined; releasedByRule?: boolean } = {}): Promise<TaskInteraction | null> {
    const found = await repo.findInteraction(db, companyId, id);
    if (!found) throw new NotFoundError("Interaction not found", { interactionId: id });
    if (found.kind !== "approve") throw new ConflictError("Only a request to approve takes this answer.", { code: "not_an_approve_request" });
    const held = (found.payload as unknown as ApprovePayload).effect;
    if ((options.allowTool === true || options.allowConnection === true) && held?.kind !== "run_tool_call") throw new ValidationError(ONLY_A_HELD_CALL_ALLOWS);
    // GitHub holds the truth about the page. A slow call holds no lock here, and the check against the request comes under the lock below.
    const previewOf = (found.payload as unknown as ApprovePayload).previewWorkProductId;
    let liveHead: { headSha: string; open: boolean } | null = null;
    if (next === "approved" && previewOf) {
      try {
        liveHead = deps.previewHead ? await deps.previewHead.liveHeadOf(companyId, previewOf) : null;
      } catch {
        throw new ConflictError("GitHub did not answer, so the server cannot say which page you approve. Try again in a minute.", { code: "preview_changed", interactionId: id });
      }
    }
    if (held && !TAKES_A_CHANGE[held.kind] && next === "revision_requested") {
      throw new ConflictError("This request can only be approved or refused. Write a comment on the task to ask for something else.", { code: "no_change_here" });
    }
    if (held?.kind === "run_tool_call") {
      if (!deps.toolCalls) throw new ConflictError("Tool calls cannot be approved on this server.", { code: "no_tool_layer" });
      if (found.status !== "pending") throw new ConflictError(`This was already ${found.status}`, { status: found.status });
      await deps.toolCalls.decide(companyId, held.toolActionRequestId, next === "approved" ? "approved" : "rejected", by, { rememberForThisTool: options.rememberForThisTool === true, allowTool: options.allowTool === true, allowConnection: options.allowConnection === true, ...(options.releasedByRule ? { note } : {}) });
      const after = await repo.findInteraction(db, companyId, id);
      if (!after) throw new NotFoundError("Interaction not found", { interactionId: id });
      return repo.toTaskInteraction(after);
    }
    // A held merge or close acts on GitHub first, with no lock held. The decision below records where it got to.
    let acted: Awaited<ReturnType<NonNullable<InteractionServiceDeps["pullActs"]>["actHeld"]>> | null = null;
    // True when this call claimed the request for its act. Every other decision waits until the act is recorded.
    let claimed = false;
    if (next === "approved" && (held?.kind === "merge_pull_request" || held?.kind === "close_pull_request")) {
      const pullActs = deps.pullActs;
      if (!pullActs) throw new ConflictError("A merge or a close cannot be approved on this server.", { code: "no_pull_requests" });
      // The claim: under the lock, a pending request takes the acting mark. A second yes, a refusal or a withdraw then gets 409.
      const act = await db.transaction(async (tx) => {
        const row = await repo.lockInteraction(tx, companyId, id);
        if (!row) throw new NotFoundError("Interaction not found", { interactionId: id });
        if (row.status !== "pending") throw new ConflictError(`This was already ${row.status}`, { status: row.status });
        if (actingNow(row.payload)) throw new ConflictError(ACTING_NOW, { code: "acting", interactionId: id });
        const effect = (row.payload as unknown as ApprovePayload).effect;
        if (effect?.kind !== "merge_pull_request" && effect?.kind !== "close_pull_request") throw new ConflictError("This request changed. Open it again.", { code: "request_changed", interactionId: id });
        // The person approves the commit the card showed. The agent can write a newer one on the request while the card is open.
        if (effect.headSha !== undefined && options.shownHead !== effect.headSha) throw new ConflictError(HEAD_CHANGED, { code: "head_changed", interactionId: id });
        await repo.updateInteraction(tx, id, { payload: { ...row.payload, actingSince: new Date().toISOString() } }, "pending");
        return effect;
      });
      claimed = true;
      try {
        acted = await pullActs.actHeld(companyId, act, by);
      } catch (err) {
        // The act stopped with no outcome, so the request takes decisions again.
        await repo.clearActingMark(db, id).catch(() => undefined);
        throw err;
      }
    }
    // Part C5b: a read that the act needs, such as GitHub or a harness probe, runs here with no lock held. An agent can
    // write the request again before the lock below. Then the read is dropped, and the act reads what it needs itself.
    const prepared = next === "approved" && held && deps.effects.prepareBeforeDecision ? await deps.effects.prepareBeforeDecision(companyId, held) : null;
    let after: { row: repo.InteractionRow; round: number; sentOut: boolean; skillWritten: boolean } | null = null;
    // Part C5b: work the act left for after the commit. A new team gets its bank, and an install sets its memory.
    let afterAct: (() => Promise<void>) | null = null;
    let approvedVersion: { workProductId: string; revisionId: string } | null = null;
    const decide = () => db.transaction(async (tx) => {
      const row = await repo.lockInteraction(tx, companyId, id);
      if (!row) throw new NotFoundError("Interaction not found", { interactionId: id });
      if (options.onlyIfPending && row.status !== "pending") return null;
      if (row.status !== "pending" && row.status !== "change_requested") throw new ConflictError(`This was already ${row.status}`, { status: row.status });
      if (!claimed && actingNow(row.payload)) throw new ConflictError(ACTING_NOW, { code: "acting", interactionId: id });
      const payload = row.payload as unknown as ApprovePayload;
      /*
       * MYORGA-818: a person approves the version of the deliverable they saw. A newer version can arrive while the
       * card is open. The document row stays locked to the commit, so no version lands between this check and the yes.
       * A version other than the one shown is refused, and the request then names the newest version.
       */
      if (next === "approved" && payload.revisionId && (payload.effect?.kind === "complete_task" || payload.effect?.kind === "send_out")) {
        const current = await currentDeliverableRevisionOfTask(tx, companyId, payload.effect.taskId, { lock: true });
        const seen = options.releasedByRule ? payload.revisionId : (options.shownRevision ?? payload.revisionId);
        if (current && current.revisionId !== seen) throw new DeliverableChanged(current.revisionId);
        if (current) approvedVersion = { workProductId: current.workProductId, revisionId: current.revisionId };
      }
      // A person approves the page the request names. The page can change while the request waits, and a throw here changes nothing.
      if (next === "approved" && payload.effect?.kind === "send_out") {
        const refusal = await deps.tasks.approvalRefusalWithin(tx, companyId, payload.effect.taskId, payload.previewCommit ?? null);
        if (refusal) throw new ConflictError(refusal, { code: "preview_changed", interactionId: id });
        if (payload.previewWorkProductId) {
          // The person saw one page. A later done can write another page on this request while the card is open.
          if (options.shownCommit !== payload.previewCommit) throw new ConflictError("The page changed after you opened this request. Open the finished page again, then approve.", { code: "preview_changed", interactionId: id });
          if (liveHead && (!liveHead.open || liveHead.headSha !== payload.previewCommit)) throw new ConflictError("The branch on GitHub holds another commit now, or the pull request is closed. The engineer asks you again when the new preview is ready.", { code: "preview_changed", interactionId: id });
        }
      }
      // A request made before this rule, or by a path this rule did not see, must not close work that needs its own approval.
      if (next === "approved" && payload.effect?.kind === "complete_task") {
        const refusal = await deps.tasks.reviewRefusalWithin(tx, companyId, payload.effect.taskId);
        if (refusal) throw new ConflictError("This work needs the approval on its preview, or a merge. A review cannot close it.", { code: "review_not_here", interactionId: id });
      }
      const settled = await deps.effects.settleRequestWithin(tx, companyId, { id, effect: payload.effect ?? null, ruleId: payload.ruleId ?? null, action: actionOf(payload), note: note || null, ...(acted ? { acted: { effectState: acted.effectState, effectError: acted.effectError } } : {}), prepared: JSON.stringify(payload.effect) === JSON.stringify(held) ? prepared : null }, next, by);
      if (next === "approved" && settled.effectState === "done" && payload.effect?.kind === "send_out" && payload.previewCommit) await deps.tasks.recordPreviewApprovalWithin(tx, companyId, payload.effect.taskId, payload.previewCommit);
      // The version the person saw is the version the publish step uploads (MYORGA-818).
      if (approvedVersion && settled.effectState === "done") await tx.update(workProducts).set({ approvedRevisionId: approvedVersion.revisionId }).where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, approvedVersion.workProductId)));
      afterAct = settled.after ?? null;
      const status = next === "approved" ? "accepted" : next === "rejected" ? "rejected" : "change_requested";
      const result = { ...(note ? { note } : {}), effectState: settled.effectState, effectError: settled.effectError };
      // A change asked waits on the agent. The wake below carries the note, so nothing is owed a delivery.
      const delivery = next !== "revision_requested" && row.requestedByAgentId ? await deliver(tx, row, by) : "not_applicable";
      const updated = (await repo.updateInteraction(tx, id, {
        ...(claimed ? { payload: withoutActing(row.payload) } : {}),
        status,
        result,
        resolvedByKind: by.kind,
        resolvedById: by.id,
        resolvedAt: new Date(),
        changesRequested: row.changesRequested + (next === "revision_requested" ? 1 : 0),
        delivery,
        deliveryAttempts: delivery === "not_applicable" ? 0 : 1,
        ...(delivery === "pending" ? { deliveredAt: new Date() } : {}),
      }))!;
      await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "approval_decided", data: { interactionId: id, status, ...(note ? { note } : {}), ...(options.releasedByRule ? { releasedByRule: true } : {}) } });
      // Part 5: a round counts every decision on the task's approve requests. A request sent back and asked again is decided twice.
      after = {
        row,
        round: await countActivityOfKind(tx, companyId, row.taskId, "approval_decided"),
        sentOut: next === "approved" && payload.effect?.kind === "send_out" && settled.effectState === "done",
        skillWritten: next === "approved" && payload.effect?.kind === "write_skill" && settled.effectState === "done",
      };
      await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "operator" });
      if (next !== "revision_requested") await closeOwnTaskWithin(tx, row, next === "approved" ? settled.effectState : "refused", by, note || null);
      // Task L2: a person refused to send the work out. The agent that wrote the current version looks back, with the note.
      if (next === "rejected" && by.kind === "user" && payload.effect?.kind === "send_out") {
        const heldTask = await findTask(tx, companyId, payload.effect.taskId);
        const refused = heldTask?.workProductId ? await findWorkProduct(tx, companyId, heldTask.workProductId) : null;
        if (refused) await deps.tasks.lookBackOnEndWithin(tx, companyId, refused, { ended: "refused", note, key: id }, by);
      }
      /*
       * A request sent back wakes the agent that reworks the card, with the person's note.
       *
       * A request the agent made itself goes back to that agent, which asks again with the tool it used.
       * A rule hold on a deliverable goes to the agent that holds the task, else the agent that filed it. The
       * asker of a rule hold can be a reviewer that marked the card done. A reviewer does not rework the card,
       * and admission drops its wake on a task it does not hold.
       * The task is assigned to the reworker and leaves review for `todo`, so admission admits the wake.
       */
      const task = next === "revision_requested" ? await findTask(tx, companyId, row.taskId) : null;
      const open = task !== null && task.status !== "done" && task.status !== "cancelled";
      const again =
        payload.effect?.kind === "send_out"
          ? null
          : payload.effect?.kind === "complete_task"
            ? "request_review"
            : payload.effect?.kind === "accept_plan"
              ? "request_plan_approval"
              : payload.effect?.kind === "write_skill"
                ? "write_skill"
                : "request_approval";
      const asked = task && open && again === null ? (deps.tasks.reworkerOf(task) ?? row.requestedByAgentId) : row.requestedByAgentId;
      /*
       * Spec 2026-11-03, rule 5: a held task sent back moves its work product back to the reworker's earlier stage,
       * so review runs again (run six). That stage opens a task with the note, and the held task is cancelled. With
       * no work product, or no stage to go back to, the held task itself is reworked.
       */
      const moved = asked && open && payload.effect?.kind === "send_out" ? await deps.tasks.sendBackWithin(tx, companyId, row.taskId, asked, by, note) : null;
      const reworker = moved?.agentId ?? asked;
      if (next === "revision_requested" && reworker) {
        if (open && !moved) await deps.tasks.reworkWithin(tx, companyId, row.taskId, reworker, by);
        const reworkTaskId = moved?.taskId ?? (open ? row.taskId : null);
        await deps.wakes.enqueue(tx, {
          companyId,
          agentId: reworker,
          taskId: reworkTaskId,
          reason: "commented",
          detail: `revision:${id}:${newId()}`,
          requestedBy: by,
          payload: { interactionId: id, sentBack: { interactionId: id, taskId: reworkTaskId ?? row.taskId, identifier: moved?.identifier ?? task?.identifier ?? null, note, ...(again ? { again } : {}) } },
        });
      }
      return repo.toTaskInteraction(updated);
    });
    const decided = await decide().catch(async (err: unknown) => {
      if (err instanceof DeliverableChanged) {
        // The request now names the newest version. The person looks at it, then approves again.
        await db.transaction(async (tx) => {
          const row = await repo.lockInteraction(tx, companyId, id);
          if (row?.status === "pending" && !actingNow(row.payload)) await repo.updateInteraction(tx, id, { payload: { ...row.payload, revisionId: err.revisionId } }, "pending");
        });
        throw new ConflictError(DELIVERABLE_CHANGED, { code: "deliverable_changed", interactionId: id, revisionId: err.revisionId });
      }
      // GitHub already did the act, so the work product moves even when the decision failed to write.
      const done = acted;
      acted = null;
      // The mark goes first. The move then closes the task, and the task close withdraws the request it holds.
      if (claimed) await repo.clearActingMark(db, id).catch(() => undefined);
      if (done) await done.after().catch(() => undefined);
      throw err;
    });
    if (decided) deps.log.info("an approve request was decided", { companyId, interactionId: id, next });
    const leftOver = afterAct as (() => Promise<void>) | null;
    if (decided && leftOver) await leftOver().catch((err: unknown) => deps.log.warn("the work after an approved act failed", { companyId, interactionId: id, error: err instanceof Error ? err.message : String(err) }));
    // The work product moves after the decision is written, because the move closes the task that holds the request.
    if (acted) await acted.after().catch((err: unknown) => deps.log.warn("a held merge or close did not move its work product", { companyId, interactionId: id, kind: err instanceof Error ? err.constructor.name : "unknown" }));
    const outcome = after as { row: repo.InteractionRow; round: number; sentOut: boolean; skillWritten: boolean } | null;
    if (decided && outcome && deps.memory) {
      const { row, round } = outcome;
      // A person's verdict, with the note. The sweep that sends out an overdue deliverable is not a person.
      if (by.kind === "user") {
        const memory = deps.memory;
        // A failed lookup of the subject keeps the verdict. The verdict then names the card only.
        const subjectRead = verdictSubject(db, companyId, row, by.id).catch((err: unknown) => {
          deps.log.warn("the verdict subject was not read", { companyId, interactionId: id, error: err instanceof Error ? err.message : String(err) });
          return null;
        });
        void Promise.all([speakerOf(db, companyId, by), subjectRead])
          .then(([speaker, subject]) =>
            memory.retainTaskEvent({
              companyId,
              taskId: row.taskId,
              ...(row.requestedByAgentId ? { agentId: row.requestedByAgentId } : {}),
              personId: by.id,
              documentId: `verdict:${row.taskId}:r${round}`,
              kind: "verdict",
              content: verdictInWords(VERDICT_WORDS[next], row.title, note.trim(), subject),
              context: `a person's verdict, round ${round}`,
              speaker,
            }),
          )
          .then(() => memory.refreshModelsOf(companyId, row.taskId, by.id)) // Run six: the models read the verdict now.
          .catch((err: unknown) => deps.log.warn("the verdict was not retained", { companyId, interactionId: id, error: err instanceof Error ? err.message : String(err) }));
        // Part 5, Task 5.5: the person's first verdict creates the model of what this person sends back.
        void deps.memory.createPersonModel(companyId, by.id, row.taskId);
      }
      const effect = (row.payload as unknown as ApprovePayload).effect;
      if (outcome.sentOut && effect?.kind === "send_out") void deps.memory.retainPublished(companyId, { taskId: effect.taskId });
      // Part C3: the skill change a person approved goes to memory as the agent's change, with the agent's reason.
      if (outcome.skillWritten && effect?.kind === "write_skill") void deps.memory.retainSkillChange(companyId, { teamId: effect.teamId, slug: effect.slug });
    }
    // Spec §6.3: the person approved a work product, so each agent that worked on it reflects. A request that holds
    // another act, such as a merge or a skill change, is no approval of the work. A failure is logged.
    const approvedEffect = (found.payload as unknown as ApprovePayload).effect;
    if (decided && next === "approved" && by.kind === "user" && deps.reflections && (!approvedEffect || approvedEffect.kind === "send_out")) {
      const workProductId = (await findTask(db, companyId, found.taskId))?.workProductId ?? null;
      if (workProductId) await deps.reflections.open(companyId, workProductId, "approved").catch((err: unknown) => deps.log.warn("the reflections did not open", { companyId, workProductId, error: err instanceof Error ? err.message : String(err) }));
    }
    // Task C2: a person's verdict with a note can become a rule.
    if (decided && outcome && by.kind === "user" && note.trim() && deps.personRules) void deps.personRules.fromNote({ companyId, sourceId: `verdict:${outcome.row.taskId}:r${outcome.round}` });
    return decided;
  }

  return {
    requestApprovalWithin,
    reopenWithin,
    refreshApprovalWithin,
    requestOnNewTaskWithin,
    settleHeldCallWithin,
    settleHireWithin,

    /**
     * Task 3.15: an agent asks the person to approve, with `request_approval` or `request_review`.
     *
     * One open request per task and kind of act. A request the person sent back goes back to them with the new
     * words: the second ask is the change made. A run that started before the person sent it back has not read the
     * note, so its ask leaves the request with the agent (2026-11-21, MYORGA-646). A second ask on a request still
     * pending writes the new words into it, so the person reads the current version and a retry asks once.
     */
    async requestFromAgent(companyId: string, agentId: string, taskId: string, runId: string | null, input: ApproveRequestInput): Promise<TaskInteraction> {
      // A request that finishes or sends out the work shows its file. The file must be the one it names (MYORGA-801).
      const kind = input.effect?.kind;
      if (kind === "complete_task") await assertVersionMediaWithin(db, companyId, taskId);
      if (kind === "send_out") await assertSignOffMediaWithin(db, companyId, taskId);
      return db.transaction(async (tx) => {
        const open = await repo.findOpenOwnApprove(tx, companyId, taskId, agentId, input.effect?.kind ?? null);
        if (open?.status === "change_requested") {
          const run = runId && open.resolvedAt ? await findRun(tx, companyId, runId) : null;
          if (run?.startedAt && open.resolvedAt && run.startedAt < open.resolvedAt) return repo.toTaskInteraction(open);
          return reopenWithin(tx, companyId, open.id, { title: input.title, payload: input });
        }
        if (open) {
          await refreshApprovalWithin(tx, companyId, open.id, input);
          return repo.toTaskInteraction((await repo.findInteraction(tx, companyId, open.id))!);
        }
        return requestApprovalWithin(tx, companyId, taskId, input, { kind: "agent", id: agentId }, runId);
      });
    },
    /** Approve only when the row is still pending under its lock. Null when it is not, and nothing changes. */
    approveIfStillPending: (companyId: string, id: string, note: string, by: Actor) => decideApprove(companyId, id, "approved", note, by, { onlyIfPending: true }),

    /**
     * A rule change left nothing that holds this request, so the system approves it. It takes the path of a person's
     * yes, so each act runs once, and a merge or a tool call runs outside the lock. The system approves the commit and
     * the head the request names. The note says that a rule change released it. No decision counts on a rule.
     * `rejected` refuses a held tool call that a tool setting now blocks, with the note as the reason.
     */
    async releaseByRule(companyId: string, id: string, note: string, next: "approved" | "rejected" = "approved"): Promise<TaskInteraction | null> {
      const found = await repo.findInteraction(db, companyId, id);
      if (!found || found.kind !== "approve" || found.status !== "pending") return null;
      const payload = found.payload as unknown as ApprovePayload;
      const effect = payload.effect;
      const shownHead = effect?.kind === "merge_pull_request" || effect?.kind === "close_pull_request" ? effect.headSha : undefined;
      return decideApprove(companyId, id, next, note, SYSTEM_ACTOR, { onlyIfPending: true, releasedByRule: true, shownCommit: payload.previewCommit, shownHead });
    },
    /** The person sends an `approve` request back with a note. The agent that asked is woken with the note. */
    requestChange: async (companyId: string, id: string, input: InteractionRequestChange, by: Actor) => (await decideApprove(companyId, id, "revision_requested", input.note, by))!,
    provider,

    /** The agent door: a key, and the run only when the header named one. */
    async ask(companyId: string, agentId: string, taskId: string, runId: string | null, input: InteractionCreate): Promise<TaskInteraction> {
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      return db.transaction(async (tx) => {
        // The agent asks properly now, so the question its own block made on this task goes.
        const fromBlock = (input.payload as { fromBlock?: unknown }).fromBlock === true;
        if (!fromBlock) await repo.withdrawBlockQuestion(tx, companyId, taskId, agentId);
        const row = await repo.insertInteraction(tx, {
          id: newId(),
          companyId,
          taskId,
          kind: input.kind,
          status: "pending",
          title: input.title,
          payload: input.payload as unknown as Record<string, unknown>,
          requestedByAgentId: agentId,
          sourceRunId: runId,
          idempotencyKey: runId ? `${runId}:${input.title}` : null,
          delivery: "not_applicable",
        });
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: "agent", actorId: agentId, kind: "question_asked", data: { interactionId: row.id, kind: input.kind, title: input.title } });
        await deps.governance.recompute(tx, companyId, taskId);
        return repo.toTaskInteraction(row);
      });
    },

    /**
     * Part 3: the request an install makes of the person, on the caller's transaction.
     *
     * No agent asked it, so no agent is woken by the answer. The payload carries `setup: true`.
     *
     * Part 1: a request that holds nothing carries `optional: true` as well: a recommended tool, or an ask that does
     * not block. The parse drops keys the payload schema does not name, so both marks are added after it.
     */
    async raiseSetupWithin(tx: Executor, companyId: string, taskId: string, input: InteractionCreate, options: { optional?: boolean; why?: string; cost?: string } = {}): Promise<TaskInteraction> {
      const row = await repo.insertInteraction(tx, {
        id: newId(),
        companyId,
        taskId,
        kind: input.kind,
        status: "pending",
        title: input.title,
        // Part 1: a tool the lead raised carries the lead's reason and what going without it costs.
        payload: { ...(input.payload as unknown as Record<string, unknown>), setup: true, ...(options.optional ? { optional: true } : {}), ...(options.why ? { why: options.why } : {}), ...(options.cost ? { cost: options.cost } : {}) },
        requestedByAgentId: null,
        sourceRunId: null,
        idempotencyKey: null,
        delivery: "not_applicable",
      });
      await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: null, actorId: null, kind: "question_asked", data: { interactionId: row.id, kind: input.kind, title: input.title } });
      await deps.governance.recompute(tx, companyId, taskId);
      return repo.toTaskInteraction(row);
    },

    /**
     * Plan Task C1: the server asks the person whether a note applies to every piece of work, on the note's task.
     *
     * No agent asked it, so no answer wakes an agent. The payload carries `noteSourceId`, the note it is about. The
     * feedback router reads the answer by that mark. The request carries `blocksTask: false`, so it does not block the
     * task an agent works on. The person owes the answer, so Waiting on you and the inbox show it.
     */
    async askAboutNoteWithin(tx: Executor, companyId: string, taskId: string, input: InteractionCreate, noteSourceId: string): Promise<TaskInteraction> {
      const row = await repo.insertInteraction(tx, {
        id: newId(),
        companyId,
        taskId,
        kind: input.kind,
        status: "pending",
        title: input.title,
        payload: { ...(input.payload as unknown as Record<string, unknown>), noteSourceId, blocksTask: false },
        requestedByAgentId: null,
        sourceRunId: null,
        idempotencyKey: `note:${noteSourceId}`,
        delivery: "not_applicable",
      });
      await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: null, actorId: null, kind: "question_asked", data: { interactionId: row.id, kind: input.kind, title: input.title } });
      await deps.governance.recompute(tx, companyId, taskId);
      return repo.toTaskInteraction(row);
    },

    /**
     * Plan Task D2: the server asks the person to choose between the lessons of a skill in use and a new set, on the
     * caller's transaction. No agent asked it, so no answer wakes an agent. The payload carries `lessonSetId`, and the
     * skill loop reads the answer by that mark. It carries `blocksTask: false`, so it never holds the task it is on.
     */
    async askAboutLessonsWithin(tx: Executor, companyId: string, taskId: string, input: InteractionCreate, marks: { lessonSetId: string; baseSetId: string | null; inputIds: string[]; usedInputIds: string[] }): Promise<TaskInteraction> {
      const row = await repo.insertInteraction(tx, {
        id: newId(),
        companyId,
        taskId,
        kind: input.kind,
        status: "pending",
        title: input.title,
        payload: { ...(input.payload as unknown as Record<string, unknown>), ...marks, blocksTask: false },
        requestedByAgentId: null,
        sourceRunId: null,
        idempotencyKey: `lessons:${marks.lessonSetId}`,
        delivery: "not_applicable",
      });
      await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: null, actorId: null, kind: "question_asked", data: { interactionId: row.id, kind: input.kind, title: input.title } });
      await deps.governance.recompute(tx, companyId, taskId);
      return repo.toTaskInteraction(row);
    },

    /**
     * A setup request that something else answered, such as a saved sign-in. It closes with no wake and no hook.
     */
    async settleWithin(tx: Executor, companyId: string, id: string, status: "accepted" | "rejected", result: Record<string, unknown>, by: Actor): Promise<void> {
      const row = await repo.lockInteraction(tx, companyId, id);
      if (!row || row.status !== "pending") return;
      await repo.updateInteraction(tx, id, { status, result, resolvedByKind: by.kind, resolvedById: by.id, resolvedAt: new Date(), delivery: "not_applicable" });
      await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "question_answered", data: { interactionId: id, status, kind: row.kind } });
      await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "operator" });
    },

    /** What the person's answer on the task did: the work it started, or what the team still waits for. */
    outcome: (companyId: string, taskId: string): Promise<AnswerOutcome> => answerOutcomeOf(db, companyId, taskId),

    async list(companyId: string, taskId: string): Promise<TaskInteractionList> {
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      return { items: (await repo.listInteractionsForTask(db, companyId, taskId)).map(repo.toTaskInteraction) };
    },

    respond: (companyId: string, id: string, input: InteractionRespond, by: Actor) => resolve(companyId, id, "answered", { answers: input.answers, ...(input.northStar ? { northStar: input.northStar } : {}) }, by),
    verdicts: (companyId: string, id: string, input: InteractionVerdicts, by: Actor) => resolve(companyId, id, "answered", { verdicts: input.verdicts }, by),
    async reject(companyId: string, id: string, input: InteractionReject, by: Actor): Promise<TaskInteraction> {
      if ((await repo.findInteraction(db, companyId, id))?.kind === "approve") return (await decideApprove(companyId, id, "rejected", input.reason, by))!;
      return resolve(companyId, id, "rejected", { reason: input.reason }, by);
    },
    /** Part E, Task E3b: the kind of act a yes to this request does, or null. The route reads it for the capability. */
    async effectKindOf(companyId: string, id: string): Promise<string | null> {
      const payload = (await repo.findInteraction(db, companyId, id))?.payload as { effect?: { kind?: unknown } } | undefined;
      return typeof payload?.effect?.kind === "string" ? payload.effect.kind : null;
    },
    async accept(companyId: string, id: string, input: InteractionAccept, by: Actor): Promise<TaskInteraction> {
      if ((await repo.findInteraction(db, companyId, id))?.kind === "approve") return (await decideApprove(companyId, id, "approved", input.note ?? "", by, { rememberForThisTool: input.rememberForThisTool === true, allowTool: input.allowTool === true, allowConnection: input.allowConnection === true, shownCommit: input.previewCommit, shownHead: input.shownHead, shownRevision: input.shownRevision }))!;
      return resolve(
        companyId,
        id,
        "accepted",
        {
          ...(input.selectedOptionIds ? { selectedOptionIds: input.selectedOptionIds } : {}),
          ...(input.selectedClientKeys ? { selectedClientKeys: input.selectedClientKeys } : {}),
          ...(input.note ? { note: input.note } : {}),
        },
        by,
        createSuggested(input.selectedClientKeys),
      );
    },

    /** The asking agent takes its own question back; nobody else can, and the operator cannot cancel it at all. */
    async withdraw(companyId: string, id: string, agentId: string): Promise<TaskInteraction> {
      const { interaction, declined } = await db.transaction(async (tx) => {
        const row = await load(tx, companyId, id);
        if (actingNow(row.payload)) throw new ConflictError(ACTING_NOW, { code: "acting", interactionId: id });
        if (row.requestedByAgentId !== agentId) {
          const asker = row.requestedByAgentId ? await findAgent(tx, companyId, row.requestedByAgentId) : null;
          throw new ForbiddenError(sentences.notTheAsker(asker?.name ?? "the agent that asked"), { code: "not_the_asker" });
        }
        const updated = (await repo.updateInteraction(tx, id, { status: "withdrawn", resolvedByKind: "agent", resolvedById: agentId, resolvedAt: new Date(), delivery: "not_applicable" }))!;
        await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "run_advanced" });
        // PRD 4.2: a withdrawn request for a new goal declines the goal, as a person's no does.
        const effect = (row.payload as unknown as ApprovePayload).effect ?? null;
        return { interaction: repo.toTaskInteraction(updated), declined: await declineUndecidedGoalsWithin(tx, companyId, [effect], deps.plan) };
      });
      for (const { goal, agentId: asker, reason } of declined) void deps.memory?.retainGoal({ companyId, agentId: asker, goal, event: "status", reason });
      return interaction;
    },

    /** The 60 s phase: an answer whose wake was refused (the agent was paused, say) is delivered again when it can be. */
    async retryDeliveries(now: Date): Promise<number> {
      let delivered = 0;
      for (const row of await repo.listUndelivered(db, new Date(now.getTime() - DELIVERY_RETRY_AFTER_MS), DELIVERY_MAX_ATTEMPTS)) {
        // No asking agent left to wake (the row's `requested_by_agent_id` was nulled by a retirement): nothing to retry.
        if (!row.requestedByAgentId) continue;
        const asker: Actor = { kind: "agent", id: row.requestedByAgentId };
        await db.transaction(async (tx) => {
          const delivery = await deliver(tx, row, asker);
          await repo.updateInteraction(tx, row.id, { delivery, deliveryAttempts: row.deliveryAttempts + 1, ...(delivery === "pending" ? { deliveredAt: new Date() } : {}) });
          if (delivery === "pending") delivered += 1;
        });
      }
      if (delivered > 0) deps.log.info("redelivered answers", { delivered });
      return delivered;
    },
  };
}

export type InteractionService = ReturnType<typeof createInteractionService>;
