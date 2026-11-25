import { lessonInputs, newId, runs, tasks as taskRows, type Database, type Executor } from "@hindsight-os/db";
import { and, desc, eq, inArray, ne, notInArray } from "drizzle-orm";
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
import { SYSTEM_ACTOR, WORK_PRODUCT_DELIVERABLE_KEY, toolNamesInWords, type CommentReaction, type SolutionConnection, type WakeReason } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { actorPair, sameActor, toActor } from "../db/actors";
import { reach } from "./milestones";
import { decodeCursor, encodeCursor } from "../db/cursor";
import { isUniqueViolation, retryOnLockConflict } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { decideAccessRequest, lockPendingByTask } from "../repos/access-requests";
import { findAgent, findAgentBySlug, toApiStatus } from "../repos/agents";
import { findFunction } from "../repos/business-functions";
import { solutionOfTask } from "../repos/function-of-task";
import { findMeasure } from "../repos/facts";
import { findCheckout, toTaskCheckout } from "../repos/checkouts";
import { findCompanyById, lockCompany, setCompanyNextTaskNumber } from "../repos/companies";
import { countRevisionsForRun, deleteDocumentsByOwner, findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { deleteLinks } from "../repos/hindsight-links";
import { approvePendingOnTask, listInteractionsForTask, personOwesOnTask, toTaskInteraction, withdrawPendingForTask, type InteractionRow } from "../repos/interactions";
import { findProject, lockProject, setProjectNextTaskNumber } from "../repos/projects";
import { countNoProgressContinuations } from "../repos/runs";
import { countActivityMarked, insertActivity, listActivityForRun, listActivityForTask, toTaskActivity, type ActivityRow } from "../repos/task-activity";
import * as comments from "../repos/task-comments";
import * as relations from "../repos/task-relations";
import * as repo from "../repos/tasks";
import { validateActor } from "./actors";
import { validateTaskFields } from "./deliverable-fields";
import { originOf } from "./task-origin";
import type { BlockerService } from "./blockers";
import { assertDoneAllowed, isReviewer } from "./reviews";
import type { TaskHold } from "./rule-holds";
import { RUN_RESOLVED_CODES, type GovernanceBlockers } from "./governance-blockers";
import { declineUndecidedGoalsWithin, type UndecidedGoal } from "./goals";
import type { PlanHook } from "./outcome-loop";
import type { MemoryService } from "./memory";
import { lessonInputTags } from "./lesson-tags";
import type { LessonTarget } from "./lessons";
import type { ReflectionSeam } from "./trace-summary";
import type { LibraryResearchSeam } from "./library";
import { extractMentions } from "./mentions";
import { wouldCreateCycle } from "./tree";
import type { WakeService } from "./wakes";
import { waitsForStageRefusal, type WorkProductService } from "./work-products";
import { currentDeliverableRevisionId, taskReadsOf } from "../repos/work-product-reads";
import { speakerOf } from "./speaker";
import type { NoteSeam } from "./person-rules";
import type { LessonInputSeam } from "./skill-loop";
import * as workProductRepo from "../repos/work-products";

/** Part C5: an agent cancels a task another agent or a person created only through cancel_task. */
const CANCEL_WITH_THE_TOOL = "Cancel a task you did not create with cancel_task. The rules decide whether a person approves.";
/** Part C5: an agent says why it cancels its own task. */
const SAY_WHY_YOU_CANCEL = "Say in resolution why the task is not needed.";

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
  /** Task C2: a person's comment and a person's task become rules after the commit. The service is built later. */
  personRules?: NoteSeam | undefined;
  /** Plan Task C3: the second failed review of a work product opens the reflections. `app.ts` fills it in late. */
  reflections?: Pick<ReflectionSeam, "afterFailedReview"> | undefined;
  /** Plan Part D: a finding counts for the skill loop. `app.ts` fills the seam once the loop is built. */
  lessonInputs?: LessonInputSeam | undefined;
  /** Plan Task E2: a done task on a research skill adds its documents to the library, with its team as their tag. */
  library?: LibraryResearchSeam | undefined;
  /** Part 3: the rule that may hold done on a deliverable. The rule hold service is built later, so app.ts fills this in. */
  holds?: TaskHoldSeam | undefined;
  /** Setup: a cancelled or deleted setup task owes the person nothing, so the function may start. app.ts fills this in. */
  setup?: TaskSetupSeam | undefined;
  /** Work products carry the stage. A done task can move its work product. The work product service is built later, so app.ts fills this in. */
  workProducts?: TaskWorkProductSeam | undefined;
  /** PRD 4.6: opens "Plan the schedule" when a declined goal had scheduled work. The outcome loop is built later. */
  plan?: PlanHook | undefined;
}

/** What the task service asks of the work product service. Spec 2026-11-03, rules 4, 5 and 7. */
export interface TaskWorkProductSeam {
  afterTaskDoneWithin: WorkProductService["afterTaskDoneWithin"];
  choiceAfterDoneWithin: WorkProductService["choiceAfterDoneWithin"];
  wouldSendOut: WorkProductService["wouldSendOut"];
  sendBackWithin: WorkProductService["sendBackWithin"];
  serverMovesOut: WorkProductService["serverMovesOut"];
  previewRefusal: WorkProductService["previewRefusal"];
  fileRefusal: WorkProductService["fileRefusal"];
  approvalRefusal: WorkProductService["approvalRefusal"];
  leadsToServerStage: WorkProductService["leadsToServerStage"];
  recordApprovalWithin: WorkProductService["recordApprovalWithin"];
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
const SCHEDULED_NEEDS_START = "A scheduled task needs a start time. Put work on the schedule with schedule_work.";
const START_ONLY_WHEN_SCHEDULED = "Only a scheduled task has a start time. Set the status to scheduled with it.";
const START_HAS_PASSED = "This start time has passed. Give a time after now.";
/** PRD 4.4: a scheduled task starts at its time. An agent moves it only with change_scheduled_work. */
export const STARTS_AT_ITS_TIME = "The task starts at its time. Move it with change_scheduled_work.";
/** Part 5: the most notes a look-back wake carries. The newest are kept. */
export const LOOK_BACK_NOTES = 5;


interface WorkInput {
  businessFunctionId: string | null;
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
      .filter((row) => row.kind !== "question_asked" && row.kind !== "question_answered")
      .map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "activity" as const, activity: toTaskActivity(byAnswer(row) ? { ...row, data: { ...row.data, byAnswer: true } } : row) } })),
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
   * A done task of a work product can move it on (spec 2026-11-03, rule 4).
   */
  async function onClosed(tx: Executor, companyId: string, closed: repo.TaskRow, actor: RequestActor): Promise<UndecidedGoal[]> {
    /*
     * The wake detail names this finish, not only the task. A reviewer can reopen a task, and the task can finish again.
     * The speed check of 2026-11-02 (F1) found that the second finish had the key of the first and made no wake.
     * The parent then sat in To do with nothing queued. A second delivery of the same finish has the same stamp,
     * so it still makes one wake.
     */
    const finish = `${closed.id}@${(closed.completedAt ?? closed.updatedAt).toISOString()}`;
    // A closed task owes the person nothing. Its pending requests are withdrawn, and its sentence is restated.
    const withdrawn = await withdrawPendingForTask(tx, companyId, closed.id);
    if (withdrawn.length > 0) {
      await deps.governance.release(tx, { companyId, taskId: closed.id, codes: ["question_pending", "confirmation_pending", "approval_pending"], resolvedBy: "superseded" });
    }
    // PRD 4.2: a withdrawn request for a new goal declines the goal, as a person's no does.
    const declined = await declineUndecidedGoalsWithin(tx, companyId, withdrawn, deps.plan);
    /*
     * Its sign-in request goes too. Setup raises one for each connect task. A task connected through Composio closed,
     * and Connectors still asked for the same tool under "What your agents asked for", beside it marked Connected.
     */
    const signIn = await lockPendingByTask(tx, companyId, closed.id);
    if (signIn) await decideAccessRequest(tx, signIn.id, closed.status === "done" ? "connected" : "declined", actor, null);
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
    await wakeFiler(tx, companyId, closed, actor, finish);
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
    if (closed.status === "done") await afterWorkProductTaskDone(tx, companyId, closed, actor);
    if (closed.status === "done") addResearch(companyId, closed);
    return declined;
  }

  /**
   * Plan Task E2: a done task on a research skill adds its documents to the library, with its team as their tag. The
   * close does not wait. The library reads the task after the close commits, outside its transaction, and logs its own errors.
   */
  function addResearch(companyId: string, closed: repo.TaskRow): void {
    if (deps.library && closed.skillId) void deps.library.addResearchOf(companyId, closed.id);
  }

  /**
   * The agent that filed a task for another agent learns when it closes.
   *
   * On 2026-11-18 a Producer filed a topic list for its Researcher with no parent, then closed its own plan task. The
   * Researcher finished the list, and nothing woke the Producer. The team had no open task and slept. The wake binds
   * no task, because the filed task is closed, and its payload names the task. A filer whose own open task is the
   * parent hears through the parent. A task with no agent assignee is a request, and its answer wakes the asker.
   */
  async function wakeFiler(tx: Executor, companyId: string, closed: repo.TaskRow, actor: RequestActor, finish: string): Promise<void> {
    if (closed.createdByKind !== "agent" || !closed.createdById) return;
    if (closed.assigneeKind !== "agent" || !closed.assigneeId || closed.assigneeId === closed.createdById) return;
    if (closed.parentTaskId) {
      const parent = await repo.findTask(tx, companyId, closed.parentTaskId);
      if (parent && !isClosed(parent.status) && parent.assigneeKind === "agent" && parent.assigneeId === closed.createdById) return;
    }
    /*
     * A filer that the closed task's own run handed new work hears through that task. On 2026-11-21 the Editor finished
     * the Reviewer's fix task and opened the next review for the Reviewer. The Reviewer was also woken for the finished
     * fix. Two Reviewer runs judged draft 8 at once: one passed it, one sent it back (MYORGA-658).
     */
    const [handedOn] = await tx
      .select({ id: taskRows.id })
      .from(taskRows)
      .where(
        and(
          eq(taskRows.companyId, companyId),
          eq(taskRows.assigneeKind, "agent"),
          eq(taskRows.assigneeId, closed.createdById),
          notInArray(taskRows.status, ["done", "cancelled"]),
          inArray(taskRows.createdByRunId, tx.select({ id: runs.id }).from(runs).where(and(eq(runs.companyId, companyId), eq(runs.taskId, closed.id)))),
        ),
      )
      .limit(1);
    if (handedOn) return;
    await deps.wakes.enqueue(tx, {
      companyId,
      agentId: closed.createdById,
      taskId: null,
      reason: closed.status === "cancelled" ? "cancelled" : "children_completed",
      detail: `filed:${finish}`,
      requestedBy: actor,
      payload: { filedTask: { id: closed.id, identifier: closed.identifier, title: closed.title, status: closed.status } },
    });
  }

  /**
   * PRD 4.15.1: the end of a strategy review or a goal review goes to memory. The patch calls it after its commit.
   * `doneWithin` calls it on the caller's transaction. A close that then rolls back leaves the fact, and the next close
   * of the review writes the same document.
   */
  function retainReviewEnd(companyId: string, task: repo.TaskRow): void {
    if ((task.openedWith === "strategy_review" || task.openedWith === "goal_ended") && deps.memory) void deps.memory.retainReviewEnd({ companyId, taskId: task.id });
  }

  /**
   * A goal declined because its request ended with no decision goes to memory. The patch calls this after its commit.
   * A close on the caller's transaction calls it at once. A close that then rolls back leaves the fact, and the next
   * decline of the goal writes the same document.
   */
  function retainDeclined(companyId: string, declined: readonly UndecidedGoal[]): void {
    for (const { goal, agentId, reason } of declined) void deps.memory?.retainGoal({ companyId, agentId, goal, event: "status", reason });
  }

  /**
   * Spec 2026-11-03, rule 4: a done task can move its work product to the next stage.
   *
   * With two or more forward transitions, the stage owner chooses. The owner is woken with no task, because the
   * done task wakes nobody, and the payload names the work product and the stages it can go to. A work product
   * that went out after a send-back starts a look-back.
   */
  async function afterWorkProductTaskDone(tx: Executor, companyId: string, closed: repo.TaskRow, actor: RequestActor): Promise<void> {
    if (!closed.workProductId || !deps.workProducts) return;
    const moved = await deps.workProducts.afterTaskDoneWithin(tx, closed, actor);
    if (moved) {
      if (moved.workProduct.sentOutAt) await wakeForLookBack(tx, companyId, closed, moved.workProduct, actor);
      return;
    }
    const choice = await deps.workProducts.choiceAfterDoneWithin(tx, closed);
    if (!choice?.stage.ownerAgentId) return;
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
  }

  /**
   * Part 5, Task 5.3: what went wrong on a work product before it went out. A send-back is a person's
   * `change_requested` decision on an approve request of one of its tasks. A failed review is an agent's move of the
   * work product to an earlier stage.
   */
  async function badOutcomesOf(tx: Executor, companyId: string, workProductId: string, taskIds: readonly string[]): Promise<Array<{ kind: "send_back" | "failed_review"; note: string }>> {
    const activity = (await Promise.all(taskIds.map((taskId) => listActivityForTask(tx, companyId, taskId)))).flat();
    const sentBack = activity.filter((a) => a.kind === "approval_decided" && a.data.status === "change_requested");
    const failed = (await workProductRepo.listWorkProductActivity(tx, workProductId)).filter((a) => a.kind === "sent_back" && a.actorKind === "agent");
    if (sentBack.length === 0 && failed.length === 0) return [];
    // The note is read from the decision itself. A later decision on the same request overwrites the request's result.
    const outcomes = [
      ...sentBack.map((a) => ({ at: a.createdAt.getTime(), kind: "send_back" as const, note: typeof a.data.note === "string" ? a.data.note : "" })),
      ...failed.map((a) => ({ at: a.createdAt.getTime(), kind: "failed_review" as const, note: a.note ?? "" })),
    ];
    return outcomes.sort((a, b) => a.at - b.at).map(({ kind, note }) => ({ kind, note }));
  }

  /**
   * Part 5, Task 5.3: a work product went out after a send-back or a failed review. Its maker looks back.
   *
   * The maker is the agent of the newest task that served a stage the work product was sent back to. With none, the
   * agent that filed the last task looks back while it is active, else the agent that holds it. A work product that
   * went out clean wakes nobody. The detail counts the bad outcomes, so a later send-out after a new send-back wakes
   * the agent again.
   */
  async function wakeForLookBack(tx: Executor, companyId: string, closed: repo.TaskRow, workProduct: workProductRepo.WorkProductRow, actor: RequestActor): Promise<void> {
    const taskRows = await repo.listTasksOfWorkProduct(tx, companyId, workProduct.id);
    const outcomes = await badOutcomesOf(tx, companyId, workProduct.id, taskRows.map((row) => row.id));
    if (outcomes.length === 0) return;
    const sentBackTo = new Set((await workProductRepo.listWorkProductActivity(tx, workProduct.id)).filter((a) => a.kind === "sent_back" && a.toStageId).map((a) => a.toStageId));
    const maker = [...taskRows]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .find((row) => row.id !== closed.id && row.status === "done" && row.assigneeKind === "agent" && row.assigneeId && row.workProductStageId && sentBackTo.has(row.workProductStageId));
    // With no send-back to a stage, the agent that filed the last task looks back while it is active, else its holder.
    const filer = !maker && closed.createdByKind === "agent" && closed.createdById ? await findAgent(tx, companyId, closed.createdById) : null;
    const filerActive = filer !== null && toApiStatus(filer.status) === "active";
    const target = maker ?? (filerActive || (closed.assigneeKind === "agent" && closed.assigneeId) ? closed : null);
    const agentId = maker?.assigneeId ?? (filerActive ? filer.id : closed.assigneeKind === "agent" ? closed.assigneeId : null);
    if (!target || !agentId) return;
    await deps.wakes.enqueue(tx, {
      companyId,
      agentId,
      taskId: target.id,
      reason: "look_back",
      detail: `${workProduct.id}:${outcomes.length}`,
      requestedBy: actor,
      payload: {
        lookBack: {
          identifier: target.identifier,
          sendBacks: outcomes.filter((o) => o.kind === "send_back").length,
          failedReviews: outcomes.filter((o) => o.kind === "failed_review").length,
          // The last five notes only. A work product sent back many times would fill the prompt with old notes.
          notes: outcomes
            .filter((o) => o.note.trim() !== "")
            .slice(-LOOK_BACK_NOTES)
            .map((o) => ({ kind: o.kind, note: o.note.trim().slice(0, 2000) })),
        },
      },
    });
  }

  /**
   * Memory that learns, Task L2: a person stopped the work product, or refused to send it out. Its maker looks back.
   *
   * The maker is the agent that wrote the current version of the deliverable. The look-back runs on the task that
   * version names, else on the maker's newest task of the work product. With no version by an agent, the agent of the
   * newest task of the work product looks back. A maker that stopped its own work is not woken. The detail names the
   * stop or the request, so one stop or one refusal wakes the look-back once.
   */
  async function lookBackOnEndWithin(tx: Executor, companyId: string, workProduct: workProductRepo.WorkProductRow, end: { ended: "stopped" | "refused"; note: string; key: string }, by: RequestActor): Promise<void> {
    const taskRows = [...(await repo.listTasksOfWorkProduct(tx, companyId, workProduct.id))].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const revisionId = await currentDeliverableRevisionId(tx, companyId, workProduct.id);
    const revision = revisionId ? await findRevisionById(tx, companyId, revisionId) : null;
    const byAgent = (row: repo.TaskRow) => row.assigneeKind === "agent" && row.assigneeId !== null;
    const makerId = revision?.authorKind === "agent" && revision.authorId ? revision.authorId : (taskRows.find(byAgent)?.assigneeId ?? null);
    if (!makerId || (by.kind === "agent" && by.id === makerId)) return;
    const holds = (row: repo.TaskRow) => (row.assigneeKind === "agent" && row.assigneeId === makerId) || (row.createdByKind === "agent" && row.createdById === makerId);
    const target = taskRows.find((row) => row.id === revision?.taskId && holds(row)) ?? taskRows.find((row) => row.assigneeKind === "agent" && row.assigneeId === makerId) ?? null;
    if (!target) return;
    const outcomes = await badOutcomesOf(tx, companyId, workProduct.id, taskRows.map((row) => row.id));
    // Only a person's stop speaks for the person. An agent's stop names the agent, so its words never become the person's rule.
    const stopper = by.kind === "agent" ? await findAgent(tx, companyId, by.id) : null;
    const endedBy = by.kind === "user" ? { kind: "person" } : stopper ? { kind: "agent", name: stopper.name, title: stopper.title } : { kind: "server" };
    await deps.wakes.enqueue(tx, {
      companyId,
      agentId: makerId,
      taskId: target.id,
      reason: "look_back",
      detail: `${end.ended}:${end.key}`,
      requestedBy: by,
      payload: {
        lookBack: {
          identifier: target.identifier,
          ended: end.ended,
          endedBy,
          endNote: end.note.trim().slice(0, 2000),
          sendBacks: outcomes.filter((o) => o.kind === "send_back").length,
          failedReviews: outcomes.filter((o) => o.kind === "failed_review").length,
          notes: outcomes
            .filter((o) => o.note.trim() !== "")
            .slice(-LOOK_BACK_NOTES)
            .map((o) => ({ kind: o.kind, note: o.note.trim().slice(0, 2000) })),
        },
      },
    });
  }

  /**
   * Task B4: a task that the person wrote is retained after the commit as `brief:<task id>`. A caller that writes the
   * task inside its own transaction calls this after the commit. Never throws.
   */
  function retainBrief(companyId: string, taskId: string, userId: string): void {
    if (deps.memory) void deps.memory.retainBrief(companyId, taskId, userId);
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
      const speaker = await speakerOf(db, companyId, actor);
      await deps.memory.retainTaskEvent({ companyId, taskId, documentId, kind: "feedback", content: text, context: context(task.identifier), personId: actor.id, speaker });
      // Task L3: the team's models read the person's words now. The gate keeps a burst of comments to one refresh.
      await deps.memory.refreshModelsSoon(companyId, taskId, actor.id);
    } catch (err) {
      log.warn("retain feedback skipped", { companyId, taskId, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * After the commit: a review of a deliverable. The reviewer is the speaker.
   *
   * A pass is `review:<task id>:r<round>`, in the filer's scope. Plan Part B, Task B2: a fail is
   * `review:<task id>:r<round>:fail`, in the scope of the agent that reworks it, else the filer's. A fail names
   * the work product, its version and the note. Its tags add `review:fail`, and its one scope is `fn:<slug>`.
   */
  function rememberReview(companyId: string, task: repo.TaskRow, reviewer: RequestActor, review: { round: number; passed: boolean; note: string; workProductId?: string | undefined; reworkerId?: string | null | undefined; checks?: readonly string[] | undefined }): void {
    if (!deps.memory) return;
    const memory = deps.memory;
    const note = review.note.trim();
    const event = async () => {
      const speaker = await speakerOf(db, companyId, reviewer);
      if (review.passed) {
        return memory.retainTaskEvent({
          companyId,
          taskId: task.id,
          agentId: task.createdById,
          documentId: `review:${task.id}:r${review.round}`,
          kind: "review",
          content: [`Review of ${task.identifier} (${task.title}): passed.`, ...(note ? ["", note] : [])].join("\n"),
          context: `agent review of ${task.identifier}, round ${review.round}`,
          speaker,
        });
      }
      const workProductId = review.workProductId ?? task.workProductId;
      const [workProduct, fn] = await Promise.all([
        workProductId ? workProductRepo.findWorkProduct(db, companyId, workProductId) : null,
        task.businessFunctionId ? findFunction(db, companyId, task.businessFunctionId) : null,
      ]);
      const version = workProduct ? await deliverableVersionOf(companyId, workProduct.id) : null;
      const what = `${workProduct?.title ?? task.title}${version === null ? "" : `, version ${version}`}`;
      const documentId = `review:${task.id}:r${review.round}:fail`;
      const content = `Sent back ${what}${note ? `: ${note}` : "."}`;
      // Plan 2026-11-22, Task C2: the finding is about the skill of the task the work went back to. With no skill,
      // it is about the agent that reworks it.
      const reworker = review.reworkerId ?? (task.createdByKind === "agent" ? task.createdById : null);
      const upstream = workProduct?.stageId
        ? (await db.select({ skillId: taskRows.skillId }).from(taskRows).where(and(eq(taskRows.companyId, companyId), eq(taskRows.workProductId, workProduct.id), eq(taskRows.workProductStageId, workProduct.stageId), ne(taskRows.id, task.id))).orderBy(desc(taskRows.createdAt), desc(taskRows.id)).limit(1))[0]
        : undefined;
      const target: LessonTarget | null = upstream?.skillId ? { skillId: upstream.skillId } : reworker ? { agentId: reworker } : null;
      const inputTags = fn && target ? lessonInputTags({ teamId: fn.teamId, targets: [target], authority: "agent", workProductId: workProduct?.id, fromAgentId: reviewer.kind === "agent" ? reviewer.id : null, toAgentId: reworker }) : [];
      await memory.retainTaskEvent({
        companyId,
        taskId: task.id,
        agentId: review.reworkerId ?? task.createdById,
        documentId,
        kind: "review",
        content,
        context: `failed agent review of ${task.identifier}, round ${review.round}`,
        speaker,
        // Plan Part F, Task F1: each failed check of the person's rules is a tag.
        tags: ["review:fail", ...(review.checks ?? []).map((key) => `check:${key}`), ...inputTags],
        ...(fn ? { scopes: [[`fn:${fn.slug}`]] } : {}),
      });
      // Spec §6.2: the finding counts one new input for the skill, or for the agent.
      if (fn && target) {
        await db.insert(lessonInputs).values({ id: newId(), companyId, teamId: fn.teamId, skillId: "skillId" in target ? target.skillId : null, agentId: "agentId" in target ? target.agentId : null, kind: "finding", authority: "agent", sourceRef: documentId, memoryDocumentId: documentId, text: content });
        deps.lessonInputs?.added(companyId, target);
      }
    };
    void event().catch((err: unknown) => log.warn("the review was not retained", { companyId, taskId: task.id, error: err instanceof Error ? err.message : String(err) }));
  }

  /** The number of the current version of a work product's deliverable, or null when it has none. */
  async function deliverableVersionOf(companyId: string, workProductId: string): Promise<number | null> {
    const doc = await findDocumentByOwnerKey(db, companyId, "work_product", workProductId, WORK_PRODUCT_DELIVERABLE_KEY);
    const revision = doc?.currentRevisionId ? await findRevisionById(db, companyId, doc.currentRevisionId) : null;
    return revision?.revisionNumber ?? null;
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
   * Run six, fault 4, on work products: a person sent a held task back. Its work product goes back to the latest
   * earlier stage the reworker owns, else the stage just before, so review runs again. That stage opens a task for
   * its owner with the note. The held task is cancelled: the new task carries the rework.
   *
   * Answers the task that carries the rework and its agent. Null when nothing moved or no task opened. Then the
   * caller reworks the held task, as for a task with no work product. A change asked on a preview answers null, so the
   * engineer changes the same pull request.
   */
  async function sendBackWithin(tx: Executor, companyId: string, taskId: string, reworker: string, actor: RequestActor | null, note: string): Promise<{ agentId: string; taskId: string; identifier: string } | null> {
    const current = await load(tx, companyId, taskId);
    if (!current.workProductId || isClosed(current.status) || !deps.workProducts) return null;
    const moved = await deps.workProducts.sendBackWithin(tx, { companyId, workProductId: current.workProductId, reworkerAgentId: reworker, by: actor, note, taskId });
    const opened = moved?.openedTask;
    if (!opened || opened.assignee?.kind !== "agent") return null;
    const by: Actor = actor ? { kind: actor.kind, id: actor.id } : SYSTEM_ACTOR;
    await cancelWithin(tx, companyId, taskId, by);
    return { agentId: opened.assignee.id, taskId: opened.id, identifier: opened.identifier };
  }

  /** The agent that reworks a deliverable that came back: the agent that holds it, else the agent that filed it. */
  function reworkerOf(task: Pick<repo.TaskRow, "assigneeKind" | "assigneeId" | "createdByKind" | "createdById">, not: string | null = null): string | null {
    if (task.assigneeKind === "agent" && task.assigneeId && task.assigneeId !== not) return task.assigneeId;
    if (task.createdByKind === "agent" && task.createdById && task.createdById !== not) return task.createdById;
    return null;
  }

  /** blocked → todo with activity; the dependency-cleared trigger calls this. */
  /**
   * A relation changed on a task that waits on a dependency. With a blocker still open, the sentence names the open
   * ones. With none open, the task is released and its agent woken, as when the last blocker closes.
   *
   * On 2026-11-19 the Producer moved MYORGA-431 from MYORGA-428 to MYORGA-463, which was already done. Only a
   * blocker closing released a task, so MYORGA-431 stayed blocked on MYORGA-428 after both were done.
   */
  async function restateDependency(tx: Executor, companyId: string, taskId: string, actor: RequestActor, detail: string): Promise<void> {
    const blocked = await repo.findTask(tx, companyId, taskId);
    if (!blocked || isClosed(blocked.status) || blocked.blockedReasonCode !== "dependency") return;
    const open = await relations.listOpenBlockersForTask(tx, companyId, blocked.id);
    if (open.length > 0) {
      await deps.blockers.block(tx, { companyId, taskId: blocked.id, cause: "dependency", params: { ...(blocked.blockedReasonParams ?? {}), blocker: open.map((b) => b.identifier).join(", ") } });
      return;
    }
    if (blocked.assigneeKind === "agent" && blocked.assigneeId) {
      await deps.wakes.enqueue(tx, { companyId, agentId: blocked.assigneeId, taskId: blocked.id, reason: "dependency_cleared", detail, requestedBy: actor, payload: {} });
    }
    await deps.governance.release(tx, { companyId, taskId: blocked.id, codes: ["dependency"], resolvedBy: actor.kind === "user" ? "operator" : "run_advanced" });
    await unblockStatus(tx, companyId, blocked.id, actor);
  }

  async function unblockStatus(tx: Executor, companyId: string, taskId: string, actor: RequestActor): Promise<void> {
    const current = await load(tx, companyId, taskId);
    if (current.status !== "blocked") return;
    await repo.updateTask(tx, companyId, taskId, { status: "todo" });
    await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: "blocked", after: "todo" } });
  }

  /**
   * Part 3, Task 3.3: the held task is done, with its resolution, on the caller's transaction. Its done moves the
   * work product out (spec 2026-11-03, rule 7).
   *
   * The approval effect `send_out` calls this when a person approves. It never asks the rule again: the person
   * has just said yes. The agent's own resolution stays when it gave one. The approval's sentence fills it otherwise.
   */
  async function sendOutWithin(tx: Executor, companyId: string, taskId: string, resolution: string, by: Actor): Promise<void> {
    const current = await load(tx, companyId, taskId);
    if (current.status === "done") throw new ConflictError("That task is already done", { taskId });
    if (current.status === "cancelled") throw new ConflictError("That task was cancelled, so it does not go out", { taskId });
    // An approval on a preview also lands here, and that work has not gone out. So the mark asks where the done leads.
    const goesOut = deps.workProducts ? await deps.workProducts.wouldSendOut(tx, current) : true;
    const updated = await repo.updateTask(tx, companyId, taskId, { status: "done", completedAt: new Date(), resolution: current.resolution ?? resolution, waitingOn: null, waitingSince: null });
    if (!updated) throw new NotFoundError("Task not found", { companyId, taskId });
    // Part 5: the mark counts the times this task went out. The caller retains the send-out after its commit.
    await record(tx, companyId, taskId, by, { kind: "status_changed", data: { before: current.status, after: "done", ...(goesOut ? { sentOut: true } : {}) } });
    // Rule 4: the done moves the work product into its terminal stage, which reaches `first_published`.
    retainDeclined(companyId, await onClosed(tx, companyId, updated, by));
    log.info("a deliverable task went out", { companyId, taskId, identifier: updated.identifier });
  }

  /**
   * The server closes a task in a stage with `advancedByServer`, because a merge finished it. `goesOut` says that the
   * move after this close sends the work product out, and the mark counts that. Answers the closed task.
   */
  async function doneByServerWithin(tx: Executor, companyId: string, taskId: string, resolution: string, by: Actor, goesOut: boolean): Promise<repo.TaskRow> {
    const current = await load(tx, companyId, taskId);
    const updated = await repo.updateTask(tx, companyId, taskId, { status: "done", completedAt: new Date(), resolution: current.resolution ?? resolution, waitingOn: null, waitingSince: null });
    if (!updated) throw new NotFoundError("Task not found", { companyId, taskId });
    await record(tx, companyId, taskId, by, { kind: "status_changed", data: { before: current.status, after: "done", ...(goesOut ? { sentOut: true } : {}) } });
    retainDeclined(companyId, await onClosed(tx, companyId, updated, by));
    return updated;
  }

  /** The look-back after the server sent a work product out. With no closed task, the newest task of the work product stands in. */
  async function lookBackWithin(tx: Executor, companyId: string, closed: repo.TaskRow | null, workProduct: workProductRepo.WorkProductRow, by: RequestActor): Promise<void> {
    const newest = closed ?? [...(await repo.listTasksOfWorkProduct(tx, companyId, workProduct.id))].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (newest) await wakeForLookBack(tx, companyId, newest, workProduct, by);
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
    retainDeclined(companyId, await onClosed(tx, companyId, updated, by));
    retainReviewEnd(companyId, updated);
    return true;
  }

  /**
   * Task 3.16: the task is cancelled, on the caller's transaction. A refused request closes the task made for it.
   *
   * A task already done or cancelled is left as it is, and the answer is false.
   */
  async function cancelWithin(tx: Executor, companyId: string, taskId: string, by: Actor, resolution: string | null = null): Promise<boolean> {
    const current = await repo.findTask(tx, companyId, taskId);
    if (!current || isClosed(current.status)) return false;
    const updated = await repo.updateTask(tx, companyId, taskId, { status: "cancelled", completedAt: null, waitingOn: null, waitingSince: null, ...(resolution ? { resolution } : {}) });
    if (!updated) return false;
    await record(tx, companyId, taskId, by, { kind: "status_changed", data: { before: current.status, after: "cancelled" } });
    retainDeclined(companyId, await onClosed(tx, companyId, updated, by));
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
   * Part E: the work product entered the stage of a task that an agent wrote for it. The task starts, on the caller's
   * transaction. The mark is cleared and the status set before the wake, because admission drops a wake of a task that waits.
   *
   * A task in `backlog` goes to `todo`. A task in another open status keeps it. Each note becomes a comment by the
   * system, with no wake of its own. The one wake goes to the assignee, with reason `assigned`.
   */
  async function startWrittenWithin(tx: Executor, companyId: string, taskId: string, start: { assigneeAgentId: string; skillId: string | null; repositoryId: string | null; notes: string[] }, actor: RequestActor | null): Promise<Task> {
    const current = await load(tx, companyId, taskId);
    const before = toActor(current.assigneeKind, current.assigneeId);
    const after: Actor = { kind: "agent", id: start.assigneeAgentId };
    const assign = !sameActor(before, after);
    if (assign) await validateActor(tx, deps.tenancy, companyId, after, "assignee");
    const status = current.status === "backlog" ? "todo" : current.status;
    const updated = await repo.updateTask(tx, companyId, taskId, { status, waitsForStage: false, skillId: start.skillId, repositoryId: start.repositoryId, ...(assign ? { assigneeKind: "agent" as const, assigneeId: start.assigneeAgentId } : {}) });
    if (!updated) throw new NotFoundError("Task not found", { companyId, taskId });
    if (assign) await record(tx, companyId, taskId, actor, { kind: "assigned", data: { before, after } });
    const activityId = status !== current.status ? await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: current.status, after: status } }) : taskId;
    for (const body of start.notes) await addCommentInTx(tx, companyId, taskId, { body }, null, { silent: true });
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
    const inserted = await comments.insertComment(tx, { id: newId(), companyId, taskId, authorKind: actor?.kind ?? null, authorId: actor?.id ?? null, body: input.body, ...(options.sourceTrust ? { sourceTrust: options.sourceTrust } : {}), ...(options.at ? { createdAt: options.at } : {}) });
    // Part 1: an agent's first comment on a function's work is the first finding the person sees.
    if (actor?.kind === "agent" && task.businessFunctionId) await reach(tx, log, companyId, task.businessFunctionId, "first_finding", { taskId, commentId: inserted.id, agentId: actor.id });
    // A quarantined comment wakes nobody: until the operator publishes it there is nothing anyone else may read.
    const silent = options.silent || Boolean(options.sourceTrust);
    // Spec §5: `commented` rows exist so the overview feed can show comments without a second query.
    await record(tx, companyId, taskId, actor, { kind: "commented", data: { commentId: inserted.id, ...(options.queuedCommentId ? { queuedCommentId: options.queuedCommentId } : {}) } });
    // Wake triggers. The assignee agent's own comments wake nobody.
    const assigneeAgent = task.assigneeKind === "agent" ? task.assigneeId : null;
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
    if (isClosed(task.status)) {
      const reopener = !silent && actor?.kind === "user" ? await agentToReopenFor(tx, companyId, task) : null;
      if (!reopener) return comments.toTaskComment(inserted);
      await repo.updateTask(tx, companyId, taskId, { status: "todo", completedAt: null });
      const activityId = await record(tx, companyId, taskId, actor, { kind: "status_changed", data: { before: task.status, after: "todo", reopenedBy: "comment", commentId: inserted.id } });
      await deps.wakes.enqueue(tx, { companyId, agentId: reopener, taskId, reason: "reopened", detail: activityId, requestedBy: actor, payload: { commentIds: [inserted.id] } });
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
   * The function and the field values of one task, checked together.
   *
   * Spec 2026-11-03: a task has no type. The work product carries the type and checks its fields.
   */
  async function workOf(tx: Executor, companyId: string, input: WorkInput): Promise<WorkInput> {
    const businessFunctionId = input.businessFunctionId;
    if (businessFunctionId && !(await findFunction(tx, companyId, businessFunctionId))) {
      throw new NotFoundError("Business function not found in this organization", { field: "businessFunctionId", businessFunctionId });
    }
    validateTaskFields([], input.fields, false);
    return { businessFunctionId, fields: input.fields };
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
      throw new ConflictError("This task waits on the person's approval. Its fields do not change until they decide.", { taskId: task.id });
    }
    return { ...task.fields, ...given };
  }

  /**
   * Run seven, fault N2: the sentence for an agent that sets `in_review` by hand. That status wakes nobody.
   *
   * Refused, not turned into a wake: `in_review` names no reviewer and carries no note. request_review asks the
   * person and names both. One way in keeps one record of each round.
   */
  const IN_REVIEW_BY_HAND = "Setting in_review by hand wakes no reviewer. To ask the person to review this task, use request_review.";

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
   * `extra.waitingOn` opens the task as waiting on that party. Pass `silentAssign` with it, so the task opens with no wake.
   *
   * `extra.waitsForStage` marks a task that an agent wrote for the next stage of its work product.
   */
  async function createWithin(tx: Executor, companyId: string, input: TaskCreateArgs, actor: RequestActor | null, extra: { routineRunId?: string; silentAssign?: boolean; createdBy?: Actor; movesMeasureId?: string; setupSlotKey?: string; setupSlot?: SolutionConnection; setupOptional?: boolean; workProduct?: { id: string; stageId: string | null }; waitingOn?: string; repositoryId?: string | null; startsAt?: Date; goalId?: string | null; plannedTypeId?: string | null; resultOfWorkProductId?: string; resultOffsetHours?: number; openedWith?: WakeReason; fromPerson?: boolean; skillId?: string | null; noteSourceId?: string; reflectsOnWorkProductId?: string; waitsForStage?: boolean } = {}): Promise<Task & { reused?: true }> {
    // Spec 2026-11-03: a task has no type. The work product carries the type, the fields and the stage.
    if (input.deliverableTypeId) {
      throw new ValidationError("A task has no deliverable type. Create the deliverable with create_work_product. Its first stage opens a task for the stage owner.", { field: "deliverableTypeId" });
    }
    // PRD 4.4: a scheduled task starts at its time. The schedule gives the time, so a scheduled task with none is refused.
    if (input.status === "scheduled" && !extra.startsAt) throw new ValidationError(SCHEDULED_NEEDS_START, { field: "status" });
    await validateActor(tx, deps.tenancy, companyId, input.assignee, "assignee");
    if (input.parentTaskId) await validateParent(tx, companyId, null, input.parentTaskId);
    const joined = !extra.workProduct && input.workProductId ? await workProductOf(tx, companyId, input.workProductId, input.businessFunctionId ?? null) : null;
    const linked = extra.workProduct ?? joined;
    const linkedFunctionId = joined?.businessFunctionId ?? null;
    // A child names no function of its own, so it works for its parent's function. A work product names its own function.
    const parentFunctionId = !input.businessFunctionId && !linkedFunctionId && input.parentTaskId ? ((await repo.findTask(tx, companyId, input.parentTaskId))?.businessFunctionId ?? null) : null;
    const work = await workOf(tx, companyId, { businessFunctionId: input.businessFunctionId ?? linkedFunctionId ?? parentFunctionId, fields: input.fields ?? {} });
    const parentTaskId = input.parentTaskId ?? null;
    const assigneeActor: Actor | null = input.assignee;
    const identifier = await allocateIdentifier(tx, companyId, input.projectId);
    const id = newId();
    const assignee = actorPair(assigneeActor);
    const inserted = await repo.insertTask(tx, {
      id,
      companyId,
      projectId: input.projectId,
      identifier,
      // An agent's title names a tool in words: the person reads it on every list.
      title: actor?.kind === "agent" ? toolNamesInWords(input.title) : input.title,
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
      fields: work.fields,
      movesMeasureId: extra.movesMeasureId ?? null,
      setupSlotKey: extra.setupSlotKey ?? null,
      setupSlot: extra.setupSlot ?? null,
      setupOptional: extra.setupOptional ?? false,
      workProductId: linked?.id ?? null,
      workProductStageId: linked?.stageId ?? null,
      ...(extra.waitingOn ? { waitingOn: extra.waitingOn, waitingSince: new Date() } : {}),
      ...(extra.repositoryId ? { repositoryId: extra.repositoryId } : {}),
      ...(extra.startsAt ? { startsAt: extra.startsAt } : {}),
      ...(extra.goalId ? { goalId: extra.goalId } : {}),
      ...(extra.plannedTypeId ? { plannedTypeId: extra.plannedTypeId } : {}),
      ...(extra.resultOfWorkProductId ? { resultOfWorkProductId: extra.resultOfWorkProductId } : {}),
      ...(extra.resultOffsetHours !== undefined ? { resultOffsetHours: extra.resultOffsetHours } : {}),
      ...(extra.openedWith ? { openedWith: extra.openedWith } : {}),
      ...(extra.fromPerson ? { fromPerson: true } : {}),
      // Spec §6.7: the skill this task uses. A stage's task gets the stage's skill.
      ...(extra.skillId ? { skillId: extra.skillId } : {}),
      // Plan Task C1: the note of the person that asked for this setup change.
      ...(extra.noteSourceId ? { noteSourceId: extra.noteSourceId } : {}),
      // Plan Task C3: the work product a reflection looks back on. The task does not work on it.
      ...(extra.reflectsOnWorkProductId ? { reflectsOnWorkProductId: extra.reflectsOnWorkProductId } : {}),
      // Part E: an agent wrote this task for the next stage of its work product. It waits for that stage.
      ...(extra.waitsForStage ? { waitsForStage: true } : {}),
    });
    await record(tx, companyId, id, actor, {
      kind: "created",
      data: { identifier, status: input.status, priority: input.priority, assignee: assigneeActor, projectId: input.projectId, ...(linked ? { workProductId: linked.id, workProductStageId: linked.stageId } : {}) },
    });
    // A scheduled task wakes nobody now. The start wakes its assignee.
    if (assigneeActor?.kind === "agent" && !isClosed(input.status) && input.status !== "scheduled" && !extra.silentAssign) {
      await deps.wakes.enqueue(tx, { companyId, agentId: assigneeActor.id, taskId: id, reason: "assigned", detail: id, requestedBy: actor, payload: { mutation: "create" } });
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
      const extra = await taskReadsOf(db, companyId, page);
      return { items: page.map((row) => ({ ...repo.toTask(row), ...(extra.get(row.id) ?? { workProduct: null, waitsOnPerson: false, goal: null }) })), nextCursor: rows.length > query.limit && last ? encodeCursor(last.id) : null };
    },

    createWithin,
    startScheduledWithin,

    /**
     * `fromPerson` is true only when the person wrote the task. A task that the server writes for the person, such as
     * a chat, a sign-in or an import, leaves it unset.
     */
    async create(companyId: string, input: TaskCreateArgs, actor: RequestActor, options: { movesMeasureId?: string; fromPerson?: boolean } = {}): Promise<Task & { reused?: true }> {
      await requireCompany(companyId);
      const { fromPerson, ...rest } = options;
      const task = await db.transaction((tx) => createWithin(tx, companyId, input, actor, { ...rest, ...(fromPerson && actor.kind === "user" ? { fromPerson: true } : {}) }));
      if (fromPerson && actor.kind === "user") {
        retainBrief(companyId, task.id, actor.id);
        if (deps.personRules) void deps.personRules.fromNote({ companyId, sourceId: `brief:${task.id}` });
      }
      return task;
    },

    retainBrief,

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
        if (refused.length > 0) throw new ForbiddenError(`An agent cannot change ${refused.join(", ")} on a task.`, { fields: refused });
      }
      let cancelled = false;
      let declined: UndecidedGoal[] = [];
      let sentOut = false;
      let review: { task: repo.TaskRow; round: number } | null = null;
      let held: TaskHold | null = null;
      let ended = false;
      const row = await db.transaction(async (tx) => {
        // Re-parenting is serialized per company so two concurrent moves cannot close a cycle; other edits need no lock.
        if (patch.parentTaskId !== undefined && !(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        const asked = await load(tx, companyId, id);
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
        if (patch.status === "todo" || patch.status === "in_progress") {
          const waits = await waitsForStageRefusal(tx, asked);
          if (waits) throw new ConflictError(waits, { code: "waits_for_stage", taskId: id });
        }
        if (actor.kind === "agent" && patch.status === "in_review" && asked.status !== "in_review" && !options.reviewRequest) {
          throw new ConflictError(IN_REVIEW_BY_HAND, { code: "in_review_by_hand", taskId: id });
        }
        // A merge leaves a stage with `advancedByServer`, and a Preview done needs its pull request. These come before any hold.
        if (patch.status === "done" && asked.status !== "done" && deps.workProducts) {
          if (await deps.workProducts.serverMovesOut(tx, asked)) throw new ConflictError("A merge moves this forward. The engineer merges with merge_pull_request. The rules decide whether a person approves the merge.", { code: "merge_moves_this", taskId: id });
          const refusal = await deps.workProducts.previewRefusal(tx, asked, actor);
          if (refusal) throw new ConflictError(refusal, { code: "preview_not_ready", taskId: id });
          const noFile = await deps.workProducts.fileRefusal(tx, asked, actor);
          if (noFile) throw new ConflictError(noFile, { code: "nothing_handed_over", taskId: id });
        }
        // Plan Part F: a reviewer's done needs a passed answer for each check, and no done moves on a version that failed one.
        const checksPassed = patch.status === "done" && asked.status !== "done" ? await assertDoneAllowed(tx, companyId, asked, actor) : false;
        if (patch.status === "done" && asked.status !== "done" && deps.holds) {
          held = await deps.holds.guardTaskWithin(tx, companyId, current, actor);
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
          throw new ConflictError("This task waits on the person. You cannot close it.", { code: "waits_on_person", taskId: id });
        }
        if (agentCancels && !cancelsOwn) throw new ForbiddenError(CANCEL_WITH_THE_TOOL, { code: "cancel_not_allowed", taskId: id });
        const changes: repo.TaskChanges = {};
        const events: ActivityEvent[] = [];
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
          const goesOut = patch.status === "done" && deps.workProducts !== undefined && (await deps.workProducts.wouldSendOut(tx, current));
          if (goesOut) sentOut = true;
          if (goesOut) data.sentOut = true;
          if ((goesOut || held || checksPassed) && isReviewer(current, actor)) data.review = "pass";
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
        }
        if (changes.status !== undefined && isClosed(updated.status)) {
          ended = updated.status === "done" && current.status !== "done";
          cancelled = updated.status === "cancelled";
          declined = await onClosed(tx, companyId, updated, actor);
        }
        return (await repo.findTask(tx, companyId, id)) ?? updated;
      });
      // Part 5: after the commit, the review and the send-out go to memory. Neither can fail the patch.
      const passed = review as { task: repo.TaskRow; round: number } | null;
      if (passed) rememberReview(companyId, passed.task, actor, { round: passed.round, passed: true, note: row.resolution ?? "" });
      if (sentOut && row.status === "done" && row.workProductId && deps.memory) void deps.memory.retainPublished(companyId, { workProductId: row.workProductId, taskId: id });
      // PRD 4.15.1: the end of a strategy review or a goal review goes to memory with the reason of the agent.
      if (ended) retainReviewEnd(companyId, row);
      if (held) {
        const hold: TaskHold = held;
        throw new ConflictError(hold.refusal, { code: "held", ruleId: hold.ruleId, requestId: hold.requestId, taskId: id });
      }
      retainDeclined(companyId, declined);
      if (cancelled && deps.onTaskCancelled) await deps.onTaskCancelled(companyId, id);
      return repo.toTask(row);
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
    /** Why a person cannot approve this task's page now, or null. */
    async approvalRefusalWithin(tx: Executor, companyId: string, taskId: string, heldCommit: string | null): Promise<string | null> {
      const task = await repo.findTask(tx, companyId, taskId);
      return task && deps.workProducts ? deps.workProducts.approvalRefusal(tx, task, heldCommit) : null;
    },
    /** Why an agent's review cannot close this task, or null. Work on a preview moves on with its done, and only a merge closes the next stage. */
    async reviewRefusalWithin(tx: Executor, companyId: string, taskId: string): Promise<string | null> {
      const task = await repo.findTask(tx, companyId, taskId);
      if (!task || !deps.workProducts) return null;
      if (await deps.workProducts.serverMovesOut(tx, task)) return "A merge closes this task. Do not ask for a review. Answer each comment and failed check with a commit.";
      return (await deps.workProducts.leadsToServerStage(tx, task)) ? "Work on a preview moves on with its done. Do not ask for a review. Mark your task done with update_task. A rule may hold it for the person." : null;
    },
    /** A person approved this task's page, at this commit. */
    async recordPreviewApprovalWithin(tx: Executor, companyId: string, taskId: string, commit: string): Promise<void> {
      const task = await repo.findTask(tx, companyId, taskId);
      if (task && deps.workProducts) await deps.workProducts.recordApprovalWithin(tx, task, commit);
    },
    doneWithin,
    cancelWithin,
    releaseFromBacklogWithin,
    startWrittenWithin,
    reassignWithin,
    reworkWithin,
    sendBackWithin,
    doneByServerWithin,
    lookBackWithin,
    lookBackOnEndWithin,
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
        if (inserted.kind === "blocks") await restateDependency(tx, companyId, inserted.relatedTaskId, actor, `relation:${inserted.id}`);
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
        if (removed.kind === "blocks") await restateDependency(tx, companyId, removed.relatedTaskId, actor, `relation:${removed.id}`);
      }));
    },

    /** `silent: true` writes no wake trigger (the executor's stranded comment, the queued-comment delivery). */
    async addComment(companyId: string, taskId: string, input: TaskCommentCreate, actor: RequestActor, options: AddCommentOptions = {}): Promise<TaskComment> {
      await requireCompany(companyId);
      const comment = await db.transaction((tx) => addCommentInTx(tx, companyId, taskId, input, actor, options));
      void retainOperatorFeedback(companyId, taskId, actor, input.body, (identifier) => `operator comment on ${identifier}`, `comment:${comment.id}`);
      // Task C2: the person's comment can become a rule. A quarantined comment is not the person's words.
      if (actor.kind === "user" && !options.sourceTrust && deps.personRules) void deps.personRules.fromNote({ companyId, sourceId: `comment:${comment.id}` });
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

    /**
     * Plan Part B, Task B2: an agent sent a work product back from its own task, after the move committed. Memory
     * keeps it as a failed review. `round` counts the send-backs of that task. This never throws.
     */
    async rememberFailedReview(companyId: string, taskId: string, reviewer: RequestActor, input: { workProductId: string; round: number; note: string; reworkerId: string | null; checks?: readonly string[] | undefined }): Promise<void> {
      try {
        const task = await repo.findTask(db, companyId, taskId);
        if (task) rememberReview(companyId, task, reviewer, { round: input.round, passed: false, note: input.note, workProductId: input.workProductId, reworkerId: input.reworkerId, checks: input.checks });
        // Spec §6.3: a work product that fails review the second time opens a reflection for each agent on it.
        if (deps.reflections) await deps.reflections.afterFailedReview(companyId, input.workProductId);
      } catch (err) {
        log.warn("the review was not retained", { companyId, taskId, error: err instanceof Error ? err.message : String(err) });
      }
    },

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
