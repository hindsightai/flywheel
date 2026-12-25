import { deliverableTitleSql } from "../repos/work-product-reads";
import { amendedBaseline, assertAmendmentSource } from "../repos/owner-decision-baselines";
import { nextStageOf } from "./stage-graph";
import { findFunctionForUpdate } from "../repos/business-functions";
import { findRevisionById, lockDocument } from "../repos/documents";
import { bodyDigest, ownerReviewView, assertShownFields, selectedSections } from "./owner-review-view";
import { mailRecipient } from "../repos/mail-recipient";
import { requireIndependentReviewTask } from "./product-review-scope";
import { assertDeliveryMaterial, deliveryScopeForProduct } from "./delivery-scope";
import { findWorkProduct } from "../repos/work-products";
import { unverifiedLegacyHandoff } from "../repos/unverified-handoffs";
import { assertFeedbackRevision, approvalDocument, discoverDocumentReview, pinApprovalSubject, submitDocumentReview, type SubmittedDocumentReview } from "./document-review";
import type { DocumentReviewSubmit } from "@hindsightai/shared";
import type { RequestThreadActor } from "../repos/request-threads";
import { requireAttachable, taskReviewDocuments } from "./attached-documents";
import { refreshApprovalWorkMemoryWithin } from "./work-product-memory";
import { isDeepStrictEqual } from "node:util";
import { documents, artifacts, newId, tasks, teams, taskInteractions, requestDecisionDeliveries, requestThreadSources, requestThreads, requestThreadCommands, requestThreadAttempts, requestThreadMessages, pipelineStages, workProducts, type Database, type Executor, type Tx } from "@hindsightai/db";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type {
  ApprovedMaterial,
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
  RequestMessageDraft,
} from "@hindsightai/shared";
import { reviewDecisionLabel, reviewDestination, WORK_PRODUCT_DELIVERABLE_KEY, InteractionRespond as RespondInput, QuestionsPayload, SYSTEM_ACTOR, TAKES_A_CHANGE, interactionHoldsTask } from "@hindsightai/shared";
import { retryOnLockConflict } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgentAccessRequestForTask } from "../repos/access-requests";
import { lockCompany } from "../repos/companies";
import { findAgent } from "../repos/agents";
import { appendRequestMessage, assertRequestAttemptOpenForSource, closeRequestAttemptForSource, findRequestThreadBySource, getOpenRequestAttempt, requestContextForSource } from "../repos/request-threads";
import { findRun } from "../repos/runs";
import * as repo from "../repos/interactions";
import { countActivityOfKind, insertActivity } from "../repos/task-activity";
import { listOpenBlockersForTask } from "../repos/task-relations";
import { findTask, lockTask } from "../repos/tasks";
import { reviewGate, existingReviewThread, moveReviewToReworker, recordReadyReview, recordReviewHandoff, reviewForThread, reviewForInteraction, settleReview, withdrawObsoleteDeliveryReviews } from "../repos/request-reviews";
import { deliverableReviewEvidence, currentDeliverableRevisionOfTask } from "../repos/work-product-reads";
import type { AccessRequestRow } from "../repos/access-requests";
import type { ApprovalDecision, RequestEffectsSeam } from "./approval-effects";
import type { PreparedAct } from "./held-acts";
import type { GovernanceBlockers } from "./governance-blockers";
import { declineUndecidedGoalsWithin } from "./goals";
import type { PlanHook } from "./outcome-loop";
import { countDecisionWithin } from "./rule-holds";
import { checkOptionalAsk } from "./north-stars";
import { sentences } from "./sentences";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";
import { answerOutcomeOf } from "./answer-outcome";
import type { RecordAnswer } from "./answers-document";
import type { NoteRouter } from "./feedback-router";
import { assertChangedFile, assertSignOffMediaWithin, assertVersionMediaWithin } from "./version-media";
import { amendmentConversation, fingerprint, authorPendingNotice, resolveRequestOwner, interactionRequestActions, priorAuthoredRequest, publishAuthoredRequest } from "./request-thread-authorship";
import { assertRequestFilesWithin, fileIdsOfRequest } from "./request-files";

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
  tasks: Pick<TaskService, "createWithin" | "doneWithin" | "cancelWithin" | "unblockStatus" | "reworkWithin" | "reworkerOf" | "sendBackWithin">;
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
  /** The router gets a person's verdict or answer with a note after the commit. The router is built later. */
  notes?: NoteRouter | undefined;
  /** Writes the answer to a question of an agent into "What the boss told the team" of the task's business function. */
  recordAnswerWithin: RecordAnswer;
}

/** Where a decision on a held tool call goes. The tool layer marks the request when it has made or refused the call. */
export interface HeldCallSeam {
  decide(companyId: string, toolActionRequestId: string, next: "approved" | "rejected", by: Actor, body: { rememberForThisTool: boolean; allowTool: boolean; allowConnection: boolean; note?: string; reason?: string; shownAttemptId?: string | null }): Promise<void>;
}

/** What the server writes to open an `approve` request. */
export type ApproveRequestInput = ApprovePayload;

/** Part 3: work on the transaction of an agent's request, before it is written and after. A throw in either undoes the request. */
export interface RequestHooks {
  draft?: RequestMessageDraft | undefined;
  checkpoint?: string | undefined;
  replacesAttemptId?: string | undefined;
  command?: { kind: "review"; summary: string };
  validateScope?: (tx: Executor) => Promise<void>;
  before?: (tx: Executor) => Promise<void>;
  after?: (tx: Tx, made: TaskInteraction) => Promise<void>;
}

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

/** Each question of a questions request with what the person chose or wrote. The answer is empty when the person gave none. */
function questionsAnswered(payload: Record<string, unknown>, result: Record<string, unknown>): Array<{ prompt: string; answer: string }> {
  return arr(payload.questions).map((raw) => {
    const q = raw as { id?: unknown; prompt?: unknown; options?: unknown };
    const given = arr(result.answers).find((x) => str((x as { questionId?: unknown }).questionId) === str(q.id)) as { optionIds?: unknown; otherText?: unknown } | undefined;
    const chosen = arr(given?.optionIds).map((id) => labelOf(q.options, str(id)));
    const other = str(given?.otherText).trim();
    return { prompt: str(q.prompt), answer: [chosen.join(", "), other].filter(Boolean).join(". ") };
  });
}

/**
 * A person's answer in words. The question and what the person chose or wrote.
 *
 * It reads the payload and the result defensively, because both are JSON on the row.
 */
export function answerInWords(row: Pick<repo.InteractionRow, "kind" | "title" | "payload">, status: string, result: Record<string, unknown>): string {
  const payload = row.payload as Record<string, unknown>;
  const out = [`The boss answered "${row.title}".`];
  switch (row.kind) {
    case "questions":
      for (const { prompt, answer } of questionsAnswered(payload, result)) out.push(`Question: ${prompt}`, `Answer: ${answer || "no answer"}`);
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

/** Thrown inside the decision when a newer version of the deliverable exists than the one the person saw. */
class DeliverableChanged extends Error {
  constructor(readonly revisionId: string) {
    super("deliverable changed");
  }
}
const DELIVERABLE_CHANGED = "This work changed after you opened this request. The page now shows the newest version. Look at it, then approve again.";


type InteractionTransaction = {
  tx: Tx;
  afterCommit: Array<() => void | Promise<void>>;
  feedbackHandoff?: { ownerAgentId: string; threadId: string; subject: string; attemptId: string; messageId: string;
    intent: "request_changes"; sourceTaskId: string; body: string; revisionId?: string | undefined };
  documentReview?: SubmittedDocumentReview;
  preparation?: { effect: ApprovePayload["effect"]; prepared: PreparedAct | null } | undefined;
};

export function createInteractionService(deps: InteractionServiceDeps) {
  const { db } = deps;

  const provider = async (tx: Executor, companyId: string, taskId: string) => {
    // Part 1: an optional request holds nothing, so it does not block its task. The task is not in "Needs you".
    // A question that does not stop its task does not block it either. The oldest request that blocks gives the
    // cause, so a request that does not block never hides one that does.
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
    await assertRequestAttemptOpenForSource(tx, companyId, { kind: "interaction", id });
    return row;
  }

  /** An `approve` request takes approve, refuse and ask for a change. An answer to questions does not fit it. */
  function refuseApprove(row: repo.InteractionRow): void {
    if (row.kind === "approve") throw new ConflictError("This request asks for an approval. Approve it, refuse it, or ask for a change.", { code: "approve_request" });
  }

  /**
   * The task that waits for the answer. A request on a task of its own is waited for by the task of the run that
   * asked. The decision closes the request's own task, and the server drops a wake on a closed task.
   *
   * On 2026-11-30 a lead proposed a north star from its task and waited. The yes woke it on the request's own task,
   * which the yes had closed, so the lead did not run.
   */
  async function waitingTaskIdOf(tx: Executor, row: repo.InteractionRow): Promise<string | null> {
    if ((row.payload as { closesTask?: unknown }).closesTask !== true) return row.taskId;
    return row.sourceRunId ? ((await findRun(tx, row.companyId, row.sourceRunId))?.taskId ?? null) : null;
  }

  /**
   * The answer is delivered by waking the asking agent; `delivery` remembers whether that worked.
   *
   * A cancelled task wakes nobody. Admission drops every wake on it, so the delivery is `not_applicable`. The retry
   * sweep then stops. Before this, each retry made a new wake on the closed task, and admission dropped each one.
   *
   * A done task still holds each question that did not stop it. The answer to one wakes the agent on the done task.
   * The wake carries `answeredAfterDone`, and admission lets that one wake through. The run reads the answer, and
   * the agent opens a new task when the answer changes the work.
   */
  async function deliver(tx: Executor, row: repo.InteractionRow, by: Actor, decision?: { status: string; result: Record<string, unknown> }): Promise<"pending" | "failed" | "not_applicable"> {
    if (!row.requestedByAgentId) return "failed";
    const waitingTaskId = await waitingTaskIdOf(tx, row);
    const task = waitingTaskId ? await findTask(tx, row.companyId, waitingTaskId) : null;
    if (!task || task.status === "cancelled") return "not_applicable";
    const answeredAfterDone = task.status === "done";
    if (answeredAfterDone && (row.kind !== "questions" || interactionHoldsTask(row.payload))) return "not_applicable";
    /*
     * The agent that has the task does the work the answer is for. On 2026-11-19 the Producer, as lead, asked the
     * person a question on the Publisher's task. The answer woke the Producer, admission refused the wake because
     * the task is the Publisher's, and nobody was woken. An answer on another agent's task wakes that agent.
     */
    const requestThread = await requestContextForSource(tx, row.companyId, { kind: "interaction", id: row.id });
    const agentId = requestThread?.ownerAgentId ?? (task.assigneeKind === "agent" && task.assigneeId ? task.assigneeId : row.requestedByAgentId);
    const taskContext = requestThread && (task.assigneeKind !== "agent" || task.assigneeId !== agentId) ? null : task.id;
    const outcome = await deps.wakes.enqueue(tx, {
      companyId: row.companyId,
      agentId,
      taskId: taskContext,
      reason: "question_answered",
      detail: `interaction:${row.id}`,
      requestedBy: by,
      payload: { interactionId: row.id, ...(answeredAfterDone && taskContext ? { answeredAfterDone: true } : {}),
        ...(requestThread ? { requestThread: { ...requestThread, revisionId: row.payload.revisionId,
          decision: decision ?? { status: row.status, result: row.result },
        } } : {}),
      },
    });
    return outcome.kind === "enqueued" || outcome.kind === "coalesced" || outcome.kind === "deferred" || outcome.kind === "duplicate" ? "pending" : "failed";
  }

  /**
   * The boss answered a question that an agent asked. Each question and its answer go into "What the boss told the
   * team" of the task's business function, so later runs and the other agents read them. A task under no function
   * writes nothing, and a question the boss left without an answer writes nothing.
   */
  async function recordAgentQuestionWithin(tx: Executor, row: repo.InteractionRow, result: Record<string, unknown>, by: Actor): Promise<void> {
    const task = await findTask(tx, row.companyId, row.taskId);
    if (!task?.businessFunctionId) return;
    for (const { prompt, answer } of questionsAnswered(row.payload, result)) {
      if (answer) await deps.recordAnswerWithin(tx, row.companyId, { id: task.id, title: prompt.replace(/\s+/g, " ").trim(), businessFunctionId: task.businessFunctionId }, answer, by);
    }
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
          parentTaskId: row.taskId,
          dueDate: null,
        },
        author,
      );
    }
  };

  async function recordBossDecision(tx: Tx, row: repo.InteractionRow, by: Actor, status: string, result: Record<string, unknown>, review?: SubmittedDocumentReview, nativeDecision = false) {
    if (by.kind !== "user") return;
    const thread = await findRequestThreadBySource(tx, row.companyId, { kind: "interaction", id: row.id });
    if (!thread) return;
    const attempt = await getOpenRequestAttempt(tx, thread.id);
    if (attempt?.sourceKind !== "interaction" || attempt.sourceId !== row.id) return;
    const selections: Array<{ prompt: string; answer: string }> = [];
    if (row.kind === "questions" && status === "answered") {
      const questions = QuestionsPayload.parse(row.payload).questions;
      const { answers } = RespondInput.parse(result);
      for (const answer of answers) {
        const q = questions.find(question => question.id === answer.questionId);
        if (!q || (!q.allowOther && answer.otherText && q.options.length > 0) || (q.selectionMode === "single" && answer.optionIds.length > 1))
          throw new ValidationError("That answer does not match the question.");
        const labels = answer.optionIds.map(id => {
          const choice = q.options.find(option => option.id === id);
          if (!choice) throw new ValidationError("That option is unavailable. Read the current question.");
          return choice.label;
        });
        if (answer.otherText) labels.push(answer.otherText);
        if (labels.length) selections.push({ prompt: q.prompt, answer: labels.join("\n") });
      }
    } else if (row.kind === "checkbox_confirmation" && status === "accepted") {
      const options = row.payload.options as Array<{ id: string; label: string }>;
      for (const key of arr(result.selectedOptionIds)) {
        const option = options.find(o => o.id === key);
        if (!option) throw new ValidationError("That option is unavailable.");
        selections.push({ prompt: str(row.payload.prompt), answer: option.label });
      }
    }
    const approval = status === "accepted";
    const note = str(result.note) || str(result.reason);
    if (row.kind === "confirmation" && row.payload.inWords && note) {
      selections.push({ prompt: str(row.payload.prompt), answer: note });
    }
    let body: string;
    if (selections.length) {
      body = selections.map(({ prompt, answer }) => selections.length === 1 ? answer : `${prompt}\n${answer}`).join("\n\n");
    } else if (row.kind === "approve" && (approval || status === "rejected")) {
      const revision = review ? ` (revision ${review.reviewerRevisionNumber})` : attempt.review ? ` (revision ${attempt.review.revisionNumber})` : "";
      const subject = attempt.review?.title || row.title;
      const terms = (row.payload as ApprovePayload).subject;
      const decision = approval ? "approved" : "declined";
      body = terms?.kind === "plan" ? `Plan ${decision} (revision ${terms.revisionNumber}).`
        : terms?.kind === "north_star" ? `North Star ${decision}.`
        : `${approval ? "Approved" : "Declined"} ${subject}${revision}.`;
      const action = (row.payload as ApprovePayload).effect;
      if (action?.kind === "send_out" && action.scope?.operation === "manual_handoff") {
        body = `${approval ? "Approved" : "Declined"} ${subject}${revision} for manual delivery.`;
      }
    } else if (row.kind === "approve" && status === "change_requested") {
      body = review ? `Requested revision of ${row.title} (revision ${review.reviewerRevisionNumber}).` : note;
    } else if (row.kind === "confirmation" || row.kind === "checkbox_confirmation") {
      const choice = approval ? str(row.payload.acceptLabel) || "Confirmed" : str(row.payload.rejectLabel) || "Declined";
      selections.push({ prompt: str(row.payload.prompt), answer: choice });
      body = choice;
    } else if (row.kind === "item_verdicts" || row.kind === "suggested_tasks") {
      body = answerInWords(row, status, result).split("\n").slice(1).join("\n");
    } else return;
    if (["approve", "confirmation", "checkbox_confirmation"].includes(row.kind) && note && body !== note) body += `\n\n${note}`;
    const payload = row.payload as ApprovePayload;
    const view = attempt.review?.ownerView;
    const decisionScope = payload.amendment ? undefined : payload.effect?.kind === "send_out" && payload.effect.scope ? "execution"
      : attempt.review?.decisionScope ?? payload.decisionScope ?? (attempt.review || attempt.reviewedDocument ? "exact_material" : payload.effect ? undefined : "direction");
    const task = approval && decisionScope ? await findTask(tx, row.companyId, row.taskId) : null;
    const editedRevision = approval && review?.reviewerRevisionId
      ? await findRevisionById(tx, row.companyId, review.reviewerRevisionId) : null;
    const approvedSections = editedRevision && view?.sections?.length
      ? selectedSections(editedRevision.body, view.sections.map(section => section.heading)) : view?.sections;
    const [approvedCover] = approval && decisionScope && !payload.amendment && !attempt.review &&
      (!payload.subject || payload.subject.kind === "unrenderable")
      ? await tx.select({ body: requestThreadMessages.body }).from(requestThreadMessages)
        .where(and(eq(requestThreadMessages.threadId, thread.id), eq(requestThreadMessages.id, payload.decisionTermsMessageId ?? attempt.messageId))) : [];
    let material: ApprovedMaterial | undefined;
    if (approval && !payload.amendment && attempt.review?.decisionScope === "exact_material") {
      const evidence = attempt.review;
      if (view?.primary === "asset" && evidence.mediaArtifactId && evidence.assetId) {
        material = { kind: "asset", artifactId: evidence.mediaArtifactId, assetId: evidence.assetId, revisionId: evidence.revisionId };
      } else if (view?.primary === "document") {
        const revision = editedRevision ?? await findRevisionById(tx, row.companyId, evidence.revisionId);
        if (!revision) throw new ConflictError("The reviewed revision is unavailable.");
        material = { kind: "document", bodyDigest: bodyDigest(revision.body), revisionId: revision.id };
      }
    }
    const baseline = approval && row.kind === "approve" ? payload.amendment
      ? amendedBaseline(await assertAmendmentSource(tx, row.companyId, thread.id, payload.amendment.baselineId), payload.amendment, payload.amendmentMaterial)
      : decisionScope ? {
        workProductId: attempt.review?.workProductId ?? task?.workProductId ?? null, scope: decisionScope,
        approved: payload.subject?.kind === "document" || payload.subject?.kind === "post" ? editedRevision?.body ?? payload.subject.body :
          payload.subject?.kind === "task_action" ? payload.subject.action : approvedCover?.body ?? payload.title,
        ...(material && { material }),
        sections: approvedSections?.map(section => ({ name: section.heading, value: section.markdown })) ?? [],
        fields: view?.fields ?? [],
      } : undefined : undefined;
    if (baseline?.workProductId) await findWorkProduct(tx, row.companyId, baseline.workProductId, { lock: true });
    const message = await appendRequestMessage(tx, row.companyId, thread.id, {
      deliveryKey: newId(), body, sender: { kind: "user", id: by.id, role: "Boss", team: null },
      receipt: { ...(baseline && { baseline }), attemptId: attempt.id, kind: status === "change_requested" ? "revision_request" : selections.length || status === "answered" ? "selection" : approval ? "approval" : "refusal",
        subject: attempt.review?.title ?? row.title, ...(attempt.review?.authorizationLabel && !(review && /^Approve revision \d+$/.test(attempt.review.authorizationLabel)) ? { actionLabel: attempt.review.authorizationLabel } : {}),
        ...(review ? { reviewSubmissionId: review.submissionId } : {}),
        revisionId: review?.reviewerRevisionId ?? attempt.review?.revisionId ?? null, selections: selections.map(({ prompt, answer }) => ({ question: prompt, answer })) },
    });
    if (status === "change_requested") {
      const owner = await resolveRequestOwner(tx, row.companyId, thread.sourceTaskId, thread.ownerAgentId, thread);
      // A system notice can point to a stage assigned to a company agent outside the thread's team.
      // The native change request still wakes that agent on the task, without sharing the conversation.
      if (!owner && nativeDecision && !thread.recipientUserId && (row.payload as ApprovePayload).effect?.kind === "send_out") {
        const task = await findTask(tx, row.companyId, row.taskId);
        const reworkerId = task && (deps.tasks.reworkerOf(task) ?? row.requestedByAgentId);
        if (task && !["done", "cancelled"].includes(task.status) && reworkerId &&
          (await findAgent(tx, row.companyId, reworkerId))?.status === "active") return;
      }
      if (!owner) throw new ConflictError("This conversation has no active agent who can receive a change request");
      const handoff = { attemptId: attempt.id, ownerMessageId: message.id, intent: "request_changes" as const, payload: row.payload as ApprovePayload };
      await recordReviewHandoff(tx, { companyId: row.companyId, threadId: thread.id, sourceId: row.id, ownerAgentId: owner.id, handoff });
      return { ownerAgentId: owner.id, threadId: thread.id, subject: thread.subject, attemptId: attempt.id, messageId: message.id, intent: handoff.intent, sourceTaskId: row.taskId, body: message.body,
        revisionId: review?.reviewerRevisionId ?? attempt.review?.revisionId ?? attempt.reviewedDocument?.revisionId };
    }
  }

  /** Every verb lands here: record the result, release the sentence, deliver, write the activity. */
  async function resolve(
    companyId: string,
    id: string,
    status: "answered" | "accepted" | "rejected",
    result: Record<string, unknown>,
    by: Actor,
    onAccept?: (tx: Executor, row: repo.InteractionRow, by: Actor) => Promise<void>,
    scope?: InteractionTransaction,
  ): Promise<TaskInteraction> {
    let answered: repo.InteractionRow | null = null;
    const run = async (tx: Tx) => {
      const request = status === "rejected" && deps.setup ? await deps.setup.lockDeclineWithin(tx, companyId, id) : null;
      const row = await load(tx, companyId, id);
      refuseApprove(row);
      await recordBossDecision(tx, row, by, status, result);
      // Setup can finish its task while applying a valid answer. Record which request won before that cleanup.
      if (deps.setup && (row.payload as { setup?: unknown }).setup === true) await repo.updateInteraction(tx, id, { status });
      const setupOutcome = deps.setup ? await deps.setup.answeredWithin(tx, row, status, result, by, request) : undefined;
      const startedTaskId = setupOutcome ? setupOutcome.startedTaskId : null;
      // Before the wake and the release, which lock the task: the answers document takes the company lock, and the company row comes first.
      if (status === "answered" && row.kind === "questions" && row.requestedByAgentId && (row.payload as { setup?: unknown }).setup !== true) await recordAgentQuestionWithin(tx, row, result, by);
      if (onAccept) await onAccept(tx, row, by);
      // A request the install made has no agent to wake. Nothing is owed a delivery.
      const delivery = row.requestedByAgentId ? await deliver(tx, row, by, { status, result }) : "not_applicable";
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
      // A question that did not stop its task put nothing on the task, so its answer takes nothing off. The wake above carries the answer.
      if (interactionHoldsTask(row.payload)) {
        if (row.requestedByAgentId && (row.payload as { setup?: unknown }).setup !== true) await releaseAgentTask(tx, row, by);
        else await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "operator" });
      }
      answered = row;
      return repo.toTaskInteraction(updated);
    };
    const done = await (scope ? run(scope.tx) : db.transaction(run));
    const asked = answered as repo.InteractionRow | null;
    // The router gets the answer. It sorts only an answer in words to a question that the server asked.
    if (asked && by.kind === "user" && deps.notes) {
      const route = () => { void deps.notes?.route({ companyId, sourceId: `answer:${asked.id}` }); };
      if (scope) scope.afterCommit.push(route);
      else route();
    }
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
    // `findPendingForTask` reads only requests that hold the task. A question that does not stop its task is not one.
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
    const current = await currentDeliverableRevisionOfTask(tx, companyId, effect.taskId, { lock: true });
    if (!current) return payload;
    if (effect.kind === "send_out") {
      const work = await findWorkProduct(tx, companyId, current.workProductId);
      const scope = work && await deliveryScopeForProduct(tx, work);
      if (scope && work) {
        if (scope.blocker) throw new ConflictError(scope.blocker, { actor: scope.actor });
        await assertDeliveryMaterial(tx, work, current.revisionId, scope);
        return { ...payload, revisionId: current.revisionId, effect: { ...effect, scope } };
      }
    }
    return { ...payload, revisionId: current.revisionId };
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
    else if (outcome !== "failed") await deps.tasks.doneWithin(tx, row.companyId, row.taskId, by.kind === "system" && note ? note : "The boss approved it.", by);
  }

  /**
   * Task 3.16: a request with no task of its own (a held tool call, a held hire) gets one, on the caller's
   * transaction. The task names the act. The decision closes it. `runId` is the run that asked: the decision wakes
   * the agent on the task of that run.
   */
  /** Writes the words of a request that still waits, on the caller's transaction. Its wait does not start again. */
  async function refreshApprovalWithin(tx: Executor, companyId: string, id: string, payload: ApprovePayload): Promise<void> {
    const row = await repo.lockInteraction(tx, companyId, id);
    if (row?.status === "pending") await repo.updateInteraction(tx, id, { title: payload.title, payload: (await withShownRevision(tx, companyId, payload)) as unknown as Record<string, unknown> }, "pending");
  }

  async function requestOnNewTaskWithin(tx: Executor, companyId: string, task: { title: string; description: string; businessFunctionId: string | null }, input: ApproveRequestInput, requestedBy: Actor, runId: string | null): Promise<TaskInteraction> {
    const args: TaskCreateArgs = { title: task.title, description: task.description, status: "todo", priority: 0, assignee: null, parentTaskId: null, dueDate: null, businessFunctionId: task.businessFunctionId };
    const made = await deps.tasks.createWithin(tx, companyId, args, requestedBy);
    return requestApprovalWithin(tx, companyId, made.id, { ...input, closesTask: true }, requestedBy, runId);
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
            ? { effectState: "failed", effectError: by?.kind === "system" && effectError ? effectError : "The boss refused it, so the call was not made." }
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
    const result = outcome === "approved" ? { effectState: "done", effectError: null } : { effectState: "failed", effectError: "The boss refused it, so the act did not happen." };
    // Part E1: a decision on the agent's page counts on the rule that held the hire, as a decision on the request does.
    await countDecisionWithin(tx, deps.log, companyId, (row.payload as unknown as ApprovePayload).ruleId, outcome === "approved" ? "clean" : "change", by);
    const delivery = row.requestedByAgentId ? await deliver(tx, row, by, { status, result }) : "not_applicable";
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
  async function decideApprove(companyId: string, id: string, next: ApprovalDecision, note: string, by: Actor, options: { onlyIfPending?: boolean; rememberForThisTool?: boolean; allowTool?: boolean; allowConnection?: boolean; shownRevision?: string | undefined; shownAttemptId?: string | undefined; releasedByRule?: boolean } = {}, scope?: InteractionTransaction): Promise<TaskInteraction | null> {
    const found = await repo.findInteraction(scope?.tx ?? db, companyId, id);
    if (!found) throw new NotFoundError("Interaction not found", { interactionId: id });
    if (found.kind !== "approve") throw new ConflictError("Only a request to approve takes this answer.", { code: "not_an_approve_request" });
    const held = (found.payload as unknown as ApprovePayload).effect;
    if ((options.allowTool === true || options.allowConnection === true) && held?.kind !== "run_tool_call") throw new ValidationError(ONLY_A_HELD_CALL_ALLOWS);
    if (held && !TAKES_A_CHANGE[held.kind] && next === "revision_requested") {
      throw new ConflictError("This request can only be approved or refused. Write a comment on the task to ask for something else.", { code: "no_change_here" });
    }
    if (held?.kind === "run_tool_call") {
      if (scope) throw new ConflictError("Use the authorized tool decision for this request.");
      if (!deps.toolCalls) throw new ConflictError("Tool calls cannot be approved on this server.", { code: "no_tool_layer" });
      if (found.status !== "pending") throw new ConflictError(`This was already ${found.status}`, { status: found.status });
      await deps.toolCalls.decide(companyId, held.toolActionRequestId, next === "approved" ? "approved" : "rejected", by, { ...(by.kind === "user" && { shownAttemptId: options.shownAttemptId ?? null }), rememberForThisTool: options.rememberForThisTool === true, allowTool: options.allowTool === true, allowConnection: options.allowConnection === true, ...(options.releasedByRule ? { note } : next === "rejected" && note.trim() ? { reason: note } : {}) });
      const after = await repo.findInteraction(db, companyId, id);
      if (!after) throw new NotFoundError("Interaction not found", { interactionId: id });
      return repo.toTaskInteraction(after);
    }
    // Part C5b: a read that the act needs, such as a harness probe, runs here with no lock held. An agent can
    // write the request again before the lock below. Then the read is dropped, and the act reads what it needs itself.
    const prepared = scope
      ? (JSON.stringify(held) === JSON.stringify(scope.preparation?.effect) ? scope.preparation?.prepared ?? null : null)
      : next === "approved" && held && deps.effects.prepareBeforeDecision ? await deps.effects.prepareBeforeDecision(companyId, held) : null;
    let after: { row: repo.InteractionRow; round: number } | null = null;
    // Part C5b: work the act left for after the commit. A new team gets its bank, and so does the team of an install.
    let afterAct: (() => Promise<void>) | null = null;
    const decideWithin = async (tx: Tx) => {
      // Older installs can have one approval per originating task. Lock all of them in
      // the same order before taking the function lock, even when two owners click at once.
      const planRequests = held?.kind === "accept_plan" && next === "approved"
        ? await repo.lockOpenPlanRequests(tx, companyId, held.businessFunctionId) : [];
      const row = await repo.lockInteraction(tx, companyId, id);
      if (!row) throw new NotFoundError("Interaction not found", { interactionId: id });
      if (options.onlyIfPending && row.status !== "pending") return null;
      if (row.status !== "pending" && row.status !== "change_requested" && !(scope?.feedbackHandoff && next === "revision_requested" && row.status === "answered")) throw new ConflictError(`This was already ${row.status}`, { status: row.status });
      if (row.status === "change_requested" && row.result?.documentReview) throw new ConflictError("This review was already submitted. Wait for the next review request.");
      const payload = row.payload as unknown as ApprovePayload;
      const attempt = scope?.feedbackHandoff ? undefined : await assertRequestAttemptOpenForSource(tx, companyId, { kind: "interaction", id }, by.kind === "user" ? options.shownAttemptId ?? null : undefined);
      if (payload.effect?.kind === "accept_plan" && next === "approved") {
        const effect = payload.effect;
        const fn = await findFunctionForUpdate(tx, companyId, effect.businessFunctionId);
        const doc = await lockDocument(tx, companyId, effect.documentId);
        if (!fn || fn.planAcceptedAt || row.status !== "pending" || doc?.currentRevisionId !== effect.revisionId ||
            (options.shownRevision && options.shownRevision !== effect.revisionId)) {
          throw new ConflictError("The plan changed or was already accepted. Review the current plan.", { code: "plan_changed" });
        }
      }
      /*
       * MYORGA-818: a person approves the version of the deliverable they saw. A newer version can arrive while the
       * card is open. The document row stays locked to the commit, so no version lands between this check and the yes.
       * A version other than the one shown is refused, and the request then names the newest version.
       */
      const review = await reviewForInteraction(tx, companyId, id);
      if (payload.reviewScope?.kind === "task_artifact" && next === "approved") {
        const [artifact] = await tx.select({ revisionId: documents.currentRevisionId }).from(artifacts)
          .leftJoin(documents, eq(documents.id, artifacts.documentId)).where(and(eq(artifacts.id, payload.reviewScope.artifactId),
            eq(artifacts.companyId, companyId), eq(artifacts.taskId, row.taskId)));
        if (!artifact || artifact.revisionId !== (payload.artifactRevisionId ?? null)) throw new ConflictError("The artifact changed. Request a decision on its current revision.");
      }
      const pinned = payload.reviewedDocument;
      if (pinned && next === "approved") {
        const source = await approvalDocument(tx, companyId, row.taskId, pinned.documentId);
        if (source?.pin.revisionId !== pinned.revisionId || (by.kind === "user" && options.shownRevision !== pinned.revisionId)) {
          throw new ConflictError("The attached document changed. Request review of its current revision.", { code: "document_changed" });
        }
      }
      if (review && by.kind === "user" && (scope?.feedbackHandoff?.threadId ?? attempt?.threadId) !== review.threadId) {
        throw new ConflictError("The review request changed. Reopen the current review before deciding.");
      }
      if (review && next === "approved" && (review.status !== "ready" ||
        payload.revisionId !== review.revisionId || payload.effect?.kind !== review.effectKind ||
        payload.effect.taskId !== review.taskId || (options.shownRevision && options.shownRevision !== review.revisionId))) {
        throw new ConflictError(DELIVERABLE_CHANGED, { code: "deliverable_changed", interactionId: id, revisionId: review.revisionId });
      }
      if (next === "approved" && attempt?.review) await assertShownFields(tx, companyId, attempt.review);
      if (review && next === "approved" && by.kind === "user" && !options.shownRevision) {
        throw new ConflictError(DELIVERABLE_CHANGED, { code: "deliverable_changed", interactionId: id, revisionId: review.revisionId });
      }
      if (next === "approved" && payload.revisionId && (payload.effect?.kind === "complete_task" || payload.effect?.kind === "send_out")) {
        const current = await currentDeliverableRevisionOfTask(tx, companyId, payload.effect.taskId, { lock: true });
        if (current && payload.effect.kind === "send_out") {
          const work = await findWorkProduct(tx, companyId, current.workProductId);
          const live = work && await deliveryScopeForProduct(tx, work);
          if (!isDeepStrictEqual(live, payload.effect.scope ?? null)) throw new ConflictError("The delivery plan or access changed. Request approval for the current operation.");
          if (work && live) await assertDeliveryMaterial(tx, work, current.revisionId, live);
        }
        const seen = options.releasedByRule ? payload.revisionId : (options.shownRevision ?? payload.revisionId);
        if (current && current.revisionId !== seen) {
          if (review) throw new ConflictError(DELIVERABLE_CHANGED, { code: "deliverable_changed", interactionId: id, revisionId: current.revisionId });
          throw new DeliverableChanged(current.revisionId);
        }
        if (review && !current) throw new ConflictError("The reviewed deliverable is unavailable");
      }
      const status = next === "approved" ? "accepted" : next === "rejected" ? "rejected" : "change_requested";
      // Some effects close their own task, which withdraws all other pending requests on it.
      // Record the winning decision before that cleanup. A failing effect rolls back both writes.
      const handoff = scope?.feedbackHandoff ?? (!options.releasedByRule ? await recordBossDecision(tx, row, by, status, { note }, scope?.documentReview, !scope) : undefined);
      await repo.updateInteraction(tx, id, { status, ...(next === "approved" && payload.effect?.kind === "send_out" ? {
        resolvedByKind: by.kind, resolvedById: by.id, resolvedAt: new Date(), result: { effectState: "done" },
      } : {}) });
      const settled = await deps.effects.settleRequestWithin(tx, companyId, { id, effect: payload.effect ?? null, ruleId: payload.ruleId ?? null, action: actionOf(payload), note: note || null, prepared: JSON.stringify(payload.effect) === JSON.stringify(held) ? prepared : null }, next, by);
      if (settled.effectState === "done") {
        for (const sibling of planRequests) {
          if (sibling.id === id) continue;
          await repo.updateInteraction(tx, sibling.id, { status: "withdrawn", resolvedAt: new Date(), resolvedByKind: null,
            resolvedById: null, delivery: "not_applicable", result: { withdrawalMessage: "This plan was already accepted." } });
          await closeRequestAttemptForSource(tx, companyId, { kind: "interaction", id: sibling.id }, "superseded", "replaced");
          await deps.governance.recompute(tx, companyId, sibling.taskId);
        }
      }
      if (scope?.documentReview && next === "approved" && settled.effectState === "failed") throw new ConflictError(settled.effectError ?? "The approval could not be applied.");
      if (review) {
        await settleReview(tx, companyId, id, next === "revision_requested" ? "revising"
          : next === "approved" ? (settled.effectState === "done" ? "approved" : "ready") : "withdrawn");
      }
      afterAct = settled.after ?? null;
      const result = { ...(scope?.documentReview ? { documentReview: scope.documentReview } : {}), ...(note ? { note } : {}), effectState: settled.effectState, effectError: settled.effectError, ...("skillVersionId" in settled && settled.skillVersionId ? {skillVersionId:settled.skillVersionId} : {}) };
      // A change asked waits on the agent. The wake below carries the note, so nothing is owed a delivery.
      const delivery = next !== "revision_requested" && row.requestedByAgentId ? await deliver(tx, row, by, { status, result }) : "not_applicable";
      const updated = (await repo.updateInteraction(tx, id, {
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
      await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "approval_decided", data: { interactionId: id, status, ...(scope?.documentReview ? { documentReview: scope.documentReview } : {}), ...(note ? { note } : {}), ...(options.releasedByRule ? { releasedByRule: true } : {}) } });
      await refreshApprovalWorkMemoryWithin(tx, companyId, row.taskId);
      // Part 5: a round counts every decision on the task's approve requests. A request sent back and asked again is decided twice.
      after = { row, round: await countActivityOfKind(tx, companyId, row.taskId, "approval_decided") };
      await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "operator" });
      if (next !== "revision_requested") await closeOwnTaskWithin(tx, row, next === "approved" ? settled.effectState : "refused", by, note || null);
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
                : payload.effect?.kind === "change_north_star"
                  ? "propose_north_star_change"
                  : "request_approval";
      const asked = task && open && again === null ? (deps.tasks.reworkerOf(task) ?? row.requestedByAgentId) : row.requestedByAgentId;
      /*
       * Spec 2026-11-03, rule 5: a held task sent back moves its work product back to the reworker's earlier stage,
       * so review runs again (run six). That stage opens a task with the note, and the held task is cancelled. With
       * no work product, or no stage to go back to, the held task itself is reworked.
       */
      const moved = asked && open && payload.effect?.kind === "send_out" ? await deps.tasks.sendBackWithin(tx, companyId, row.taskId, asked, by, note, id) : null;
      const reworker = moved?.agentId ?? asked ?? handoff?.ownerAgentId;
      if (next === "revision_requested" && reworker) {
        let recipientHandoff = handoff;
        if (handoff && handoff.ownerAgentId !== reworker) {
          const [thread] = await tx.select().from(requestThreads).where(eq(requestThreads.id, handoff.threadId));
          if (thread?.recipientUserId) throw new ConflictError("The private review belongs to another agent.");
          const assigned = await findAgent(tx, companyId, reworker);
          if (!assigned || assigned.status !== "active" || (thread?.teamId && assigned.teamId !== thread.teamId)) {
            if (scope?.feedbackHandoff) throw new ConflictError("The reworker cannot receive feedback from this conversation.");
            recipientHandoff = undefined;
          }
        }
        if (review && moved && (!handoff || recipientHandoff)) await moveReviewToReworker(tx, companyId, id, moved.taskId, moved.agentId);
        if (recipientHandoff && (recipientHandoff.ownerAgentId !== reworker || moved)) {
          await tx.update(requestThreads).set({ ownerAgentId: reworker, sourceTaskId: moved?.taskId ?? row.taskId }).where(eq(requestThreads.id, recipientHandoff.threadId));
        }
        if (open && !moved) await deps.tasks.reworkWithin(tx, companyId, row.taskId, reworker, by);
        const reworkTaskId = moved?.taskId ?? (open ? row.taskId : null);
        await deps.wakes.enqueue(tx, {
          companyId,
          agentId: reworker,
          taskId: reworkTaskId,
          reason: "commented",
          detail: `revision:${id}:${newId()}`,
          requestedBy: by,
          payload: { ...(recipientHandoff && { requestThreadReplies: [recipientHandoff] }), interactionId: id, sentBack: { ...(scope?.documentReview ? { documentReview: scope.documentReview } : {}), interactionId: id, taskId: reworkTaskId ?? row.taskId, identifier: moved?.identifier ?? task?.identifier ?? null, note, ...(again ? { again } : {}) } },
        });
        /*
         * The note on the work of a stage changes the skill of that stage first. The lead's task opens here, on this
         * transaction, and blocks the task of the fix before any scheduler reads the wake above. Admission refuses the
         * fix until the lead closes its task, and the close wakes the fix with the note.
         */
        if (!scope?.feedbackHandoff && reworkTaskId && by.kind === "user" && note.trim() && deps.notes?.holdFixWithin) await deps.notes.holdFixWithin(tx, { companyId, sourceId: `verdict:${row.taskId}:r${after.round}` }, reworkTaskId);
      }
      return repo.toTaskInteraction(updated);
    };
    const decided = await (scope ? decideWithin(scope.tx) : db.transaction(decideWithin)).catch(async (err: unknown) => {
      if (err instanceof DeliverableChanged) {
        if (scope) throw new ConflictError(DELIVERABLE_CHANGED, { code: "deliverable_changed", interactionId: id, revisionId: err.revisionId });
        // The request now names the newest version. The person looks at it, then approves again.
        await db.transaction(async (tx) => {
          const row = await repo.lockInteraction(tx, companyId, id);
          if (row?.status === "pending") await repo.updateInteraction(tx, id, { payload: { ...row.payload, revisionId: err.revisionId } }, "pending");
        });
        throw new ConflictError(DELIVERABLE_CHANGED, { code: "deliverable_changed", interactionId: id, revisionId: err.revisionId });
      }
      throw err;
    });
    const finish = async () => {
      if (decided) deps.log.info("an approve request was decided", { companyId, interactionId: id, next });
      const leftOver = afterAct as (() => Promise<void>) | null;
      if (decided && leftOver) await leftOver().catch((err: unknown) => deps.log.warn("the work after an approved act failed", { companyId, interactionId: id, error: err instanceof Error ? err.message : String(err) }));
      // The work product moves after the decision is written, because the move closes the task that holds the request.
      const outcome = after as { row: repo.InteractionRow; round: number } | null;
      if (!scope?.feedbackHandoff && decided && outcome && by.kind === "user" && note.trim() && deps.notes) void deps.notes.route({ companyId, sourceId: `verdict:${outcome.row.taskId}:r${outcome.round}` });
    };
    if (scope) scope.afterCommit.push(finish);
    else await finish();
    return decided;
  }

  async function priorInteraction(tx: Tx, companyId: string, agentId: string, taskId: string, draft: RequestMessageDraft | undefined, input: unknown, initiatingAgentId?: string) {
    if (!draft) return null;
    const prior = await priorAuthoredRequest(tx, { companyId, agentId, taskId, initiatingAgentId }, draft, "interaction", input);
    if (!prior?.sourceId) return null;
    const row = await repo.findInteraction(tx, companyId, prior.sourceId);
    if (!row) throw new ConflictError("The original request no longer exists");
    return { ...repo.toTaskInteraction(row), requestThreadId: prior.threadId };
  }

  async function currentReviewPresentation(tx: Executor, companyId: string, workProductId: string, revisionId: string, assetId: string | null) {
    await findWorkProduct(tx, companyId, workProductId, { lock: true });
    const [stage] = await tx.select({ title: deliverableTitleSql(), fields: workProducts.fields, review: pipelineStages.review }).from(workProducts)
      .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
      .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)));
    const revision = stage?.review?.ownerView?.primary === "selection" && stage.review.ownerView.headings.length
      ? await findRevisionById(tx, companyId, revisionId) : null;
    return { stage, ownerView: ownerReviewView(stage?.review, assetId, stage?.fields ?? {}, revision?.body ?? "") };
  }

  async function publishInteraction(tx: Executor, companyId: string, agentId: string, made: TaskInteraction, draft: RequestMessageDraft | undefined, input: unknown, systemNotice = false) {
    if (!draft || made.status !== "pending") return made;
    const effect = made.kind === "approve" ? (made.payload as ApprovePayload).effect : null;
    const effectKind = effect?.kind;
    const revision = (effectKind === "complete_task" || effectKind === "send_out")
      ? await currentDeliverableRevisionOfTask(tx, companyId, effect.taskId, { lock: true }) : null;
    if (revision && effectKind === "complete_task") await assertVersionMediaWithin(tx, companyId, made.taskId);
    if (revision && effectKind === "send_out") await assertSignOffMediaWithin(tx, companyId, made.taskId);
    if (revision) {
      const [product] = await tx.select()
        .from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, revision.workProductId)));
      const task = await findTask(tx, companyId, made.taskId);
      if (product?.closedAt || (product?.sentOutAt && !(await unverifiedLegacyHandoff(tx, product))) || task?.status === "done" || task?.status === "cancelled") throw new ConflictError("The reviewed work was closed");
    }
    const evidence = revision && await deliverableReviewEvidence(tx, companyId, revision.workProductId, revision.revisionId);
    if (revision && (revision.revisionId !== (made.payload as ApprovePayload).revisionId || !evidence)) {
      throw new ConflictError("The deliverable changed before the review was sent");
    }
    if (draft.revisionId && draft.revisionId !== (revision?.revisionId ?? (made.payload as ApprovePayload).reviewedDocument?.revisionId ?? (made.payload as ApprovePayload).artifactRevisionId)) throw new ConflictError("The review material belongs to another revision.");
    const presentation = evidence && await currentReviewPresentation(tx, companyId, evidence.workProductId, evidence.revisionId, evidence.assetId);
    const stage = presentation?.stage;
    const ownerView = presentation?.ownerView;
    if (stage?.review?.material === "preview" && (!draft.previewUrl || draft.revisionId !== revision?.revisionId)) {
      throw new ConflictError("This stage needs the preview of the current revision. Open it and supply its exact URL and revisionId in the review request.", { code: "review_material_required", revisionId: revision?.revisionId });
    }
    const scope = effect?.kind === "send_out" ? effect.scope : null;
    const operationLabel = scope && reviewDecisionLabel(made.payload as ApprovePayload);
    const nextStage = evidence && effectKind === "send_out" && !scope && !stage?.review?.authorizationLabel
      ? await nextStageOf(tx, { companyId, id: made.taskId, workProductId: evidence.workProductId }) : null;
    const review = evidence && ownerView && (effectKind === "complete_task" || effectKind === "send_out")
      ? { ...evidence, ownerView, effectKind, ...(stage?.review?.decisionScope && { decisionScope: stage.review.decisionScope }), ...(stage?.title ? { title: stage.title } : {}), ...(stage?.review ? { material: stage.review.material } : {}), authorizationLabel: operationLabel ?? stage?.review?.authorizationLabel ?? (nextStage ? `Approve and move to ${nextStage.name}` : "Approve this version"), previewUrl: draft.previewUrl ?? null } : undefined;
    const ids = fileIdsOfRequest(made.payload);
    const attachments = ids.length ? await tx.select({ id: artifacts.assetId }).from(artifacts)
      .where(and(eq(artifacts.companyId, companyId), inArray(artifacts.id, ids))) : [];
    const prior = (review || (made.payload as ApprovePayload).reviewedDocument) && await findRequestThreadBySource(tx, companyId, { kind: "interaction", id: made.id });
    const approvalPayload = made.payload as ApprovePayload;
    const decision = approvalPayload.checkpoint ?? approvalPayload.decisionKey;
    const existingThreadId = review ? await existingReviewThread(tx, companyId, review.workProductId, made.taskId, review.effectKind, decision) : undefined;
    const label = reviewDecisionLabel(approvalPayload);
    const subject = systemNotice && scope && label ? [label, review?.title ?? stage?.title ?? draft.subject, reviewDestination(scope)].filter(Boolean).join(" · ")
      : null;
    if (approvalPayload.amendment) {
      if (!draft.threadId) throw new ConflictError("Propose the amendment in the accepted decision's thread.");
      const proposal = approvalPayload.amendment;
      const prior = await assertAmendmentSource(tx, companyId, draft.threadId, proposal.baselineId);
      amendedBaseline(prior, proposal);
      const changeLines = (old: typeof prior.fields, updates: typeof proposal.fields) =>
        (updates ?? []).map(change => `${change.name}: ${old.find(item => item.name === change.name)?.value} → ${change.value}`);
      draft = { ...draft, body: [`Previously approved: ${prior.approved}`, `Proposed change: ${proposal.proposed}`,
        ...changeLines(prior.fields, proposal.fields), ...changeLines(prior.sections, proposal.sections),
        `Evidence: ${proposal.evidence}`, `If declined: ${proposal.ifDeclined}`].join("\n\n") };
    }
    const { threadId } = await publishAuthoredRequest(tx as Tx, { companyId, agentId, taskId: made.taskId, initiatingAgentId: approvalPayload.initiatingAgentId }, draft, {
      ...(subject ? { subject: subject.slice(0, 200) } : {}), amendmentBaselineId: approvalPayload.amendment?.baselineId,
      source: { kind: "interaction", id: made.id }, actions: interactionRequestActions(made).map(action => review && action.key === "approve" ? { ...action, label: review.authorizationLabel } : action), input, review, systemNotice,
      decision, threadId: draft.threadId ?? (prior ? prior.id : existingThreadId),
      attachments: [...attachments.flatMap(({ id }) => id ?? []), ...(review?.assetId ? [review.assetId] : [])],
    });
    if (made.kind !== "approve") return { ...made, requestThreadId: threadId };
    const attempt = await getOpenRequestAttempt(tx, threadId);
    if (!attempt || attempt.sourceId !== made.id) throw new ConflictError("The review request was not opened");
    const payload = { ...made.payload, requestAttemptId: attempt.id,
      ...(draft.expectedAttemptId && draft.expectedOwnerMessageId && { returnedFromReviewHandoff: {
        threadId, attemptId: draft.expectedAttemptId, ownerMessageId: draft.expectedOwnerMessageId,
      } }),
    };
    await repo.updateInteraction(tx, made.id, { payload }, "pending");
    if (!review) return { ...made, payload, requestThreadId: threadId };
    const gate = await reviewGate(tx, companyId, review.workProductId, made.taskId, review.effectKind, decision);
    if (scope && gate) await withdrawObsoleteDeliveryReviews(tx, companyId, review.workProductId, gate.key);
    await recordReadyReview(tx, {
      companyId, threadId, taskId: made.taskId, interactionId: made.id, ownerAgentId: agentId,
      workProductId: review.workProductId, revisionId: review.revisionId, effectKind: review.effectKind,
      gateKey: gate?.key ?? null,
    });
    return { ...made, payload, requestThreadId: threadId };
  }

  async function withReceipt(tx: Tx, companyId: string, result: TaskInteraction) {
    if (!result.requestThreadId || (result.status !== "accepted" && result.status !== "rejected")) return result;
    const [receipt] = await tx.select({ receiptId: requestThreadMessages.id, requestAttemptId: requestThreadAttempts.id })
      .from(requestThreadMessages).innerJoin(requestThreadAttempts, and(eq(requestThreadAttempts.threadId, result.requestThreadId),
        eq(requestThreadAttempts.sourceKind, "interaction"), eq(requestThreadAttempts.sourceId, result.id),
        sql`${requestThreadMessages.receipt}->>'attemptId' = ${requestThreadAttempts.id}::text`))
      .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadMessages.threadId, result.requestThreadId),
        sql`${requestThreadMessages.receipt}->>'kind' in ('approval', 'refusal')`)).orderBy(desc(requestThreadMessages.sequence)).limit(1);
    return { ...result, ...receipt };
  }

  async function unpublishedTaskApproval(tx: Tx, companyId: string, taskId: string, agentId: string, input: ApprovePayload) {
    if (input.independentPurpose || input.reviewScope || input.amendment) return null;
    const [latest, another] = await repo.unpublishedTaskApprovals(tx, companyId, taskId, agentId, input.checkpoint ?? null, input.subject);
    if (another) throw new ConflictError("Several older approvals share this task. Supply an independent purpose.");
    return latest?.row ?? null;
  }

  async function authoredApproval(tx: Tx, companyId: string, agentId: string, taskId: string, runId: string | null,
    input: ApprovePayload, draft: RequestMessageDraft, hooks: RequestHooks, command: unknown) {
    if (hooks.checkpoint) input = { ...input, checkpoint: hooks.checkpoint };
    await lockCompany(tx, companyId);
    const [task] = await tx.select({ recipient: mailRecipient, privateAgent: tasks.conversationAgentId }).from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
    const owner = await findAgent(tx, companyId, agentId);
    if (!task || !owner || owner.status !== "active" || (task.privateAgent && task.privateAgent !== agentId)) throw new NotFoundError("Source task not found");
    const slotOf = (payload: ApprovePayload) => [taskId, owner.teamId, task.recipient, payload.checkpoint,
      payload.reviewScope?.kind === "task_artifact" ? payload.reviewScope.artifactId : null,
      payload.independentPurpose].join(":");
    const slot = slotOf(input);
    const amendment = input.amendment;
    if (amendment && !draft.threadId) throw new ConflictError("Propose the amendment in the accepted decision's conversation.");
    const amendmentThread = amendment && draft.threadId ? await amendmentConversation(tx,
      { companyId, agentId, taskId }, draft.threadId, amendment.baselineId) : null;
    const binding = { kind: "task_decision", id: slot };
    const bound = await findRequestThreadBySource(tx, companyId, binding);
    const rows = await repo.authoredApprovals(tx, companyId, taskId, agentId);
    const sender = input.initiatingAgentId ?? agentId;
    const submissionHash = fingerprint({ draft, command });
    const [delivered] = await tx.select().from(requestDecisionDeliveries).where(and(
      eq(requestDecisionDeliveries.companyId, companyId), eq(requestDecisionDeliveries.deliveryKey, draft.deliveryKey)));
    if (delivered) {
      const prior = amendmentThread?.id === delivered.threadId
        ? await repo.findInteraction(tx, companyId, delivered.interactionId)
        : rows.find(({ row, threadId }) => threadId === delivered.threadId && row.id === delivered.interactionId)?.row;
      if (!prior || sender !== delivered.agentId) throw new NotFoundError("Conversation not found");
      if (delivered.fingerprint !== submissionHash) throw new ConflictError("Message delivery key already used");
      return withReceipt(tx, companyId, { ...repo.toTaskInteraction(prior), requestThreadId: delivered.threadId,
        ...(delivered.attemptId ? { requestAttemptId: delivered.attemptId } : {}),
        disposition: prior.status === "pending" ? "already_pending" : "already_closed" });
    }
    const replay = await priorInteraction(tx, companyId, agentId, taskId, draft, command, input.initiatingAgentId);
    if (replay) return replay;
    async function record(result: TaskInteraction, coverEdit?: typeof requestDecisionDeliveries.$inferInsert.coverEdit) {
      result = await withReceipt(tx, companyId, result);
      if (result.requestThreadId) await tx.insert(requestDecisionDeliveries).values({
        companyId, deliveryKey: draft.deliveryKey, agentId: sender, threadId: result.requestThreadId,
        interactionId: result.id, attemptId: result.requestAttemptId ?? null, fingerprint: submissionHash, coverEdit: coverEdit ?? null,
      });
      return result;
    }
    if (amendment && amendmentThread) {
      const previousMaterial = amendmentThread.baseline.material;
      let replacement: ApprovedMaterial | undefined;
      if (previousMaterial?.kind === "document") {
        if (!draft.document) throw new ValidationError("Include the complete proposed document in draft.document for an exact-material amendment.");
        replacement = { kind: "document", bodyDigest: bodyDigest(draft.document.body) };
      } else if (previousMaterial?.kind === "asset") {
        const files = fileIdsOfRequest(input);
        if (files.length !== 1) throw new ValidationError("Attach the one proposed replacement file to this amendment.");
        const [artifact] = await tx.select({ id: artifacts.id, assetId: artifacts.assetId }).from(artifacts)
          .where(and(eq(artifacts.companyId, companyId), eq(artifacts.id, files[0]!)));
        if (!artifact?.assetId) throw new ConflictError("The proposed replacement must be an available file.");
        replacement = { kind: "asset", artifactId: artifact.id, assetId: artifact.assetId };
      }
      if (replacement) input = { ...input, amendmentMaterial: replacement };
      const history = await tx.select({ row: taskInteractions, attempt: requestThreadAttempts }).from(requestThreadAttempts)
        .innerJoin(taskInteractions, and(eq(taskInteractions.companyId, companyId), eq(requestThreadAttempts.sourceKind, "interaction"),
          sql`${requestThreadAttempts.sourceId} = ${taskInteractions.id}::text`))
        .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
        .where(and(eq(requestThreadAttempts.threadId, amendmentThread.id),
          sql`${taskInteractions.payload} #>> '{amendment,baselineId}' = ${amendment.baselineId}`))
        .orderBy(desc(requestThreadMessages.sequence));
      const previous = history.find(({ row }) => isDeepStrictEqual(row.payload.amendment, amendment) && isDeepStrictEqual(row.payload.amendmentMaterial, replacement));
      if (previous && !draft.expectedOwnerMessageId) {
        return record({ ...repo.toTaskInteraction(previous.row), requestThreadId: amendmentThread.id, requestAttemptId: previous.attempt.id,
          disposition: previous.row.status === "pending" ? "already_pending" : "already_closed" });
      }
      const baseline = await assertAmendmentSource(tx, companyId, amendmentThread.id, amendment.baselineId);
      amendedBaseline(baseline, amendment);
      if (baseline.workProductId) {
        const work = await findWorkProduct(tx, companyId, baseline.workProductId, { lock: true });
        if (!work || work.closedAt || work.sentOutAt) throw new ConflictError("The work has already finished. Its historical decision cannot be amended.");
      }
      const open = await getOpenRequestAttempt(tx, amendmentThread.id);
      if (open || hooks.replacesAttemptId) {
        if (open?.id !== hooks.replacesAttemptId || !open?.sourceId || !history.some(item => item.attempt.id === open.id)) {
          throw new ConflictError("Read the open amendment before replacing it.");
        }
        await closeRequestAttemptForSource(tx, companyId, { kind: "interaction", id: open.sourceId }, "superseded", "replaced");
        await repo.updateInteraction(tx, open.sourceId, { status: "withdrawn", resolvedAt: new Date() }, "pending");
      }
      const made = await requestApprovalWithin(tx, companyId, taskId, input, { kind: "agent", id: agentId }, runId);
      await hooks.after?.(tx, made);
      const published = await publishInteraction(tx, companyId, agentId, made, draft, command);
      const attempt = await getOpenRequestAttempt(tx, amendmentThread.id);
      return record({ ...published, ...(attempt && { requestAttemptId: attempt.id }) });
    }
    const addressed = draft.threadId ? rows.find(({ threadId }) => threadId === draft.threadId) : undefined;
    if (draft.threadId && !addressed) throw new NotFoundError("Conversation not found");
    if (bound && draft.threadId && draft.threadId !== bound.id) throw new ConflictError("This decision belongs to another conversation");
    const legacy = !bound && !addressed ? rows.filter(({ row }) => slotOf(row.payload as ApprovePayload) === slot) : [];
    if (new Set(legacy.map(row => row.threadId)).size > 1) {
      throw new ConflictError("Several existing decisions share this task. Name the conversation or supply an independent purpose.");
    }
    const existing = addressed ?? (bound ? rows.find(({ threadId }) => threadId === bound.id) : legacy[0]);
    if (bound && !existing) throw new NotFoundError("Conversation not found");
    if (existing && draft.expectedOwnerMessageId && draft.expectedAttemptId) {
      const original = existing.row.payload as ApprovePayload;
      if (!input.decisionScope) input = { ...input, decisionScope: original.decisionScope ?? (original.reviewedDocument ? "exact_material" : "direction") };
      if (!original.subject || original.subject.kind === "unrenderable") {
        const [attempt] = await tx.select({ messageId: requestThreadAttempts.messageId }).from(requestThreadAttempts)
          .where(and(eq(requestThreadAttempts.threadId, existing.threadId), eq(requestThreadAttempts.id, draft.expectedAttemptId)));
        if (attempt) input = { ...input, decisionTermsMessageId: original.decisionTermsMessageId ?? attempt.messageId };
      }
    }
    if (existing && existing.row.payload.decisionKey && typeof existing.row.payload.decisionKey === "string") {
      if (draft.expectedOwnerMessageId && input.decisionKey && input.decisionKey !== existing.row.payload.decisionKey) {
        throw new ConflictError("Return the original decision key. A different decision needs its own request.", { code: "inapplicable_review_return", reason: "decision_key", threadId: draft.threadId, attemptId: draft.expectedAttemptId });
      }
      input = { ...input, decisionKey: existing.row.payload.decisionKey };
    }
    if (existing) {
      const locked = await repo.lockInteraction(tx, companyId, existing.row.id);
      if (!locked) throw new ConflictError("The approval no longer exists");
      existing.row = locked;
    }
    const open = existing && await getOpenRequestAttempt(tx, existing.threadId);
    // A fresh submission of the same attached document supersedes the
    // obsolete attempt. Delivery retries returned above must keep their pin.
    const prior = existing?.row.payload as ApprovePayload | undefined;
    if (existing && open && !draft.threadId && prior?.effect?.kind === "complete_task" &&
        input.effect?.kind === "complete_task" && input.reviewedDocument &&
        prior.reviewedDocument?.documentId === input.reviewedDocument.documentId &&
        prior.reviewedDocument.revisionId !== input.reviewedDocument.revisionId) {
      draft = { ...draft, threadId: existing.threadId, expectedAttemptId: open.id };
      hooks = { ...hooks, replacesAttemptId: open.id };
    }
    if (hooks.replacesAttemptId && (!draft.threadId || open?.id !== hooks.replacesAttemptId || open.sourceId !== existing?.row.id || existing?.row.status !== "pending")) {
      throw new ConflictError("The approval you are replacing is no longer open");
    }
    if (hooks.replacesAttemptId && existing && open) {
      const previous = existing.row.payload as ApprovePayload;
      const [message] = await tx.select().from(requestThreadMessages).where(eq(requestThreadMessages.id, open.messageId));
      const structured = !!(input.subject || input.reviewedDocument || draft.document || input.attachments?.length);
      const material = (v: ApprovePayload) => [v.subject, v.reviewedDocument, v.artifactRevisionId, v.attachments, v.reviewScope, v.decisionScope, v.amendment, v.detail];
      if (bound && message && isDeepStrictEqual(material(previous), material(input)) &&
          isDeepStrictEqual(message.sharedDocument, draft.document ?? null) && (structured || message.body === draft.body)) {
        const coverEdit = { previousSubject: bound.subject, previousBody: message.body, subject: draft.subject, body: draft.body };
        await tx.update(requestThreads).set({ subject: draft.subject }).where(eq(requestThreads.id, existing.threadId));
        await tx.update(requestThreadMessages).set({ body: draft.body }).where(eq(requestThreadMessages.id, open.messageId));
        return record({ ...repo.toTaskInteraction(existing.row), requestThreadId: existing.threadId, requestAttemptId: open.id,
          disposition: "already_pending" }, coverEdit);
      }
    }
    if (existing && !hooks.replacesAttemptId) {
      if (existing.row.status === "pending" && open?.sourceId === existing.row.id) {
        let interaction = repo.toTaskInteraction(existing.row);
        if (!existing.row.payload.decisionKey && input.decisionKey) interaction = await repo.claimApprovalDecision(tx, interaction, slot, input.decisionKey);
        return record({ ...interaction, requestThreadId: existing.threadId, requestAttemptId: open.id, disposition: "already_pending" });
      }
      const run = runId && existing.row.resolvedAt ? await findRun(tx, companyId, runId) : null;
      const beforeAnswer = run && existing.row.resolvedAt && (run.startedAt ?? run.createdAt) < existing.row.resolvedAt;
      if (existing.row.result?.handoffDisposition || existing.row.status === "accepted" || (beforeAnswer && !draft.expectedOwnerMessageId) || (!draft.threadId && existing.row.status !== "pending")) {
        return record({ ...repo.toTaskInteraction(existing.row), requestThreadId: existing.threadId, disposition: "already_closed" });
      }
    }
    if (hooks.replacesAttemptId && existing) {
      // Preserve the original material in history. A stale approval click must see a closed source as well as a closed attempt.
      await closeRequestAttemptForSource(tx, companyId, { kind: "interaction", id: existing.row.id }, "superseded", "replaced");
      await repo.updateInteraction(tx, existing.row.id, { status: "withdrawn", resolvedAt: new Date() }, "pending");
    }
    if (input.effect?.kind === "complete_task" && !existing) {
      const task = await findTask(tx, companyId, taskId);
      if (!task || task.status === "cancelled" || task.status === "done") {
        throw new ConflictError("This assignment is closed. Deliver the result without reopening the task for review.");
      }
    }
    const unpublished = !existing && !input.effect && await unpublishedTaskApproval(tx, companyId, taskId, agentId, input);
    if (unpublished && unpublished.status !== "pending") {
      return { ...repo.toTaskInteraction(unpublished), disposition: "already_closed" as const };
    }
    let made: TaskInteraction;
    if (unpublished) {
      await refreshApprovalWithin(tx, companyId, unpublished.id, input);
      made = repo.toTaskInteraction((await repo.findInteraction(tx, companyId, unpublished.id))!);
    } else if (existing?.row.status === "change_requested" && draft.threadId) {
      made = await reopenWithin(tx, companyId, existing.row.id, { title: input.title, payload: input });
    } else {
      made = await requestApprovalWithin(tx, companyId, taskId, input, { kind: "agent", id: agentId }, runId);
    }
    const claimed = await repo.claimApprovalDecision(tx, made, slot, input.decisionKey);
    await hooks.after?.(tx, claimed);
    const published = await publishInteraction(tx, companyId, agentId, claimed, draft, command);
    if (published.requestThreadId && !bound) {
      await tx.insert(requestThreadSources).values({ companyId, threadId: published.requestThreadId, sourceKind: binding.kind, sourceId: binding.id });
    }
    const attempt = published.requestThreadId && await getOpenRequestAttempt(tx, published.requestThreadId);
    return record(attempt ? { ...published, requestAttemptId: attempt.id } : published);
  }

  return {
    requestApprovalWithin,
    publishExistingReviewWithin: publishInteraction,
    documentReviewTarget: (actor: RequestThreadActor, id: string) => db.transaction(tx => discoverDocumentReview(tx, actor, id)),
    async startFeedbackRework(author: { companyId: string; agentId: string; taskId: string | null },
      draft: RequestMessageDraft & { threadId: string }) {
      const { companyId, agentId } = author;
      if (!draft.expectedOwnerMessageId || !draft.expectedAttemptId) throw new ValidationError("Identify the feedback message and its attempt.");
      const afterCommit: InteractionTransaction["afterCommit"] = [];
      const result = await retryOnLockConflict(() => db.transaction(async tx => {
        afterCommit.length = 0;
        const prior = await priorAuthoredRequest(tx, author, draft, null);
        const [attempt] = await tx.select().from(requestThreadAttempts).where(and(eq(requestThreadAttempts.id, draft.expectedAttemptId!),
          eq(requestThreadAttempts.threadId, draft.threadId)));
        const row = attempt?.sourceKind === "interaction" && attempt.sourceId && await repo.lockInteraction(tx, companyId, attempt.sourceId);
        const [thread] = await tx.select().from(requestThreads).where(and(eq(requestThreads.id, draft.threadId),
          eq(requestThreads.companyId, companyId), eq(requestThreads.ownerAgentId, agentId))).for("update");
        if (!row || !thread || thread.sourceTaskId !== author.taskId) throw new NotFoundError("Conversation not found");
        const [message] = await tx.select().from(requestThreadMessages).where(and(eq(requestThreadMessages.id, draft.expectedOwnerMessageId!),
          eq(requestThreadMessages.threadId, thread.id)));
        if (message?.receipt?.kind !== "feedback" || message.receipt.attemptId !== attempt.id || message.sender.kind !== "user") throw new ConflictError("Read the original feedback before starting rework.");
        const commandKey = and(eq(requestThreadCommands.companyId, companyId), eq(requestThreadCommands.threadId, thread.id),
          eq(requestThreadCommands.deliveryKey, message.deliveryKey));
        const [command] = await tx.select({ answer: sql<string | null>`${requestThreadCommands.result}->>'reworkMessageId'` })
          .from(requestThreadCommands).where(commandKey).for("update");
        if (!command) throw new ConflictError("The feedback delivery receipt is missing.");
        if (command.answer) return { threadId: thread.id, messageId: command.answer };
        const handoff = thread.handoff;
        if (prior || handoff?.intent !== "feedback" || handoff.ownerMessageId !== message.id || handoff.attemptId !== attempt.id ||
          row.status !== "answered" || await getOpenRequestAttempt(tx, thread.id))
          throw new ConflictError("This feedback has been replaced. Read the current request.");
        const reviewed = handoff.documentReview;
        const seen = reviewed?.reviewerRevisionId ?? message.receipt.revisionId;
        await assertFeedbackRevision(tx, row, attempt, seen);
        const reply = await publishAuthoredRequest(tx, author, draft);
        await tx.update(requestThreads).set({ handoff: { ...handoff, intent: "request_changes" } }).where(eq(requestThreads.id, thread.id));
        const feedbackHandoff = { threadId: thread.id, ownerAgentId: agentId, subject: thread.subject, sourceTaskId: row.taskId,
          attemptId: attempt.id, messageId: message.id, intent: "request_changes" as const, body: message.body, revisionId: seen ?? undefined };
        await decideApprove(companyId, row.id, "revision_requested", message.body, { kind: "user", id: message.sender.id },
          { shownAttemptId: attempt.id, shownRevision: seen ?? undefined }, { tx, afterCommit, feedbackHandoff, ...(reviewed && { documentReview: reviewed }) });
        await tx.update(requestThreadCommands).set({ result: sql`jsonb_set(${requestThreadCommands.result}, '{reworkMessageId}', to_jsonb(${reply.messageId}::text))` }).where(commandKey);
        return { threadId: thread.id, messageId: reply.messageId };
      }));
      for (const finish of afterCommit) await finish();
      return result;
    },
    async requestThreadChangesWithin(scope: InteractionTransaction, actor: RequestThreadActor, id: string, attemptId: string, note: string, submissionId: string) {
      const by: Actor = { kind: "user", id: actor.userId };
      const { target } = await discoverDocumentReview(scope.tx, actor, id);
      if (target) {
        return submitDocumentReview(scope.tx, actor, id, {
          submissionId, attemptId, revisionId: target.revisionId, outcome: "request_revision", note, body: target.body, comments: [],
        }, async documentReview => (await decideApprove(actor.companyId, id, "revision_requested", note, by,
          { shownRevision: documentReview.reviewerRevisionId, shownAttemptId: attemptId }, { ...scope, documentReview }))!);
      }
      return decideApprove(actor.companyId, id, "revision_requested", note, by, { shownAttemptId: attemptId }, scope);
    },
    submitDocumentReview: (actor: RequestThreadActor, id: string, input: DocumentReviewSubmit) => retryOnLockConflict(async () => {
      const afterCommit: InteractionTransaction["afterCommit"] = [];
      const result = await db.transaction(tx => submitDocumentReview(tx, actor, id, input, async documentReview =>
        (await decideApprove(actor.companyId, id, input.outcome === "approve" ? "approved" : "revision_requested",
          input.note ?? "", { kind: "user", id: actor.userId },
          { shownRevision: documentReview.reviewerRevisionId, shownAttemptId: input.attemptId ?? undefined },
          { tx, afterCommit, documentReview }))!));
      for (const callback of afterCommit) await callback();
      return result;
    }),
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
     * note, so its ask leaves the request with the agent (2026-11-21, MYORGA-646). Repeated authored asks
     * reuse the pending decision. A replacement names the attempt whose material the boss previously saw.
     */
    async requestFromAgent(companyId: string, submittingAgentId: string, taskId: string, runId: string | null, submitted: ApproveRequestInput, hooks: RequestHooks = {}): Promise<TaskInteraction> {
      // A request that finishes or sends out the work shows its file. The file must be the one it names (MYORGA-801).
      const kind = submitted.effect?.kind;
      const command = hooks.command ?? { input: submitted, checkpoint: hooks.checkpoint, replacesAttemptId: hooks.replacesAttemptId };
      return retryOnLockConflict(() => db.transaction(async (tx) => {
        let input = submitted;
        let agentId = submittingAgentId;
        if (input.amendment && (!hooks.draft?.threadId || input.effect)) throw new ConflictError("Propose an amendment in the accepted decision's conversation.");
        // Permission and task-document review share a decision owner. Product
        // gates and send-out effects keep their own scoped authorization.
        const taskReview = kind === "complete_task" && hooks.command?.kind === "review" &&
          !input.reviewScope && !!hooks.draft && !hooks.draft.threadId;
        if (!input.effect || taskReview) {
          // Legacy submissions without a message share the assignment lock with authored sends.
          await lockCompany(tx, companyId);
          const task = await lockTask(tx, companyId, taskId);
          if (task?.assigneeKind === "agent" && task.assigneeId && task.assigneeId !== agentId && !task.conversationAgentId) {
            const assignee = await findAgent(tx, companyId, task.assigneeId);
            const author = await findAgent(tx, companyId, agentId);
            const [lead] = author?.teamId && author.teamId === assignee?.teamId ? await tx.select({ id: teams.leadAgentId }).from(teams)
              .where(and(eq(teams.companyId, companyId), eq(teams.id, author.teamId))) : [];
            if (assignee?.status === "active" && author?.status === "active" && assignee.teamId === author.teamId &&
                (lead?.id === author.id || assignee.reportsToAgentId === author.id || (task.createdByKind === "agent" && task.createdById === author.id))) {
              input = { ...input, initiatingAgentId: author.id };
              agentId = assignee.id;
            } else if (hooks.draft && !hooks.checkpoint) {
              throw new ForbiddenError("Only the assignee or its supervisor can submit this task's decision.");
            }
          }
        }
        await hooks.validateScope?.(tx);
        if (!input.effect && input.subject?.kind === "document") {
          await requireIndependentReviewTask(tx, companyId, await findTask(tx, companyId, taskId));
        }
        if (!input.effect && input.subject?.kind === "document" && input.subject.documentId) {
          const [canonical] = await tx.select({ id: documents.id }).from(documents).where(and(
            eq(documents.companyId, companyId), eq(documents.id, input.subject.documentId),
            eq(documents.ownerKind, "work_product"), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)));
          if (canonical) throw new ConflictError("Use request_review with a product_checkpoint scope and the current revision for this deliverable.");
        }
        const isReview = kind === "complete_task" || kind === "send_out";
        const threadId = hooks.draft?.threadId;
        let revision = isReview && threadId ? await currentDeliverableRevisionOfTask(tx, companyId, taskId) : null;
        const findOwn = () => threadId && revision && kind
          ? repo.findApprovalForReviewThread(tx, companyId, taskId, agentId, kind, threadId, revision.revisionId, input.checkpoint ?? input.decisionKey ?? null)
          : repo.findOpenOwnApprove(tx, companyId, taskId, agentId, kind ?? null, isReview ? input.checkpoint ?? input.decisionKey ?? null : undefined);
        if (isReview) input = await withShownRevision(tx, companyId, input);
        const findPending = async () => {
          const effect = input.effect;
          if (isReview && input.revisionId && (effect?.kind === "send_out" || effect?.kind === "complete_task")) {
            const productId = (await findTask(tx, companyId, taskId))?.workProductId;
            const thread = productId && await existingReviewThread(tx, companyId, productId, taskId, effect.kind, input.checkpoint ?? input.decisionKey);
            const gate = thread && await reviewForThread(tx, companyId, thread);
            if (gate && gate.taskId === taskId && (!threadId || threadId === gate.threadId)) {
              const row = await repo.findInteraction(tx, companyId, gate.interactionId);
              if (row && (row.status === "pending" || row.status === "change_requested") && (!threadId || row.payload.revisionId === input.revisionId)) return row;
            }
          }
          const candidate = await findOwn();
          const previous = candidate?.payload.effect as ApprovePayload["effect"];
          if (effect?.kind === "send_out" && previous?.kind === "send_out" && !isDeepStrictEqual(effect.scope, previous.scope)) return null;
          return candidate;
        };
        if (isReview) {
          const pending = await findPending();
          if (pending) await repo.lockInteraction(tx, companyId, pending.id);
          revision = await currentDeliverableRevisionOfTask(tx, companyId, taskId, { lock: true });
        }
        if (input.reviewScope?.kind === "product_checkpoint" && (!revision || hooks.draft?.revisionId !== revision.revisionId)) {
          throw new ConflictError("Read the current deliverable and supply its revisionId in the review draft.", { revisionId: revision?.revisionId });
        }
        if (isReview && (!hooks.draft || !revision)) {
          const [stage] = await tx.select({ review: pipelineStages.review }).from(tasks)
            .innerJoin(workProducts, eq(workProducts.id, tasks.workProductId))
            .innerJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
            .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
          if (stage?.review?.material === "preview") throw new ConflictError("Prepare the preview for the current revision and send an authored review with its URL.", { code: "review_material_required" });
        }
        const prior = input.effect && await priorInteraction(tx, companyId, agentId, taskId, hooks.draft, command, input.initiatingAgentId);
        if (prior) return prior;
        const targetThreadId = threadId ?? (isReview && revision && kind
          ? await existingReviewThread(tx, companyId, revision.workProductId, taskId, kind, input.checkpoint ?? input.decisionKey) : undefined);
        const [target] = targetThreadId ? await tx.select({ handoff: requestThreads.handoff }).from(requestThreads)
          .where(and(eq(requestThreads.companyId, companyId), eq(requestThreads.id, targetThreadId))).for("update") : [];
        if ((target?.handoff && (threadId !== targetThreadId || hooks.draft?.expectedAttemptId !== target.handoff.attemptId ||
          hooks.draft.expectedOwnerMessageId !== target.handoff.ownerMessageId)) ||
          (hooks.draft?.expectedOwnerMessageId && !target?.handoff)) {
          throw new ConflictError("Read the latest owner message before returning this decision.", { code: "stale_review_return", threadId: targetThreadId, attemptId: hooks.draft?.expectedAttemptId });
        }
        if (isReview && hooks.command?.kind === "review" && !revision) {
          const attached = await taskReviewDocuments(tx, companyId, taskId);
          const selectedId = hooks.draft?.revisionId;
          if (!selectedId && attached.length > 1) throw new ValidationError("Choose the attached document to review. Give its current revision ID in draft.revisionId.");
          const selected = selectedId ? attached.find(doc => doc.revisionId === selectedId) : attached[0];
          if (selectedId && !selected) throw new ConflictError("This revision is not current on a document attached to the task.");
          if (selected) {
            await requireAttachable(tx, companyId, [selected.documentId], { kind: "agent", id: agentId });
            input = { ...input, reviewedDocument: selected };
          }
        }
        if (kind === "complete_task") await assertVersionMediaWithin(tx, companyId, taskId);
        if (kind === "send_out") await assertSignOffMediaWithin(tx, companyId, taskId);
        await assertRequestFilesWithin(tx, companyId, taskId, submittingAgentId, input);
        await hooks.before?.(tx);
        if (taskReview && input.reviewedDocument && hooks.draft && !revision) {
          return authoredApproval(tx, companyId, agentId, taskId, runId, input, hooks.draft, hooks, command);
        }
        if (!input.effect && hooks.draft) {
          const source = await pinApprovalSubject(tx, companyId, taskId, input);
          if (source) {
            if (!source.attached) throw new ConflictError("Use request_review with a product_checkpoint scope for this deliverable.");
            await requireAttachable(tx, companyId, [source.pin.documentId], { kind: "agent", id: submittingAgentId });
            input = { ...input, reviewedDocument: source.pin };
          }
          return authoredApproval(tx, companyId, agentId, taskId, runId, input, hooks.draft, hooks, command);
        }
        if (!input.effect && !hooks.draft) {
          if (hooks.checkpoint) input = { ...input, checkpoint: hooks.checkpoint };
          const published = (await repo.authoredApprovals(tx, companyId, taskId, agentId)).filter(({ row }) =>
            row.payload.checkpoint === input.checkpoint && row.payload.independentPurpose === input.independentPurpose &&
            isDeepStrictEqual(row.payload.reviewScope, input.reviewScope) && isDeepStrictEqual(row.payload.subject, input.subject));
          if (new Set(published.map(item => item.threadId)).size > 1) {
            throw new ConflictError("Several existing decisions share this task. Name the conversation in a draft.");
          }
          const latest = published[0];
          if (latest) {
            const row = await repo.lockInteraction(tx, companyId, latest.row.id);
            if (!row) throw new ConflictError("The approval no longer exists");
            const attempt = await getOpenRequestAttempt(tx, latest.threadId);
            return withReceipt(tx, companyId, { ...repo.toTaskInteraction(row), requestThreadId: latest.threadId,
              ...(attempt?.sourceId === row.id && { requestAttemptId: attempt.id }),
              disposition: row.status === "pending" ? "already_pending" : "already_closed" });
          }
        }
        if (isReview && revision && hooks.draft && (!threadId || input.reviewScope?.kind === "product_checkpoint")) {
          const existing = await findPending();
          if (existing?.status === "pending" && existing.payload.revisionId === revision.revisionId) {
            const mapping = await findRequestThreadBySource(tx, companyId, { kind: "interaction", id: existing.id });
            const attempt = mapping && await getOpenRequestAttempt(tx, mapping.id);
            const presentation = attempt?.review?.ownerView && await currentReviewPresentation(tx, companyId, revision.workProductId,
              revision.revisionId, attempt.review.assetId);
            if ((!presentation || (isDeepStrictEqual(presentation.ownerView, attempt?.review?.ownerView) && presentation.stage?.review?.decisionScope === attempt?.review?.decisionScope)) &&
              (!threadId || threadId === mapping?.id) && attempt?.sourceId === existing.id && attempt.review?.revisionId === revision.revisionId &&
              attempt.review.effectKind === kind && attempt.review.previewUrl === (hooks.draft.previewUrl ?? null)) {
              const [opening, later] = await tx.select({ sender: requestThreadMessages.sender }).from(requestThreadMessages)
                .where(eq(requestThreadMessages.threadId, attempt.threadId)).limit(2);
              if (!later && opening?.sender.kind === "system" && (!input.initiatingAgentId || input.initiatingAgentId === agentId)) {
                await authorPendingNotice(tx, { companyId, agentId, taskId }, hooks.draft, attempt.threadId, attempt.id, { input: command });
              } else if (threadId && hooks.draft.expectedAttemptId === attempt.id && !hooks.draft.expectedOwnerMessageId) {
                const [message] = await tx.select().from(requestThreadMessages).where(eq(requestThreadMessages.id, attempt.messageId));
                if (!message || !mapping || !isDeepStrictEqual(message.sharedDocument, hooks.draft.document ?? null)) {
                  throw new ConflictError("Changing the review material requires a replacement attempt.");
                }
                // A delivery scope has an authoritative subject which discloses its destination and account.
                const subject = input.effect?.kind === "send_out" && input.effect.scope ? mapping.subject : hooks.draft.subject;
                const coverEdit = { previousSubject: mapping.subject, previousBody: message.body, subject, body: hooks.draft.body };
                await tx.update(requestThreads).set({ subject }).where(eq(requestThreads.id, attempt.threadId));
                await tx.update(requestThreadMessages).set({ body: hooks.draft.body }).where(eq(requestThreadMessages.id, attempt.messageId));
                await tx.insert(requestDecisionDeliveries).values({ companyId, deliveryKey: hooks.draft.deliveryKey, threadId: attempt.threadId,
                  agentId: input.initiatingAgentId ?? agentId, interactionId: existing.id, attemptId: attempt.id, coverEdit,
                  fingerprint: fingerprint({ draft: hooks.draft, command }) });
              }
              return { ...repo.toTaskInteraction(existing), requestThreadId: attempt.threadId, requestAttemptId: attempt.id, disposition: "already_pending" };
            }
          }
        }
        const made = await (async () => {
          const open = input.effect ? await findPending() : await unpublishedTaskApproval(tx, companyId, taskId, agentId, input);
          if (open && open.status !== "pending" && open.status !== "change_requested") {
            return { ...repo.toTaskInteraction(open), disposition: "already_closed" as const };
          }
          if (open?.status === "change_requested") {
            const run = runId && open.resolvedAt ? await findRun(tx, companyId, runId) : null;
            if (!hooks.draft?.expectedOwnerMessageId && run?.startedAt && open.resolvedAt && run.startedAt < open.resolvedAt) return repo.toTaskInteraction(open);
            return reopenWithin(tx, companyId, open.id, { title: input.title, payload: input });
          }
          if (open) {
            await refreshApprovalWithin(tx, companyId, open.id, input);
            return repo.toTaskInteraction((await repo.findInteraction(tx, companyId, open.id))!);
          }
          return requestApprovalWithin(tx, companyId, taskId, input, { kind: "agent", id: agentId }, runId);
        })();
        if (made.disposition === "already_closed") return made;
        await hooks.after?.(tx, made);
        if (input.reviewedDocument && !hooks.draft && hooks.command?.kind === "review") {
          return publishInteraction(tx, companyId, agentId, made, {
            subject: input.title, body: hooks.command.summary, deliveryKey: newId(),
          }, command, true);
        }
        return publishInteraction(tx, companyId, agentId, made, hooks.draft, command);
      }));
    },
    /** Approve only when the row is still pending under its lock. Null when it is not, and nothing changes. */
    approveIfStillPending: (companyId: string, id: string, note: string, by: Actor) => decideApprove(companyId, id, "approved", note, by, { onlyIfPending: true }),

    /**
     * A rule change left nothing that holds this request, so the system approves it. It takes the path of a person's
     * yes, so each act runs once, and a tool call runs outside the lock. The note says that a rule change released it. No decision counts on a rule.
     * `rejected` refuses a held tool call that a tool setting now blocks, with the note as the reason.
     */
    async releaseByRule(companyId: string, id: string, note: string, next: "approved" | "rejected" = "approved"): Promise<TaskInteraction | null> {
      const found = await repo.findInteraction(db, companyId, id);
      if (!found || found.kind !== "approve" || found.status !== "pending") return null;
      return decideApprove(companyId, id, next, note, SYSTEM_ACTOR, { onlyIfPending: true, releasedByRule: true });
    },
    /** The person sends an `approve` request back with a note. The agent that asked is woken with the note. */
    requestChange: async (companyId: string, id: string, input: InteractionRequestChange, by: Actor) => (await decideApprove(companyId, id, "revision_requested", input.note, by, { shownAttemptId: input.shownAttemptId }))!,
    provider,

    /**
     * The agent door: a key, and the run only when the header named one.
     *
     * A question with `blocksTask: false` puts no sentence on the task, so the agent goes on with the work. The boss
     * sees the question in Waiting on you like any other, and the answer wakes the agent on the task.
     */
    async ask(companyId: string, agentId: string, taskId: string, runId: string | null, input: InteractionCreate, hooks: RequestHooks = {}): Promise<TaskInteraction> {
      await assertRequestFilesWithin(db, companyId, taskId, agentId, input.payload);
      return retryOnLockConflict(() => db.transaction(async (tx) => {
        const prior = await priorInteraction(tx, companyId, agentId, taskId, hooks.draft, { input, checkpoint: hooks.checkpoint });
        if (prior) return prior;
        await hooks.before?.(tx);
        const task = await lockTask(tx, companyId, taskId);
        if (!task) throw new NotFoundError("Task not found", { taskId });
        if (task.status === "done" || task.status === "cancelled") {
          throw new ConflictError("This task has closed. If the answer still matters, ask on the active task that needs it.", { code: "task_closed", taskId });
        }
        if (task.businessFunctionId && input.kind === "questions" && !interactionHoldsTask(input.payload) && !hooks.checkpoint && !hooks.replacesAttemptId) {
          await checkOptionalAsk(tx, companyId, task.businessFunctionId, agentId);
        }
        // The agent asks properly now, so the question its own block made on this task goes.
        const fromBlock = (input.payload as { fromBlock?: unknown }).fromBlock === true;
        if (fromBlock) {
          await lockCompany(tx, companyId);
          if (await findAgentAccessRequestForTask(tx, companyId, taskId, agentId)) {
            throw new ConflictError("The account request already gives the boss a way to connect it", { code: "typed_access_pending" });
          }
          const existing = await repo.findPendingForTask(tx, companyId, taskId);
          if (existing) return repo.toTaskInteraction(existing);
        } else await repo.withdrawBlockQuestion(tx, companyId, taskId, agentId);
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
          idempotencyKey: hooks.draft ? null : runId ? `${runId}:${input.title}` : null,
          delivery: "not_applicable",
        });
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: "agent", actorId: agentId, kind: "question_asked", data: { interactionId: row.id, kind: input.kind, title: input.title } });
        // A question that holds a blocked task takes the place of the words of the block: the task waits on the boss now.
        if (interactionHoldsTask(row.payload)) await deps.governance.release(tx, { companyId, taskId, codes: ["agent_blocked"], resolvedBy: "superseded" });
        else await deps.governance.recompute(tx, companyId, taskId);
        const made = repo.toTaskInteraction(row);
        await hooks.after?.(tx, made);
        return publishInteraction(tx, companyId, agentId, made, hooks.draft, { input, checkpoint: hooks.checkpoint });
      }));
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

    /** A conversation reply hands off the turn without answering any structured question or authorizing an effect. */
    async prepareApprovalForThread(companyId: string, id: string) {
      const row = await repo.findInteraction(db, companyId, id);
      if (row?.status !== "pending" || row.kind !== "approve" || !deps.effects.prepareBeforeDecision) return undefined;
      const effect = (row.payload as unknown as ApprovePayload).effect;
      if (!effect || effect.kind === "run_tool_call") return undefined;
      return { effect, prepared: await deps.effects.prepareBeforeDecision(companyId, effect) };
    },

    async lockSourceForThread(tx: Tx, companyId: string, id: string, reject: boolean) {
      // The legacy reject path locks the connected access request before this interaction.
      if (reject && deps.setup) await deps.setup.lockDeclineWithin(tx, companyId, id);
      return repo.lockInteraction(tx, companyId, id);
    },

    async answerByThreadReplyWithin(tx: Tx, row: repo.InteractionRow, by: Actor, messageId: string): Promise<void> {
      if (row.status !== "pending") throw new ConflictError("The request is no longer open");
      const payload = row.payload as { setup?: unknown; effect?: { kind?: string } };
      // These source rows also carry an underlying obligation. Keep them for authorized setup/native evidence,
      // and let the attempt close so another tab cannot treat the old conversation as an approval.
      if (payload.setup === true || payload.effect?.kind === "run_tool_call") return;
      await repo.updateInteraction(tx, row.id, {
        status: "answered", result: { requestMessageId: messageId }, resolvedByKind: by.kind,
        resolvedById: by.id, resolvedAt: new Date(), delivery: "not_applicable",
      });
      if (interactionHoldsTask(row.payload)) {
        if (row.kind !== "approve" && row.requestedByAgentId && (row.payload as { setup?: unknown }).setup !== true) await releaseAgentTask(tx, row, by);
        else await deps.governance.release(tx, { companyId: row.companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "operator" });
      }
    },

    async actOnInteractionWithin(
      scope: InteractionTransaction, row: repo.InteractionRow,
      decision: { kind: "accept"; input: InteractionAccept } | { kind: "reject"; input: InteractionReject } | { kind: "respond"; input: InteractionRespond } | { kind: "verdicts"; input: InteractionVerdicts },
      by: Actor,
    ): Promise<TaskInteraction> {
      const { companyId, id } = row;
      if (decision.kind === "verdicts") return resolve(companyId, id, "answered", { verdicts: decision.input.verdicts }, by, undefined, scope);
      if (decision.kind === "respond") return resolve(companyId, id, "answered", { answers: decision.input.answers }, by, undefined, scope);
      if (decision.kind === "reject") {
        if (row.kind === "approve") return (await decideApprove(companyId, id, "rejected", decision.input.reason, by, { shownAttemptId: decision.input.shownAttemptId }, scope))!;
        return resolve(companyId, id, "rejected", { reason: decision.input.reason }, by, undefined, scope);
      }
      const input = decision.input;
      if (row.kind === "approve") {
        return (await decideApprove(companyId, id, "approved", input.note ?? "", by, { shownRevision: input.shownRevision, shownAttemptId: input.shownAttemptId }, scope))!;
      }
      return resolve(companyId, id, "accepted", {
        ...(input.selectedOptionIds ? { selectedOptionIds: input.selectedOptionIds } : {}),
        ...(input.selectedClientKeys ? { selectedClientKeys: input.selectedClientKeys } : {}),
        ...(input.note ? { note: input.note } : {}),
      }, by, createSuggested(input.selectedClientKeys), scope);
    },

    /**
     * A setup request that something else answered, such as a saved sign-in. It closes with no wake and no hook.
     */
    async settleWithin(tx: Executor, companyId: string, id: string, status: "accepted" | "rejected", result: Record<string, unknown>, by: Actor): Promise<void> {
      const row = await repo.lockInteraction(tx, companyId, id);
      if (!row || row.status !== "pending") return;
      await repo.updateInteraction(tx, id, { status, result, resolvedByKind: by.kind, resolvedById: by.id, resolvedAt: new Date(), delivery: "not_applicable" });
      await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "question_answered", data: { interactionId: id, status, kind: row.kind } });
      await closeRequestAttemptForSource(tx, companyId, { kind: "interaction", id }, status === "accepted" ? "accepted" : "refused", status);
      await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "operator" });
    },

    /** What the person's answer on the task did: the work it started, or what the team still waits for. */
    outcome: (companyId: string, taskId: string): Promise<AnswerOutcome> => answerOutcomeOf(db, companyId, taskId),

    async list(companyId: string, taskId: string): Promise<TaskInteractionList> {
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      return { items: (await repo.listInteractionsForTask(db, companyId, taskId)).map(repo.toTaskInteraction) };
    },

    respond: (companyId: string, id: string, input: InteractionRespond, by: Actor) => resolve(companyId, id, "answered", { answers: input.answers }, by),
    verdicts: (companyId: string, id: string, input: InteractionVerdicts, by: Actor) => resolve(companyId, id, "answered", { verdicts: input.verdicts }, by),
    async reject(companyId: string, id: string, input: InteractionReject, by: Actor): Promise<TaskInteraction> {
      if ((await repo.findInteraction(db, companyId, id))?.kind === "approve") return (await decideApprove(companyId, id, "rejected", input.reason, by, { shownAttemptId: input.shownAttemptId }))!;
      return resolve(companyId, id, "rejected", { reason: input.reason }, by);
    },
    /** Part E, Task E3b: the kind of act a yes to this request does, or null. The route reads it for the capability. */
    async effectKindOf(companyId: string, id: string): Promise<string | null> {
      const payload = (await repo.findInteraction(db, companyId, id))?.payload as { effect?: { kind?: unknown } } | undefined;
      return typeof payload?.effect?.kind === "string" ? payload.effect.kind : null;
    },
    async accept(companyId: string, id: string, input: InteractionAccept, by: Actor): Promise<TaskInteraction> {
      if ((await repo.findInteraction(db, companyId, id))?.kind === "approve") return (await decideApprove(companyId, id, "approved", input.note ?? "", by, { rememberForThisTool: input.rememberForThisTool === true, allowTool: input.allowTool === true, allowConnection: input.allowConnection === true, shownRevision: input.shownRevision, shownAttemptId: input.shownAttemptId }))!;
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
    async withdraw(companyId: string, id: string, agentId: string, message?: string): Promise<TaskInteraction> {
      return retryOnLockConflict(() => db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const row = await repo.lockInteraction(tx, companyId, id);
        if (!row) throw new NotFoundError("Interaction not found", { interactionId: id });
        if (row.requestedByAgentId !== agentId) {
          const asker = row.requestedByAgentId ? await findAgent(tx, companyId, row.requestedByAgentId) : null;
          throw new ForbiddenError(sentences.notTheAsker(asker?.name ?? "the agent that asked"), { code: "not_the_asker" });
        }
        if (message && row.status === "withdrawn" && row.result?.withdrawalMessage === message) return repo.toTaskInteraction(row);
        const source = { kind: "interaction" as const, id };
        const thread = await findRequestThreadBySource(tx, companyId, source);
        if (thread?.handoff) throw new ConflictError("The owner has replied. Use reply_to_request for the current handoff with expectedAttemptId and expectedOwnerMessageId.");
        if (row.status !== "pending") throw new ConflictError(sentences.notOpenAnyMore(row.status), { status: row.status, code: "not_open" });
        if (row.kind === "approve") {
          const payload = row.payload as ApprovePayload;
          const review = await reviewForInteraction(tx, companyId, id);
          if (payload.reviewScope || payload.checkpoint || payload.effect?.kind === "complete_task" || payload.effect?.kind === "send_out" ||
              (review && (review.status === "ready" || review.status === "revising"))) {
            throw new ConflictError("This review is required by the work. It cannot be withdrawn by the agent.");
          }
          // Older returns could acquire a new interaction id. Match their anchored terms or the same
          // declared choice on the same work, purpose and thread, independently of the caller's text.
          const [answered] = thread ? await tx.select({ id: requestThreadAttempts.id }).from(requestThreadAttempts)
            .innerJoin(taskInteractions, and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve"),
              sql`${taskInteractions.id}::text = ${requestThreadAttempts.sourceId}`))
            .where(and(eq(requestThreadAttempts.threadId, thread.id), eq(requestThreadAttempts.sourceKind, "interaction"),
              inArray(requestThreadAttempts.status, ["answered", "superseded"]), or(eq(taskInteractions.id, id),
                payload.decisionTermsMessageId ? eq(requestThreadAttempts.messageId, payload.decisionTermsMessageId) : undefined,
                payload.decisionKey ? and(eq(taskInteractions.taskId, row.taskId),
                  sql`${taskInteractions.payload}->>'decisionKey' = ${payload.decisionKey}`,
                  sql`${taskInteractions.payload}->>'independentPurpose' is not distinct from ${payload.independentPurpose ?? null}::text`) : undefined)))
            .limit(1) : [];
          if (row.payload.returnedFromReviewHandoff || row.changesRequested > 0 || answered) throw new ConflictError("This decision was already returned to its owner. Read the latest review.");
        }
        if (message) {
          const draft = { subject: thread?.subject ?? row.title, body: message, deliveryKey: newId(), threadId: thread?.id };
          await publishAuthoredRequest(tx, { companyId, agentId, taskId: row.taskId }, draft,
            thread ? undefined : { source, actions: [], input: { withdrawal: id } });
        }
        const updated = (await repo.updateInteraction(tx, id, { status: "withdrawn", ...(message ? { result: { withdrawalMessage: message } } : {}), resolvedByKind: "agent", resolvedById: agentId, resolvedAt: new Date(), delivery: "not_applicable" }))!;
        await closeRequestAttemptForSource(tx, companyId, { kind: "interaction", id }, "cancelled", "withdrawn");
        await settleReview(tx, companyId, id, "withdrawn");
        await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: REQUEST_CODES, resolvedBy: "run_advanced" });
        // PRD 4.2: a withdrawn request for a new goal declines the goal, as a person's no does.
        const effect = (row.payload as unknown as ApprovePayload).effect ?? null;
        await declineUndecidedGoalsWithin(tx, companyId, [effect], deps.plan);
        return repo.toTaskInteraction(updated);
      }));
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
