import { decideDiscussion } from "./assignment-lifecycle";
import { assignmentForThread, guardTurnSource, requiresAddressedReply } from "../repos/assignment-replies";
import { isPlanTask } from "./setup";
import { DELIVERY_MODE, hasResponsibilityContract, usesDelivery } from "../repos/assignment-origin";
import { taskResults as resultBindings } from "@hindsightai/db";
import { authorizeMutation, revokeTaskRuns } from "../auth/run-authority";
import { assertNoOutstandingReturns, checkCoordinator, completeDelegation, resolveDelegation } from "./delegation";
import { researchSourceInstructions, requireResearchRead, validateResearchSource, type ResearchPermissions } from "./task-research-source";
import { finishAssignment, taskResults, applyTurnWithin, continueAssignment } from "./assignment-delivery";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { acceptanceTurn, userRequiresAcceptance, taskRequiresReview, withdrawReviewsForTask } from "../repos/request-reviews";
import { inboxSubjects, taskRelations, agentWakeupRequests, decisions, taskNamespaces, workProductLookbacks, newId, runs, taskActivity, taskComments, tasks as taskRows, type Database, type Executor, type Tx } from "@hindsightai/db";
import { and, desc, eq, gte, inArray, isNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type {
  Actor,
  BlockedReasonCode,
  DelegationTransfer,
  SourceTrust,
  Task,
  TaskActivity,
  TaskBlockerList,
  TaskComment,
  TaskCommentCreate,
  TaskCommentPatch,
  TaskCreateArgs,
  TaskDetail,
  TaskList,
  TaskListQuery,
  TaskBoardList,
  TaskBoardQuery,
  TaskPatch,
  TaskRelation,
  ActorKind,
  TaskRelationCreate,
  TaskRelationKind,
  TaskStatus,
  SortedNote,
  TaskThread,
  ThreadItem,
  TenancySlot,
} from "@hindsightai/shared";
import { SYSTEM_ACTOR, toolNamesInWords, type SolutionConnection, type WakeReason } from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { actorPair, sameActor, toActor } from "../db/actors";
import { openTriggeredTask, setupBrief, type TriggeredTask } from "./triggered-tasks";
import { reach } from "./milestones";
import { decodeCursor, encodeCursor } from "../db/cursor";
import { isUniqueViolation, retryOnLockConflict } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { closeRequestAttemptForSource } from "../repos/request-threads";
import { decideAccessRequest, lockPendingByTask, lockPendingRunAsksForTask } from "../repos/access-requests";
import { findAgent, findAgentBySlug } from "../repos/agents";
import { findTeam } from "../repos/teams";
import { findFunction } from "../repos/business-functions";
import { functionOfAssignee, functionsOfItsTeam, solutionOfTask } from "../repos/function-of-task";
import { findMeasure } from "../repos/facts";
import { findCheckout, toTaskCheckout } from "../repos/checkouts";
import { findCompanyById, lockCompany, setCompanyNextTaskNumber } from "../repos/companies";
import { countRevisionsForRun, deleteDocumentsByOwner } from "../repos/documents";
import { approvePendingOnTask, listInteractionsForTask, personOwesOnTask, toTaskInteraction, withdrawPendingForTask, type InteractionRow } from "../repos/interactions";
import { countNoProgressContinuations, findRunningRunForTask } from "../repos/runs";
import { insertActivity, listActivityForRun, listActivityForTask, toTaskActivity, type ActivityRow } from "../repos/task-activity";
import * as comments from "../repos/task-comments";
import * as relations from "../repos/task-relations";
import * as repo from "../repos/tasks";
import { isClosed } from "../repos/tasks";
import { validateActor } from "./actors";
import { reasonKindOf } from "./change-reasons";
import { validateTaskFields } from "./deliverable-fields";
import { originOf } from "./task-origin";
import type { BlockerService } from "./blockers";
import { assertDoneAllowed, assertSendBackAnswered, isReviewer, writeCheckFailedHits } from "./reviews";
import type { DeliveryMove, TaskHold } from "./rule-holds";
import { RUN_RESOLVED_CODES, type GovernanceBlockers } from "./governance-blockers";
import { declineUndecidedGoalsWithin } from "./goals";
import type { PlanHook } from "./outcome-loop";
import { extractMentions } from "./mentions";
import { wouldCreateCycle } from "./tree";
import type { WakeService } from "./wakes";
import { choiceAfterDoneWithin, waitsForStageRefusal, wouldSendOut } from "./stage-graph";
import { fileRefusal, nextTaskRefusal } from "./stage-refusals";
import type { StageMoves } from "./stage-moves";
import { attachDocumentsWithin, listAttachedDocuments, toAttachedDocument } from "./attached-documents";
import { taskReadsOf } from "../repos/work-product-reads";
import type { NoteRouter } from "./feedback-router";
import * as workProductRepo from "../repos/work-products";

/** Wake bookkeeping can replace the dependency sentence between a refusal and the reviewer's handoff. */
const REVISION_WAIT_CODES: readonly BlockedReasonCode[] = ["dependency", "awaiting_reply", "coalesced", "deferred"];

/** Part C5: an agent cancels a task another agent or a person created only through cancel_task. */
const CANCEL_WITH_THE_TOOL = "Cancel a task you did not create with cancel_task. The rules decide whether the boss approves.";
/** Part C5: an agent says why it cancels its own task. */
const SAY_WHY_YOU_CANCEL = "Say in resolution why the task is not needed.";

/**
 * What an agent may change on a task: the fields `update_task` offers, and the assignee under the trust rules.
 * `fields` has its own check in `agentFieldsOf`: only the filer or the assignee changes them, and only while the
 * work is open.
 */
const AGENT_PATCH_FIELDS: ReadonlySet<string> = new Set(["title", "description", "status", "priority", "resolution", "assignee", "fields", "documentIds", "reviewOffer"]);

export interface TaskServiceDeps {
  issueResponsibilities?: boolean;
  openDeliveryFile?:(id:string)=>Promise<ReadableStream<Uint8Array>>;
  researchPermissions?: { current?: ResearchPermissions };
  db: Database;
  log: Logger;
  /** Whether a person may be named on work here. A person needs a role in the organization. */
  tenancy: TenancySlot;
  blockers: BlockerService;
  /** The one place that decides which governance cause a task shows: a clear here resolves only what moved and restates the rest. */
  governance: GovernanceBlockers;
  wakes: WakeService;
  /**
   * P5b channels: a task bound to a Slack thread has a person reading it. Called after the comment's own
   * transaction commits, from `addComment` only — never from `addCommentInTx`, which is the path a message
   * *arriving* from a channel takes, and a channel that published what it had just received would talk to itself.
   */
  channels?: ChannelPublishSeam | undefined;
  /** The router gets a person's comment and a person's task after the commit. The router is built later. */
  notes?: NoteRouter | undefined;
  /** Part 3: the rule that may hold done on a deliverable. The rule hold service is built later, so app.ts fills this in. */
  holds?: TaskHoldSeam | undefined;
  /** Setup: a cancelled or deleted setup task owes the person nothing, so the function may start. app.ts fills this in. */
  setup?: TaskSetupSeam | undefined;
  /** A done task can move its work product. The stage moves are built later, so app.ts fills this in. */
  moves: TaskStageMoveSeam;
  /** PRD 4.6: opens "Plan the schedule" when a declined goal had scheduled work. The outcome loop is built later. */
  plan?: PlanHook | undefined;
}

/**
 * The 3 stage moves that the task service starts. A done task moves its work product on. A change request sends the
 * work product back. A person's done asks an agent for the task of the next stage.
 */
export interface TaskStageMoveSeam {
  applyOutcomeWithin: StageMoves["applyOutcomeWithin"];
  afterTaskDoneWithin: StageMoves["afterTaskDoneWithin"];
  sendBackWithin: StageMoves["sendBackWithin"];
  askForNextTaskOfTaskWithin: StageMoves["askForNextTaskOfTaskWithin"];
}

/**
 * What the task service asks of the setup service: start the function if nothing is owed, and (Part 3) move the
 * getting-started step whose task closed.
 */
export interface TaskSetupSeam {
  startFunctionIfNothingOwed(tx: Executor, companyId: string, businessFunctionId: string | null): Promise<boolean>;
  stepTaskClosedWithin?(tx: Executor, companyId: string, closed: repo.TaskRow, before?: TaskStatus): Promise<void>;
  /** Why the task of a getting-started step may not be done yet, or null. */
  stepDoneRefusalWithin?(tx: Executor, companyId: string, task: repo.TaskRow, by: { kind: string }): Promise<string | null>;
}

/** The one thing the task service asks of the rule hold service: may this deliverable task go out now. */
export interface TaskHoldSeam {
  guardTaskWithin(tx: Executor, companyId: string, task: repo.TaskRow, actor: RequestActor | null, offer?: TaskPatch["reviewOffer"], move?: DeliveryMove, forDispatch?: boolean): Promise<TaskHold | null>;
}

/** The one thing the task service asks of the channel layer: this comment happened, put it where its people are. */
export interface ChannelPublishSeam {
  publishComment(companyId: string, taskId: string, comment: TaskComment): Promise<void>;
}

const SCHEDULED_NEEDS_START = "A scheduled task needs a start time. Put work on the schedule with schedule_work.";
const START_ONLY_WHEN_SCHEDULED = "Only a scheduled task has a start time. Set the status to scheduled with it.";
const START_HAS_PASSED = "This start time has passed. Give a time after now.";
/** PRD 4.4: a scheduled task starts at its time. An agent moves it only with change_scheduled_work. */
export const STARTS_AT_ITS_TIME = "The task starts at its time. Move it with change_scheduled_work.";


interface WorkInput {
  businessFunctionId: string | null;
  fields: Record<string, unknown>;
}

interface ActivityEvent {
  kind: ActivityRow["kind"];
  data: Record<string, unknown>;
}

/** Spec §5: `blocks` is directional; `relates_to` and `duplicates` are symmetric and stored once with task_id < related_task_id. */
export function normalizeRelation(taskId: string, relatedTaskId: string, kind: TaskRelationKind): { taskId: string; relatedTaskId: string } {
  if (kind === "blocks" || taskId < relatedTaskId) return { taskId, relatedTaskId };
  return { taskId: relatedTaskId, relatedTaskId: taskId };
}

/** What a comment write may carry besides its body: no wake, and the quarantine stamp a reviewed agent's words get. */
export interface AddCommentOptions {
  /** Agent who explicitly invited this feedback. */
  feedbackRecipient?:string|null;
  deliveryId?: string;
  assignmentAction?: "pause" | "resume" | undefined;
  mailKind?: "question";
  silent?: boolean | undefined;
  sourceTrust?: SourceTrust | undefined;
  /** A delivered queued comment keeps the time the person sent it, so it sorts above the run it started. */
  at?: Date | undefined;
  /** The queued comment this comment delivers. The thread then hides the "queued a comment" line. */
  queuedCommentId?: string | undefined;
}

/**
 * Spec §5 thread view: comments, activity, and (P3) the interactions an agent asked about, merged by time,
 * ascending; `commented` rows are suppressed because the comment itself is rendered. Rows from one transaction
 * share a timestamp, so the time-ordered id breaks ties.
 */
export function mergeThread(commentRows: readonly comments.CommentRow[], activityRows: readonly ActivityRow[], interactionRows: readonly InteractionRow[] = []): ThreadItem[] {
  // An answer that closes its task writes the status change and the answer in one transaction, so the two rows share
  // the actor and the timestamp. The status line is then marked `byAnswer`: the answer closed the task, by no edit.
  const answers = new Set(activityRows.filter((row) => row.kind === "question_answered").map((row) => `${row.actorId}@${row.createdAt.getTime()}`));
  const byAnswer = (row: ActivityRow) => row.kind === "status_changed" && answers.has(`${row.actorId}@${row.createdAt.getTime()}`);
  // A delivered queued comment shows as the comment, at the time it was sent. The "queued a comment" line would say it twice.
  const delivered = new Set(activityRows.filter((row) => row.kind === "commented" && typeof row.data.queuedCommentId === "string").map((row) => row.data.queuedCommentId as string));
  const keyed: { at: number; id: string; item: ThreadItem }[] = [
    ...commentRows.map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "comment" as const, comment: comments.toTaskComment(row) } })),
    ...activityRows
      .filter((row) => row.kind !== "commented")
      .filter((row) => !(row.kind === "comment_queued" && delivered.has(String(row.data.queuedCommentId))))
      // The card carries the question and its answer, so the two activity rows beside it would say it twice.
      .filter((row) => row.kind !== "assignment_direction" && row.kind !== "question_asked" && row.kind !== "question_answered")
      .map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "activity" as const, activity: toTaskActivity(byAnswer(row) ? { ...row, data: { ...row.data, byAnswer: true } } : row) } })),
    ...interactionRows.map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "interaction" as const, interaction: toTaskInteraction(row) } })),
  ];
  keyed.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return keyed.map((entry) => entry.item);
}

/**
 * What happened to each comment of a person on 1 task that the server sorted as a note, in 1 query. A note that
 * opened a task for the team lead gives that task. A note that the sorting model decided is only about this work
 * gives no task. A comment with no task and no such answer gives no entry.
 */
async function sortedNotesOf(db: Executor, companyId: string, taskId: string): Promise<SortedNote[]> {
  const leadTask = alias(taskRows, "lead_task");
  const sourceId = sql`'comment:' || ${taskComments.id}::text`;
  // A note that the server sorts 2 times has 2 rows. The newest row is the answer.
  const stayed = sql<boolean>`coalesce((select ${decisions.outcome} = 'decided' and ${decisions.answer} = 'this-work' from ${decisions} where ${decisions.companyId} = ${taskComments.companyId} and ${decisions.decision} = 'd1' and ${decisions.subjectRef} = ${sourceId} order by ${decisions.createdAt} desc, ${decisions.id} desc limit 1), false)`;
  const rows = await db
    .select({ commentId: taskComments.id, leadId: leadTask.id, identifier: leadTask.identifier, status: leadTask.status, stayed })
    .from(taskComments)
    .leftJoin(leadTask, and(eq(leadTask.companyId, taskComments.companyId), eq(leadTask.noteSourceId, sourceId)))
    .where(and(eq(taskComments.companyId, companyId), eq(taskComments.taskId, taskId), eq(taskComments.authorKind, "user")));
  return rows.flatMap((row): SortedNote[] => (row.leadId && row.identifier && row.status ? [{ commentId: row.commentId, leadTask: { id: row.leadId, identifier: row.identifier, status: row.status } }] : row.stayed ? [{ commentId: row.commentId, leadTask: null }] : []));
}

export function createTaskService(deps: TaskServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  async function load(executor: Executor, companyId: string, id: string): Promise<repo.TaskRow> {
    const row = await repo.findTask(executor, companyId, id);
    if (!row) throw new NotFoundError("Task not found", { companyId, taskId: id });
    return row;
  }

  /** Lock the organization before allocating a team or organization number in the task transaction. */
  async function allocateIdentifier(tx: Executor, companyId: string, teamId: string | null) {
    const company = await lockCompany(tx, companyId);
    if (!company) throw new NotFoundError("Organization not found", { companyId });
    if (teamId) {
      const [issued] = await tx.update(taskNamespaces)
        .set({ nextTaskNumber: sql`${taskNamespaces.nextTaskNumber} + 1` })
        .where(and(eq(taskNamespaces.companyId, companyId), eq(taskNamespaces.teamId, teamId)))
        .returning({ id: taskNamespaces.id, key: taskNamespaces.key, number: sql<number>`${taskNamespaces.nextTaskNumber} - 1` });
      if (!issued) throw new ConflictError("The team has no task abbreviation", { teamId });
      return { identifier: `${issued.key}-${issued.number}`, issuingNamespaceId: issued.id };
    }
    await setCompanyNextTaskNumber(tx, company.id, company.nextTaskNumber + 1);
    return { identifier: `${company.taskKey}-${company.nextTaskNumber}`, issuingNamespaceId: null };
  }

  /** Spec §5: parent and child share a company; a task cannot be its own parent or descendant. Call under the company lock when moving existing children. */
  async function validateParent(tx: Executor, companyId: string, childIds: string[], parentId: string, required: boolean) {
    if (childIds.includes(parentId)) throw new ConflictError("A task cannot be its own parent", { field: "parentTaskId" });
    const parent = await repo.lockTask(tx, companyId, parentId);
    if (!parent) {
      throw new NotFoundError("Parent task not found in this organization", { field: "parentTaskId", parentTaskId: parentId });
    }
    if (!childIds.length) return parent;
    const rows = (await repo.listTaskParents(tx, companyId)).map((row) => ({ id: row.id, parentId: row.parentTaskId }));
    for (const taskId of childIds) {
      if (wouldCreateCycle(taskId, parentId, rows)) {
        throw new ConflictError("This parent would make the task its own ancestor", { field: "parentTaskId", parentTaskId: parentId });
      }
      if (required) await assertNoDependencyCycle(tx, companyId, taskId, parentId);
    }
    return parent;
  }

  /**
   * Spec §5: activity rows are written by the task service in the same transaction as the change. An agent bound to a
   * run stamps `data.runId`. Returns the row's id.
   *
   * `null` is the actor a channel's inbound message has when the person who sent it is linked to nobody here (P5b).
   * The actor pair is nullable in the schema for exactly this: a stranger's words are on the task, and the task says
   * truthfully that nobody we know wrote them.
   */
  async function record(tx: Executor, companyId: string, taskId: string, actor: RequestActor | null, event: ActivityEvent): Promise<string> {
    const id = newId();
    const data = actor?.runId ? { ...event.data, runId: actor.runId } : event.data;
    await insertActivity(tx, { id, companyId, taskId, actorKind: actor?.kind ?? null, actorId: actor?.id ?? null, kind: event.kind, data });
    return id;
  }

  /** Part 3: the task of a step whose checkpoint the boss has not answered cannot be done. */
  async function refuseUnansweredCheckpoint(tx: Executor, companyId: string, task: repo.TaskRow, by: { kind: string }): Promise<void> {
    const refusal = deps.setup?.stepDoneRefusalWithin ? await deps.setup.stepDoneRefusalWithin(tx, companyId, task, by) : null;
    if (refusal) throw new ConflictError(refusal, { code: "checkpoint_unanswered", taskId: task.id });
  }

  async function retireReturns(tx: Executor, companyId: string, parentId: string, actor: RequestActor, deleting = false) {
    for (const child of await repo.lockChildren(tx, companyId, parentId, deleting ? "all" : "returns")) {
      const after = deleting ? null : parentId;
      await repo.updateTask(tx, companyId, child.id, { parentTaskId: after, returnMode: "record" });
      await record(tx, companyId, child.id, actor, { kind: "parent_changed",
        data: { before: parentId, after, returnMode: "record", reason: deleting ? "Coordinator deleted" : "Coordinator cancelled" } });
    }
  }

  // A historical closure may have no recorded decision. Never silently turn that
  // delegation into independent work just because migration preserved its history.
  async function prepareReopen(tx: Executor, task: repo.TaskRow, actor: RequestActor | null) {
    if (task.returnMode === "parent" && task.parentTaskId) {
      const parent = await repo.lockTask(tx, task.companyId, task.parentTaskId);
      // A correction after delivery keeps its producer link. It creates no new
      // obligation for a coordinator whose own work is already finished.
      if (parent && isClosed(parent.status)) {
        await repo.updateTask(tx, task.companyId, task.id, { returnMode: "record" });
        await record(tx, task.companyId, task.id, actor, { kind: "parent_changed", data: {
          before: parent.id, after: parent.id, returnMode: "record", reason: "Correction after coordinator closed",
        } });
      } else checkCoordinator(parent, task);
      return;
    }
    const delegated = task.createdByKind === "agent" && !task.waitsForStage &&
      (task.assigneeKind !== "agent" || task.assigneeId !== task.createdById);
    if (!task.parentTaskId && !delegated) return;
    const [decision] = await tx.select({ id: taskActivity.id }).from(taskActivity).where(and(
      eq(taskActivity.companyId, task.companyId), eq(taskActivity.taskId, task.id),
      inArray(taskActivity.kind, ["created", "parent_changed"]), sql`${taskActivity.data} ? 'returnMode'`)).limit(1);
    if (!decision) throw new ConflictError("Choose a return destination before reopening this historical task.", { taskId: task.id, field: "returnMode" });
  }

  /**
   * A task closed (done or cancelled): wake the parent's agent when this was its last required child, and the agent of every
   * task this one blocked that now has no other open blocker (clearing its `dependency` reason and `blocked` status).
   * A done task of a work product can move it on (spec 2026-11-03, rule 4).
   */
  async function onClosed(tx: Executor, companyId: string, closed: repo.TaskRow, actor: RequestActor, before?: TaskStatus, winningInteractionId?: string): Promise<void> {
    /*
     * The wake detail names this finish, not only the task. A reviewer can reopen a task, and the task can finish again.
     * The speed check of 2026-11-02 (F1) found that the second finish had the key of the first and made no wake.
     * The parent then sat in To do with nothing queued. A second delivery of the same finish has the same stamp,
     * so it still makes one wake.
     */
    if (closed.status === "cancelled") {
      await revokeTaskRuns(tx, companyId, closed.id);
      await retireReturns(tx, companyId, closed.id, actor);
    }
    const finish = `${closed.id}@${(closed.completedAt ?? closed.updatedAt).toISOString()}`;
    await deps.blockers.clear(tx, { companyId, taskId: closed.id, resolvedBy: actor.kind === "user" ? "operator" : "run_advanced" });
    // A done task keeps the questions that did not stop it, so the boss can still answer them.
    const withdrawn = await withdrawPendingForTask(tx, companyId, closed.id, closed.status === "cancelled" ? "cancelled" : "done");
    await withdrawReviewsForTask(tx, companyId, closed.id, closed.status === "cancelled" ? "cancelled" : "done", winningInteractionId);
    if (withdrawn.length > 0) {
      await deps.governance.release(tx, { companyId, taskId: closed.id, codes: ["question_pending", "confirmation_pending", "approval_pending"], resolvedBy: "superseded" });
    }
    // PRD 4.2: a withdrawn request for a new goal declines the goal, as a person's no does.
    await declineUndecidedGoalsWithin(tx, companyId, withdrawn, deps.plan);
    /*
     * Its sign-in request goes too. Setup raises one for each connect task. A task connected through Composio closed,
     * and Connectors still asked for the same tool under "What your agents asked for", beside it marked Connected.
     */
    const signIn = await lockPendingByTask(tx, companyId, closed.id);
    if (signIn) {
      await decideAccessRequest(tx, signIn.id, closed.status === "done" ? "connected" : "declined", actor, null);
      await closeRequestAttemptForSource(tx, companyId, { kind: "access_request", id: signIn.id },
        closed.status === "done" ? "accepted" : "cancelled", closed.status === "done" ? "connected" : "withdrawn");
    }
    if (closed.status === "cancelled") {
      for (const ask of await lockPendingRunAsksForTask(tx, companyId, closed.id)) {
        await decideAccessRequest(tx, ask.id, "declined", actor, null);
        await closeRequestAttemptForSource(tx, companyId, { kind: "access_request", id: ask.id }, "cancelled", "withdrawn");
      }
    }
    // A cancelled setup task owes nothing. Done goes through the setup service, which starts the function itself.
    if (closed.status === "cancelled" && deps.setup) await deps.setup.startFunctionIfNothingOwed(tx, companyId, closed.businessFunctionId);
    const stageTaskId = closed.status === "done" ? await afterWorkProductTaskDone(tx, companyId, closed, actor) : null;
    const dependencyTaskIds = new Set<string>();
    for (const blocked of await relations.listBlockedByTask(tx, companyId, closed.id)) {
      if (blocked.assigneeKind !== "agent" || !blocked.assigneeId || isClosed(blocked.status)) continue;
      const released = await restateDependency(tx, companyId, blocked.id, actor, finish,
        { blockerTaskId: closed.id, stageAssigned: stageTaskId === blocked.id });
      if (released) dependencyTaskIds.add(blocked.id);
    }
    const result = await completeDelegation(tx, deps.wakes, closed, actor, finish, { stageTaskId, dependencyTaskIds });
    if (result.kind === "transferred") {
      await record(tx, companyId, result.taskId, actor, { kind: "unblocked", data: {
        childTaskId: closed.id, reasons: [...result.via, closed.status === "cancelled" ? "cancelled" : "children_completed"],
      } });
    }
    // Part 3: the task of a getting-started step. Done moves the step on, and a cancel opens the step again.
    if (deps.setup?.stepTaskClosedWithin) await deps.setup.stepTaskClosedWithin(tx, companyId, closed, before);
  }

  /**
   * The note of a send-back that waited for the closed task. The fix of sent-back work waits for the lead's task about
   * the stage skill, so admission refused the wake that carried the note. The wake that the close sends carries it
   * instead. So does the wake of a block that a person or an agent removed. Null when no such wake was refused after
   * the last run of the task started: that run already read the note. A wake that held the note can be an earlier wake
   * that the note's wake folded into, so the time of the refusal counts, not the time of the wake.
   */
  async function sentBackHeldBy(tx: Executor, companyId: string, taskId: string, agentId: string): Promise<Record<string, unknown> | null> {
    const [held] = await tx
      .select({ payload: agentWakeupRequests.payload })
      .from(agentWakeupRequests)
      .where(
        and(
          eq(agentWakeupRequests.companyId, companyId),
          eq(agentWakeupRequests.agentId, agentId),
          eq(agentWakeupRequests.taskId, taskId),
          eq(agentWakeupRequests.status, "refused"),
          eq(agentWakeupRequests.refusedCode, "dependency"),
          notExists(tx.select({ id: runs.id }).from(runs).where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId), gte(runs.startedAt, agentWakeupRequests.resolvedAt)))),
          // Admission restores inline document reviews after checking the exact submission.
          sql`${agentWakeupRequests.payload} ? 'sentBack' and ${agentWakeupRequests.payload} #> '{sentBack,documentReview}' is null`,
        ),
      )
      .orderBy(desc(agentWakeupRequests.resolvedAt))
      .limit(1);
    const sentBack = held?.payload.sentBack;
    return typeof sentBack === "object" && sentBack !== null ? (sentBack as Record<string, unknown>) : null;
  }

  async function removeRelationWithin(tx: Executor, companyId: string, relationId: string, actor: RequestActor) {
    const removed = await relations.deleteRelation(tx, companyId, relationId);
    if (!removed) throw new NotFoundError("Relation not found", { companyId, relationId });
    const event: ActivityEvent = { kind: "relation_removed", data: { relationId: removed.id, kind: removed.kind, taskId: removed.taskId, relatedTaskId: removed.relatedTaskId } };
    await record(tx, companyId, removed.taskId, actor, event);
    await record(tx, companyId, removed.relatedTaskId, actor, event);
    return removed;
  }

  async function releaseRevisionAuthor(tx: Executor, companyId: string, author: repo.TaskRow, reviewId: string, edgeId: string, commentId: string, actor: RequestActor) {
    const authorId = author.id;
    if (!author.assigneeId) return;
    const remaining = await relations.listOpenBlockersForTask(tx, companyId, authorId);
    if (remaining.length) {
      if (author.blockedReasonCode === "dependency") await restateDependency(tx, companyId, authorId, actor, edgeId);
    } else {
      const hold = await deps.governance.release(tx, { companyId, taskId: authorId, codes: REVISION_WAIT_CODES, resolvedBy: "run_advanced", ...(actor.runId ? { runId: actor.runId } : {}) });
      if (!hold && REVISION_WAIT_CODES.some(code => code === author.blockedReasonCode)) await unblockStatus(tx, companyId, authorId, actor);
      const ready = await load(tx, companyId, authorId);
      if (!hold && !ready.waitsForStage && !ready.waitingOn && ["todo", "in_progress"].includes(ready.status) && !ready.blockedReasonCode) {
        await deps.wakes.enqueue(tx, { companyId, taskId: authorId, agentId: author.assigneeId, reason: "dependency_cleared",
          detail: edgeId, requestedBy: actor, payload: { blockerTaskId: reviewId, commentIds: [commentId] } });
      }
    }
  }

  async function assertNoDependencyCycle(tx: Executor, companyId: string, blocker: string, blocked: string): Promise<void> {
    if (!(await relations.hasBlockingPath(tx, companyId, blocked, blocker))) return;
    const revision = (await relations.reviewsAwaitingRevision(tx, companyId, blocked)).some(r => r.id === blocker);
    throw new ConflictError(revision
      ? "Your reviewer is waiting for this revision. Finish the requested changes, then mark your task done with update_task and a resolution. That wakes the reviewer."
      : "This dependency would create a cycle. The proposed blocker already depends on the task.",
    { code: "dependency_cycle", blockerTaskId: blocker, blockedTaskId: blocked });
  }

  async function assertExternalWait(tx: Executor, companyId: string, taskId: string, reason: string) {
    const referenced = await relations.referencedOpenTasks(tx, companyId, taskId, reason);
    if (!referenced.length) return;
    for (const target of referenced) await assertNoDependencyCycle(tx, companyId, target.id, taskId);
    throw new ConflictError("Record task prerequisites as dependencies so their completion can resume this task.",
      { code: "task_dependency_required", taskId, referencedTaskIds: referenced.map(target => target.id) });
  }

  async function changeDependenciesWithin(tx: Executor, companyId: string, taskId: string, blockerIds: string[], actor: RequestActor, mode: "add" | "replace"): Promise<void> {
    const task = await repo.lockTask(tx, companyId, taskId);
    if (!task) throw new NotFoundError("Task not found", { companyId, taskId });
    if (actor.kind === "agent" && repo.isAgentCapacityWait(task)) throw new ConflictError("This task is waiting for production capacity. The server will wake it.", { ...task.blockedReasonParams, code: "wip_cap", taskId });
    const incoming = (await relations.listRelationsForTask(tx, companyId, taskId)).filter(r => r.kind === "blocks" && r.relatedTaskId === taskId);
    let changed: string | undefined;
    for (const blockerId of new Set(blockerIds)) {
      if (blockerId === taskId) throw new ValidationError("A task cannot block itself", { field: "blockedByTaskIds" });
      if (incoming.some(r => r.taskId === blockerId)) continue;
      await load(tx, companyId, blockerId);
      changed = await addBlockerWithin(tx, companyId, blockerId, taskId, actor);
    }
    if (mode === "replace") {
      for (const r of incoming.filter(r => !blockerIds.includes(r.taskId))) {
        await removeRelationWithin(tx, companyId, r.id, actor);
        changed = r.id;
      }
    }
    if (changed) await restateDependency(tx, companyId, taskId, actor, `relation:${changed}`);
  }

  // Both internal blockers and public edits write the same two activity rows.
  async function linkWithin(tx: Executor, companyId: string, taskId: string, relatedTaskId: string, kind: TaskRelationKind, actor: RequestActor | null) {
    if (kind === "blocks") await assertNoDependencyCycle(tx, companyId, taskId, relatedTaskId);
    const ends = normalizeRelation(taskId, relatedTaskId, kind);
    const inserted = await relations.insertRelation(tx, { id: newId(), companyId, ...ends, kind }).catch(err => {
      if (isUniqueViolation(err)) throw new ConflictError("These tasks are already related this way", { kind, relatedTaskId });
      throw err;
    });
    const event: ActivityEvent = { kind: "relation_added", data: { relationId: inserted.id, kind, ...ends } };
    await record(tx, companyId, ends.taskId, actor, event);
    await record(tx, companyId, ends.relatedTaskId, actor, event);
    return inserted;
  }

  async function addBlockerWithin(tx: Executor, companyId: string, blockerId: string, blockedId: string, actor: RequestActor | null) {
    return (await linkWithin(tx, companyId, blockerId, blockedId, "blocks", actor)).id;
  }

  /**
   * Spec 2026-11-03, rule 4: a done task can move its work product to the next stage.
   *
   * With two or more forward transitions, the stage owner chooses. The owner is woken with no task, because the
   * done task wakes nobody, and the payload names the work product and the stages it can go to.
   */
  async function afterWorkProductTaskDone(tx: Executor, companyId: string, closed: repo.TaskRow, actor: RequestActor): Promise<string | null> {
    if (!closed.workProductId) {
      await finishAssignment(tx, closed, actor, deps.moves, deps.openDeliveryFile);
      return null;
    }
    const move = await deps.moves.afterTaskDoneWithin(tx, closed, actor);
    if (move) return move.openedTask?.assignee?.kind === "agent" && move.workProduct.stageId !== closed.workProductStageId ? move.openedTask.id : null;
    const choice = await choiceAfterDoneWithin(tx, closed);
    if (!choice?.stage.ownerAgentId) return null;
    await deps.wakes.enqueue(tx, {
      companyId,
      agentId: choice.stage.ownerAgentId,
      taskId: null,
      reason: "children_completed",
      detail: `choose:${choice.workProduct.id}@${(closed.completedAt ?? closed.updatedAt).toISOString()}`,
      requestedBy: actor,
      payload: {
        workProductChoice: {
          workProductId: choice.workProduct.id,
          title: choice.workProduct.title,
          stage: choice.stage.name,
          options: choice.options.map((stage) => ({ id: stage.id, key: stage.key, name: stage.name })),
          taskId: closed.id,
          identifier: closed.identifier,
        },
      },
    });
    return null;
  }

  async function clearInapplicableCapacityWait(tx: Executor, task: repo.TaskRow, reassigned: boolean) {
    if (!repo.isAgentCapacityWait(task) || isClosed(task.status)) return;
    if (task.status === "todo" || task.status === "in_progress") {
      if (!reassigned) return;
      const functionId = task.blockedReasonParams?.capacityFunctionId;
      if (task.assigneeKind === "agent" && task.assigneeId && typeof functionId === "string") {
        if ((await functionsOfItsTeam(tx, task.companyId, task.assigneeId)).includes(functionId)) return;
      }
    }
    await deps.blockers.clear(tx, { companyId: task.companyId, taskId: task.id, resolvedBy: "superseded" });
  }

  async function assignmentChange(tx: Executor, task: repo.TaskRow, after: Actor | null) {
    const before = toActor(task.assigneeKind, task.assigneeId);
    if (sameActor(before, after)) return;
    await validateActor(tx, deps.tenancy, task.companyId, after, "assignee");
    const pair = actorPair(after);
    return { assigneeKind: pair.kind, assigneeId: pair.id };
  }

  // A worker change and its history are atomic. The caller owns the wake:
  // checkout starts no new run, and rework must carry the reviewer's note.
  async function assignWithin(tx: Executor, current: repo.TaskRow, after: Actor, by: RequestActor | null,
    change: { status?: TaskStatus; waitsForStage?: false } = {}) {
    const { companyId, id } = current;
    const assignment = await assignmentChange(tx, current, after);
    const moved = change.status !== undefined && change.status !== current.status;
    if (!assignment && !moved && change.waitsForStage === undefined)
      return { updated: current, activityId: id, reassigned: false };
    const updated = await repo.updateTask(tx, companyId, id, {
      ...assignment, ...change,
    });
    if (!updated) throw new NotFoundError("Task not found", { companyId, taskId: id });
    if (assignment) await record(tx, companyId, id, by, { kind: "assigned", data: { before: toActor(current.assigneeKind, current.assigneeId), after } });
    const activityId = moved ? await record(tx, companyId, id, by, { kind: "status_changed", data: { before: current.status, after: change.status } }) : id;
    return { updated, activityId, reassigned: !!assignment };
  }

  async function reassignWithin(tx: Executor, companyId: string, taskId: string, assignee: Actor, mutation: "lookback_lead_changed") {
    const current = await load(tx, companyId, taskId);
    const { updated, reassigned } = await assignWithin(tx, current, assignee, null);
    if (!reassigned) return;
    await clearInapplicableCapacityWait(tx, updated, true);
    if (assignee.kind === "agent" && !isClosed(current.status)) {
      await deps.wakes.enqueue(tx, { companyId, agentId: assignee.id, taskId, reason: "reassigned",
        detail: `${current.assigneeId ?? "nobody"}>${assignee.id}`, requestedBy: null, payload: { mutation } });
    }
  }

  async function reworkWithin(tx: Executor, companyId: string, taskId: string, agentId: string, actor: RequestActor | null) {
    const current = await load(tx, companyId, taskId);
    if (!isClosed(current.status)) await assignWithin(tx, current, { kind: "agent", id: agentId }, actor,
      { status: current.status === "in_review" ? "todo" : current.status });
  }

  /**
   * Run six, fault 4, on work products: a person sent a held task back. Its work product goes back to the latest
   * earlier stage the reworker owns, else the stage just before, so review runs again. That stage opens a task for
   * its owner with the note. The held task is cancelled: the new task carries the rework.
   *
   * Answers the task that carries the rework and its agent. Null when nothing moved or no task opened. Then the
   * caller reworks the held task, as for a task with no work product.
   */
  async function sendBackWithin(tx: Executor, companyId: string, taskId: string, reworker: string, actor: RequestActor | null, note: string, interactionId: string): Promise<{ agentId: string; taskId: string; identifier: string } | null> {
    const current = await load(tx, companyId, taskId);
    if (!current.workProductId || isClosed(current.status)) return null;
    const moved = await deps.moves.sendBackWithin(tx, { companyId, workProductId: current.workProductId, reworkerAgentId: reworker, by: actor, note, taskId });
    const opened = moved?.openedTask;
    if (!opened || opened.assignee?.kind !== "agent") return null;
    const by: Actor = actor ? { kind: actor.kind, id: actor.id } : SYSTEM_ACTOR;
    await cancelWithin(tx, companyId, taskId, by, null, interactionId);
    return { agentId: opened.assignee.id, taskId: opened.id, identifier: opened.identifier };
  }

  /** The agent that reworks a deliverable that came back: the agent that holds it, else the agent that filed it. */
  function reworkerOf(task: Pick<repo.TaskRow, "assigneeKind" | "assigneeId" | "createdByKind" | "createdById">, not: string | null = null): string | null {
    if (task.assigneeKind === "agent" && task.assigneeId && task.assigneeId !== not) return task.assigneeId;
    if (task.createdByKind === "agent" && task.createdById && task.createdById !== not) return task.createdById;
    return null;
  }

  // Closing and unlinking a prerequisite must agree on who runs next. A
  // discussion resumes only after its accompanying message has been saved.
  async function restateDependency(tx: Executor, companyId: string, taskId: string, actor: RequestActor, detail: string,
    cause?: { blockerTaskId: string; stageAssigned: boolean } | "resume") {
    const blocked = await repo.lockTask(tx, companyId, taskId);
    if (!blocked || isClosed(blocked.status)) return false;
    const closed = typeof cause === "object" ? cause : undefined;
    const protectedTask = await usesDelivery(tx, companyId, taskId);
    if (!closed && !protectedTask && blocked.blockedReasonCode !== "dependency") return false;
    const open = await relations.listOpenBlockersForTask(tx, companyId, taskId);
    const agentId = blocked.assigneeKind === "agent" ? blocked.assigneeId : null;
    if (open.length) {
      const owner = closed && agentId ? await findAgent(tx, companyId, agentId) : null;
      await deps.blockers.block(tx, { companyId, taskId, cause: "dependency",
        params: { ...(closed ? { agent: owner?.name ?? "The agent" } : blocked.blockedReasonParams), blocker: open.map(b => b.identifier).join(", ") } });
      return false;
    }
    const held = await deps.governance.release(tx, { companyId, taskId, codes: closed ? REVISION_WAIT_CODES : ["dependency"],
      resolvedBy: actor.kind === "user" ? "operator" : "run_advanced" });
    if (held) return false;
    await unblockStatus(tx, companyId, taskId, actor);
    if (!agentId || closed?.stageAssigned || cause === "resume") return true;
    if (protectedTask) await continueAssignment(tx, blocked, actor, deps.wakes, { kind: "unblock" }, detail);
    else {
      const sentBack = await sentBackHeldBy(tx, companyId, taskId, agentId);
      await deps.wakes.enqueue(tx, { companyId, agentId, taskId, reason: "dependency_cleared", detail, requestedBy: actor,
        payload: { ...(closed && { blockerTaskId: closed.blockerTaskId }), ...(sentBack && { sentBack }) } });
    }
    return true;
  }

  /** todo/in_progress → blocked with activity; the scheduler's dependency gate (Task 6) and block_task (Task 12) call this. */
  async function blockStatus(tx: Executor, companyId: string, taskId: string, actor: RequestActor): Promise<void> {
    const current = await load(tx, companyId, taskId);
    if (current.status !== "todo" && current.status !== "in_progress") return;
    await repo.updateTask(tx, companyId, taskId, { status: "blocked" });
    await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: current.status, after: "blocked" } });
  }

  async function unblockStatus(tx: Executor, companyId: string, taskId: string, actor: RequestActor | null): Promise<void> {
    const current = await load(tx, companyId, taskId);
    if (current.status !== "blocked") return;
    await repo.updateTask(tx, companyId, taskId, { status: "todo" });
    await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: "blocked", after: "todo" } });
  }

  // All callers hold the task lock. Only an explicit patch advances ordinary
  // production. A send-back abandons the step and an approved dispatch already
  // owns its consent, so neither may open another hold.
  async function prepareCloseWithin(tx: Executor, task: repo.TaskRow, actor: RequestActor,
    route: {kind:"patch"; patch: TaskPatch} | {kind:"approved" | "sendBack" | "internal"}) {
    const {companyId, id} = task;
    await assertNoOutstandingReturns(tx,task);
    const patch = route.kind === "patch" ? route.patch : undefined;
    const source = patch?.requiredSource === undefined ? task.requiredSource : patch.requiredSource;
    await requireResearchRead(tx, {...task, requiredSource:source}, deps.researchPermissions?.current);
    if (patch) {
      const [pending] = await tx.select({ id: workProductLookbacks.workProductId }).from(workProductLookbacks)
        .where(and(eq(workProductLookbacks.companyId, companyId), eq(workProductLookbacks.leadTaskId, id), isNull(workProductLookbacks.disposition)));
      if (pending) throw new ConflictError(actor.kind === "agent" ? "Use complete_lookback to finish the review." : "The assigned lead must finish this review. You can cancel it to skip the lookback.", { code: "lookback_pending", taskId: id });
      const noFile = await fileRefusal(tx, task, actor);
      if (noFile) throw new ConflictError(noFile, { code: "nothing_handed_over", taskId: id });
      const noNext = await nextTaskRefusal(tx, task);
      if (noNext && (actor.kind === "agent" || !noNext.owned)) throw new ConflictError(noNext.sentence, { code: "next_task_not_written", taskId: id, workProductId: noNext.workProductId, stageKey: noNext.stageKey, stageName: noNext.stageName });
      if (noNext) return {kind:"next", message: await deps.moves.askForNextTaskOfTaskWithin(tx,task,actor)} as const;
    }
    if (route.kind !== "sendBack") await refuseUnansweredCheckpoint(tx,companyId,task,actor);
    const checksPassed = patch ? await assertDoneAllowed(tx,companyId,task,actor) : false;
    const held = (patch || route.kind === "internal") && deps.holds
      ? await deps.holds.guardTaskWithin(tx,companyId,task,actor,patch?.reviewOffer) : null;
    return {kind:"ready", checksPassed, held} as const;
  }

  // Approval is a command. Automatic closures are idempotent, including a
  // refusal racing another interaction. They all commit one terminal event.
  async function closeWithin(tx: Executor, companyId: string, taskId: string, by: Actor,
    route: "approved" | "internal" | "sendBack" | "cancel", resolution: string | null, winningInteractionId?: string) {
    const current = route === "cancel" ? await repo.lockTask(tx, companyId, taskId)
      : (await repo.lockTaskWithThreads(tx, companyId, taskId)).task;
    if (!current || isClosed(current.status)) {
      if (route !== "approved") return false;
      if (!current) throw new NotFoundError("Task not found", { companyId, taskId });
      throw new ConflictError(current.status === "done" ? "That task is already done" : "That task was cancelled, so it does not go out", { taskId });
    }
    if (route !== "cancel") {
      const close = await prepareCloseWithin(tx, current, by, { kind: route });
      if (close.kind === "ready" && close.held) {
        await repo.updateTask(tx, companyId, taskId, { status: "in_review" });
        return true;
      }
    }
    // Preview approval does not necessarily send the work outside Flywheel.
    const sentOut = route === "approved" && await wouldSendOut(tx, current);
    const status = route === "cancel" ? "cancelled" : "done";
    const updated = await repo.updateTask(tx, companyId, taskId, {
      status, completedAt: status === "done" ? new Date() : null, waitingOn: null, waitingSince: null,
      resolution: route === "cancel" ? resolution || current.resolution : current.resolution ?? resolution,
    });
    if (!updated) throw new NotFoundError("Task not found", { companyId, taskId });
    await record(tx, companyId, taskId, by, { kind: "status_changed", data: { before: current.status, after: status, ...(sentOut && { sentOut }) } });
    await onClosed(tx, companyId, updated, by, current.status, winningInteractionId);
    return true;
  }

  function cancelWithin(tx: Executor, companyId: string, taskId: string, by: Actor, resolution: string | null = null, winningInteractionId?: string) {
    return closeWithin(tx, companyId, taskId, by, "cancel", resolution, winningInteractionId);
  }

  /**
   * Part E: the work product entered the stage of a task that an agent wrote for it. The task starts, on the caller's
   * transaction. The mark is cleared and the status set before the wake, because admission drops a wake of a task that waits.
   *
   * A task in `backlog` goes to `todo`. A task in another open status keeps it. The one wake goes to the assignee,
   * with reason `assigned`.
   */
  async function startWrittenWithin(tx: Executor, companyId: string, taskId: string, start: { assigneeAgentId: string }, actor: RequestActor | null): Promise<Task> {
    const current = await load(tx, companyId, taskId);
    const { updated, activityId } = await assignWithin(tx, current, { kind: "agent", id: start.assigneeAgentId },
      actor, { status: current.status === "backlog" ? "todo" : current.status, waitsForStage: false });
    await deps.wakes.enqueue(tx, { companyId, agentId: start.assigneeAgentId, taskId, reason: "assigned", detail: activityId, requestedBy: actor, payload: { mutation: "stage_entry" } });
    return repo.toTask(updated);
  }

  /**
   * PRD 4.4: scheduled -> todo at the task's start, with one wake `scheduled_start` for its agent. The task was created
   * with no wake, so this wake is its first. Any other status is left alone. The caller holds the lock on the task.
   */
  async function startScheduledWithin(tx: Executor, companyId: string, taskId: string): Promise<boolean> {
    const current = await load(tx, companyId, taskId);
    if (current.status !== "scheduled") return false;
    // The start waited for the cap of the function, and the cap has room now.
    if (current.blockedReasonCode === "wip_cap") await deps.blockers.clear(tx, { companyId, taskId, resolvedBy: "superseded" });
    await repo.updateTask(tx, companyId, taskId, { status: "todo" });
    const activityId = await record(tx, companyId, taskId, SYSTEM_ACTOR, { kind: "status_changed", data: { before: "scheduled", after: "todo", startsAt: current.startsAt?.toISOString() ?? null } });
    if (current.assigneeKind === "agent" && current.assigneeId) {
      await deps.wakes.enqueue(tx, { companyId, agentId: current.assigneeId, taskId, reason: "scheduled_start", detail: activityId, requestedBy: SYSTEM_ACTOR, payload: { mutation: "scheduled_start" } });
    }
    return true;
  }

  /**
   * The task, its parent, children, and relations are read in one read-only REPEATABLE READ
   * transaction, so the detail is a single snapshot: a concurrent re-parent or relation change
   * cannot show up in one part of the response and not another.
   */
  /** Part 4: the measure the task names in `moves`, with its key and name. Null when it names none. */
  async function movesOfRow(tx: Executor, companyId: string, row: repo.TaskRow): Promise<TaskDetail["moves"]> {
    if (!row.movesMeasureId) return null;
    const measure = await findMeasure(tx, companyId, row.movesMeasureId);
    return measure ? { measureId: measure.id, key: measure.key, name: measure.name } : null;
  }

  async function detail(companyId: string, find: (tx: Executor) => Promise<repo.TaskRow | null>, missing: Record<string, unknown>): Promise<TaskDetail> {
    return db.transaction(
      async (tx) => {
        const row = await find(tx);
        if (!row) throw new NotFoundError("Task not found", { companyId, ...missing });
        const parent = row.parentTaskId ? await repo.findTask(tx, companyId, row.parentTaskId) : null;
        const children = await repo.listChildren(tx, companyId, row.id);
        const relationRows = await relations.listRelationsForTask(tx, companyId, row.id);
        const childBlockers = await relations.listOpenBlockersForTasks(tx, companyId, children.map((child) => child.id));
        const checkout = await findCheckout(tx, row.id);
        // Only a task that is actually waiting has a chain worth drawing; everything else would walk for nothing.
        // The reason is the gate, not the status: a stall is recorded before the status moves, and a task can
        // carry a dependency while its status still reads todo.
        const waitingOnSomething = row.status === "blocked" || row.blockedReasonCode !== null;
        const chain = waitingOnSomething ? await relations.listBlockingChain(tx, companyId, row.id) : [];
        const fromSolution = row.createdByKind === "system" ? await solutionOfTask(tx, companyId, row.id) : null;
        const extra = (await taskReadsOf(tx, companyId, [row])).get(row.id) ?? { workProduct: null, waitsOnPerson: false, goal: null };
        return {
          ...repo.toTask(row),
          ...extra,
          ...(!row.workProductId && row.businessFunctionId && !row.conversationAgentId
            ? { results: await taskResults(tx, row) }
            : {}),
          parent: parent ? repo.toTaskSummary(parent) : null,
          children: children.map((child) => ({ ...repo.toTaskSummary(child), returnMode: child.returnMode, waitsFor: childBlockers.filter((pair) => pair.taskId === child.id).map((pair) => pair.blockerId) })),
          relations: relationRows.map(relations.toTaskRelation),
          blockingChain: chain.map((step) => ({
            id: step.id,
            identifier: step.identifier,
            title: step.title,
            status: step.status as TaskStatus,
            depth: step.depth,
            assignee: toActor(step.assigneeKind as ActorKind | null, step.assigneeId),
            blocked: step.blocked,
          })),
          checkout: checkout ? toTaskCheckout(checkout) : null,
          fromSolution: fromSolution && { ...fromSolution, brief: setupBrief(row.description) },
          origin: await originOf(tx, companyId, row, fromSolution),
          createdByRunId: row.createdByRunId,
          moves: await movesOfRow(tx, companyId, row),
          attachedDocuments: (await listAttachedDocuments(tx, companyId, row.id)).map(toAttachedDocument),
          reasonKind: reasonKindOf(row.openedWith),
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  /** `sourceTrust` is the quarantine stamp a reviewed agent's comment carries; the route computes it from the principal. */
  /**
   * `addComment`'s body, callable inside another transaction. `silent: true` writes no wake: the run that delivers a
   * queued comment is already the wake (Task 7's deliverQueued).
   */
  async function addCommentInTx(tx: Executor, companyId: string, taskId: string, input: TaskCommentCreate, actor: RequestActor | null, options: AddCommentOptions = {}): Promise<TaskComment> {
    const addressed = input.privateReply;
    const response = addressed ?? input.assignmentResponse;
    if ((addressed && input.assignmentResponse) || (addressed?.intent === "progress" && addressed.assignmentEffect))
      throw new ConflictError("Include an assignment decision only on a final response.");
    const linked = addressed || actor?.kind==="user" ? await assignmentForThread(tx,companyId,taskId) : null;
    const origin = linked ?? taskId;
    const bound = (response || actor?.kind==="user") && await usesDelivery(tx,companyId,origin)
      ? await repo.lockTask(tx,companyId,origin) : null;
    const assignment = bound && !isClosed(bound.status) ? bound : null;
    const task = bound?.id===taskId ? bound : await repo.lockTask(tx,companyId,taskId);
    if (!task) throw new NotFoundError("Task not found", { companyId, taskId });
    let mailKind: typeof taskComments.$inferInsert.mailKind = assignment && linked && actor?.kind === "user"
      ? "question" : addressed?.intent ?? options.mailKind;
    let disposition;
    if (response) {
      const { turnId, assignmentEffect: effect } = response;
      if (actor?.kind !== "agent" || !actor.runId || (addressed && task.conversationAgentId !== actor.id))
        throw new ForbiddenError("Only the recipient can answer this message.");
      const [source] = await tx.select({ kind: taskComments.mailKind }).from(taskComments)
        .innerJoin(runs, and(eq(runs.companyId, companyId), eq(runs.taskId, taskId), eq(runs.agentId, actor.id),
          eq(runs.id, actor.runId), eq(runs.status, "running")))
        .where(and(eq(taskComments.companyId, companyId), eq(taskComments.taskId, taskId), eq(taskComments.id, turnId),
          eq(taskComments.authorKind, "user"), isNull(taskComments.sourceTrust))).for("update");
      if (!source) throw new ForbiddenError("Use the active run for this turn.");
      if (bound && (assignment || effect)) {
        if (options.sourceTrust || bound.assigneeKind !== "agent" || actor.id !== bound.assigneeId)
          throw new ForbiddenError("Only the responsible agent can handle this turn.");
        if (addressed?.intent !== "progress")
          disposition = await applyTurnWithin(tx, bound, taskId, turnId, effect, addressed?.deliveryKey);
      } else if (effect) throw new ConflictError("No active assignment is linked to this response.");
      else if (source.kind !== "question" && source.kind !== "reviewed_question")
        throw new ForbiddenError("Only the recipient can answer this inbox message.");
      const key = disposition?.kind === "replay" ? disposition.id : addressed?.deliveryKey;
      if (key) {
        const [prior] = await tx.select().from(taskComments).where(eq(taskComments.id, key));
        if (prior || disposition?.kind === "replay") {
          if (!prior || disposition?.kind === "record" || prior.taskId !== taskId || prior.companyId !== companyId ||
              prior.authorKind !== "agent" || prior.authorId !== actor.id || prior.body !== input.body ||
              !isDeepStrictEqual(prior.sharedDocument, addressed?.document ?? null) ||
              prior.replyTo !== (addressed?.turnId ?? null) || prior.mailKind !== (mailKind ?? null))
            throw new ConflictError("Message delivery key already used");
          return comments.toTaskComment(prior);
        }
      }
      if (disposition && !assignment) throw new ConflictError("No active assignment is linked to this response.");
      if (!disposition) {
        if (source.kind === "reviewed_question") throw new ConflictError("Your review request already answered this inbox message. Wait for the person to review it.");
        if (addressed?.intent === "final" && turnId === await acceptanceTurn(tx, companyId, taskId))
          throw new ConflictError("The sender requires approval. Submit the work with request_review and a draft.");
        const [final] = await tx.select({ id: taskComments.id }).from(taskComments)
          .where(and(eq(taskComments.taskId, taskId), eq(taskComments.replyTo, turnId), eq(taskComments.mailKind, "final"), sql`coalesce(${taskComments.sourceTrust}->>'state','') <> 'quarantined'`));
        if (final) throw new ConflictError("This inbox message has already been answered.");
      }
    } else if (task.conversationAgentId && actor?.kind === "agent") {
      if (await requiresAddressedReply(tx, task)) mailKind = "internal";
    }
    const inserted = await comments.insertComment(tx, { sharedDocument: addressed?.document ?? null, mailKind: mailKind ?? null, replyTo: addressed?.turnId ?? null, assignmentAction: options.assignmentAction ?? null, id: addressed?.deliveryKey ?? options.deliveryId ?? newId(), companyId, taskId, authorKind: actor?.kind ?? null, authorId: actor?.id ?? null, body: input.body, ...(options.sourceTrust ? { sourceTrust: options.sourceTrust } : {}), ...(options.at ? { createdAt: options.at } : {}) });
    if (assignment && disposition?.kind === "record") {
      const {kind, ...data} = disposition;
      const id = await record(tx,companyId,assignment.id,actor,{kind:"assignment_direction",data:{
        ...data,runId:actor!.runId,replyId:inserted.id}});
      await continueAssignment(tx,assignment,actor,deps.wakes,{kind:"answer",channel:taskId,amended:data.assignmentEffect==="amend"},id);
    }
    // Part 1: an agent's first comment on a function's work is the first finding the person sees.
    if (actor?.kind === "agent" && task.businessFunctionId) await reach(tx, log, companyId, task.businessFunctionId, "first_finding", { taskId, commentId: inserted.id, agentId: actor.id });
    // A quarantined comment wakes nobody: until the operator publishes it there is nothing anyone else may read.
    const silent = options.silent || Boolean(options.sourceTrust);
    // Spec §5: `commented` rows exist so the overview feed can show comments without a second query.
    await record(tx, companyId, taskId, actor, { kind: "commented", data: { commentId: inserted.id, ...(options.queuedCommentId ? { queuedCommentId: options.queuedCommentId } : {}) } });
    // Wake triggers. The assignee agent's own comments wake nobody.
    const assigneeAgent = options.feedbackRecipient ?? (task.assigneeKind === "agent" ? task.assigneeId : null);
    const selfComment = actor?.kind === "agent" && actor.id === assigneeAgent;
    /**
     * A person's comment on a closed task opens it again, and wakes the agent with the comment.
     *
     * Run five: the person commented on a done task. The comment box says "say what you want done", and nobody
     * was woken. Such a comment now opens the task again. The task goes
     * back to todo. The wake goes to the assignee agent. With no assignee agent, it goes to the agent that asked
     * for a person's task, or else to the agent that last ran on it. With no agent to wake, the task stays closed,
     * because nobody would do the work. A comment by an agent, or one with no author, opens nothing.
     */
    if (task.status === "done" && options.feedbackRecipient && actor?.kind === "user" && !silent) {
      const owned = task.assigneeKind === "agent" && task.assigneeId === options.feedbackRecipient;
      await deps.wakes.enqueue(tx, {
        companyId, agentId: options.feedbackRecipient, taskId: owned ? taskId : null, reason: "question_answered",
        detail: inserted.id, requestedBy: actor,
        payload: { commentIds: [inserted.id], ...(owned ? { answeredAfterDone: true } : { feedbackTaskId: taskId, feedbackBody: input.body }) },
      });
      return comments.toTaskComment(inserted);
    }
    if (isClosed(task.status)) {
      const reopener = !silent && actor?.kind === "user" ? await agentToReopenFor(tx, companyId, task) : null;
      if (!reopener) return comments.toTaskComment(inserted);
      await prepareReopen(tx, task, actor);
      await repo.updateTask(tx, companyId, taskId, { status: "todo", completedAt: null });
      const activityId = await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: task.status, after: "todo", reopenedBy: "comment", commentId: inserted.id } });
      await deps.wakes.enqueue(tx, { companyId, agentId: reopener, taskId, reason: "reopened", detail: activityId, requestedBy: actor, payload: { commentIds: [inserted.id] } });
      return comments.toTaskComment(inserted);
    }
    /*
     * Run of 2026-11-30: an agent blocked its task, the block woke the lead, and each comment of the lead woke the
     * agent, which took the block off. The agent had nothing new and blocked the task again, which woke the lead again.
     * A comment of another agent leaves a blocked task blocked, unless the comment says that it clears the block.
     */
    const leavesBlocked = actor?.kind === "agent" && task.status === "blocked" && input.clearsBlock !== true;
    if (!silent && !selfComment) {
      if (assignment && actor?.kind==="user") {
        const event = options.assignmentAction==="resume" ? {kind:"resume" as const} : {kind:"comment" as const,channel:taskId};
        await continueAssignment(tx,assignment,actor,deps.wakes,event,inserted.id);
      } else if (assigneeAgent && !leavesBlocked) {
        await deps.wakes.enqueue(tx, { companyId, agentId: assigneeAgent, taskId, reason: "commented", detail: inserted.id, requestedBy: actor, payload: { commentIds: [inserted.id] } });
      } else if (!assigneeAgent && actor?.kind === "user" && task.createdByKind === "agent" && task.createdById) {
        /*
         * A person's answer on a task that belongs to a person still reaches the agent that asked.
         *
         * An agent wrote a task for the Boss, assigned it to him, and blocked its own work behind it. The Boss
         * answered on that task. Nobody was woken, because the assignee is a person, so the answer sat there and
         * four tasks stayed blocked with nothing running. The agent that wrote the task is the one waiting for it.
         */
        await deps.wakes.enqueue(tx, { companyId, agentId: task.createdById, taskId, reason: "commented", detail: inserted.id, requestedBy: actor, payload: { commentIds: [inserted.id] } });
      }
      /**
       * A mention wakes an agent nobody assigned, which is a privilege, and `extractMentions` reads it out of the
       * comment body. An unattributed comment is one this company did not vouch for — in P5b, a stranger's message
       * off a channel — so it may put words on a task and may not pick which agents those words reach.
       */
      for (const slug of actor ? extractMentions(input.body) : []) {
        const mentioned = await findAgentBySlug(tx, companyId, slug);
        if (!mentioned || mentioned.id === assigneeAgent || (actor?.kind === "agent" && actor.id === mentioned.id)) continue;
        await deps.wakes.enqueue(tx, { companyId, agentId: mentioned.id, taskId, reason: "mentioned", detail: inserted.id, requestedBy: actor, payload: { commentIds: [inserted.id] } });
      }
    }
    return comments.toTaskComment(inserted);
  }

  /** The agent a person's comment on a closed task wakes, or null when no agent ever worked it. */
  async function agentToReopenFor(tx: Executor, companyId: string, task: repo.TaskRow): Promise<string | null> {
    if (task.assigneeKind === "agent" && task.assigneeId) return task.assigneeId;
    if (task.assigneeKind === "user" && task.createdByKind === "agent" && task.createdById) return task.createdById;
    const [last] = await tx
      .select({ agentId: runs.agentId })
      .from(runs)
      .where(and(eq(runs.companyId, companyId), eq(runs.taskId, task.id)))
      .orderBy(desc(runs.createdAt), desc(runs.id))
      .limit(1);
    return last?.agentId ?? null;
  }

  /**
   * The function and the field values of one task, checked together.
   *
   * Spec 2026-11-03: a task has no type. The work product carries the type and checks its fields.
   */
  async function workOf(tx: Executor, companyId: string, input: WorkInput) {
    const businessFunctionId = input.businessFunctionId;
    const fn = businessFunctionId ? await findFunction(tx, companyId, businessFunctionId) : null;
    if (businessFunctionId && !fn) {
      throw new NotFoundError("Business function not found in this organization", { field: "businessFunctionId", businessFunctionId });
    }
    validateTaskFields([], input.fields, false);
    return { businessFunctionId, teamId: fn?.teamId ?? null, fields: input.fields };
  }

  /**
   * The field values an agent's `update_task` writes on a task, merged over the values the task holds.
   *
   * Bug of 2026-11-01: the Writer reworked a battlecard after a send-back, and the server refused its new field
   * values. The agent that filed the task or holds it now changes them while the work is open. A task that waits on
   * an approval keeps the values the person reads. The work product holds the identity field, not the task.
   */
  async function agentFieldsOf(tx: Executor, companyId: string, task: repo.TaskRow, given: Record<string, unknown>, agentId: string): Promise<Record<string, unknown>> {
    const filer = task.createdByKind === "agent" && task.createdById === agentId;
    const holder = task.assigneeKind === "agent" && task.assigneeId === agentId;
    if (!filer && !holder) throw new ForbiddenError("Only the agent that filed this task or holds it can change its fields.", { field: "fields" });
    if (isClosed(task.status)) throw new ConflictError("This task is finished. Its fields do not change.", { taskId: task.id });
    if (await approvePendingOnTask(tx, companyId, task.id)) {
      throw new ConflictError("This task waits on the boss's approval. Its fields do not change until the boss decides.", { taskId: task.id });
    }
    return { ...task.fields, ...given };
  }

  /**
   * Run seven, fault N2: the sentence for an agent that sets `in_review` by hand. That status wakes nobody.
   *
   * Refused, not turned into a wake: `in_review` names no reviewer and carries no note. request_review asks the
   * person and names both. One way in keeps one record of each round.
   */
  const IN_REVIEW_BY_HAND = "Setting in_review by hand wakes no reviewer. To ask the boss to review this task, use request_review.";

  /**
   * The work product a new task joins, and the stage the task serves: the work product's stage now. The work
   * product is in this organization. A task that names a function names the work product's function.
   */
  async function workProductOf(tx: Executor, companyId: string, workProductId: string, functionId: string | null): Promise<{ id: string; stageId: string | null; businessFunctionId: string }> {
    const workProduct = await workProductRepo.findWorkProduct(tx, companyId, workProductId);
    if (!workProduct) throw new NotFoundError("Work product not found in this organization", { field: "workProductId", workProductId });
    if (functionId && functionId !== workProduct.businessFunctionId) throw new ValidationError("That work product belongs to another business function", { field: "workProductId" });
    return { id: workProduct.id, stageId: workProduct.stageId, businessFunctionId: workProduct.businessFunctionId };
  }

  /**
   * Everything a task create does inside its transaction: the assignee and parent checks, the identifier (last,
   * so a rejected request never consumes a number), the insert, the `created` activity, and the wake that an
   * assignment to an agent is. P1's onboarding calls this inside its own transaction, which is what makes the CEO
   * start working on the first task with nothing for the operator to trigger.
   *
   * A `null` actor is a task opened by a message from somebody this company has not linked to a user (P5b's
   * channels). The task is real and the agent on the channel is woken for it; `created_by` says nobody, because
   * nobody here did.
   */
  /**
   * `extra.routineRunId` stamps the firing that produced the task.
   *
   * Passed in rather than written by a follow-up update, because the task and the stamp have to land in one
   * transaction: a task that exists without saying which routine made it would show up in a list that was
   * filtering routine output out, which is the one thing the stamp exists to prevent.
   *
   * `extra.createdBy` signs the task with another author than the actor who caused it. A catalog pick passes the
   * system actor, because the entry wrote the task and the person did not. The activity and the wake keep the actor.
   *
   * `extra.silentAssign` skips only the `assigned` wake: a conversation the person starts gives the agent nothing to
   * answer yet, and the person speaks first. The `created` activity is written either way.
   *
   * `extra.workProduct` links the task to a work product and names the stage it serves. The work products service
   * passes it when a work product enters a stage.
   *
   * `extra.waitsForStage` marks a task that an agent wrote for the next stage of its work product.
   */
  type Creation = Omit<TaskCreateArgs, "parentTaskId"> & { parentTaskId?: string | null; independenceReason?: string };
  type ResolveMoves = (tx: Executor, parentId: string | null, functionId: string | null) => Promise<{ measureId: string; businessFunctionId: string } | null>;

  async function createWithin(tx: Executor, companyId: string, input: Creation, actor: RequestActor | null, extra: { resolveMoves?: ResolveMoves; caller?: repo.TaskRow | null; lateAnswer?: boolean; blockedByTaskIds?: string[]; conversation?: Pick<repo.TaskRow, "conversationAgentId" | "conversationUserId" | "conversationState">; teamBrowserSignIn?: boolean; routineRunId?: string; plannedRoutineId?: string; silentAssign?: boolean; createdBy?: Actor; movesMeasureId?: string; setupSlotKey?: string; setupSlot?: SolutionConnection; setupOptional?: boolean; workProduct?: { id: string; stageId: string | null };   startsAt?: Date; goalId?: string | null; resultOfWorkProductId?: string; resultOffsetHours?: number; openedWith?: WakeReason; directAssignment?: boolean; assignmentMode?: typeof DELIVERY_MODE; fromPerson?: boolean; noteSourceId?: string; ruleId?: string; waitsForStage?: boolean } = {}): Promise<Task & { reused?: true }> {
    // Spec 2026-11-03: a task has no type. The work product carries the type, the fields and the stage.
    if (input.deliverableTypeId) {
      throw new ValidationError("A task has no deliverable type. Create the deliverable with create_work_product.", { field: "deliverableTypeId" });
    }
    // PRD 4.4: a scheduled task starts at its time. The schedule gives the time, so a scheduled task with none is refused.
    if (input.status === "scheduled" && !extra.startsAt) throw new ValidationError(SCHEDULED_NEEDS_START, { field: "status" });
    await validateActor(tx, deps.tenancy, companyId, input.assignee, "assignee");
    // The product stage already waits for its own steps. A companion carries
    // a distinct return only when the caller asks for one.
    const stageStep = !!(input.workProductId || extra.workProduct) && !input.delegateResearch;
    const caller = extra.caller;
    const pendingChoice = !!caller && !extra.lateAnswer && await hasResponsibilityContract(tx, caller);
    const relation = resolveDelegation({
      callerId: caller?.id ?? null, plan: !!caller && isPlanTask(caller), pendingChoice,
      lateAnswer: !!extra.lateAnswer, stageStep, nextStage: !!extra.waitsForStage,
    }, input);
    if ("conflict" in relation) {
      if (extra.waitsForStage) throw new ValidationError(relation.conflict, { field: "returnMode" });
      throw new ConflictError(relation.conflict, { field: "returnMode" });
    }
    const { parentTaskId, returnMode } = relation;
    if (input.resultAudience === "recipient" && (!parentTaskId || stageStep || input.delegateResearch))
      throw new ValidationError("A recipient result needs a coordinating assignment and its own production task.");
    if (parentTaskId) await lockCompany(tx, companyId);
    const parent = parentTaskId ? await validateParent(tx, companyId, [], parentTaskId, returnMode === "parent") : null;
    const detached = pendingChoice && !stageStep && !extra.waitsForStage && returnMode === "record" ? caller : null;
    if (detached) input = { ...input, businessFunctionId: input.businessFunctionId ?? detached.businessFunctionId };
    const moves = await extra.resolveMoves?.(tx, parentTaskId, input.businessFunctionId ?? null);
    if (moves && !input.businessFunctionId) input = { ...input, businessFunctionId: moves.businessFunctionId };
    const joined = !extra.workProduct && input.workProductId ? await workProductOf(tx, companyId, input.workProductId, input.businessFunctionId ?? null) : null;
    const linked = extra.workProduct ?? joined;
    const linkedFunctionId = joined?.businessFunctionId ?? null;
    // A child names no function of its own, so it works for its parent's function. A work product names its own function.
    if (input.delegateResearch) {
      if (returnMode !== "parent" || !parent?.requiredSource || (input.requiredSource && !isDeepStrictEqual(parent.requiredSource, input.requiredSource)))
        throw new ValidationError("Delegate research from a parent with a required source and keep its question.");
      input = { ...input, requiredSource: parent.requiredSource };
    }
    const declaredFunctionId = input.businessFunctionId ?? linkedFunctionId ?? parent?.businessFunctionId ?? null;
    const assigneeAgentId = input.assignee?.kind === "agent" ? input.assignee.id : null;
    const assigneeFunctionId = !declaredFunctionId && !linked && !parent && !input.teamId && !extra.conversation && assigneeAgentId
      ? await functionOfAssignee(tx, companyId, assigneeAgentId) : null;
    const work = await workOf(tx, companyId, { businessFunctionId: declaredFunctionId ?? assigneeFunctionId, fields: input.fields ?? {} });
    const assigneeActor: Actor | null = input.assignee;
    const explicitTeamId = input.teamId ?? parent?.teamId ?? detached?.teamId ?? null;
    if (returnMode === "parent") checkCoordinator(parent, { teamId: explicitTeamId ?? work.teamId, businessFunctionId: work.businessFunctionId });
    if (pendingChoice && !stageStep && assigneeAgentId && caller?.teamId &&
        (await findAgent(tx, companyId, assigneeAgentId))?.teamId !== caller.teamId)
      throw new ConflictError("The specialist must belong to the commissioned team.");
    if (detached) checkCoordinator(detached, { teamId: explicitTeamId ?? work.teamId, businessFunctionId: work.businessFunctionId });
    let ownerTeam = work.teamId ?? parent?.teamId ?? null;
    if (!ownerTeam && parent?.issuingNamespaceId) {
      const [origin] = await tx.select({ teamId: taskNamespaces.teamId }).from(taskNamespaces)
        .where(and(eq(taskNamespaces.companyId, companyId), eq(taskNamespaces.id, parent.issuingNamespaceId)));
      ownerTeam = origin?.teamId ?? null;
    }
    if (input.teamId) {
      if (ownerTeam && ownerTeam !== input.teamId) throw new ValidationError("The task belongs to another team", { field: "teamId" });
      if (!(await findTeam(tx, companyId, input.teamId))) throw new NotFoundError("Team not found in this organization", { field: "teamId" });
      ownerTeam = input.teamId;
    }
    // Mail has no implied business function, but its recipient still belongs to a team.
    if (!ownerTeam && assigneeAgentId) ownerTeam = (await findAgent(tx, companyId, assigneeAgentId))?.teamId ?? null;
    const { identifier, issuingNamespaceId } = await allocateIdentifier(tx, companyId, ownerTeam ?? null);
    const id = newId();
    const assignee = actorPair(assigneeActor);
    if (input.requiredSource && input.status === "done") throw new ValidationError("Start the research task before completing it.");
    const inserted = await repo.insertTask(tx, {
      ...extra.conversation,
      requiredSource: input.requiredSource ?? null,
      id,
      companyId,
      identifier,
      issuingNamespaceId,
      teamId: explicitTeamId,
      // An agent's title names a tool in words: the person reads it on every list.
      title: actor?.kind === "agent" ? toolNamesInWords(input.title) : input.title,
      description: input.description,
      status: input.status,
      priority: input.priority,
      assigneeKind: assignee.kind,
      assigneeId: assignee.id,
      parentTaskId,
      returnMode,
      dueDate: input.dueDate,
      createdByKind: extra.createdBy?.kind ?? actor?.kind ?? null,
      createdById: extra.createdBy?.id ?? actor?.id ?? null,
      createdByRunId: extra.createdBy ? null : (actor?.runId ?? null),
      completedAt: input.status === "done" ? new Date() : null,
      routineRunId: extra.routineRunId ?? null,
      businessFunctionId: work.businessFunctionId,
      fields: work.fields,
      movesMeasureId: moves?.measureId ?? extra.movesMeasureId ?? null,
      setupSlotKey: extra.setupSlotKey ?? null,
      setupSlot: extra.setupSlot ?? null,
      setupOptional: extra.setupOptional ?? false,
      workProductId: linked?.id ?? null,
      workProductStageId: linked?.stageId ?? null,
      ...(extra.startsAt ? { startsAt: extra.startsAt } : {}),
      ...(extra.goalId ? { goalId: extra.goalId } : {}),
      ...(extra.resultOfWorkProductId ? { resultOfWorkProductId: extra.resultOfWorkProductId } : {}),
      ...(extra.resultOffsetHours !== undefined ? { resultOffsetHours: extra.resultOffsetHours } : {}),
      ...(extra.openedWith ? { openedWith: extra.openedWith } : {}),
      ...(extra.fromPerson ? { fromPerson: true } : {}),
      // Plan Task C1: the note of the person that asked for this setup change.
      ...(extra.noteSourceId ? { noteSourceId: extra.noteSourceId } : {}),
      ...(extra.ruleId ? { ruleId: extra.ruleId } : {}),
      // Part E: an agent wrote this task for the next stage of its work product. It waits for that stage.
      ...(extra.waitsForStage ? { waitsForStage: true } : {}),
    });
    if (input.requiredSource) await validateResearchSource(tx, companyId, id, input.requiredSource, deps.researchPermissions?.current);
    // A routine attaches the documents of its own list, so no agent and no person attached them.
    if (input.documentIds && input.documentIds.length > 0) await attachDocumentsWithin(tx, companyId, id, input.documentIds, extra.routineRunId ? null : toActor(actor?.kind ?? null, actor?.id ?? null));
    await record(tx, companyId, id, actor, {
      kind: "created",
      data: { identifier, status: input.status, priority: input.priority, assignee: assigneeActor, parentTaskId, returnMode,
        ...((input.resultAudience || pendingChoice) && { resultAudience: input.resultAudience ?? "team" }),
        ...(detached && { originatingRootId: detached.id, independenceReason: input.independenceReason?.trim() }),
        ...(deps.issueResponsibilities !== false && extra.directAssignment && extra.assignmentMode === DELIVERY_MODE && { responsibilityVersion: 1 }),
        ...(actor?.kind === "user" && input.requireAcceptance && { requireAcceptance: true }),
        ...(extra.assignmentMode && { assignmentMode: extra.assignmentMode }),
        ...(extra.directAssignment && { directAssignment: true }),
        ...(extra.teamBrowserSignIn ? { teamBrowserSignIn: true } : {}),
        ...(extra.conversation && actor?.kind === "user" ? { mailSubjectHash: createHash("sha256").update(input.title).digest("hex") } : {}),
        ...(extra.plannedRoutineId ? { plannedRoutineId: extra.plannedRoutineId } : {}), ...(linked ? { workProductId: linked.id, workProductStageId: linked.stageId } : {}) },
    });
    for (const blockerId of new Set(extra.blockedByTaskIds)) {
      await load(tx, companyId, blockerId);
      await addBlockerWithin(tx, companyId, blockerId, id, actor);
    }
    // A scheduled task wakes nobody now. The start wakes its assignee.
    if (assigneeActor?.kind === "agent" && !isClosed(input.status) && input.status !== "scheduled" && !extra.silentAssign) {
      await deps.wakes.enqueue(tx, { companyId, agentId: assigneeActor.id, taskId: id, reason: "assigned", detail: id, requestedBy: actor, payload: { mutation: "create" } });
    }
    log.info("task created", { companyId, taskId: inserted.id, identifier: inserted.identifier });
    return repo.toTask(inserted);
  }

  return {
    async board(companyId: string, query: TaskBoardQuery): Promise<TaskBoardList> {
      await requireCompany(companyId);
      const beforeId = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
      const rows = await repo.listBoardRows(db, companyId, query.teamId, new Date(query.since), query.limit + 1, beforeId);
      const page = rows.slice(0, query.limit);
      const extra = await taskReadsOf(db, companyId, page);
      return {
        items: page.map(row => ({ ...repo.toBoardItem(row), ...extra.get(row.id)! })),
        nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!.id) : null,
      };
    },

    async list(companyId: string, query: TaskListQuery): Promise<TaskList> {
      await requireCompany(companyId);
      const beforeId = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
      const filter: repo.TaskFilter = {};
      if (query.status) filter.status = query.status;
      if (query.assignee) filter.assignee = query.assignee;
      if (query.parentTaskId) filter.parentTaskId = query.parentTaskId;
      if (query.q) filter.q = query.q;
      if (query.blocked) filter.blocked = true;
      if (query.hideRoutineRuns) filter.hideRoutineRuns = true;
      if (query.routineRunsOnly) filter.routineRunsOnly = true;
      if (query.businessFunctionId) filter.businessFunctionId = query.businessFunctionId;
      if (query.deliverableTypeId) filter.deliverableTypeId = query.deliverableTypeId;
      if (query.inFunction) filter.inFunction = true;
      if (query.teamWork) filter.teamWork = true;
      if (query.teamId) filter.teamId = query.teamId;
      // One extra row says whether a next page exists, without a count query.
      const rows = await repo.listTasks(db, companyId, filter, query.limit + 1, beforeId);
      const page = rows.slice(0, query.limit);
      const last = page[page.length - 1];
      const extra = await taskReadsOf(db, companyId, page);
      return { items: page.map((row) => ({ ...repo.toTask(row), ...(extra.get(row.id) ?? { workProduct: null, waitsOnPerson: false, goal: null }) })), nextCursor: rows.length > query.limit && last ? encodeCursor(last.id) : null };
    },

    createWithin,

    // Direct chat has one thread per person and agent. Inbox subjects have
    // their own origin key and wake only when a message needs an answer.
    async createConversationWithin(tx: Executor, companyId: string, userId: string, agentId: string, title: string,
      input: { kind: "chat" } | { kind: "mail"; origin: string; requireAcceptance?: boolean | undefined }
        | { kind: "introduction"; createdBy: typeof SYSTEM_ACTOR; origin: string; assignmentId: string | null; description: string }) {
      const chat = input.kind === "chat";
      const intro = input.kind === "introduction";
      const task = await createWithin(tx, companyId, {
        title, description: intro ? input.description : "", status: "in_review", priority: 0,
        assignee: { kind: "agent", id: agentId }, parentTaskId: null, dueDate: null,
        ...(input.kind === "mail" && input.requireAcceptance && { requireAcceptance: true }),
      }, { kind: "user", id: userId }, {
        silentAssign: !chat, ...(intro && { createdBy: input.createdBy }),
        conversation: { conversationAgentId: agentId, conversationUserId: chat ? userId : null, conversationState: intro ? "answered" : "waiting" },
      });
      if (!chat) await tx.insert(inboxSubjects).values({ companyId, userId, taskId: task.id,
        origin: input.origin, assignmentId: intro ? input.assignmentId : null });
      return task;
    },
    researchInstructions(companyId: string, agentId: string, taskId: string, source: NonNullable<Task["requiredSource"]>) {
      return researchSourceInstructions(deps.db, companyId, agentId, taskId, source, deps.researchPermissions?.current);
    },
    /** Opens a task that the server starts. Its description holds facts, and the slug of the skill with the method. */
    openTriggered: (tx: Executor, input: TriggeredTask): Promise<Task> => openTriggeredTask(tx, { tasks: { createWithin }, wakes: deps.wakes }, input),
    startScheduledWithin,

    /**
     * `fromPerson` is true only when the person wrote the task. A task that the server writes for the person, such as
     * a chat, a sign-in or an import, leaves it unset.
     */
    async create(companyId: string, input: Creation, actor: RequestActor, options: { resolveMoves?: ResolveMoves; blockedByTaskIds?: string[]; movesMeasureId?: string; fromPerson?: boolean } = {}): Promise<Task & { reused?: true }> {
      await requireCompany(companyId);
      const { fromPerson, ...rest } = options;
      const write = async (tx: Tx) => {
        const origin = await authorizeMutation(tx, actor, { companyId, taskIds: [input.parentTaskId, ...options.blockedByTaskIds ?? []], functionIds: [input.businessFunctionId], productIds: [input.workProductId], lockCompany: true,
          createTask: { workProductId: input.workProductId, assigneeId: input.assignee?.id } });
        // Authority locks the requested IDs and the run task, the only possible implicit parent.
        const caller = origin?.taskId ? await repo.lockTask(tx, companyId, origin.taskId) : null;
        return createWithin(tx, companyId, input, actor, { ...rest, caller,
          lateAnswer: origin?.kind === "run" && origin.lateAnswer, ...(fromPerson && actor.kind === "user" ? { fromPerson: true } : {}) });
      };
      const task = options.blockedByTaskIds?.length
        ? await retryOnLockConflict(() => db.transaction(write, { isolationLevel: "serializable" }))
        : await retryOnLockConflict(() => db.transaction(write));
      if (fromPerson && actor.kind === "user") {
        if (deps.notes) void deps.notes.route({ companyId, sourceId: `brief:${task.id}` });
      }
      return task;
    },

    async get(companyId: string, id: string): Promise<TaskDetail> {
      await requireCompany(companyId);
      return detail(companyId, (tx) => repo.findTask(tx, companyId, id), { taskId: id });
    },

    /** The task alone (no parent, children, relations, or checkout); the agent action routes answer with it. */
    async getPlain(companyId: string, id: string): Promise<Task> {
      return repo.toTask(await load(db, companyId, id));
    },

    async getByIdentifier(companyId: string, identifier: string): Promise<TaskDetail> {
      await requireCompany(companyId);
      return detail(companyId, (tx) => repo.findTaskByIdentifier(tx, companyId, identifier), { identifier });
    },

    /** `options.reviewRequest` is request_review's own `in_review`. An agent's `in_review` by hand is refused. */
    async patch(companyId: string, id: string, patch: TaskPatch, actor: RequestActor, options: { reviewRequest?: boolean; transaction?: Tx } = {}): Promise<Task> {
      // An agent changes a task through `update_task`. It changes only what that tool offers, and the assignee.
      if (actor.kind === "agent") {
        const refused = Object.keys(patch).filter((key) => !AGENT_PATCH_FIELDS.has(key));
        if (refused.length > 0) throw new ForbiddenError(`An agent cannot change ${refused.join(", ")} on a task.`, { fields: refused });
      }
      let held: TaskHold | null = null;
      let askedOwner: string | null = null;
      const requested = patch;
      const write = async (tx: Tx) => {
        // A lock retry starts from the request, never a prior attempt's adjusted status or hold.
        let patch = requested;
        held = null;
        askedOwner = null;
        await authorizeMutation(tx, actor, { companyId, taskIds: [id, patch.parentTaskId], standing: true, lockCompany: changingParent });
        const asked = await repo.findTask(tx, companyId, id);
        if (!asked) throw new NotFoundError("Task not found", { companyId, taskId: id });
        const reopening = isClosed(asked.status) && patch.status !== undefined && !isClosed(patch.status);
        if (reopening && patch.returnMode === undefined && patch.parentTaskId === undefined) await prepareReopen(tx, asked, actor);
        // A parallel reviewer can have read "done" before another review
        // reopened this task. Never demote the writer that has since started.
        if (actor.kind === "agent" && actor.runId && patch.status === "todo" && !patch.assignee && asked.status === "in_progress") {
          const running = await findRunningRunForTask(tx, companyId, id);
          if (running && running.id !== actor.runId) patch = { ...patch, status: asked.status };
        }
        const sourceChanged = patch.requiredSource !== undefined || (asked.requiredSource && (patch.assignee !== undefined || patch.businessFunctionId !== undefined));
        if (sourceChanged) {
          if (patch.requiredSource !== undefined && actor.kind !== "user" && (!patch.requiredSource || (asked.requiredSource && !isDeepStrictEqual(asked.requiredSource, patch.requiredSource))))
            throw new ForbiddenError("Only the owner can replace or waive a required research source.");
          if (isClosed(asked.status)) throw new ConflictError("Reopen the task before changing its research source.");
        }
        if (actor.kind === "agent" && patch.fields !== undefined) patch = { ...patch, fields: await agentFieldsOf(tx, companyId, asked, patch.fields, actor.id) };
        // The agent's resolution is part of what goes out, so the hold reads the task with it.
        const current = patch.resolution !== undefined ? { ...asked, resolution: patch.resolution } : asked;
        /*
         * Rule 7: done on the last task before a terminal stage sends the work product out, and a rule may hold that.
         *
         * A held task stays in review, where a task that waits on a person shows. The rest of the patch still lands.
         * The refusal comes after the commit, because a throw inside the transaction would undo the approval.
         */
        if (actor.kind === "agent" && asked.status === "scheduled" && patch.status !== undefined && patch.status !== "scheduled") {
          throw new ConflictError(STARTS_AT_ITS_TIME, { status: asked.status, taskId: id });
        }
        // Part E: a task written for the next stage starts on entry to that stage. A person may still edit or cancel it.
        if (patch.status === "todo" || patch.status === "in_progress" || patch.status === "done") {
          const waits = await waitsForStageRefusal(tx, asked);
          if (waits) throw new ConflictError(waits, { code: "waits_for_stage", taskId: id });
        }
        if (actor.kind === "agent" && patch.status === "in_review" && asked.status !== "in_review" && !options.reviewRequest) {
          throw new ConflictError(IN_REVIEW_BY_HAND, { code: "in_review_by_hand", taskId: id });
        }
        let checksPassed = false;
        if (patch.status === "done" && asked.status !== "done") {
          const close = await prepareCloseWithin(tx, current, actor, { kind:"patch", patch });
          if (close.kind === "next") {
            askedOwner = close.message;
            patch = { ...patch, status: asked.status };
          } else {
            checksPassed = close.checksPassed;
            held = close.held;
          }
          if (held?.preparation) {
            if (actor.kind === "agent") await deps.wakes.enqueue(tx, { companyId, agentId: actor.id, taskId: id, reason: "continuation",
              detail: `prepare-review:${held.ruleId}:${held.preparation.revisionId ?? "first"}`, requestedBy: actor,
              payload: { reviewPreparation: held.preparation, instruction: held.refusal } });
            return current;
          }
          if (held) patch = { ...patch, status: "in_review" };
        }
        /*
         * An agent cancels a task it created here, and says why in the resolution. Part C5: a task another agent or a
         * person created goes through cancel_task, where the lead asks and the rules decide whether a person approves.
         * The Editor raised "Connect website and CMS", learned the pages live in GitHub, and closed the task with its card.
         */
        const agentCancels = actor.kind === "agent" && patch.status === "cancelled" && !isClosed(asked.status);
        const cancelsOwn = agentCancels && asked.createdByKind === "agent" && asked.createdById === actor.id;
        const cancelsOwnConnect = cancelsOwn && asked.setupSlotKey !== null;
        if (cancelsOwnConnect && !patch.resolution?.trim()) throw new ValidationError("Say in resolution why the tool is not needed.", { field: "resolution" });
        if (cancelsOwn && !patch.resolution?.trim()) throw new ValidationError(SAY_WHY_YOU_CANCEL, { field: "resolution" });
        // An agent cannot close a task while the person still owes an answer on it. The hold above keeps a held deliverable open.
        if (actor.kind === "agent" && !cancelsOwnConnect && patch.status !== undefined && isClosed(patch.status) && !isClosed(asked.status) && (await personOwesOnTask(tx, companyId, id))) {
          throw new ConflictError("This task waits on the boss. You cannot close it.", { code: "waits_on_person", taskId: id });
        }
        if (actor.kind === "agent" && patch.status === "done" && !isClosed(asked.status) && (await userRequiresAcceptance(tx, companyId, id) || await taskRequiresReview(tx, companyId, id))) {
          throw new ConflictError("This work still requires explicit approval. Request review when the version is ready.", { code: "waits_on_person", taskId: id });
        }
        if (agentCancels && !cancelsOwn) throw new ForbiddenError(CANCEL_WITH_THE_TOOL, { code: "cancel_not_allowed", taskId: id });
        const changes: repo.TaskChanges = {};
        const events: ActivityEvent[] = [];
        if (patch.requiredSource !== undefined) changes.requiredSource = patch.requiredSource;
        if (patch.title !== undefined && patch.title !== current.title) changes.title = actor.kind === "agent" ? toolNamesInWords(patch.title) : patch.title;
        if (patch.description !== undefined && patch.description !== current.description) changes.description = patch.description;
        if (patch.dueDate !== undefined && patch.dueDate !== current.dueDate) changes.dueDate = patch.dueDate;
        if (patch.status !== undefined && patch.status !== current.status) {
          changes.status = patch.status;
          // Spec §5: completed_at is set when the status becomes done and cleared on any other status.
          changes.completedAt = patch.status === "done" ? new Date() : null;
          /*
           * Part 5: a done that sends the work product out says so, so the send-outs can be counted. The move itself
           * reaches `first_published`. An agent other than the filer that marks it done passed it in review. A held
           * task did not go out, and still passed.
           */
          const data: Record<string, unknown> = { before: current.status, after: patch.status };
          const goesOut = patch.status === "done" && (await wouldSendOut(tx, current));
          if (goesOut) data.sentOut = true;
          if ((goesOut || held || checksPassed) && isReviewer(current, actor)) data.review = "pass";
          events.push({ kind: "status_changed", data });
        }
        if (patch.priority !== undefined && patch.priority !== current.priority) {
          changes.priority = patch.priority;
          events.push({ kind: "priority_changed", data: { before: current.priority, after: patch.priority } });
        }
        if (patch.assignee !== undefined) {
          const assignment = await assignmentChange(tx, current, patch.assignee);
          if (assignment) {
            Object.assign(changes, assignment);
            events.push({ kind: "assigned", data: { before: toActor(current.assigneeKind, current.assigneeId), after: patch.assignee } });
          }
        }
        if (patch.deliverableTypeId !== undefined && patch.deliverableTypeId !== null) {
          throw new ValidationError("A task has no deliverable type. The work product carries the type.", { field: "deliverableTypeId" });
        }
        if (patch.businessFunctionId !== undefined || patch.fields !== undefined) {
          const functionId = patch.businessFunctionId === undefined ? current.businessFunctionId : patch.businessFunctionId;
          const work = await workOf(tx, companyId, { businessFunctionId: functionId, fields: patch.fields ?? current.fields });
          if (work.businessFunctionId !== current.businessFunctionId) {
            // A task of a work product works for the work product's function.
            if (current.workProductId) throw new ValidationError("This task belongs to a work product of another business function", { field: "businessFunctionId" });
            changes.businessFunctionId = work.businessFunctionId;
          }
          if (JSON.stringify(work.fields) !== JSON.stringify(current.fields)) changes.fields = work.fields;
        }
        // PRD 4.4: a person moves a scheduled task with startsAt. A scheduled task needs a start time.
        const statusAfter = patch.status ?? current.status;
        if (patch.startsAt !== undefined) {
          if (statusAfter !== "scheduled") throw new ValidationError(START_ONLY_WHEN_SCHEDULED, { field: "startsAt" });
          if (Date.parse(patch.startsAt) <= Date.now()) throw new ValidationError(START_HAS_PASSED, { field: "startsAt" });
          changes.startsAt = new Date(patch.startsAt);
        } else if (patch.status === "scheduled" && current.status !== "scheduled" && current.startsAt === null) {
          throw new ValidationError(SCHEDULED_NEEDS_START, { field: "startsAt" });
        }
        if (patch.waitingOn !== undefined && patch.waitingOn !== current.waitingOn) {
          if (patch.waitingOn) await assertExternalWait(tx, companyId, id, patch.waitingOn);
          changes.waitingOn = patch.waitingOn;
          changes.waitingSince = patch.waitingOn === null ? null : new Date();
        }
        // A held task waits on the person now, and the person's request says so. It no longer waits on the named party.
        if (held && current.waitingOn !== null) {
          changes.waitingOn = null;
          changes.waitingSince = null;
        }
        // Finished work waits on nobody. A close clears the party, as `doneWithin` and `cancelWithin` do.
        if (changes.status !== undefined && isClosed(changes.status) && current.waitingOn !== null && patch.waitingOn === undefined) {
          changes.waitingOn = null;
          changes.waitingSince = null;
        }
        if (patch.resolution !== undefined && patch.resolution !== asked.resolution) changes.resolution = patch.resolution;
        if (patch.parentTaskId !== undefined || patch.returnMode !== undefined) {
          const relation = resolveDelegation({ current }, {
            ...(patch.parentTaskId !== undefined && { parentTaskId: patch.parentTaskId }),
            ...(patch.returnMode && { returnMode: patch.returnMode }),
          });
          if ("conflict" in relation) throw new ConflictError(relation.conflict);
          const { parentTaskId: after, returnMode } = relation;
          const parent = after ? await validateParent(tx, companyId, [id], after, returnMode === "parent") : null;
          if (returnMode === "parent" && (!parent || !isClosed(statusAfter))) checkCoordinator(parent, { ...current, ...changes });
          if (after !== current.parentTaskId || returnMode !== current.returnMode || reopening) {
            changes.parentTaskId = after;
            changes.returnMode = returnMode;
            events.push({ kind: "parent_changed", data: { before: current.parentTaskId, after, returnMode, reason: "Operator changed return destination" } });
          }
        }
        if (changes.businessFunctionId !== undefined && !isClosed(statusAfter)) {
          const next = { ...current, ...changes };
          if (next.returnMode === "parent" && next.parentTaskId) checkCoordinator(await repo.lockTask(tx, companyId, next.parentTaskId), next);
          for (const child of await repo.lockChildren(tx, companyId, id, "returns")) checkCoordinator(next, child);
        }
        if (patch.documentIds !== undefined) {
          const filerOrHolder = (current.createdByKind === "agent" && current.createdById === actor.id) || (current.assigneeKind === "agent" && current.assigneeId === actor.id);
          if (actor.kind === "agent" && !filerOrHolder) throw new ForbiddenError("Only the agent that filed this task or holds it can change its attached documents.", { field: "documentIds" });
          await attachDocumentsWithin(tx, companyId, id, patch.documentIds, { kind: actor.kind, id: actor.id });
        }
        // Nothing changed: no write, so updated_at stays put and no activity is recorded.
        if (Object.keys(changes).length === 0) return current;
        const updated = await repo.updateTask(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Task not found", { companyId, taskId: id });
        let amendment: string | undefined;
        if ((changes.title !== undefined || changes.description !== undefined) && await usesDelivery(tx,companyId,id)) {
          if (actor.kind === "agent") throw new ForbiddenError("Only the requester can change the assignment brief.");
          amendment = await record(tx,companyId,id,actor,{kind:"assignment_direction",data:{assignmentEffect:"amend"}});
        }
        if (sourceChanged && updated.requiredSource) await validateResearchSource(tx, companyId, id, updated.requiredSource, deps.researchPermissions?.current);
        if (changes.status !== undefined || changes.assigneeKind !== undefined) await clearInapplicableCapacityWait(tx, updated, changes.assigneeKind !== undefined);
        let statusActivityId: string | null = null;
        for (const event of events) {
          const activityId = await record(tx, companyId, id, actor, event);
          if (event.kind === "status_changed") statusActivityId = activityId;
        }
        // A status change says the work moved, which resolves the runtime's own stalls (it could not run, it was
        // throttled, it waited on a dependency) and nothing the operator still owes. So it clears only those and the
        // recompute restates the oldest governance cause still open: moving a task is not answering an approval.
        if (changes.status !== undefined && !isClosed(updated.status) && updated.blockedReasonCode) {
          await deps.governance.release(tx, { companyId, taskId: id, codes: RUN_RESOLVED_CODES, resolvedBy: actor.kind === "user" ? "operator" : "run_advanced" });
        }

        // Wake triggers, after the writes so the gates read the new state.
        // A re-save of the same assignee changes nothing, so it wakes nobody.
        const assigneeChanged = changes.assigneeKind !== undefined && !(current.assigneeKind === updated.assigneeKind && current.assigneeId === updated.assigneeId);
        if (assigneeChanged && !isClosed(updated.status)) await revokeTaskRuns(tx, companyId, id);
        if (assigneeChanged && updated.assigneeKind === "agent" && updated.assigneeId && !isClosed(updated.status) && updated.status !== "scheduled") {
          const previousAgent = current.assigneeKind === "agent" ? current.assigneeId : null;
          await deps.wakes.enqueue(tx, {
            companyId,
            agentId: updated.assigneeId,
            taskId: id,
            reason: previousAgent ? "reassigned" : "assigned",
            // The time is in the key, so assigning the same agent a second time wakes it a second time.
            detail: `${previousAgent ? `${previousAgent}>${updated.assigneeId}` : id}@${new Date().toISOString()}`,
            requestedBy: actor,
            payload: { mutation: "patch" },
          });
        } else if (changes.status !== undefined && isClosed(current.status) && !isClosed(updated.status)) {
          const wakeId = updated.assigneeKind === "agent" ? updated.assigneeId : null;
          if (wakeId) await deps.wakes.enqueue(tx, { companyId, agentId: wakeId, taskId: id, reason: "reopened", detail: statusActivityId ?? id, requestedBy: actor });
        } else if (changes.status !== undefined && current.status === "scheduled" && (updated.status === "todo" || updated.status === "in_progress")) {
          // PRD 4.4: a person starts a scheduled task before its time. Its agent wakes as at the start.
          const wakeId = updated.assigneeKind === "agent" ? updated.assigneeId : null;
          if (wakeId) await deps.wakes.enqueue(tx, { companyId, agentId: wakeId, taskId: id, reason: "scheduled_start", detail: statusActivityId ?? id, requestedBy: actor, payload: { mutation: "patch" } });
        } else if (amendment) {
          await continueAssignment(tx,updated,actor,deps.wakes,{kind:"amend"},amendment);
        }
        if (changes.status !== undefined && isClosed(updated.status)) {
          await onClosed(tx, companyId, updated, actor, current.status);
        }
        return (await repo.findTask(tx, companyId, id)) ?? updated;
      };
      const changingParent = patch.parentTaskId !== undefined || patch.returnMode !== undefined;
      const row = options.transaction ? await write(options.transaction) :
        await retryOnLockConflict(() => db.transaction(write, changingParent ? { isolationLevel: "serializable" } : undefined));
      if (held) {
        const hold: TaskHold = held;
        if (hold.preparation) throw new ConflictError(hold.refusal, { code: "review_material_required", ...hold.preparation, taskId: id });
        throw new ConflictError(hold.refusal, { code: "held", ruleId: hold.ruleId, requestId: hold.requestId, taskId: id });
      }
      // The comment and the wake are committed, and so is the rest of the patch. The refusal comes after.
      if (askedOwner) throw new ConflictError(askedOwner, { code: "next_task_asked", taskId: id });
      return repo.toTask(row);
    },

    blockStatus,
    unblockStatus,
    async sendOutWithin(tx: Executor, companyId: string, taskId: string, resolution: string, by: Actor, winningInteractionId?: string) {
      await closeWithin(tx, companyId, taskId, by, "approved", resolution, winningInteractionId);
    },
    doneWithin(tx: Executor, companyId: string, taskId: string, resolution: string, by: Actor, options: { sentBack?: boolean; winningInteractionId?: string } = {}) {
      return closeWithin(tx, companyId, taskId, by, options.sentBack ? "sendBack" : "internal", resolution, options.winningInteractionId);
    },
    cancelWithin,
    async checkoutWithin(tx: Executor, task: repo.TaskRow, agentId: string, runId: string) {
      const agent = { kind: "agent" as const, id: agentId };
      await assignWithin(tx, task, agent, { ...agent, runId }, { status: "in_progress" });
    },
    startWrittenWithin,
    reassignWithin,
    reworkWithin,
    sendBackWithin,
    reworkerOf,
    assertExternalWait,
    assertNoDependencyCycle,
    addBlockerWithin,

    async discussAssignment(tx: Executor, companyId: string, taskId: string, threadId: string, actor: RequestActor, action: "pause" | "resume") {
      const task = await repo.lockTask(tx, companyId, taskId);
      if (!task) throw new ConflictError("Work has finished. Refresh to reply with feedback.");
      const [hold] = await tx.select().from(taskRelations).where(and(eq(taskRelations.companyId, companyId),
        eq(taskRelations.taskId, threadId), eq(taskRelations.relatedTaskId, taskId), eq(taskRelations.kind, "blocks")));
      const change = decideDiscussion({status: task.status, blockedReasonCode: task.blockedReasonCode, held: !!hold}, {action});
      if (change.kind === "deny") throw new ConflictError(change.reason);
      if (change.kind === "replay") return false;
      if (action === "pause") {
        await addBlockerWithin(tx, companyId, threadId, taskId, actor);
        await revokeTaskRuns(tx, companyId, taskId);
        await deps.blockers.block(tx, { companyId, taskId, cause: "dependency", params: { blocker: "your conversation with the lead" } });
        await blockStatus(tx, companyId, taskId, actor);
      } else {
        await removeRelationWithin(tx, companyId, hold!.id, actor);
        await restateDependency(tx, companyId, taskId, actor, "discussion:" + hold!.id, "resume");
      }
      return true;
    },

    /** The caller locks the company and authenticates the active coordinating run in this transaction. */
    async transferDelegationWithin(tx: Executor, companyId: string, successorId: string, input: DelegationTransfer, actor: RequestActor) {
      const before = input.expectedParentTaskId;
      if (before === successorId) throw new ConflictError("Select a separate coordinating task.");
      const source = await repo.lockTask(tx, companyId, before);
      if (!source || isClosed(source.status) || source.assigneeKind !== actor.kind || source.assigneeId !== actor.id) {
        throw new ForbiddenError("Only the active coordinator can transfer its returns.");
      }
      const children = await repo.lockChildren(tx, companyId, before, "returns");
      const outstandingTaskIds = children.map(child => child.id);
      if (!children.length || !isDeepStrictEqual([...input.childTaskIds].sort(), outstandingTaskIds)) {
        throw new ConflictError("Transfer all outstanding returns together.", { outstandingTaskIds });
      }
      const target = await validateParent(tx, companyId, outstandingTaskIds, successorId, true);
      checkCoordinator(target, source);
      for (const child of children) {
        checkCoordinator(target, child);
        await repo.updateTask(tx, companyId, child.id, { parentTaskId: successorId, returnMode: "parent" });
        await record(tx, companyId, child.id, actor, { kind: "parent_changed",
          data: { before, after: successorId, returnMode: "parent", reason: input.reason } });
      }
      return { childTaskIds: outstandingTaskIds };
    },

    /** A review can release only the author task its own open task directly blocks. */
    async requestChangesWithin(tx: Executor, companyId: string, reviewId: string, authorId: string, instructions: string, actor: { kind: "agent"; id: string; runId: string }): Promise<{ task: Task; failedRuleKeys: string[] }> {
      const [run] = await tx.select({ id: runs.id }).from(runs).where(and(
        eq(runs.id, actor.runId), eq(runs.companyId, companyId), eq(runs.agentId, actor.id), eq(runs.taskId, reviewId), eq(runs.status, "running"),
      )).for("share");
      if (!run) throw new ForbiddenError("Request changes from the run assigned to this review.");

      const review = await repo.lockTask(tx, companyId, reviewId);
      const author = await repo.lockTask(tx, companyId, authorId);
      if (!review || !author) throw new NotFoundError("Review or author task not found");
      if (review.assigneeKind !== "agent" || review.assigneeId !== actor.id) throw new ForbiddenError("This review is assigned to another owner.");
      if (isClosed(review.status) || isClosed(author.status) || author.assigneeKind !== "agent" || !author.assigneeId || author.assigneeId === actor.id) {
        throw new ConflictError("Request changes on an open task assigned to another agent.");
      }
      const links = await relations.listRelationsForTask(tx, companyId, reviewId);
      const blocks = links.find(r => r.kind === "blocks" && r.taskId === reviewId && r.relatedTaskId === authorId);
      const waits = links.find(r => r.kind === "blocks" && r.taskId === authorId && r.relatedTaskId === reviewId);
      if (!blocks) {
        // Only this handoff's return edge and original instructions constitute a replay.
        const [receipt] = waits ? await tx.select({ id: taskActivity.id }).from(taskActivity)
          .innerJoin(taskComments, sql`${taskComments.id}::text = ${taskActivity.data}->>'revisionCommentId'`)
          .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, reviewId), eq(taskActivity.kind, "relation_removed"),
            eq(taskActivity.actorId, actor.id), sql`${taskActivity.data}->>'returnRelationId' = ${waits.id}`, eq(taskComments.body, instructions))).limit(1) : [];
        if (receipt) return { task: repo.toTask(author), failedRuleKeys: [] };
        throw new ConflictError("Your review must directly block the author's task.");
      }
      const failed = await assertSendBackAnswered(tx, companyId, review, actor, instructions);
      if (failed.length && review.workProductId) {
        const product = await workProductRepo.findWorkProduct(tx, companyId, review.workProductId);
        if (product) await writeCheckFailedHits(tx, companyId, product.businessFunctionId, failed);
      }
      const removed = await relations.deleteRelation(tx, companyId, blocks.id);
      if (!removed) throw new ConflictError("The review dependency has changed.");
      if (await relations.hasBlockingPath(tx, companyId, reviewId, authorId)) {
        throw new ConflictError("The author's task still depends on your review through another task.");
      }
      const returnRelationId = waits?.id ?? await addBlockerWithin(tx, companyId, authorId, reviewId, actor);
      // The reviewer can end this run. The author's completion releases the review through onClosed.
      if (!review.blockedReasonCode || REVISION_WAIT_CODES.some(code => code === review.blockedReasonCode)) {
        const reviewer = await findAgent(tx, companyId, actor.id);
        const pending = await relations.listOpenBlockersForTask(tx, companyId, reviewId);
        await blockStatus(tx, companyId, reviewId, actor);
        await deps.blockers.block(tx, { companyId, taskId: reviewId, cause: "dependency", runId: actor.runId,
          params: { agent: reviewer?.name ?? "The reviewer", blocker: pending.map(b => b.identifier).join(", ") } });
      }
      const comment = await addCommentInTx(tx, companyId, authorId, { body: instructions }, actor, { silent: true });
      const event: ActivityEvent = { kind: "relation_removed", data: { relationId: blocks.id, kind: "blocks", taskId: reviewId, relatedTaskId: authorId, revisionCommentId: comment.id, returnRelationId } };
      await record(tx, companyId, authorId, actor, event);
      await record(tx, companyId, reviewId, actor, event);
      await releaseRevisionAuthor(tx, companyId, author, reviewId, blocks.id, comment.id, actor);
      return { task: repo.toTask(await load(tx, companyId, authorId)), failedRuleKeys: failed.map(check => check.ruleKey) };
    },

    async repairReciprocalRevisions(): Promise<number> {
      return retryOnLockConflict(() => db.transaction(async tx => {
        const pairs = await relations.reciprocalRevisionHandoffs(tx);
        for (const pair of pairs) {
          const author = await load(tx, pair.companyId, pair.authorId);
          await removeRelationWithin(tx, pair.companyId, pair.reverseId, SYSTEM_ACTOR);
          await releaseRevisionAuthor(tx, pair.companyId, author, pair.reviewId, pair.reverseId, pair.commentId, SYSTEM_ACTOR);
        }
        return pairs.length;
      }, { isolationLevel: "serializable" }));
    },

    /** Why the task stopped, newest first (P7 slice one). */
    async blockers(companyId: string, taskId: string): Promise<TaskBlockerList> {
      await requireCompany(companyId);
      await load(db, companyId, taskId);
      return deps.blockers.history(companyId, taskId);
    },

    async addRelation(companyId: string, taskId: string, input: TaskRelationCreate, actor: RequestActor): Promise<TaskRelation> {
      // Malformed regardless of state, so a 400 before any query; the DB check is the backstop.
      if (input.relatedTaskId === taskId) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "relatedTaskId", message: "A task cannot relate to itself" }] });
      }
      await requireCompany(companyId);
      // Part 9 pass test, M7: a deadlock with another write on one of the two tasks aborts this one. It runs again.
      const row = await retryOnLockConflict(() => db.transaction(async (tx) => {
        await load(tx, companyId, taskId);
        if (!(await repo.findTask(tx, companyId, input.relatedTaskId))) {
          throw new NotFoundError("Related task not found in this organization", { field: "relatedTaskId", relatedTaskId: input.relatedTaskId });
        }
        const inserted = await linkWithin(tx, companyId, taskId, input.relatedTaskId, input.kind, actor);
        // Refresh the complete dependency list even if admission already refused the task.
        if (inserted.kind === "blocks") await restateDependency(tx, companyId, inserted.relatedTaskId, actor, `relation:${inserted.id}`);
        return inserted;
      }, { isolationLevel: "serializable" }));
      return relations.toTaskRelation(row);
    },

    changeDependenciesWithin,

    /** Replace or extend the incoming edges as one edit. A rejected edge rolls back the entire batch. */
    async changeDependencies(companyId: string, taskId: string, blockerIds: string[], actor: RequestActor, mode: "add" | "replace"): Promise<void> {
      await retryOnLockConflict(() => db.transaction(async tx => {
        await authorizeMutation(tx, actor, { companyId, taskIds: [taskId, ...blockerIds] });
        return changeDependenciesWithin(tx, companyId, taskId, blockerIds, actor, mode);
      }, { isolationLevel: "serializable" }));
    },

    async removeRelation(companyId: string, relationId: string, actor: RequestActor): Promise<void> {
      await requireCompany(companyId);
      await retryOnLockConflict(() => db.transaction(async (tx) => {
        const removed = await removeRelationWithin(tx, companyId, relationId, actor);
        if (removed.kind === "blocks") await restateDependency(tx, companyId, removed.relatedTaskId, actor, `relation:${removed.id}`);
      }));
    },

    /** `silent: true` writes no wake trigger (the executor's stranded comment, the queued-comment delivery). */
    async addComment(companyId: string, taskId: string, input: TaskCommentCreate, actor: RequestActor, options: AddCommentOptions = {}): Promise<TaskComment> {
      await requireCompany(companyId);
      const comment = await retryOnLockConflict(() => db.transaction(async tx => {
        await authorizeMutation(tx, actor, { companyId, taskIds: [taskId], standing: true });
        return addCommentInTx(tx, companyId, taskId, input, actor, options);
      }));
      // A quarantined comment is not the person's words, so the router does not get it.
      if (actor.kind === "user" && !options.sourceTrust && deps.notes) void deps.notes.route({ companyId, sourceId: `comment:${comment.id}` });
      /**
       * A quarantined comment is not published anywhere until an operator promotes it, least of all off this machine.
       *
       * Awaited. `publishComment` never throws, so there is nothing to guard
       * against, and floating it was measurably wrong: it leaves a read against `chat_conversations` in flight after
       * the request has answered, and the next thing that wants an ACCESS EXCLUSIVE lock on that table — a test
       * suite's TRUNCATE, a migration — waits behind a query nobody is holding a handle to.
       */
      if (!options.sourceTrust) await deps.channels?.publishComment(companyId, taskId, comment);
      return comment;
    },
    addCommentInTx,

    // ---- What a run did (the executor's effects count): rows that carry its run id ----

    /** Activity rows this run wrote on the task (data.runId), oldest first. */
    async activityForRun(companyId: string, taskId: string, runId: string): Promise<TaskActivity[]> {
      return (await listActivityForRun(db, companyId, taskId, runId)).map(toTaskActivity);
    },
    /** Revisions this run wrote on any document of the task. */
    async documentRevisionsForRun(companyId: string, taskId: string, runId: string): Promise<number> {
      return countRevisionsForRun(db, companyId, "task", taskId, runId);
    },
    async countTasksCreatedByRun(companyId: string, runId: string): Promise<number> {
      return repo.countTasksCreatedByRun(db, companyId, runId);
    },
    /** Continuation runs after a run with no progress, for the MAX_CONTINUATIONS cap; carry-on runs are not counted. */
    async countContinuationRunsForTask(companyId: string, taskId: string): Promise<number> {
      return countNoProgressContinuations(db, companyId, taskId);
    },

    /**
     * Author-only enforcement for edit and delete is deferred to authenticated mode: today the
     * resolved user is the single local operator, so every comment is theirs (spec §5 resolver swap).
     */
    async editComment(companyId: string, commentId: string, input: TaskCommentPatch): Promise<TaskComment> {
      await requireCompany(companyId);
      const row = await db.transaction(async tx => {
        await guardTurnSource(tx,companyId,commentId);
        return comments.updateCommentBody(tx,companyId,commentId,input.body);
      });
      if (!row) throw new NotFoundError("Comment not found", { companyId, commentId });
      return comments.toTaskComment(row);
    },

    /** The comment goes; its `commented` activity row stays (append-only, spec §5). */
    async removeComment(companyId: string, commentId: string): Promise<void> {
      await requireCompany(companyId);
      await db.transaction(async tx => {
        await guardTurnSource(tx,companyId,commentId);
        if (!(await comments.deleteComment(tx, companyId, commentId))) throw new NotFoundError("Comment not found", { companyId, commentId });
      });
    },

    async thread(companyId: string, taskId: string): Promise<TaskThread> {
      await requireCompany(companyId);
      await load(db, companyId, taskId);
      const [commentRows, activityRows, interactionRows, notes] = await Promise.all([
        comments.listCommentsForTask(db, companyId, taskId),
        listActivityForTask(db, companyId, taskId),
        listInteractionsForTask(db, companyId, taskId),
        sortedNotesOf(db, companyId, taskId),
      ]);
      return { items: mergeThread(commentRows, activityRows, interactionRows), notes };
    },

    /**
     * Spec §5: no soft delete. Comments, activity, and relations go through the FK cascade; children
     * keep their rows with parent_task_id set to null; documents have no FK to their owner and links
     * none to their entity, so both are deleted here, all in one transaction. The surviving end of
     * every relation gets a relation_removed row so its thread stays coherent. Counters only move
     * forward, so a deleted identifier is never reused.
     */
    async remove(companyId: string, id: string, actor: RequestActor): Promise<void> {
      await requireCompany(companyId);
      await db.transaction(async (tx) => {
        const gone = await repo.lockTask(tx, companyId, id);
        if (!gone) throw new NotFoundError("Task not found", { companyId, taskId: id });
        await retireReturns(tx, companyId, id, actor, true);
        for (const relation of await relations.listRelationsForTask(tx, companyId, id)) {
          const survivor = relation.taskId === id ? relation.relatedTaskId : relation.taskId;
          await record(tx, companyId, survivor, actor, {
            kind: "relation_removed",
            data: { relationId: relation.id, kind: relation.kind, taskId: relation.taskId, relatedTaskId: relation.relatedTaskId },
          });
        }
        const [binding] = await tx.select({ key: resultBindings.resultKey }).from(resultBindings)
          .where(and(eq(resultBindings.companyId, companyId), eq(resultBindings.taskId, id))).limit(1);
        if (binding) throw new ConflictError("Keep the task to preserve its result history.");
        await deleteDocumentsByOwner(tx, companyId, "task", id);
        if (!(await repo.deleteTask(tx, companyId, id))) throw new NotFoundError("Task not found", { companyId, taskId: id });
        // A deleted setup task owes nothing. Its request went with it, so the function may start.
        if (deps.setup) await deps.setup.startFunctionIfNothingOwed(tx, companyId, gone.businessFunctionId);
      });
      log.info("task deleted", { companyId, taskId: id });
    },
  };
}

export type TaskService = ReturnType<typeof createTaskService>;
