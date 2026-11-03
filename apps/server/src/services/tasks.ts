import { newId, pipelineStages, pipelineTransitions, runs, teams, type Database, type Executor } from "@hindsight-os/db";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type {
  Actor,
  SourceTrust,
  Task,
  TaskActivity,
  TaskActivityKind,
  TaskBlockerList,
  TaskComment,
  TaskCommentCreate,
  TaskCommentPatch,
  TaskCreateArgs,
  TaskDetail,
  TaskList,
  TaskListQuery,
  TaskMove,
  TaskOrigin,
  TaskPatch,
  TaskRelation,
  ActorKind,
  TaskRelationCreate,
  TaskRelationKind,
  TaskStatus,
  TaskThread,
  ThreadItem,
  TenancySlot,
} from "@hindsight-os/shared";
import type { CommentReaction, DeliverableField, SolutionConnection } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { actorPair, sameActor, toActor } from "../db/actors";
import { reach } from "./milestones";
import { decodeCursor, encodeCursor } from "../db/cursor";
import { isUniqueViolation, retryOnLockConflict } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent, findAgentBySlug, toApiStatus } from "../repos/agents";
import { findDeliverableType, findFunction, type DeliverableTypeRow } from "../repos/business-functions";
import { solutionOfTask } from "../repos/function-of-task";
import { findMeasure } from "../repos/facts";
import { findCheckout, toTaskCheckout } from "../repos/checkouts";
import { findCompanyById, lockCompany, setCompanyNextTaskNumber } from "../repos/companies";
import { countRevisionsForRun, deleteDocumentsByOwner } from "../repos/documents";
import { deleteLinks } from "../repos/hindsight-links";
import { approvePendingOnTask, listInteractionsForTask, personOwesOnTask, toTaskInteraction, withdrawPendingForTask, type InteractionRow } from "../repos/interactions";
import { findProject, lockProject, setProjectNextTaskNumber } from "../repos/projects";
import { countRunsForTaskBySource } from "../repos/runs";
import { countActivityMarked, insertActivity, listActivityForRun, listActivityForTask, toTaskActivity, type ActivityRow } from "../repos/task-activity";
import * as comments from "../repos/task-comments";
import * as relations from "../repos/task-relations";
import * as repo from "../repos/tasks";
import { validateActor } from "./actors";
import { identityFieldOf, validateTaskFields } from "./deliverable-fields";
import { originOf } from "./task-origin";
import type { BlockerService } from "./blockers";
import type { TaskHold } from "./rule-holds";
import { RUN_RESOLVED_CODES, type GovernanceBlockers } from "./governance-blockers";
import type { MemoryService } from "./memory";
import { extractMentions } from "./mentions";
import { wouldCreateCycle } from "./tree";
import type { WakeService } from "./wakes";

/**
 * What an agent may change on a task: the fields `update_task` offers, and the assignee under the trust rules.
 * `fields` has its own check in `agentFieldsOf`: only the filer or the assignee changes them, and only while the
 * work is open.
 */
const AGENT_PATCH_FIELDS: ReadonlySet<string> = new Set(["title", "description", "status", "priority", "resolution", "assignee", "fields"]);

export interface TaskServiceDeps {
  db: Database;
  log: Logger;
  /** Whether a person may be named on work here. A person needs a role in the organization. */
  tenancy: TenancySlot;
  blockers: BlockerService;
  /** The one place that decides which governance cause a task shows: a clear here resolves only what moved and restates the rest. */
  governance: GovernanceBlockers;
  wakes: WakeService;
  /** A task moved to cancelled: the run service (Task 9) cancels any run on it. Called after the transaction commits. */
  onTaskCancelled?: ((companyId: string, taskId: string) => Promise<void>) | undefined;
  /** Spec §7a and Part 5: comments, reviews and send-outs are retained after the commit, each with a stable id. */
  memory?: MemoryService | undefined;
  /**
   * P5b channels: a task bound to a Slack thread has a person reading it. Called after the comment's own
   * transaction commits, from `addComment` only — never from `addCommentInTx`, which is the path a message
   * *arriving* from a channel takes, and a channel that published what it had just received would talk to itself.
   */
  channels?: ChannelPublishSeam | undefined;
  /** Part 3: the rule that may hold done on a deliverable. The rule hold service is built later, so app.ts fills this in. */
  holds?: TaskHoldSeam | undefined;
  /** Setup: a cancelled or deleted setup task owes the person nothing, so the function may start. app.ts fills this in. */
  setup?: TaskSetupSeam | undefined;
}

/** The one thing the task service asks of the setup service: start the function if nothing is owed. */
export interface TaskSetupSeam {
  startFunctionIfNothingOwed(tx: Executor, companyId: string, businessFunctionId: string | null): Promise<boolean>;
}

/** The one thing the task service asks of the rule hold service: may this deliverable task go out now. */
export interface TaskHoldSeam {
  guardTaskWithin(tx: Executor, companyId: string, task: repo.TaskRow, actor: RequestActor | null): Promise<TaskHold | null>;
}

/** The one thing the task service asks of the channel layer: this comment happened, put it where its people are. */
export interface ChannelPublishSeam {
  publishComment(companyId: string, taskId: string, comment: TaskComment): Promise<void>;
}

const CLOSED: readonly TaskStatus[] = ["done", "cancelled"];

const isClosed = (status: TaskStatus) => CLOSED.includes(status);
/** Part 5: the most notes a look-back wake carries. The newest are kept. */
export const LOOK_BACK_NOTES = 5;

/**
 * Run seven, fault N2: the most rounds a child task spends in review.
 *
 * Paperclip caps review rounds on an issue. Run five's Zep card took three rounds. Runs six and seven took one.
 * Three rounds give two reworks. A child that needs a fourth has the wrong brief, and a new child with a new brief
 * costs less than another round.
 */
export const MAX_REVIEW_ROUNDS = 3;

type StageRow = typeof pipelineStages.$inferSelect;

/** Run seven, fault N3: a stage named by its key or its name, in any case. */
export function findStageNamed<T extends { key: string; name: string }>(stages: readonly T[], named: string): T | undefined {
  const wanted = named.trim().toLowerCase();
  return stages.find((stage) => stage.key.toLowerCase() === wanted || stage.name.trim().toLowerCase() === wanted);
}

/** The review stage of a function: the stage keyed `review`. Every catalog entry with a review names it so. */
export function reviewStageOf<T extends { key: string }>(stages: readonly T[]): T | undefined {
  return stages.find((stage) => stage.key === "review");
}

/** A child task is a step under another task, with no type of its own. Its stage is only the review stage. */
function isStepChild(task: Pick<repo.TaskRow, "deliverableTypeId" | "parentTaskId">): boolean {
  return !task.deliverableTypeId && task.parentTaskId !== null;
}

interface WorkInput {
  businessFunctionId: string | null;
  deliverableTypeId: string | null;
  fields: Record<string, unknown>;
}

interface ActivityEvent {
  kind: TaskActivityKind;
  data: Record<string, unknown>;
}

/** Spec §5: `blocks` is directional; `relates_to` and `duplicates` are symmetric and stored once with task_id < related_task_id. */
export function normalizeRelation(taskId: string, relatedTaskId: string, kind: TaskRelationKind): { taskId: string; relatedTaskId: string } {
  if (kind === "blocks" || taskId < relatedTaskId) return { taskId, relatedTaskId };
  return { taskId: relatedTaskId, relatedTaskId: taskId };
}

/** What a comment write may carry besides its body: no wake, and the quarantine stamp a reviewed agent's words get. */
export interface AddCommentOptions {
  silent?: boolean | undefined;
  sourceTrust?: SourceTrust | undefined;
}

/**
 * Spec §5 thread view: comments, activity, and (P3) the interactions an agent asked about, merged by time,
 * ascending; `commented` rows are suppressed because the comment itself is rendered. Rows from one transaction
 * share a timestamp, so the time-ordered id breaks ties.
 */
export function mergeThread(commentRows: readonly comments.CommentRow[], activityRows: readonly ActivityRow[], interactionRows: readonly InteractionRow[] = []): ThreadItem[] {
  const keyed: { at: number; id: string; item: ThreadItem }[] = [
    ...commentRows.map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "comment" as const, comment: comments.toTaskComment(row) } })),
    ...activityRows
      .filter((row) => row.kind !== "commented")
      // The card carries the question and its answer, so the two activity rows beside it would say it twice.
      .filter((row) => row.kind !== "question_asked" && row.kind !== "question_answered")
      .map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "activity" as const, activity: toTaskActivity(row) } })),
    ...interactionRows.map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "interaction" as const, interaction: toTaskInteraction(row) } })),
  ];
  keyed.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return keyed.map((entry) => entry.item);
}

export function createTaskService(deps: TaskServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  async function load(executor: Executor, companyId: string, id: string): Promise<repo.TaskRow> {
    const row = await repo.findTask(executor, companyId, id);
    if (!row) throw new NotFoundError("Task not found", { companyId, taskId: id });
    return row;
  }

  /**
   * Spec §5 identifier allocation: `SELECT ... FOR UPDATE` on the project row (or the company row
   * for project-less tasks), read and increment `next_task_number`, inside the caller's insert
   * transaction. Project keys never equal the company task key, so the two sequences cannot collide.
   *
   * Lock order is always company → project → document. Every per-company write takes the company
   * row first, so a create (project row FOR UPDATE, then KEY SHARE on the company row through the
   * task's company_id FK) and a patch (company row FOR UPDATE, then KEY SHARE on the project row
   * through project_id) can never wait on each other in opposite order.
   */
  async function allocateIdentifier(tx: Executor, companyId: string, projectId: string | null): Promise<string> {
    const company = await lockCompany(tx, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    if (projectId) {
      const project = await lockProject(tx, companyId, projectId);
      if (!project) throw new NotFoundError("Project not found in this company", { field: "projectId", projectId });
      await setProjectNextTaskNumber(tx, project.id, project.nextTaskNumber + 1);
      return `${project.key}-${project.nextTaskNumber}`;
    }
    await setCompanyNextTaskNumber(tx, company.id, company.nextTaskNumber + 1);
    return `${company.taskKey}-${company.nextTaskNumber}`;
  }

  async function requireProject(tx: Executor, companyId: string, projectId: string): Promise<void> {
    if (!(await findProject(tx, companyId, projectId))) throw new NotFoundError("Project not found in this company", { field: "projectId", projectId });
  }

  /** Spec §5: parent and child share a company; a task cannot be its own parent or descendant. Call under the company lock when `taskId` is set. */
  async function validateParent(tx: Executor, companyId: string, taskId: string | null, parentId: string): Promise<void> {
    if (parentId === taskId) throw new ConflictError("A task cannot be its own parent", { field: "parentTaskId" });
    if (!(await repo.findTask(tx, companyId, parentId))) {
      throw new NotFoundError("Parent task not found in this company", { field: "parentTaskId", parentTaskId: parentId });
    }
    if (taskId) {
      const rows = (await repo.listTaskParents(tx, companyId)).map((row) => ({ id: row.id, parentId: row.parentTaskId }));
      if (wouldCreateCycle(taskId, parentId, rows)) {
        throw new ConflictError("This parent would make the task its own ancestor", { field: "parentTaskId", parentTaskId: parentId });
      }
    }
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

  /**
   * A task closed (done or cancelled): wake the parent's agent when this was its last open child, and the agent of every
   * task this one blocked that now has no other open blocker (clearing its `dependency` reason and `blocked` status).
   * Task 3.3: a deliverable is a task, so its own done sends it out.
   */
  async function onClosed(tx: Executor, companyId: string, closed: repo.TaskRow, actor: RequestActor): Promise<void> {
    /*
     * The wake detail names this finish, not only the task. A reviewer can reopen a task, and the task can finish again.
     * The speed check of 2026-11-02 (F1) found that the second finish had the key of the first and made no wake.
     * The parent then sat in To do with nothing queued. A second delivery of the same finish has the same stamp,
     * so it still makes one wake.
     */
    const finish = `${closed.id}@${(closed.completedAt ?? closed.updatedAt).toISOString()}`;
    // A closed task owes the person nothing. Its pending requests are withdrawn, and its sentence is restated.
    if ((await withdrawPendingForTask(tx, companyId, closed.id)) > 0) {
      await deps.governance.release(tx, { companyId, taskId: closed.id, codes: ["question_pending", "confirmation_pending", "approval_pending"], resolvedBy: "superseded" });
    }
    // A cancelled setup task owes nothing. Done goes through the setup service, which starts the function itself.
    if (closed.status === "cancelled" && deps.setup) await deps.setup.startFunctionIfNothingOwed(tx, companyId, closed.businessFunctionId);
    if (closed.parentTaskId) {
      const parent = await repo.findTask(tx, companyId, closed.parentTaskId);
      if (parent && parent.assigneeKind === "agent" && parent.assigneeId && !isClosed(parent.status) && (await repo.countOpenChildren(tx, companyId, parent.id)) === 0) {
        await deps.wakes.enqueue(tx, {
          companyId,
          agentId: parent.assigneeId,
          taskId: parent.id,
          reason: closed.status === "cancelled" ? "cancelled" : "children_completed",
          detail: finish,
          requestedBy: actor,
          payload: { childTaskId: closed.id },
        });
      }
    }
    for (const blocked of await relations.listBlockedByTask(tx, companyId, closed.id)) {
      if (blocked.assigneeKind !== "agent" || !blocked.assigneeId || isClosed(blocked.status)) continue;
      const stillOpen = await relations.listOpenBlockersForTask(tx, companyId, blocked.id);
      if (stillOpen.length > 0) {
        /*
         * It is still blocked, but not on what its sentence says.
         *
         * The sentence is written when admission refuses the task, and a task that is blocked is not actionable,
         * so nothing runs admission on it again and the sentence never changes. On a live company a task read
         * "Waiting on STRK-3" for thirty-eight minutes: STRK-3 had been done for half an hour and the task was
         * really waiting on SWTT-5. A board that names the wrong blocker sends whoever reads it to the wrong task.
         */
        const owner = await findAgent(tx, companyId, blocked.assigneeId);
        await deps.blockers.block(tx, { companyId, taskId: blocked.id, cause: "dependency", params: { agent: owner?.name ?? "The agent", blocker: stillOpen.map((b) => b.identifier).join(", ") } });
        continue;
      }
      await deps.wakes.enqueue(tx, { companyId, agentId: blocked.assigneeId, taskId: blocked.id, reason: "dependency_cleared", detail: finish, requestedBy: actor, payload: { blockerTaskId: closed.id } });
      // The dependency is what closing this task resolved, and only that: whatever else the task is waiting on is
      // restated by the recompute, so an open approval's sentence is not wiped by a blocker going away.
      await deps.governance.release(tx, { companyId, taskId: blocked.id, codes: ["dependency"], resolvedBy: actor.kind === "user" ? "operator" : "run_advanced" });
      await unblockStatus(tx, companyId, blocked.id, actor);
    }
    if (closed.status === "done") await wakeForLookBack(tx, companyId, closed, actor);
  }

  /**
   * Part 5, Task 5.3: what went wrong on a deliverable before it closed. A send-back is a person's
   * `change_requested` decision on an approve request. A failed review is an agent's backward move with a note.
   */
  async function badOutcomesOf(tx: Executor, companyId: string, taskId: string): Promise<Array<{ kind: "send_back" | "failed_review"; note: string }>> {
    const activity = await listActivityForTask(tx, companyId, taskId);
    const sentBack = activity.filter((a) => a.kind === "approval_decided" && a.data.status === "change_requested");
    const failed = activity.filter((a) => a.kind === "transitioned" && a.data.review === "fail");
    if (sentBack.length === 0 && failed.length === 0) return [];
    // The note is read from the decision itself. A later decision on the same request overwrites the request's result.
    const outcomes = [
      ...sentBack.map((a) => ({ at: a.createdAt.getTime(), kind: "send_back" as const, note: typeof a.data.note === "string" ? a.data.note : "" })),
      ...failed.map((a) => ({ at: a.createdAt.getTime(), kind: "failed_review" as const, note: typeof a.data.note === "string" ? a.data.note : "" })),
    ];
    return outcomes.sort((a, b) => a.at - b.at).map(({ kind, note }) => ({ kind, note }));
  }

  /**
   * Part 5, Task 5.3: a deliverable closed after a send-back or a failed review. Its agent looks back.
   *
   * The lesson belongs to the maker. The agent that filed the task looks back when it is still active. The agent
   * that holds the task looks back otherwise. A task that closed clean wakes nobody. The detail counts the bad
   * outcomes, so a later close after a new send-back wakes the agent again.
   */
  async function wakeForLookBack(tx: Executor, companyId: string, closed: repo.TaskRow, actor: RequestActor): Promise<void> {
    if (!(await isDeliverableTask(tx, companyId, closed))) return;
    const outcomes = await badOutcomesOf(tx, companyId, closed.id);
    if (outcomes.length === 0) return;
    const filer = closed.createdByKind === "agent" && closed.createdById ? await findAgent(tx, companyId, closed.createdById) : null;
    const filerActive = filer !== null && toApiStatus(filer.status) === "active";
    const agentId = filerActive ? filer.id : closed.assigneeKind === "agent" && closed.assigneeId ? closed.assigneeId : null;
    if (!agentId) return;
    await deps.wakes.enqueue(tx, {
      companyId,
      agentId,
      taskId: closed.id,
      reason: "look_back",
      detail: `${closed.id}:${outcomes.length}`,
      requestedBy: actor,
      payload: {
        lookBack: {
          identifier: closed.identifier,
          sendBacks: outcomes.filter((o) => o.kind === "send_back").length,
          failedReviews: outcomes.filter((o) => o.kind === "failed_review").length,
          // The last five notes only. A task sent back many times would fill the prompt with old notes.
          notes: outcomes
            .filter((o) => o.note.trim() !== "")
            .slice(-LOOK_BACK_NOTES)
            .map((o) => ({ kind: o.kind, note: o.note.trim().slice(0, 2000) })),
        },
      },
    });
  }

  /**
   * Spec §7a and Part 5: a person's words on a task are retained after the commit, once, under a stable id. An
   * agent's own comment is not feedback. Never throws: a failure is logged and the person's write has already landed.
   * Exported for the executor, which delivers queued comments outside this service's own comment path.
   */
  async function retainOperatorFeedback(companyId: string, taskId: string, actor: RequestActor, text: string, context: (identifier: string) => string, documentId: string): Promise<void> {
    if (!deps.memory || actor.kind !== "user") return;
    try {
      const task = await repo.findTask(db, companyId, taskId);
      if (!task) return;
      await deps.memory.retainTaskEvent({ companyId, taskId, documentId, kind: "feedback", content: text, context: context(task.identifier), personId: actor.id });
    } catch (err) {
      log.warn("retain feedback skipped", { companyId, taskId, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** True for a task of a type that goes out of the organization. Its done sends it out. */
  async function isDeliverableTask(tx: Executor, companyId: string, task: repo.TaskRow): Promise<boolean> {
    if (!task.deliverableTypeId) return false;
    return (await findDeliverableType(tx, companyId, task.deliverableTypeId))?.isDeliverable === true;
  }

  /**
   * Part 5: an agent other than the one that filed the deliverable reviews it. The filer is the agent that created
   * the task. A task an install or a person made has no filer, so nothing on it is a review.
   */
  function isReviewer(task: repo.TaskRow, actor: RequestActor): boolean {
    return actor.kind === "agent" && task.createdByKind === "agent" && task.createdById !== null && task.createdById !== actor.id;
  }

  /** After the commit: a review of a deliverable, `review:<task id>:r<round>`, in the filer's scope. */
  function rememberReview(companyId: string, task: repo.TaskRow, review: { round: number; passed: boolean; note: string; stage?: string | undefined }): void {
    if (!deps.memory) return;
    const verdict = review.passed ? "passed" : `failed and went back${review.stage ? ` to ${review.stage}` : ""}`;
    const content = [`Review of ${task.identifier} (${task.title}): ${verdict}.`, ...(review.note.trim() ? ["", review.note.trim()] : [])].join("\n");
    void deps.memory.retainTaskEvent({
      companyId,
      taskId: task.id,
      agentId: task.createdById,
      documentId: `review:${task.id}:r${review.round}`,
      kind: "review",
      content,
      context: `agent review of ${task.identifier}, round ${review.round}`,
    });
  }

  /**
   * P10c R21: hand one open task to somebody else, on the caller's transaction.
   *
   * The project-close cascade calls it for every open task a temp still holds, before the temp is retired. Not a
   * patch: there is no actor to record because nobody asked for it — the project closing is what asked — and the
   * new assignee is woken, because an inherited task nobody is told about is an abandoned task with a new name.
   */
  async function reassignWithin(tx: Executor, companyId: string, taskId: string, assignee: Actor): Promise<void> {
    const current = await load(tx, companyId, taskId);
    const before = toActor(current.assigneeKind, current.assigneeId);
    if (sameActor(before, assignee)) return;
    await validateActor(tx, deps.tenancy, companyId, assignee, "assignee");
    const pair = actorPair(assignee);
    await repo.updateTask(tx, companyId, taskId, { assigneeKind: pair.kind, assigneeId: pair.id });
    await record(tx, companyId, taskId, null, { kind: "assigned", data: { before, after: assignee } });
    if (assignee.kind === "agent" && !isClosed(current.status)) {
      await deps.wakes.enqueue(tx, {
        companyId,
        agentId: assignee.id,
        taskId,
        reason: "reassigned",
        detail: `${before?.id ?? "nobody"}>${assignee.id}`,
        requestedBy: null,
        payload: { mutation: "project_closed" },
      });
    }
  }

  /**
   * A deliverable came back for a change. One agent reworks it, on the caller's transaction.
   *
   * The task is assigned to that agent, with an `assigned` activity. A task in review goes back to `todo`.
   * The caller wakes the agent. This writes no wake, so the one wake carries the note.
   */
  async function reworkWithin(tx: Executor, companyId: string, taskId: string, agentId: string, actor: RequestActor | null): Promise<void> {
    const current = await load(tx, companyId, taskId);
    if (isClosed(current.status)) return;
    const before = toActor(current.assigneeKind, current.assigneeId);
    const after: Actor = { kind: "agent", id: agentId };
    const changes: repo.TaskChanges = {};
    const assign = !sameActor(before, after);
    if (assign) {
      await validateActor(tx, deps.tenancy, companyId, after, "assignee");
      changes.assigneeKind = "agent";
      changes.assigneeId = agentId;
    }
    if (current.status === "in_review") changes.status = "todo";
    if (Object.keys(changes).length === 0) return;
    await repo.updateTask(tx, companyId, taskId, changes);
    if (assign) await record(tx, companyId, taskId, actor, { kind: "assigned", data: { before, after } });
    if (changes.status) await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: current.status, after: changes.status } });
  }

  /**
   * Run six, fault 4: a person sent the Zep card back from Published. It stayed in Published, so the rework went to
   * the person again with no review. A deliverable the person sends back now leaves its stage for the latest earlier
   * stage the reworker owns, else the stage just before. The stages after it run again, review among them. Answers
   * the agent that reworks it: the owner of that stage, else the reworker. A task in no stage, or in its first, stays.
   */
  async function sendBackWithin(tx: Executor, companyId: string, taskId: string, reworker: string, actor: RequestActor | null, note: string): Promise<string> {
    const current = await load(tx, companyId, taskId);
    if (!current.stageId || !current.businessFunctionId || isClosed(current.status)) return reworker;
    const fn = await findFunction(tx, companyId, current.businessFunctionId);
    if (!fn?.pipelineId) return reworker;
    const stages = await stagesOf(tx, fn.pipelineId);
    const from = stages.find((stage) => stage.id === current.stageId);
    if (!from) return reworker;
    const earlier = stages.filter((stage) => stage.position < from.position);
    const to = [...earlier].reverse().find((stage) => stage.ownerAgentId === reworker) ?? earlier.at(-1);
    if (!to) return reworker;
    await repo.updateTask(tx, companyId, taskId, { stageId: to.id, enteredStageAt: new Date() });
    await record(tx, companyId, taskId, actor, { kind: "transitioned", data: { fromStageId: from.id, toStageId: to.id, fromStage: from.name, toStage: to.name, note: note.trim(), sentBack: true } });
    return to.ownerAgentId ?? reworker;
  }

  /**
   * Run six, fault 4: an agent sends a deliverable out only from a stage it finishes in. A Writer that marks a card
   * done in Drafted skips the review. A pipeline that marks no stage terminal holds no such stage, and is not checked.
   */
  async function assertFinishingStage(tx: Executor, companyId: string, task: repo.TaskRow): Promise<void> {
    // A child task's only stage is its review stage, and the reviewer's done is its approval.
    if (!task.stageId || !task.businessFunctionId || isStepChild(task)) return;
    const fn = await findFunction(tx, companyId, task.businessFunctionId);
    if (!fn?.pipelineId) return;
    const stages = await stagesOf(tx, fn.pipelineId);
    const finishing = stages.filter((stage) => stage.isTerminal);
    const here = stages.find((stage) => stage.id === task.stageId);
    if (!here || finishing.length === 0 || here.isTerminal) return;
    throw new ConflictError(`This task is in ${here.name}. It goes out from ${finishing.map((stage) => stage.name).join(" or ")} only. Move it on through the stages first.`, { code: "not_a_finishing_stage", stage: here.name });
  }

  /** The agent that reworks a deliverable that came back: the agent that holds it, else the agent that filed it. */
  function reworkerOf(task: Pick<repo.TaskRow, "assigneeKind" | "assigneeId" | "createdByKind" | "createdById">, not: string | null = null): string | null {
    if (task.assigneeKind === "agent" && task.assigneeId && task.assigneeId !== not) return task.assigneeId;
    if (task.createdByKind === "agent" && task.createdById && task.createdById !== not) return task.createdById;
    return null;
  }

  /** blocked → todo with activity; the dependency-cleared trigger calls this. */
  async function unblockStatus(tx: Executor, companyId: string, taskId: string, actor: RequestActor): Promise<void> {
    const current = await load(tx, companyId, taskId);
    if (current.status !== "blocked") return;
    await repo.updateTask(tx, companyId, taskId, { status: "todo" });
    await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: "blocked", after: "todo" } });
  }

  /**
   * Part 3, Task 3.3: the deliverable task goes out. It is done, with its resolution, on the caller's transaction.
   *
   * The approval effect `send_out` calls this when a person approves. It never asks the rule again: the person
   * has just said yes. The agent's own resolution stays when it gave one. The approval's sentence fills it otherwise.
   */
  async function sendOutWithin(tx: Executor, companyId: string, taskId: string, resolution: string, by: Actor): Promise<void> {
    const current = await load(tx, companyId, taskId);
    if (current.status === "done") throw new ConflictError("That task is already done", { taskId });
    if (current.status === "cancelled") throw new ConflictError("That task was cancelled, so it does not go out", { taskId });
    const updated = await repo.updateTask(tx, companyId, taskId, { status: "done", completedAt: new Date(), resolution: current.resolution ?? resolution, waitingOn: null, waitingSince: null });
    if (!updated) throw new NotFoundError("Task not found", { companyId, taskId });
    // Part 5: the mark counts the times this task went out. The caller retains the send-out after its commit.
    await record(tx, companyId, taskId, by, { kind: "status_changed", data: { before: current.status, after: "done", sentOut: true } });
    if (updated.businessFunctionId) await reach(tx, log, companyId, updated.businessFunctionId, "first_published", { taskId });
    await onClosed(tx, companyId, updated, by);
    log.info("a deliverable task went out", { companyId, taskId, identifier: updated.identifier });
  }

  /**
   * The task is done, with its resolution, on the caller's transaction. A saved sign-in closes its connect task.
   *
   * A task already done or cancelled is left as it is, and the answer is false.
   */
  async function doneWithin(tx: Executor, companyId: string, taskId: string, resolution: string, by: Actor): Promise<boolean> {
    const current = await repo.findTask(tx, companyId, taskId);
    if (!current || isClosed(current.status)) return false;
    const updated = await repo.updateTask(tx, companyId, taskId, { status: "done", completedAt: new Date(), resolution: current.resolution ?? resolution, waitingOn: null, waitingSince: null });
    if (!updated) return false;
    await record(tx, companyId, taskId, by, { kind: "status_changed", data: { before: current.status, after: "done" } });
    await onClosed(tx, companyId, updated, by);
    return true;
  }

  /**
   * Task 3.16: the task is cancelled, on the caller's transaction. A refused request closes the task made for it.
   *
   * A task already done or cancelled is left as it is, and the answer is false.
   */
  async function cancelWithin(tx: Executor, companyId: string, taskId: string, by: Actor): Promise<boolean> {
    const current = await repo.findTask(tx, companyId, taskId);
    if (!current || isClosed(current.status)) return false;
    const updated = await repo.updateTask(tx, companyId, taskId, { status: "cancelled", completedAt: null, waitingOn: null, waitingSince: null });
    if (!updated) return false;
    await record(tx, companyId, taskId, by, { kind: "status_changed", data: { before: current.status, after: "cancelled" } });
    await onClosed(tx, companyId, updated, by);
    return true;
  }

  /**
   * backlog -> todo for an agent's task, with one wake. A finished setup calls this for the work it held.
   *
   * The task was created with `silentAssign`, so this wake is its first. Any other status is left alone.
   */
  async function releaseFromBacklogWithin(tx: Executor, companyId: string, taskId: string, actor: RequestActor | null): Promise<void> {
    const current = await load(tx, companyId, taskId);
    if (current.status !== "backlog") return;
    await repo.updateTask(tx, companyId, taskId, { status: "todo" });
    const activityId = await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: "backlog", after: "todo" } });
    if (current.assigneeKind === "agent" && current.assigneeId) {
      await deps.wakes.enqueue(tx, { companyId, agentId: current.assigneeId, taskId, reason: "assigned", detail: activityId, requestedBy: actor, payload: { mutation: "release" } });
    }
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
        return {
          ...repo.toTask(row),
          parent: parent ? repo.toTaskSummary(parent) : null,
          children: children.map((child) => ({ ...repo.toTaskSummary(child), waitsFor: childBlockers.filter((pair) => pair.taskId === child.id).map((pair) => pair.blockerId) })),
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
          fromSolution,
          origin: await originOf(tx, companyId, row, fromSolution),
          createdByRunId: row.createdByRunId,
          moves: await movesOfRow(tx, companyId, row),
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
    const task = await load(tx, companyId, taskId);
    const inserted = await comments.insertComment(tx, { id: newId(), companyId, taskId, authorKind: actor?.kind ?? null, authorId: actor?.id ?? null, body: input.body, ...(options.sourceTrust ? { sourceTrust: options.sourceTrust } : {}) });
    // Part 1: an agent's first comment on a function's work is the first finding the person sees.
    if (actor?.kind === "agent" && task.businessFunctionId) await reach(tx, log, companyId, task.businessFunctionId, "first_finding", { taskId, commentId: inserted.id, agentId: actor.id });
    // A quarantined comment wakes nobody: until the operator publishes it there is nothing anyone else may read.
    const silent = options.silent || Boolean(options.sourceTrust);
    // Spec §5: `commented` rows exist so the overview feed can show comments without a second query.
    await record(tx, companyId, taskId, actor, { kind: "commented", data: { commentId: inserted.id } });
    // Wake triggers. The assignee agent's own comments wake nobody (Paperclip's self-comment rule).
    const assigneeAgent = task.assigneeKind === "agent" ? task.assigneeId : null;
    const selfComment = actor?.kind === "agent" && actor.id === assigneeAgent;
    /**
     * A person's comment on a closed task opens it again, and wakes the agent with the comment.
     *
     * Run five: the person commented on a done task. The comment box says "say what you want done", and nobody
     * was woken. Paperclip opens the task again on such a comment (`issue_reopened_via_comment`). The task goes
     * back to todo. The wake goes to the assignee agent. With no assignee agent, it goes to the agent that asked
     * for a person's task, or else to the agent that last ran on it. With no agent to wake, the task stays closed,
     * because nobody would do the work. A comment by an agent, or one with no author, opens nothing.
     */
    if (isClosed(task.status)) {
      const reopener = !silent && actor?.kind === "user" ? await agentToReopenFor(tx, companyId, task) : null;
      if (!reopener) return comments.toTaskComment(inserted);
      await repo.updateTask(tx, companyId, taskId, { status: "todo", completedAt: null });
      const activityId = await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: task.status, after: "todo", reopenedBy: "comment", commentId: inserted.id } });
      // Run seven, fault N4: a deliverable that went out goes back to its drafting stage, and through review again.
      const drafter = await reopenToDraftingWithin(tx, companyId, taskId, actor, input.body);
      await deps.wakes.enqueue(tx, { companyId, agentId: drafter ?? reopener, taskId, reason: "reopened", detail: activityId, requestedBy: actor, payload: { commentIds: [inserted.id] } });
      return comments.toTaskComment(inserted);
    }
    if (!silent && !selfComment) {
      if (assigneeAgent) {
        await deps.wakes.enqueue(tx, { companyId, agentId: assigneeAgent, taskId, reason: "commented", detail: inserted.id, requestedBy: actor, payload: { commentIds: [inserted.id] } });
      } else if (actor?.kind === "user" && task.createdByKind === "agent" && task.createdById) {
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
   * The function, the type and the field values of one task, checked together.
   *
   * A type names its function, so a task given only a type gets the type's function. A type of another function
   * is refused. The values are checked against the type's field list.
   */
  async function workOf(tx: Executor, companyId: string, input: WorkInput): Promise<WorkInput & { type: DeliverableTypeRow | null }> {
    let businessFunctionId = input.businessFunctionId;
    let type: DeliverableTypeRow | null = null;
    if (input.deliverableTypeId) {
      type = await findDeliverableType(tx, companyId, input.deliverableTypeId);
      if (!type) throw new NotFoundError("Deliverable type not found in this organization", { field: "deliverableTypeId", deliverableTypeId: input.deliverableTypeId });
      if (businessFunctionId && businessFunctionId !== type.businessFunctionId) {
        throw new ValidationError("That deliverable type belongs to another business function", { field: "deliverableTypeId" });
      }
      businessFunctionId = type.businessFunctionId;
    } else if (businessFunctionId && !(await findFunction(tx, companyId, businessFunctionId))) {
      throw new NotFoundError("Business function not found in this organization", { field: "businessFunctionId", businessFunctionId });
    }
    validateTaskFields((type?.fields as DeliverableField[] | null) ?? [], input.fields, type !== null);
    return { businessFunctionId, deliverableTypeId: type?.id ?? null, fields: input.fields, type };
  }

  /**
   * Run six, fault 10: a new deliverable carries what its filer knows of the subject, and no drafted part.
   *
   * The Writer filed each card with the whole card on it, before the Watcher read the competitor's pages. A new
   * deliverable starts in the first stage. When another agent owns that stage, the filer gives the required fields
   * only. The stages write the rest in order. An empty value is no value: Codex sends every field.
   */
  async function refuseDraftedFields(tx: Executor, companyId: string, type: DeliverableTypeRow, fields: Record<string, unknown>, first: { name: string; ownerAgentId: string | null }): Promise<void> {
    const declared = (type.fields as DeliverableField[] | null) ?? [];
    const required = declared.filter((field) => field.required).map((field) => field.name);
    const extra = Object.entries(fields).filter(([name, value]) => !required.includes(name) && value !== null && value !== undefined && value !== "").map(([name]) => name);
    if (extra.length === 0) return;
    const owner = first.ownerAgentId ? ((await findAgent(tx, companyId, first.ownerAgentId))?.name ?? "its owner") : "its owner";
    throw new ValidationError(`A new ${type.label} starts in ${first.name}, which belongs to ${owner}. File it with its required fields only: ${required.join(", ")}. Write ${extra.join(", ")} in a later stage.`, { fields: extra.map((name) => ({ path: `fields.${name}`, message: "Written in a later stage" })) });
  }

  /**
   * The field values an agent's `update_task` writes on a task, merged over the values the task holds.
   *
   * Bug of 2026-11-01: the Writer reworked a battlecard after a send-back, and the server refused its new field
   * values. The agent that filed the task or holds it now changes them while the work is open. A task that waits on
   * an approval keeps the values the person reads. The identity field names the deliverable, so it does not change.
   */
  async function agentFieldsOf(tx: Executor, companyId: string, task: repo.TaskRow, given: Record<string, unknown>, agentId: string): Promise<Record<string, unknown>> {
    const filer = task.createdByKind === "agent" && task.createdById === agentId;
    const holder = task.assigneeKind === "agent" && task.assigneeId === agentId;
    if (!filer && !holder) throw new ForbiddenError("Only the agent that filed this task or holds it can change its fields.", { field: "fields" });
    // Run six, fault 10: in a stage that another agent owns and holds, the filer waits for its own stage.
    if (!holder && task.stageId) {
      const stage = await findStage(tx, task.stageId);
      if (stage?.ownerAgentId && task.assigneeKind === "agent" && task.assigneeId === stage.ownerAgentId) {
        const owner = (await findAgent(tx, companyId, stage.ownerAgentId))?.name ?? "its owner";
        throw new ForbiddenError(`${stage.name} belongs to ${owner}, who holds this task. Write its fields when the task reaches your stage.`, { field: "fields", stage: stage.name });
      }
    }
    if (isClosed(task.status)) throw new ConflictError("This task is finished. Its fields do not change.", { taskId: task.id });
    if (await approvePendingOnTask(tx, companyId, task.id)) {
      throw new ConflictError("This task waits on the person's approval. Its fields do not change until they decide.", { taskId: task.id });
    }
    const type = task.deliverableTypeId ? await findDeliverableType(tx, companyId, task.deliverableTypeId) : null;
    const identity = type ? await identityFieldOf(tx, companyId, type) : undefined;
    if (identity && identity in given && given[identity] !== task.fields[identity]) {
      throw new ValidationError("The identity field of a deliverable does not change.", { field: `fields.${identity}` });
    }
    return { ...task.fields, ...given };
  }

  /**
   * The task that is already the home of this deliverable, or null.
   *
   * Run three filed a second Mem0 card. The lock makes a second create of the same value wait for the first to
   * commit, so the second finds the first. It ends with the transaction.
   */
  async function homeOf(tx: Executor, companyId: string, type: DeliverableTypeRow | null, fields: Record<string, unknown>): Promise<repo.TaskRow | null> {
    if (!type) return null;
    const identity = await identityFieldOf(tx, companyId, type);
    const value = identity ? fields[identity] : undefined;
    if (!identity || typeof value !== "string" || value.trim() === "") return null;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`task:${companyId}:${type.id}:${value.trim().toLowerCase()}`}))`);
    return repo.findTaskOfIdentity(tx, companyId, type.id, identity, value);
  }

  async function findStage(tx: Executor, stageId: string) {
    const [row] = await tx.select().from(pipelineStages).where(eq(pipelineStages.id, stageId)).limit(1);
    return row ?? null;
  }

  /** A pipeline's stages, first stage first. */
  async function stagesOf(tx: Executor, pipelineId: string) {
    return tx.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId)).orderBy(asc(pipelineStages.position), asc(pipelineStages.key));
  }

  /**
   * Functional teams, Task 9: the lead of the task's function, or the lead of its team. Either one may hand the
   * function's work on. In a team with two functions, the lead of one function does not move the other's work.
   */
  async function leadsWorkOf(tx: Executor, companyId: string, fn: { teamId: string; leadAgentId: string | null }, agentId: string): Promise<boolean> {
    if (fn.leadAgentId === agentId) return true;
    const [team] = await tx.select({ leadAgentId: teams.leadAgentId }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, fn.teamId))).limit(1);
    return team?.leadAgentId === agentId;
  }

  /**
   * Part 8, Task 8.3: a stage holds until its owner moves the task on.
   *
   * The owner, the function's lead, the team lead and a person may move the task out of a stage that has an owner. The agent that
   * filed the task may not move it out in the run that filed it, unless it owns the stage: the stage waits for
   * its owner's run. A stage with no owner keeps the team rule, so a reviewer can still send a task back from it.
   */
  async function assertStageHolds(tx: Executor, companyId: string, task: repo.TaskRow, from: { name: string; ownerAgentId: string | null }, fn: { teamId: string; leadAgentId: string | null }, actor: RequestActor): Promise<void> {
    const ownerId = from.ownerAgentId;
    if (!ownerId || ownerId === actor.id) return;
    const owner = (await findAgent(tx, companyId, ownerId))?.name ?? "its owner";
    const filedHere = task.createdByKind === "agent" && task.createdById === actor.id && actor.runId !== undefined && task.createdByRunId === actor.runId;
    if (filedHere) throw new ForbiddenError(`You filed this task in this run. ${from.name} belongs to ${owner}, so the task waits for ${owner}'s run.`, { taskId: task.id, stage: from.name, ownerAgentId: ownerId });
    if (await leadsWorkOf(tx, companyId, fn, actor.id)) return;
    throw new ForbiddenError(`${from.name} belongs to ${owner}. Only ${owner}, the team lead or a person moves the task out of it. Leave the task in ${from.name}, and ${owner} works it next.`, { taskId: task.id, stage: from.name, ownerAgentId: ownerId });
  }

  /**
   * Run seven, fault N2: the sentence for an agent that sets `in_review` by hand. That status wakes nobody.
   *
   * Refused, not turned into a wake: `in_review` names no reviewer and carries no note. A move to the review stage
   * names both, and request_review asks the person. One way in keeps one record of each round.
   */
  async function inReviewByHandRefusal(tx: Executor, companyId: string, task: repo.TaskRow): Promise<string> {
    const fn = task.businessFunctionId ? await findFunction(tx, companyId, task.businessFunctionId) : null;
    const review = fn?.pipelineId ? reviewStageOf(await stagesOf(tx, fn.pipelineId)) : undefined;
    if (review?.ownerAgentId) return `Setting in_review by hand wakes no reviewer. To ask an agent to review this task, move it to ${review.name} with move_task. To ask the person, use request_review.`;
    return "Setting in_review by hand wakes no reviewer. To ask the person to review this task, use request_review.";
  }

  /**
   * Run seven, fault N2: done on a child task in its review stage is the reviewer's approval.
   *
   * Only the agent that holds it in review approves it, and the approval carries its note. Answers true for an
   * approval, and false for a child that is not in review, such as a check that closes with its own result.
   */
  async function assertChildDecision(tx: Executor, companyId: string, task: repo.TaskRow, actor: RequestActor, resolution: string | null | undefined): Promise<boolean> {
    if (!isStepChild(task) || !task.stageId) return false;
    const here = await findStage(tx, task.stageId);
    if (!here || here.key !== "review") return false;
    const holder = task.assigneeKind === "agent" ? task.assigneeId : null;
    if (holder !== actor.id) {
      const name = holder ? ((await findAgent(tx, companyId, holder))?.name ?? "its reviewer") : "its reviewer";
      throw new ForbiddenError(`This task is in ${here.name} with ${name}. ${name} approves it or sends it back.`, { taskId: task.id, stage: here.name });
    }
    if (!(resolution ?? "").trim()) throw new ValidationError("Give resolution with done: one sentence on what you checked and why it passes.", { field: "resolution" });
    return true;
  }

  /**
   * Run seven, fault N4: a deliverable that went out and opens again goes back to its drafting stage.
   *
   * The Letta card opened again on the person's comment and stayed in Published. Its children did the work, and
   * the Analyst never read the refreshed card. It now leaves its finishing stage for the stage before review, else
   * the latest earlier stage of the agent that holds it, held by that stage's owner. Answers that owner, or null
   * when the task is no deliverable in a finishing stage. The caller wakes the owner, or leaves that to a child.
   */
  async function reopenToDraftingWithin(tx: Executor, companyId: string, taskId: string, actor: RequestActor | null, note: string): Promise<string | null> {
    const current = await load(tx, companyId, taskId);
    if (isClosed(current.status) || !current.stageId || !current.businessFunctionId || !(await isDeliverableTask(tx, companyId, current))) return null;
    const fn = await findFunction(tx, companyId, current.businessFunctionId);
    if (!fn?.pipelineId) return null;
    const stages = await stagesOf(tx, fn.pipelineId);
    const from = stages.find((stage) => stage.id === current.stageId);
    if (!from?.isTerminal) return null;
    const earlier = stages.filter((stage) => stage.position < from.position);
    const review = reviewStageOf(earlier);
    const holder = reworkerOf(current);
    const to = (review ? [...earlier].reverse().find((stage) => stage.position < review.position) : undefined) ?? [...earlier].reverse().find((stage) => stage.ownerAgentId !== null && stage.ownerAgentId === holder) ?? earlier.at(-1);
    if (!to) return null;
    await repo.updateTask(tx, companyId, taskId, { stageId: to.id, enteredStageAt: new Date() });
    await record(tx, companyId, taskId, actor, { kind: "transitioned", data: { fromStageId: from.id, toStageId: to.id, fromStage: from.name, toStage: to.name, note: note.trim().slice(0, 2000), reopened: true } });
    const owner = to.ownerAgentId ?? holder;
    if (owner) await reworkWithin(tx, companyId, taskId, owner, actor);
    return owner;
  }

  /**
   * Run seven, fault N4: a refresh filed under a deliverable that went out opens it again in its drafting stage.
   *
   * Nobody is woken for the deliverable here. The child's owner is, and the child's close wakes the drafting owner.
   */
  async function reopenForRefreshWithin(tx: Executor, companyId: string, parentTaskId: string, actor: RequestActor | null): Promise<void> {
    const parent = await repo.findTask(tx, companyId, parentTaskId);
    if (!parent || parent.status !== "done" || !parent.stageId || !(await isDeliverableTask(tx, companyId, parent))) return;
    if (!(await findStage(tx, parent.stageId))?.isTerminal) return;
    await repo.updateTask(tx, companyId, parent.id, { status: "todo", completedAt: null });
    await record(tx, companyId, parent.id, actor, { kind: "status_changed", data: { before: parent.status, after: "todo", reopenedBy: "refresh" } });
    await reopenToDraftingWithin(tx, companyId, parent.id, actor, "");
  }

  /** The rows that put a child task in its review stage, oldest first. Each one is a round. */
  async function reviewRoundsOf(tx: Executor, companyId: string, taskId: string): Promise<ActivityRow[]> {
    return (await listActivityForTask(tx, companyId, taskId)).filter((row) => row.kind === "transitioned" && row.data.childReview === "entered");
  }

  /**
   * Run seven, fault N2: the owner of a child task hands it on for review.
   *
   * The child enters the function's review stage from wherever it is. The owner of that stage holds it and is woken
   * at once, with the owner's note. The row keeps the agent that handed it on, so a send-back returns it there.
   */
  async function childEntersReview(tx: Executor, companyId: string, current: repo.TaskRow, review: StageRow, note: string, fn: { teamId: string; leadAgentId: string | null }, actor: RequestActor): Promise<{ task: repo.TaskRow; failed: null }> {
    const holder = current.assigneeKind === "agent" ? current.assigneeId : null;
    if (actor.kind === "agent" && actor.id !== holder) {
      if (!(await leadsWorkOf(tx, companyId, fn, actor.id))) throw new ForbiddenError("Only the agent that holds this task hands it on for review.", { taskId: current.id });
    }
    if (!review.ownerAgentId) throw new ConflictError(`${review.name} has no owner, so no agent reviews this task. Ask the person with request_review.`, { taskId: current.id, stage: review.name });
    const round = (await reviewRoundsOf(tx, companyId, current.id)).length + 1;
    const before = toActor(current.assigneeKind, current.assigneeId);
    const owner: Actor = { kind: "agent", id: review.ownerAgentId };
    const changes: repo.TaskChanges = { stageId: review.id, enteredStageAt: new Date(), assigneeKind: "agent", assigneeId: review.ownerAgentId };
    if (current.status === "in_review" || current.status === "blocked") changes.status = "todo";
    const updated = (await repo.updateTask(tx, companyId, current.id, changes))!;
    await record(tx, companyId, current.id, actor, {
      kind: "transitioned",
      data: { fromStageId: current.stageId, toStageId: review.id, fromStage: null, toStage: review.name, note: note.trim(), childReview: "entered", round, returnTo: holder },
    });
    if (!sameActor(before, owner)) await record(tx, companyId, current.id, actor, { kind: "assigned", data: { before, after: owner } });
    const parent = current.parentTaskId ? await repo.findTask(tx, companyId, current.parentTaskId) : null;
    await deps.wakes.enqueue(tx, {
      companyId,
      agentId: review.ownerAgentId,
      taskId: current.id,
      reason: holder && holder !== review.ownerAgentId ? "reassigned" : "assigned",
      detail: `review:${current.id}:r${round}`,
      requestedBy: actor,
      payload: { mutation: "move", stage: review.name, childReview: { identifier: current.identifier, parent: parent?.identifier ?? null, round, maxRounds: MAX_REVIEW_ROUNDS, note: note.trim() } },
    });
    return { task: updated, failed: null };
  }

  /**
   * Run seven, fault N2: the reviewer sends a child task back. The note is required, and the rounds are capped.
   *
   * The child leaves the review stage and goes back to the agent that handed it on, with the note in its wake.
   */
  async function childSentBack(tx: Executor, companyId: string, current: repo.TaskRow, review: StageRow, to: StageRow, note: string, actor: RequestActor): Promise<{ task: repo.TaskRow; failed: { task: repo.TaskRow; round: number; stage: string } }> {
    if (to.position > review.position) throw new ConflictError(`A child task does not move past ${review.name}. To approve it, mark it done with update_task and a resolution. To send it back, move it to an earlier stage with a note.`, { code: "child_past_review", taskId: current.id });
    if (note.trim() === "") throw new ValidationError("Say in the note what must change before this task passes review.", { field: "note" });
    const rounds = await reviewRoundsOf(tx, companyId, current.id);
    if (rounds.length >= MAX_REVIEW_ROUNDS) {
      throw new ConflictError(`This is review round ${rounds.length} of ${MAX_REVIEW_ROUNDS}. Approve the task with update_task done and a resolution, or cancel it and file the work again with a new brief.`, { code: "review_rounds_spent", taskId: current.id });
    }
    const handedOnBy = rounds.at(-1)?.data.returnTo;
    const returnTo = typeof handedOnBy === "string" ? handedOnBy : (to.ownerAgentId ?? reworkerOf(current, actor.kind === "agent" ? actor.id : null));
    const before = toActor(current.assigneeKind, current.assigneeId);
    const changes: repo.TaskChanges = { stageId: null, enteredStageAt: null, status: "todo" };
    if (returnTo) {
      changes.assigneeKind = "agent";
      changes.assigneeId = returnTo;
    }
    const updated = (await repo.updateTask(tx, companyId, current.id, changes))!;
    await record(tx, companyId, current.id, actor, {
      kind: "transitioned",
      data: { fromStageId: review.id, toStageId: null, fromStage: review.name, toStage: to.name, note: note.trim(), childReview: "sent_back", round: rounds.length, review: "fail" },
    });
    if (returnTo) {
      const after: Actor = { kind: "agent", id: returnTo };
      if (!sameActor(before, after)) await record(tx, companyId, current.id, actor, { kind: "assigned", data: { before, after } });
      await deps.wakes.enqueue(tx, {
        companyId,
        agentId: returnTo,
        taskId: current.id,
        reason: "assigned",
        detail: `review:${current.id}:back${rounds.length}`,
        requestedBy: actor,
        payload: { mutation: "move", stage: to.name, failedReview: { identifier: current.identifier, stage: null, note: note.trim(), childTask: true } },
      });
    }
    return { task: updated, failed: { task: updated, round: await countActivityMarked(tx, companyId, current.id, "review"), stage: to.name } };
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
   */
  async function createWithin(tx: Executor, companyId: string, input: TaskCreateArgs, actor: RequestActor | null, extra: { routineRunId?: string; silentAssign?: boolean; createdBy?: Actor; movesMeasureId?: string; setupSlotKey?: string; setupSlot?: SolutionConnection; setupOptional?: boolean; workProduct?: { id: string; stageId: string | null } } = {}): Promise<Task & { reused?: true }> {
    await validateActor(tx, deps.tenancy, companyId, input.assignee, "assignee");
    if (input.parentTaskId) await validateParent(tx, companyId, null, input.parentTaskId);
    if (input.parentTaskId && !input.deliverableTypeId) await reopenForRefreshWithin(tx, companyId, input.parentTaskId, actor);
    // A child names no function of its own, so it works for its parent's function. A type names its own function.
    const parentFunctionId = !input.businessFunctionId && !input.deliverableTypeId && input.parentTaskId ? ((await repo.findTask(tx, companyId, input.parentTaskId))?.businessFunctionId ?? null) : null;
    const work = await workOf(tx, companyId, { businessFunctionId: input.businessFunctionId ?? parentFunctionId, deliverableTypeId: input.deliverableTypeId ?? null, fields: input.fields ?? {} });
    // UX fixes, Task 3: a deliverable that names no parent has no parent. No standing task holds it.
    const parentTaskId = input.parentTaskId ?? null;
    // A deliverable has one lasting home. A refresh is a child task under it, so a child of the home is not the home.
    const home = await homeOf(tx, companyId, work.type, work.fields);
    if (home && home.id !== parentTaskId) {
      log.info("task reused for the same deliverable", { companyId, taskId: home.id, identifier: home.identifier });
      return { ...repo.toTask(home), reused: true };
    }
    /*
     * Part 8, Task 8.3: a new deliverable starts in the first stage of its function, held by that stage's owner.
     *
     * Battlecards run five: the Writer filed a card and moved it through the Watcher's stage in the same run. The
     * card now waits in the first stage for its owner's run. A stage with no owner keeps the assignee given.
     */
    const fn = work.type && work.businessFunctionId ? await findFunction(tx, companyId, work.businessFunctionId) : null;
    const first = fn?.pipelineId ? (await stagesOf(tx, fn.pipelineId))[0] : undefined;
    if (first?.ownerAgentId && actor?.kind === "agent" && actor.id !== first.ownerAgentId && work.type) await refuseDraftedFields(tx, companyId, work.type, work.fields, first);
    const assigneeActor: Actor | null = first?.ownerAgentId ? { kind: "agent", id: first.ownerAgentId } : input.assignee;
    const identifier = await allocateIdentifier(tx, companyId, input.projectId);
    const id = newId();
    const assignee = actorPair(assigneeActor);
    const inserted = await repo.insertTask(tx, {
      id,
      companyId,
      projectId: input.projectId,
      identifier,
      title: input.title,
      description: input.description,
      status: input.status,
      priority: input.priority,
      assigneeKind: assignee.kind,
      assigneeId: assignee.id,
      parentTaskId,
      dueDate: input.dueDate,
      createdByKind: extra.createdBy?.kind ?? actor?.kind ?? null,
      createdById: extra.createdBy?.id ?? actor?.id ?? null,
      createdByRunId: extra.createdBy ? null : (actor?.runId ?? null),
      completedAt: input.status === "done" ? new Date() : null,
      routineRunId: extra.routineRunId ?? null,
      businessFunctionId: work.businessFunctionId,
      deliverableTypeId: work.deliverableTypeId,
      fields: work.fields,
      movesMeasureId: extra.movesMeasureId ?? null,
      setupSlotKey: extra.setupSlotKey ?? null,
      setupSlot: extra.setupSlot ?? null,
      setupOptional: extra.setupOptional ?? false,
      workProductId: extra.workProduct?.id ?? null,
      workProductStageId: extra.workProduct?.stageId ?? null,
      ...(first ? { stageId: first.id, enteredStageAt: new Date() } : {}),
    });
    await record(tx, companyId, id, actor, {
      kind: "created",
      data: { identifier, status: input.status, priority: input.priority, assignee: assigneeActor, projectId: input.projectId, ...(work.deliverableTypeId ? { deliverableTypeId: work.deliverableTypeId } : {}), ...(extra.workProduct ? { workProductId: extra.workProduct.id, workProductStageId: extra.workProduct.stageId } : {}) },
    });
    if (first) await record(tx, companyId, id, actor, { kind: "transitioned", data: { fromStageId: null, toStageId: first.id, fromStage: null, toStage: first.name, note: "" } });
    if (assigneeActor?.kind === "agent" && !isClosed(input.status) && !extra.silentAssign) {
      await deps.wakes.enqueue(tx, { companyId, agentId: assigneeActor.id, taskId: id, reason: "assigned", detail: id, requestedBy: actor, payload: { mutation: "create", ...(first ? { stage: first.name } : {}) } });
    }
    log.info("task created", { companyId, taskId: inserted.id, identifier: inserted.identifier });
    return repo.toTask(inserted);
  }

  return {
    async list(companyId: string, query: TaskListQuery): Promise<TaskList> {
      await requireCompany(companyId);
      const beforeId = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
      const filter: repo.TaskFilter = {};
      if (query.status) filter.status = query.status;
      if (query.assignee) filter.assignee = query.assignee;
      if (query.projectId) filter.projectId = query.projectId;
      if (query.parentTaskId) filter.parentTaskId = query.parentTaskId;
      if (query.q) filter.q = query.q;
      if (query.blocked) filter.blocked = true;
      if (query.hideRoutineRuns) filter.hideRoutineRuns = true;
      if (query.routineRunsOnly) filter.routineRunsOnly = true;
      if (query.businessFunctionId) filter.businessFunctionId = query.businessFunctionId;
      if (query.deliverableTypeId) filter.deliverableTypeId = query.deliverableTypeId;
      if (query.inFunction) filter.inFunction = true;
      // One extra row says whether a next page exists, without a count query.
      const rows = await repo.listTasks(db, companyId, filter, query.limit + 1, beforeId);
      const page = rows.slice(0, query.limit);
      const last = page[page.length - 1];
      return { items: page.map(repo.toTask), nextCursor: rows.length > query.limit && last ? encodeCursor(last.id) : null };
    },

    createWithin,

    /** A deliverable that already has a home answers that task, with `reused: true`. */
    async create(companyId: string, input: TaskCreateArgs, actor: RequestActor, options: { movesMeasureId?: string } = {}): Promise<Task & { reused?: true }> {
      await requireCompany(companyId);
      const created = await db.transaction((tx) => createWithin(tx, companyId, input, actor, options));
      // Part 5, Task 5.5: after the commit. The first deliverable for an identity value creates its model.
      if (!created.reused && created.deliverableTypeId && deps.memory) void deps.memory.createEntityModel(companyId, created.id);
      return created;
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
    async patch(companyId: string, id: string, patch: TaskPatch, actor: RequestActor, options: { reviewRequest?: boolean } = {}): Promise<Task> {
      // An agent changes a task through `update_task`. It changes only what that tool offers, and the assignee.
      if (actor.kind === "agent") {
        const refused = Object.keys(patch).filter((key) => !AGENT_PATCH_FIELDS.has(key));
        if (refused.length > 0) throw new ForbiddenError(`An agent cannot change ${refused.join(", ")} on a task. Use move_task to move it to a stage.`, { fields: refused });
      }
      let cancelled = false;
      let sentOut = false;
      let review: { task: repo.TaskRow; round: number } | null = null;
      let held: TaskHold | null = null;
      const row = await db.transaction(async (tx) => {
        // Re-parenting is serialized per company so two concurrent moves cannot close a cycle; other edits need no lock.
        if (patch.parentTaskId !== undefined && !(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        const asked = await load(tx, companyId, id);
        if (actor.kind === "agent" && patch.fields !== undefined) patch = { ...patch, fields: await agentFieldsOf(tx, companyId, asked, patch.fields, actor.id) };
        // The agent's resolution is part of what goes out, so the hold reads the task with it.
        const current = patch.resolution !== undefined ? { ...asked, resolution: patch.resolution } : asked;
        /*
         * Task 3.3: done on a deliverable sends it out, and a rule may hold that.
         *
         * A held task stays in review, where a task that waits on a person shows. The rest of the patch still lands.
         * The refusal comes after the commit, because a throw inside the transaction would undo the approval.
         */
        if (actor.kind === "agent" && patch.status === "in_review" && asked.status !== "in_review" && !options.reviewRequest) {
          throw new ConflictError(await inReviewByHandRefusal(tx, companyId, asked), { code: "in_review_by_hand", taskId: id });
        }
        const childApproved = actor.kind === "agent" && patch.status === "done" && asked.status !== "done" && (await assertChildDecision(tx, companyId, asked, actor, patch.resolution));
        if (actor.kind === "agent" && patch.status === "done" && asked.status !== "done") await assertFinishingStage(tx, companyId, asked);
        if (patch.status === "done" && asked.status !== "done" && deps.holds) {
          held = await deps.holds.guardTaskWithin(tx, companyId, current, actor);
          if (held) patch = { ...patch, status: "in_review" };
        }
        // An agent cannot close a task while the person still owes an answer on it. The hold above keeps a held deliverable open.
        if (actor.kind === "agent" && patch.status !== undefined && isClosed(patch.status) && !isClosed(asked.status) && (await personOwesOnTask(tx, companyId, id))) {
          throw new ConflictError("This task waits on the person. You cannot close it.", { code: "waits_on_person", taskId: id });
        }
        const changes: repo.TaskChanges = {};
        const events: ActivityEvent[] = [];
        if (patch.title !== undefined && patch.title !== current.title) changes.title = patch.title;
        if (patch.description !== undefined && patch.description !== current.description) changes.description = patch.description;
        if (patch.dueDate !== undefined && patch.dueDate !== current.dueDate) changes.dueDate = patch.dueDate;
        if (patch.status !== undefined && patch.status !== current.status) {
          changes.status = patch.status;
          // Spec §5: completed_at is set when the status becomes done and cleared on any other status.
          changes.completedAt = patch.status === "done" ? new Date() : null;
          /*
           * Part 5: done on a deliverable sends it out, and the row says so, so the send-outs can be counted. An agent
           * other than the filer that marks it done passed it in review. A held task did not go out, and still passed.
           */
          const data: Record<string, unknown> = { before: current.status, after: patch.status };
          const goesOut = patch.status === "done" && (await isDeliverableTask(tx, companyId, current));
          if (goesOut) sentOut = true;
          if (goesOut) data.sentOut = true;
          // Part 1: the first deliverable that goes out. Its write never fails the patch.
          if (goesOut && current.businessFunctionId) await reach(tx, log, companyId, current.businessFunctionId, "first_published", { taskId: id });
          if ((goesOut || held || childApproved) && isReviewer(current, actor)) data.review = "pass";
          events.push({ kind: "status_changed", data });
        }
        if (patch.priority !== undefined && patch.priority !== current.priority) {
          changes.priority = patch.priority;
          events.push({ kind: "priority_changed", data: { before: current.priority, after: patch.priority } });
        }
        if (patch.assignee !== undefined) {
          const before = toActor(current.assigneeKind, current.assigneeId);
          if (!sameActor(before, patch.assignee)) {
            await validateActor(tx, deps.tenancy, companyId, patch.assignee, "assignee");
            const assignee = actorPair(patch.assignee);
            changes.assigneeKind = assignee.kind;
            changes.assigneeId = assignee.id;
            events.push({ kind: "assigned", data: { before, after: patch.assignee } });
          }
        }
        if (patch.projectId !== undefined && patch.projectId !== current.projectId) {
          if (patch.projectId !== null) await requireProject(tx, companyId, patch.projectId);
          changes.projectId = patch.projectId; // the identifier stays with the task (spec §5)
          events.push({ kind: "project_changed", data: { before: current.projectId, after: patch.projectId } });
        }
        if (patch.businessFunctionId !== undefined || patch.deliverableTypeId !== undefined || patch.fields !== undefined) {
          // The type and the values are checked together: a new type re-checks the values the task holds.
          const typeId = patch.deliverableTypeId === undefined ? current.deliverableTypeId : patch.deliverableTypeId;
          const functionId = patch.businessFunctionId === undefined ? (patch.deliverableTypeId === undefined ? current.businessFunctionId : null) : patch.businessFunctionId;
          const work = await workOf(tx, companyId, { businessFunctionId: functionId, deliverableTypeId: typeId, fields: patch.fields ?? current.fields });
          if (work.businessFunctionId !== current.businessFunctionId) {
            changes.businessFunctionId = work.businessFunctionId;
            // A stage belongs to the function's pipeline. A task that leaves the function leaves the stage too.
            if (current.stageId) {
              changes.stageId = null;
              changes.enteredStageAt = null;
            }
          }
          if (work.deliverableTypeId !== current.deliverableTypeId) changes.deliverableTypeId = work.deliverableTypeId;
          if (JSON.stringify(work.fields) !== JSON.stringify(current.fields)) changes.fields = work.fields;
        }
        if (patch.waitingOn !== undefined && patch.waitingOn !== current.waitingOn) {
          changes.waitingOn = patch.waitingOn;
          changes.waitingSince = patch.waitingOn === null ? null : new Date();
        }
        // Finished work waits on nobody. A close clears the party, as `doneWithin` and `cancelWithin` do.
        if (changes.status !== undefined && isClosed(changes.status) && current.waitingOn !== null && patch.waitingOn === undefined) {
          changes.waitingOn = null;
          changes.waitingSince = null;
        }
        if (patch.resolution !== undefined && patch.resolution !== asked.resolution) changes.resolution = patch.resolution;
        if (patch.parentTaskId !== undefined && patch.parentTaskId !== current.parentTaskId) {
          if (patch.parentTaskId !== null) await validateParent(tx, companyId, id, patch.parentTaskId);
          changes.parentTaskId = patch.parentTaskId;
          events.push({ kind: "parent_changed", data: { before: current.parentTaskId, after: patch.parentTaskId } });
        }
        // Nothing changed: no write, so updated_at stays put and no activity is recorded.
        if (Object.keys(changes).length === 0) return current;
        const updated = await repo.updateTask(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Task not found", { companyId, taskId: id });
        let statusActivityId: string | null = null;
        for (const event of events) {
          const activityId = await record(tx, companyId, id, actor, event);
          if (event.kind === "status_changed") statusActivityId = activityId;
          if (event.data.review === "pass") review = { task: updated, round: await countActivityMarked(tx, companyId, id, "review") };
        }
        // A status change says the work moved, which resolves the runtime's own stalls (it could not run, it was
        // throttled, it waited on a dependency) and nothing the operator still owes. So it clears only those and the
        // recompute restates the oldest governance cause still open: moving a task is not answering an approval.
        if (changes.status !== undefined && updated.blockedReasonCode) {
          await deps.governance.release(tx, { companyId, taskId: id, codes: RUN_RESOLVED_CODES, resolvedBy: actor.kind === "user" ? "operator" : "run_advanced" });
        }

        // Wake triggers, after the writes so the gates read the new state.
        // A re-save of the same assignee changes nothing, so it wakes nobody.
        const assigneeChanged = changes.assigneeKind !== undefined && !(current.assigneeKind === updated.assigneeKind && current.assigneeId === updated.assigneeId);
        if (assigneeChanged && updated.assigneeKind === "agent" && updated.assigneeId && !isClosed(updated.status)) {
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
          // Run seven, fault N4: a deliverable that went out opens again in its drafting stage.
          const drafter = await reopenToDraftingWithin(tx, companyId, id, actor, "");
          const wakeId = drafter ?? (updated.assigneeKind === "agent" ? updated.assigneeId : null);
          if (wakeId) await deps.wakes.enqueue(tx, { companyId, agentId: wakeId, taskId: id, reason: "reopened", detail: statusActivityId ?? id, requestedBy: actor });
        }
        if (changes.status !== undefined && isClosed(updated.status)) {
          cancelled = updated.status === "cancelled";
          await onClosed(tx, companyId, updated, actor);
        }
        return (await repo.findTask(tx, companyId, id)) ?? updated;
      });
      // Part 5: after the commit, the review and the send-out go to memory. Neither can fail the patch.
      const passed = review as { task: repo.TaskRow; round: number } | null;
      if (passed) rememberReview(companyId, passed.task, { round: passed.round, passed: true, note: row.resolution ?? "" });
      if (sentOut && row.status === "done" && deps.memory) void deps.memory.retainPublished(companyId, id);
      if (held) {
        const hold: TaskHold = held;
        throw new ConflictError(hold.refusal, { code: "held", ruleId: hold.ruleId, requestId: hold.requestId, taskId: id });
      }
      if (cancelled && deps.onTaskCancelled) await deps.onTaskCancelled(companyId, id);
      return repo.toTask(row);
    },

    /**
     * Part 3, Task 3.2: move a task to a stage of its function.
     *
     * The move is legal only along an edge somebody drew. The refusal names both stages, because a person can act
     * on "Draft does not lead to Published" and cannot act on two ids. A task in no stage enters the first stage.
     *
     * The move assigns the task to the owner of the stage it enters, when that stage has an owner. A terminal stage
     * does not mark the task done. Done is its own act, and a rule may hold it.
     */
    async move(companyId: string, taskId: string, input: TaskMove, actor: RequestActor): Promise<Task> {
      await requireCompany(companyId);
      const field = input.stageId !== undefined ? "stageId" : "stageKey";
      let failed: { task: repo.TaskRow; round: number; stage: string } | null = null;
      const moved = await db.transaction(async (tx) => {
        const current = await load(tx, companyId, taskId);
        if (isClosed(current.status)) throw new ConflictError("That task is already finished", { status: current.status });
        const fn = current.businessFunctionId ? await findFunction(tx, companyId, current.businessFunctionId) : null;
        if (!fn) throw new ConflictError("This task is under no business function, so it has no stages", { taskId });
        if (!fn.pipelineId) throw new ConflictError(`${fn.name} has no stages`, { taskId, businessFunctionId: fn.id });
        const stages = await stagesOf(tx, fn.pipelineId);
        const to = input.stageId !== undefined ? stages.find((stage) => stage.id === input.stageId) : findStageNamed(stages, input.stageKey ?? "");
        if (!to) throw new NotFoundError(`That stage is not one of the stages of ${fn.name}. Its stages are ${stages.map((stage) => stage.name).join(", ")}.`, { field });
        const from = current.stageId ? stages.find((stage) => stage.id === current.stageId) : undefined;
        if (from && actor.kind === "agent") await assertStageHolds(tx, companyId, current, from, fn, actor);
        if (from && from.id === to.id) throw new ValidationError(`The task is already in ${to.name}`, { field, toStage: to.name });
        // Run seven, fault N2: a child task's review is a stage on the child. It enters the review stage and leaves it.
        const review = reviewStageOf(stages);
        if (review && isStepChild(current) && (to.id === review.id || from?.id === review.id)) {
          const decided = to.id === review.id ? await childEntersReview(tx, companyId, current, review, input.note, fn, actor) : await childSentBack(tx, companyId, current, review, to, input.note, actor);
          if (decided.failed) failed = decided.failed;
          return repo.toTask(decided.task);
        }
        if (!from) {
          const first = stages[0]!;
          if (first.id !== to.id) throw new ValidationError(`A task enters ${first.name} first`, { field, toStage: to.name, firstStage: first.name });
        } else if (to.position > from.position) {
          // A move forward follows an edge. A send-back goes to any earlier stage, so no entry draws an edge for each
          // one: a reviewer who found two changes moves the draft back to the writer, and the note says why.
          const [edge] = await tx
            .select({ toStageId: pipelineTransitions.toStageId })
            .from(pipelineTransitions)
            .where(and(eq(pipelineTransitions.pipelineId, fn.pipelineId), eq(pipelineTransitions.fromStageId, from.id), eq(pipelineTransitions.toStageId, to.id)))
            .limit(1);
          if (!edge) throw new ValidationError(`${from.name} does not lead to ${to.name}`, { field, fromStage: from.name, toStage: to.name });
        }

        const at = new Date();
        const changes: repo.TaskChanges = { stageId: to.id, enteredStageAt: at };
        if (input.waitingOn !== undefined) {
          changes.waitingOn = input.waitingOn;
          changes.waitingSince = input.waitingOn === null ? null : at;
        }
        const before = toActor(current.assigneeKind, current.assigneeId);
        const owner: Actor | null = to.ownerAgentId ? { kind: "agent", id: to.ownerAgentId } : null;
        const reassigned = owner !== null && !sameActor(before, owner);
        if (reassigned) {
          changes.assigneeKind = "agent";
          changes.assigneeId = owner.id;
        }
        let updated = await repo.updateTask(tx, companyId, taskId, changes);
        if (!updated) throw new NotFoundError("Task not found", { companyId, taskId });
        // Part 5: an agent other than the filer that sends a deliverable to an earlier stage, with a note, failed it in review.
        const sentBack = from !== undefined && to.position < from.position && input.note.trim() !== "" && isReviewer(current, actor) && (await isDeliverableTask(tx, companyId, current));
        await record(tx, companyId, taskId, actor, {
          kind: "transitioned",
          data: { fromStageId: from?.id ?? null, toStageId: to.id, fromStage: from?.name ?? null, toStage: to.name, note: input.note, ...(input.waitingOn !== undefined ? { waitingOn: input.waitingOn } : {}), ...(sentBack ? { review: "fail" } : {}) },
        });
        if (sentBack) failed = { task: updated, round: await countActivityMarked(tx, companyId, taskId, "review"), stage: to.name };
        // A failed review carries the reviewer's note to the agent that reworks the card.
        const failedReview = sentBack ? { failedReview: { identifier: current.identifier, stage: to.name, note: input.note.trim() } } : {};
        if (reassigned) {
          await record(tx, companyId, taskId, actor, { kind: "assigned", data: { before, after: owner } });
          const previousAgent = current.assigneeKind === "agent" ? current.assigneeId : null;
          await deps.wakes.enqueue(tx, {
            companyId,
            agentId: owner.id,
            taskId,
            reason: previousAgent ? "reassigned" : "assigned",
            // The move's time is in the key. Without it a second review round had the first round's key, and the
            // reviewer's wake was dropped as a duplicate (walk of 2026-11-03).
            detail: `${previousAgent ? `${previousAgent}>${owner.id}` : taskId}@${at.toISOString()}`,
            requestedBy: actor,
            payload: { mutation: "move", stage: to.name, ...failedReview },
          });
        } else if (sentBack) {
          /*
           * No stage owner takes the card. The agent that holds it reworks it, else the agent that filed it.
           * The reviewer is never that agent. A task with no assignee is assigned to the filer, so admission admits the wake.
           */
          const reworker = reworkerOf(updated, actor.kind === "agent" ? actor.id : null);
          if (reworker) {
            await reworkWithin(tx, companyId, taskId, reworker, actor);
            updated = (await repo.findTask(tx, companyId, taskId)) ?? updated;
            await deps.wakes.enqueue(tx, {
              companyId,
              agentId: reworker,
              taskId,
              reason: "assigned",
              detail: `review:${taskId}:${newId()}`,
              requestedBy: actor,
              payload: { mutation: "move", stage: to.name, ...failedReview },
            });
          }
        }
        log.info("task moved", { companyId, taskId, fromStage: from?.name ?? null, toStage: to.name });
        return repo.toTask(updated);
      });
      const review = failed as { task: repo.TaskRow; round: number; stage: string } | null;
      if (review) rememberReview(companyId, review.task, { round: review.round, passed: false, note: input.note, stage: review.stage });
      return moved;
    },

    /** todo/in_progress → blocked with activity; the scheduler's dependency gate (Task 6) and block_task (Task 12) call this. */
    async blockStatus(tx: Executor, companyId: string, taskId: string, actor: RequestActor): Promise<void> {
      const current = await load(tx, companyId, taskId);
      if (current.status !== "todo" && current.status !== "in_progress") return;
      await repo.updateTask(tx, companyId, taskId, { status: "blocked" });
      await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: current.status, after: "blocked" } });
    },
    unblockStatus,
    sendOutWithin,
    doneWithin,
    cancelWithin,
    releaseFromBacklogWithin,
    reassignWithin,
    reworkWithin,
    sendBackWithin,
    reworkerOf,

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
          throw new NotFoundError("Related task not found in this company", { field: "relatedTaskId", relatedTaskId: input.relatedTaskId });
        }
        const ends = normalizeRelation(taskId, input.relatedTaskId, input.kind);
        let inserted: relations.TaskRelationRow;
        try {
          inserted = await relations.insertRelation(tx, { id: newId(), companyId, taskId: ends.taskId, relatedTaskId: ends.relatedTaskId, kind: input.kind });
        } catch (err) {
          if (isUniqueViolation(err)) throw new ConflictError("These tasks are already related this way", { kind: input.kind, relatedTaskId: input.relatedTaskId });
          throw err;
        }
        // Written on both ends so each task's thread is complete without a join.
        const event: ActivityEvent = { kind: "relation_added", data: { relationId: inserted.id, kind: inserted.kind, taskId: inserted.taskId, relatedTaskId: inserted.relatedTaskId } };
        await record(tx, companyId, inserted.taskId, actor, event);
        await record(tx, companyId, inserted.relatedTaskId, actor, event);
        /*
         * The speed check of 2026-11-02, F2. An agent adds the blockers of a new task one at a time. Admission can
         * refuse the task between two of them, and its sentence then names only the blockers it saw. Nothing restated
         * the sentence, so the card said "After SPEEDC-4" for a task that waited on 4, 5 and 6.
         */
        if (inserted.kind === "blocks") {
          const blocked = await repo.findTask(tx, companyId, inserted.relatedTaskId);
          if (blocked && !isClosed(blocked.status) && blocked.blockedReasonCode === "dependency") {
            const open = await relations.listOpenBlockersForTask(tx, companyId, blocked.id);
            if (open.length > 0) {
              await deps.blockers.block(tx, { companyId, taskId: blocked.id, cause: "dependency", params: { ...(blocked.blockedReasonParams ?? {}), blocker: open.map((b) => b.identifier).join(", ") } });
            }
          }
        }
        return inserted;
      }));
      return relations.toTaskRelation(row);
    },

    async removeRelation(companyId: string, relationId: string, actor: RequestActor): Promise<void> {
      await requireCompany(companyId);
      await retryOnLockConflict(() => db.transaction(async (tx) => {
        const removed = await relations.deleteRelation(tx, companyId, relationId);
        if (!removed) throw new NotFoundError("Relation not found", { companyId, relationId });
        const event: ActivityEvent = { kind: "relation_removed", data: { relationId: removed.id, kind: removed.kind, taskId: removed.taskId, relatedTaskId: removed.relatedTaskId } };
        await record(tx, companyId, removed.taskId, actor, event);
        await record(tx, companyId, removed.relatedTaskId, actor, event);
      }));
    },

    /** `silent: true` writes no wake trigger (the executor's stranded comment, the queued-comment delivery). */
    async addComment(companyId: string, taskId: string, input: TaskCommentCreate, actor: RequestActor, options: AddCommentOptions = {}): Promise<TaskComment> {
      await requireCompany(companyId);
      const comment = await db.transaction((tx) => addCommentInTx(tx, companyId, taskId, input, actor, options));
      void retainOperatorFeedback(companyId, taskId, actor, input.body, (identifier) => `operator comment on ${identifier}`, `comment:${comment.id}`);
      /**
       * A quarantined comment is not published anywhere until an operator promotes it, least of all off this machine.
       *
       * Awaited, unlike the memory retain above it. `publishComment` never throws, so there is nothing to guard
       * against, and floating it was measurably wrong: it leaves a read against `chat_conversations` in flight after
       * the request has answered, and the next thing that wants an ACCESS EXCLUSIVE lock on that table — a test
       * suite's TRUNCATE, a migration — waits behind a query nobody is holding a handle to.
       */
      if (!options.sourceTrust) await deps.channels?.publishComment(companyId, taskId, comment);
      return comment;
    },
    addCommentInTx,
    retainOperatorFeedback,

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
    /** Runs on the task with invocation_source = continuation, for the MAX_CONTINUATIONS cap. */
    async countContinuationRunsForTask(companyId: string, taskId: string): Promise<number> {
      return countRunsForTaskBySource(db, companyId, taskId, "continuation");
    },

    /**
     * Author-only enforcement for edit and delete is deferred to authenticated mode: today the
     * resolved user is the single local operator, so every comment is theirs (spec §5 resolver swap).
     */
    async editComment(companyId: string, commentId: string, input: TaskCommentPatch): Promise<TaskComment> {
      await requireCompany(companyId);
      const row = await comments.updateCommentBody(db, companyId, commentId, input.body);
      if (!row) throw new NotFoundError("Comment not found", { companyId, commentId });
      return comments.toTaskComment(row);
    },

    /**
     * P9 W4: a thumbs up or down on an agent's comment. Nothing is stored on the comment; what happens is the same
     * thing that happens to an operator's comment — the verdict, with the words it was about, goes to memory in the
     * agent's scope, so the next run starts knowing what the operator thought of the last one. A verdict on a
     * person's comment is accepted and retains nothing, as an agent's own comment retains nothing.
     */
    async reactToComment(companyId: string, commentId: string, reaction: CommentReaction, actor: RequestActor): Promise<void> {
      await requireCompany(companyId);
      const row = await comments.findComment(db, companyId, commentId);
      if (!row) throw new NotFoundError("Comment not found", { companyId, commentId });
      if (row.authorKind !== "agent") return;
      const excerpt = row.body.length > 400 ? `${row.body.slice(0, 400)}…` : row.body;
      const line = reaction.verdict === "up" ? "The operator marked this as helpful:" : "The operator marked this as not helpful:";
      // One reaction per comment: a second click replaces the first in memory.
      await retainOperatorFeedback(companyId, row.taskId, actor, `${line}\n\n${excerpt}`, (identifier) => `operator reaction on ${identifier}`, `reaction:${row.id}`);
    },

    /** The comment goes; its `commented` activity row stays (append-only, spec §5). */
    async removeComment(companyId: string, commentId: string): Promise<void> {
      await requireCompany(companyId);
      if (!(await comments.deleteComment(db, companyId, commentId))) throw new NotFoundError("Comment not found", { companyId, commentId });
    },

    async thread(companyId: string, taskId: string): Promise<TaskThread> {
      await requireCompany(companyId);
      await load(db, companyId, taskId);
      const [commentRows, activityRows, interactionRows] = await Promise.all([
        comments.listCommentsForTask(db, companyId, taskId),
        listActivityForTask(db, companyId, taskId),
        listInteractionsForTask(db, companyId, taskId),
      ]);
      return { items: mergeThread(commentRows, activityRows, interactionRows) };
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
        const gone = await load(tx, companyId, id);
        for (const relation of await relations.listRelationsForTask(tx, companyId, id)) {
          const survivor = relation.taskId === id ? relation.relatedTaskId : relation.taskId;
          await record(tx, companyId, survivor, actor, {
            kind: "relation_removed",
            data: { relationId: relation.id, kind: relation.kind, taskId: relation.taskId, relatedTaskId: relation.relatedTaskId },
          });
        }
        const commentIds = (await comments.listCommentsForTask(tx, companyId, id)).map((row) => row.id);
        const documentIds = await deleteDocumentsByOwner(tx, companyId, "task", id);
        await deleteLinks(tx, companyId, "task", [id]);
        await deleteLinks(tx, companyId, "comment", commentIds);
        await deleteLinks(tx, companyId, "document", documentIds);
        if (!(await repo.deleteTask(tx, companyId, id))) throw new NotFoundError("Task not found", { companyId, taskId: id });
        // A deleted setup task owes nothing. Its request went with it, so the function may start.
        if (deps.setup) await deps.setup.startFunctionIfNothingOwed(tx, companyId, gone.businessFunctionId);
      });
      log.info("task deleted", { companyId, taskId: id });
    },
  };
}

export type TaskService = ReturnType<typeof createTaskService>;
