import { artifacts, newId, tasks as taskTable, workProducts as workProductsTable, type Database, type Executor } from "@hindsight-os/db";
import { and, eq, inArray, notInArray, or } from "drizzle-orm";
import { findAgent } from "../repos/agents";
import { SYSTEM_ACTOR, WORK_PRODUCT_DELIVERABLE_KEY, type Actor, type DeliverableField, type DeliverableMedia, type Task, type WorkProductCreate, type WorkProductDetail, type WorkProductFact, type WorkProductListItem, type WorkProductListQuery, type WorkProductMove, type WorkProductPatch, type WorkProductStop } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { toBlockedReason } from "../db/blocked";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findDeliverableType, type DeliverableTypeRow } from "../repos/business-functions";
import { findFunction } from "../repos/business-functions";
import { findDocumentByOwnerKey, findRevisionById, listRevisions } from "../repos/documents";
import type { TaskRow } from "../repos/tasks";
import { writtenTaskRefusal } from "../repos/function-of-task";
import * as reads from "../repos/work-product-reads";
import * as repo from "../repos/work-products";
import { listHoldingRules } from "../repos/rules";
import { readyClone } from "./code-workspaces";
import { validateTaskFields } from "./deliverable-fields";
import { recountFunctionWithin } from "./facts";
import { runGit } from "./git-run";
import type { MemoryService } from "./memory";
import { reach } from "./milestones";
import { putResultCheckWithin } from "./schedule";
import type { TaskService } from "./tasks";
import { approvedSinceLastFile } from "../repos/interactions";
import { assertSignOffMedia } from "./version-media";

/**
 * Work products: what a function delivers or works, such as an article or a ticket. Spec 2026-11-03, rules 2 to 7.
 *
 * A work product is in one stage of its type's pipeline. Entering a stage opens a task for the stage owner. When the
 * last open task is done and the stage has one forward transition, the work product moves on. A move to an earlier
 * stage needs no transition. A stage with no forward transition is terminal: the work product is out.
 */

export interface WorkProductServiceDeps {
  db: Database;
  log: Logger;
  /** The task create path, so a stage task gets its identifier, its `created` activity and its wake. */
  tasks: Pick<TaskService, "createWithin" | "startWrittenWithin" | "cancelWithin" | "doneWithin" | "doneByServerWithin" | "lookBackWithin" | "lookBackOnEndWithin">;
  /** Part 5: the model of an identity value, and the send-out. Neither can fail the write. */
  memory?: Pick<MemoryService, "createEntityModel" | "retainPublished"> | undefined;
  /** Where the clones are. A Preview done reads the clone's HEAD. */
  instanceDir?: string | undefined;
  now?: () => Date;
}

export type WorkProductSource = "agent" | "person" | "routine" | "external";

export interface WorkProductCreateInput {
  companyId: string;
  functionId: string;
  typeId: string;
  title: string;
  fields?: Record<string, unknown>;
  source: WorkProductSource;
  externalRef?: string | null;
  by: RequestActor | null;
  createdByTaskId?: string | null;
}

export interface WorkProductMoveInput {
  companyId: string;
  workProductId: string;
  /** The stage by id. Give this or `toStageKey`. */
  toStageId?: string;
  /** The stage by key or name, in any case. */
  toStageKey?: string;
  by: RequestActor | null;
  note?: string | null;
  /** The task that caused the move. */
  taskId?: string | null;
  /** Part E: the task of the stage a forward move enters, written by the agent that moves it. */
  task?: WrittenStageTask | null;
}

/** The title and the description an agent writes for the task of the stage it moves a work product into. */
export interface WrittenStageTask {
  title: string;
  description: string;
}

/** What a create or a move answers: the work product as it is now, and the task it opened, if one. */
export interface WorkProductOutcome {
  workProduct: repo.WorkProductRow;
  openedTask: Task | null;
  /** Plan Part B, Task B2: true when this move was a send-back, to an earlier stage or inside the stage. */
  sentBack?: boolean | undefined;
}

/** The stages of one type, first stage first, and the transitions between them. */
interface Graph {
  stages: repo.StageRow[];
  edges: Array<{ fromStageId: string; toStageId: string }>;
}

const TITLE_MAX = 200;

/** What a task waits on in a stage with a pull request. The server writes it, because an agent cannot. */
export const PULL_REQUEST_WAIT = "The pull request on GitHub";

const MERGE_MOVES_THIS = "A merge moves this forward. The engineer merges with merge_pull_request. The rules decide whether a person approves the merge.";
const NO_PULL_REQUEST = "This work has no pull request. Commit your change and call open_pull_request first.";
const NO_PULL_REQUEST_FOR_PERSON = "This work has no pull request yet. The engineer opens it, and then this stage can move on.";
const PUSH_RUNS = "The push is still running. Read the result with get_pull_request, then try again.";
const PREVIEW_BUILDS = "The preview is still building. The work moves on only with its finished page. End your run. The server wakes you when the preview is ready.";
const NOT_PUSHED = "Your clone holds a commit that the pull request does not hold. Call open_pull_request to push it, then end your run. The server wakes you when the preview is ready.";
const APPROVE_BUILDS = "The preview is still building, so the page you see may be an older one. Approve when the new preview is ready.";
const APPROVE_PUSHING = "A new commit is on its way to the pull request, so the page you see may be an older one. Approve when the new preview is ready.";
const APPROVE_CHANGED = "The work changed after this request was made. The engineer asks you again when the new preview is ready.";
const APPROVE_NO_PULL_REQUEST = "This work has no open pull request now. Send it back to the engineer, or read the pull request on GitHub.";
const RULE_HOLDS_PREVIEW = "A rule holds this work on its preview. Mark your task done, and the server asks the person when the rule says so.";

/** A pull request that a person can review now. */
const canReview = (pull: repo.PullRequestRow | null): boolean => pull !== null && pull.number !== null && (pull.state === "draft" || pull.state === "ready");

/** The commit a person reads now: the branch's tip as the poll last read it, or else the last push. */
const commitOf = (pull: repo.PullRequestRow): string | null => pull.headSha ?? pull.lastPushedSha;

const actorOf = (by: RequestActor | null): Actor | null => (by ? { kind: by.kind, id: by.id } : null);

const isOut = (row: repo.WorkProductRow) => row.sentOutAt !== null || row.closedAt !== null;

const iso = (at: Date | null) => (at ? at.toISOString() : null);

type FactRow = Awaited<ReturnType<typeof reads.factsOfWorkProducts>>[number];
const toFact = (row: FactRow): WorkProductFact => ({ id: row.id, measureId: row.measureId, measureKey: row.measureKey, measureName: row.measureName, value: row.value, readAt: row.readAt.toISOString(), taskId: row.taskId });

/** How many facts a list item carries. */
const LATEST_FACTS = 3;

/** The stages that follow `stageId` along a transition, later in the order. An edge to an earlier stage is a send-back. */
function forwardOf(graph: Graph, stageId: string): repo.StageRow[] {
  const at = graph.stages.findIndex((stage) => stage.id === stageId);
  const targets = new Set(graph.edges.filter((edge) => edge.fromStageId === stageId).map((edge) => edge.toStageId));
  return graph.stages.filter((stage, index) => index > at && targets.has(stage.id));
}

/**
 * Part E: true when an agent wrote this open task for the next stage, and the task waits until the work product
 * enters that stage. Only the mark counts. A `backlog` task without the mark does not wait.
 */
export const waitsForStage = (task: Pick<TaskRow, "status" | "waitsForStage">): boolean => reads.isOpen(task.status) && task.waitsForStage;

/**
 * Part E: the refusal for a start of a task that waits for its stage, or null when the task does not wait. Checkout
 * and a status change to todo or in_progress give it. The stage starts the task on entry.
 */
export async function waitsForStageRefusal(db: Executor, task: Pick<TaskRow, "companyId" | "status" | "waitsForStage" | "workProductStageId">): Promise<string | null> {
  if (!waitsForStage(task)) return null;
  const stage = task.workProductStageId ? await repo.findStage(db, task.companyId, task.workProductStageId) : null;
  return `This task waits until the work product reaches ${stage?.name ?? "its next stage"}.`;
}

/**
 * Rule 6: a stage with no forward transition is terminal.
 *
 * A pipeline with no transitions at all says nothing about its order, so the stage's own `isTerminal` flag decides.
 */
function isTerminal(graph: Graph, stage: repo.StageRow): boolean {
  if (graph.edges.length === 0) return stage.isTerminal;
  return forwardOf(graph, stage.id).length === 0;
}

/**
 * A stage name says what state the work product is in, such as "Term picked". It is not an act, so the title leads
 * with the work product and names the stage after it. The stage's description says when the step is done.
 */
const reasonOf = (task: reads.WorkProductTaskRow) => toBlockedReason(task.blockedReasonCode, task.blockedReasonParams, task.blockedSince);

function stageTaskTitle(stage: repo.StageRow, workProduct: repo.WorkProductRow): string {
  const suffix = ` (${stage.name})`;
  const room = TITLE_MAX - suffix.length;
  const head = workProduct.title.length > room ? `${workProduct.title.slice(0, room - 1)}…` : workProduct.title;
  return `${head}${suffix}`;
}

/*
 * A person moved the work forward into this stage, so the person approved it. On 2026-11-19 the person approved Short 1, and
 * the Publisher of the Upload task asked twice more: to upload it and to make it public. The server holds any act a
 * rule still holds, so the agent does not ask on its own.
 */
const approvedByPerson = (at: Date) => `The person approved this work on ${at.toISOString().slice(0, 10)}, when it moved to this stage. Do the stage. Do not ask the person to approve, upload or publish it again. If a rule still holds an act, the server asks the person itself.`;

function stageTaskDescription(stage: repo.StageRow, note: string | null, approvedAt: Date | null = null): string {
  const done = stage.description.trim() === "" ? "" : `Done when the work product meets this stage: ${stage.description.trim()}`;
  return [note?.trim() ?? "", approvedAt ? approvedByPerson(approvedAt) : "", done].filter((part) => part !== "").join("\n\n");
}

export function createWorkProductService(deps: WorkProductServiceDeps) {
  const { log } = deps;
  const now = deps.now ?? (() => new Date());

  /**
   * Why work cannot move into review on this pull request now, or null. A person may not have a preview to read, and the
   * person is already here. An agent must wait for the push and the preview.
   */
  async function pullRefusal(tx: Executor, pull: repo.PullRequestRow | null, by: RequestActor): Promise<string | null> {
    // A row in `pushing` with a failure holds a push that ended, so nothing runs.
    if (pull?.state === "pushing" && !pull.lastFailure) return PUSH_RUNS;
    if (!canReview(pull)) return by.kind === "agent" ? NO_PULL_REQUEST : NO_PULL_REQUEST_FOR_PERSON;
    if (by.kind !== "agent") return null;
    if (pull!.previewState === "building") return PREVIEW_BUILDS;
    return (await cloneHoldsMore(tx, pull!)) ? NOT_PUSHED : null;
  }

  /**
   * True when the clone's HEAD is not the commit the server last pushed, so the preview does not show the agent's work.
   * A work product with no clone holds nothing unpushed. A clone that git cannot read counts as more, and the next
   * open_pull_request says what is wrong with it.
   */
  async function cloneHoldsMore(tx: Executor, pull: repo.PullRequestRow): Promise<boolean> {
    const repository = await repo.repositoryOfPullRequest(tx, pull);
    if (!repository) return false;
    try {
      const clone = readyClone({ instanceDir: deps.instanceDir, companyId: pull.companyId, workProductId: pull.workProductId, repository });
      if (!clone) return false;
      return (await runGit(["rev-parse", "HEAD"], { cwd: clone })).stdout.trim() !== pull.lastPushedSha;
    } catch {
      return true;
    }
  }

  /**
   * A type can need a document of its function. The install seeds that document as revision 1 from the template, so
   * the document counts as written from revision 2 on.
   */
  async function requireDocumentWritten(tx: Executor, companyId: string, type: DeliverableTypeRow, functionId: string): Promise<void> {
    if (!type.needsDocument) return;
    const fn = await findFunction(tx, companyId, functionId);
    const doc = fn?.pipelineId ? await findDocumentByOwnerKey(tx, companyId, "pipeline", fn.pipelineId, type.needsDocument) : null;
    const current = doc?.currentRevisionId ? await findRevisionById(tx, companyId, doc.currentRevisionId) : null;
    if (current && current.revisionNumber >= 2) return;
    throw new ConflictError(`Write the ${doc?.title ?? type.needsDocument} document first.`, { field: "typeId", typeId: type.id, document: type.needsDocument });
  }

  async function typeOf(tx: Executor, companyId: string, typeId: string): Promise<DeliverableTypeRow> {
    const type = await findDeliverableType(tx, companyId, typeId);
    if (!type) throw new NotFoundError("Work product type not found in this organization", { field: "typeId", typeId });
    return type;
  }

  async function graphOf(tx: Executor, type: DeliverableTypeRow): Promise<Graph | null> {
    if (!type.pipelineId) return null;
    const [stages, edges] = await Promise.all([repo.stagesOfPipeline(tx, type.pipelineId), repo.transitionsOfPipeline(tx, type.pipelineId)]);
    return stages.length === 0 ? null : { stages, edges };
  }

  /**
   * Rule 3: entering a stage opens a task for the stage owner.
   *
   * A stage with no owner opens no task. An open task of this work product for this stage is enough, so a second
   * entry does not open a second task. The note goes into the description: a send-back names its reason there.
   *
   * The server moves a work product out of a stage with `advancedByServer`, so nothing is for the owner to do on entry.
   * That task opens as waiting, with no wake. A later event on GitHub wakes the owner.
   *
   * The repository of the function's delivery goes onto the task when the owner can change code. Another owner's task names none.
   */
  async function openStageTask(tx: Executor, workProduct: repo.WorkProductRow, stage: repo.StageRow, by: RequestActor | null, note: string | null, besides?: string | undefined, approved = false, onEntry = false, writtenTask: WrittenStageTask | null = null): Promise<Task | null> {
    if (!stage.ownerAgentId) return null;
    const open = await repo.openTasksOf(tx, workProduct.companyId, workProduct.id);
    // Part E: an agent wrote the task of this stage. Entry starts it, and opens no second task. A review inside the stage starts none.
    const written = onEntry ? open.find((task) => task.workProductStageId === stage.id && waitsForStage(task)) : undefined;
    if (written) return startWritten(tx, workProduct, stage, written.id, by, note, approved);
    if (open.some((task) => task.workProductStageId === stage.id && task.id !== besides)) return null;
    const repositoryId = await repo.repositoryForStageOwner(tx, workProduct.companyId, workProduct.businessFunctionId, stage.ownerAgentId);
    const task = await deps.tasks.createWithin(
      tx,
      workProduct.companyId,
      {
        title: writtenTask?.title ?? stageTaskTitle(stage, workProduct),
        // Part E: the mover's text comes first. The note, the approval and the stage's done line follow it.
        description: writtenTask ? `${writtenTask.description}\n\n${stageTaskDescription(stage, note, approved ? now() : null)}` : stageTaskDescription(stage, note, approved ? now() : null),
        status: "todo",
        priority: 0,
        assignee: { kind: "agent", id: stage.ownerAgentId },
        projectId: null,
        parentTaskId: null,
        dueDate: null,
        businessFunctionId: workProduct.businessFunctionId,
      },
      by,
      { workProduct: { id: workProduct.id, stageId: stage.id }, ...(stage.advancedByServer ? { silentAssign: true, waitingOn: PULL_REQUEST_WAIT } : {}), ...(repositoryId ? { repositoryId } : {}), ...(stage.skillId ? { skillId: stage.skillId } : {}) },
    );
    return task;
  }

  /**
   * Part E: the work product entered the stage of a task an agent wrote for it. The task gets the stage's skill and
   * repository, the note of the move and the approval sentence as comments, and one wake.
   *
   * The task goes to the stage's current owner when its assignee is no longer active. The task does not record whether
   * the writer named the assignee, so an active assignee keeps the task, even when the stage has a new owner.
   */
  async function startWritten(tx: Executor, workProduct: repo.WorkProductRow, stage: repo.StageRow, taskId: string, by: RequestActor | null, note: string | null, approved: boolean): Promise<Task> {
    const owner = stage.ownerAgentId!;
    const [row] = await tx.select({ assigneeKind: taskTable.assigneeKind, assigneeId: taskTable.assigneeId }).from(taskTable).where(and(eq(taskTable.companyId, workProduct.companyId), eq(taskTable.id, taskId)));
    const assignee = row?.assigneeKind === "agent" && row.assigneeId ? await findAgent(tx, workProduct.companyId, row.assigneeId) : null;
    const assigneeAgentId = assignee?.status === "active" ? assignee.id : owner;
    const repositoryId = await repo.repositoryForStageOwner(tx, workProduct.companyId, workProduct.businessFunctionId, assigneeAgentId);
    const notes = [note?.trim() ?? "", approved ? approvedByPerson(now()) : ""].filter((part) => part !== "");
    return deps.tasks.startWrittenWithin(tx, workProduct.companyId, taskId, { assigneeAgentId, skillId: stage.skillId ?? null, repositoryId: repositoryId ?? null, notes }, by);
  }

  /**
   * The work product is now in `stage`. A terminal stage puts it out. Any other stage opens its task.
   *
   * Rule 6: a PRODUCES type is sent out and reaches `first_published`. A TRACKS type is closed. A terminal stage
   * opens no task: the work is finished.
   */
  async function enter(tx: Executor, workProduct: repo.WorkProductRow, type: DeliverableTypeRow, graph: Graph, stage: repo.StageRow, by: RequestActor | null, note: string | null, taskId: string | null, approved = false, writtenTask: WrittenStageTask | null = null): Promise<WorkProductOutcome> {
    /*
     * A last stage with an owner is work: its owner gets the task, and the work product goes out when that task is done.
     * On 2026-11-19 the Upload stage of a video belonged to the Publisher. Entering it marked the video published,
     * and no task told the Publisher to upload it.
     */
    /*
     * The last stage takes the version the work stands on. For a type with a file field, that version must name its
     * file. The work product records it as approved, so the publish step uploads that file and no other. Every way in
     * comes here: a person's yes, a rule that samples, no rule, and a move by an agent or a person (MYORGA-818).
     */
    if (isTerminal(graph, stage)) {
      await assertSignOffMedia(tx, workProduct.companyId, workProduct.id, taskId ?? undefined);
      const revisionId = await reads.currentDeliverableRevisionId(tx, workProduct.companyId, workProduct.id);
      if (revisionId) await tx.update(workProductsTable).set({ approvedRevisionId: revisionId }).where(and(eq(workProductsTable.companyId, workProduct.companyId), eq(workProductsTable.id, workProduct.id)));
    }
    if (!isTerminal(graph, stage) || stage.ownerAgentId) return { workProduct, openedTask: await openStageTask(tx, workProduct, stage, by, note, undefined, approved, true, writtenTask) };
    return goOut(tx, workProduct, type, stage, by, taskId);
  }

  /** Rule 6: the work product is out. A PRODUCES type is sent out and reaches `first_published`. A TRACKS type is closed. */
  async function goOut(tx: Executor, workProduct: repo.WorkProductRow, type: DeliverableTypeRow, stage: repo.StageRow, by: RequestActor | null, taskId: string | null): Promise<WorkProductOutcome> {
    const at = now();
    const changes: repo.WorkProductChanges = type.isDeliverable ? { sentOutAt: at } : { closedAt: at };
    const updated = (await repo.updateWorkProduct(tx, workProduct.companyId, workProduct.id, changes)) ?? workProduct;
    await repo.insertWorkProductActivity(tx, { companyId: workProduct.companyId, workProductId: workProduct.id, kind: type.isDeliverable ? "sent_out" : "closed", toStageId: stage.id, actor: actorOf(by), taskId });
    if (type.isDeliverable) {
      await reach(tx, log, workProduct.companyId, workProduct.businessFunctionId, "first_published", { workProductId: workProduct.id, ...(taskId ? { taskId } : {}) });
      // PRD 4.5: the time it went out is `sentOutAt`, the time the server records "Published" today.
      await putResultCheckWithin(tx, deps.tasks, log, updated, type, taskId);
    }
    log.info(type.isDeliverable ? "a work product went out" : "a work product closed", { companyId: workProduct.companyId, workProductId: workProduct.id });
    return { workProduct: updated, openedTask: null };
  }

  /**
   * A review inside a stage that fails: the work goes back to the stage owner, and the stage stays.
   *
   * On 2026-11-19 the Editor built a draft in Build and filed "Review the draft" for the Reviewer in the same stage.
   * The Reviewer found four defects. A move to an earlier stage would have thrown the build away, a move to Build
   * was refused, and the Reviewer has no create_task. It blocked its task and the work stopped. Now a move to the
   * stage the work product is in, with a note, from an agent's own open task there, opens a task for the stage owner
   * with the note. It counts as a failed review. The reviewer then marks its own task done, and the work product
   * waits for the owner's task.
   */
  async function sendBackInStage(tx: Executor, workProduct: repo.WorkProductRow, stage: repo.StageRow, input: WorkProductMoveInput): Promise<WorkProductOutcome> {
    const note = input.note?.trim() ?? "";
    const own = input.taskId ? (await repo.openTasksOf(tx, input.companyId, workProduct.id)).find((task) => task.id === input.taskId && task.workProductStageId === stage.id) : undefined;
    const owner = stage.ownerAgentId;
    if (input.by?.kind !== "agent") throw new ConflictError(`That work product is already in ${stage.name}`, { workProductId: workProduct.id, stage: stage.name });
    if (!note || !own || !owner || input.by.id === owner) {
      throw new ConflictError(`That work product is already in ${stage.name}. To send it back to the owner of ${stage.name}, move it to ${stage.name} from your own open task of it, with a note that says what must change.`, { workProductId: workProduct.id, stage: stage.name });
    }
    await repo.insertWorkProductActivity(tx, { companyId: workProduct.companyId, workProductId: workProduct.id, kind: "sent_back", fromStageId: stage.id, toStageId: stage.id, actor: actorOf(input.by), taskId: own.id, note });
    const openedTask = await openStageTask(tx, workProduct, stage, input.by, note, own.id);
    return { workProduct, openedTask, sentBack: true };
  }

  /**
   * A send-back from a task of another agent than the stage owner finishes that task. It is done after the move, so its
   * done moves nothing. On 2026-11-25 the Producer sent Short 8 back from its review task MYORGA-990 in Script, and the
   * task stayed open. The done of the new Fact sheet task then did not move the work, so no agent wrote the Script task.
   *
   * The task of the stage owner stays open. When the work comes back to its stage, the owner reviews the new version on it.
   */
  async function finishSender(tx: Executor, input: WorkProductMoveInput, from: repo.StageRow, to: repo.StageRow, note: string | null): Promise<void> {
    const [sender] = await tx.select({ assigneeKind: taskTable.assigneeKind, assigneeId: taskTable.assigneeId }).from(taskTable).where(and(eq(taskTable.companyId, input.companyId), eq(taskTable.id, input.taskId!)));
    if (!sender || (sender.assigneeKind === "agent" && sender.assigneeId === from.ownerAgentId)) return;
    const by = input.by ? { kind: input.by.kind, id: input.by.id } : SYSTEM_ACTOR;
    await deps.tasks.doneWithin(tx, input.companyId, input.taskId!, `Sent the work back to ${to.name}.${note ? ` ${note}` : ""}`, by);
  }

  /** A pull request serves the stage, or the stage after it. */
  function servedByPullRequestOf(graph: Graph, stage: repo.StageRow): boolean {
    return stage.advancedByServer || forwardOf(graph, stage.id).some((next) => next.advancedByServer);
  }

  /**
   * Part E: an agent that moves a work product forward writes the task of the stage it enters, as the agent that
   * finishes a stage does with `create_task`. On 2026-11-25 the Producer moved Short 8 to Script with
   * `move_work_product`. The Editor's task got only the stage line, and the Producer posted the steps as a comment.
   *
   * The move needs the text when the stage has an owner, the server does not advance it, and it has no open or written task.
   * A person's move needs none.
   */
  async function writtenTaskOfMove(tx: Executor, workProduct: repo.WorkProductRow, to: repo.StageRow, input: WorkProductMoveInput): Promise<WrittenStageTask | null> {
    const given = input.task ? { title: input.task.title.trim(), description: input.task.description.trim() } : null;
    if (!to.ownerAgentId || to.advancedByServer) return null;
    const open = (await repo.openTasksOf(tx, input.companyId, workProduct.id)).filter((task) => task.workProductStageId === to.id);
    const written = open.find((task) => waitsForStage(task));
    // An open task of the stage is its task when the work comes back, as a review that sent the work back.
    const waiting = open.find((task) => !waitsForStage(task));
    if (waiting) {
      if (given) throw new ConflictError(`${to.name} has an open task: ${waiting.identifier}. The work goes back to it. Comment on it, and move the work without a task.`, { field: "task", identifier: waiting.identifier });
      return null;
    }
    if (written) {
      if (given) throw new ConflictError(`The task of ${to.name} is written: ${written.identifier}. Change it with update_task, and move the work without a task.`, { field: "task", identifier: written.identifier });
      return null;
    }
    if (given && given.title && given.description) return given;
    if (input.by?.kind !== "agent") return null;
    throw new ValidationError(
      `Write the task of ${to.name} for its owner. Give task, with a title and a description: what to do this time, what to read first, and what done means.`,
      { field: "task", stage: to.name },
    );
  }

  /**
   * The move itself, after the checks. Records `moved` or `sent_back`, then enters the stage.
   *
   * Every move goes through here, so every move recounts the count measures of the function. The readings
   * commit with the move. A count that fails does not fail the move.
   */
  async function moveTo(tx: Executor, workProduct: repo.WorkProductRow, type: DeliverableTypeRow, graph: Graph, to: repo.StageRow, backward: boolean, by: RequestActor | null, note: string | null, taskId: string | null, writtenTask: WrittenStageTask | null = null): Promise<WorkProductOutcome> {
    const moved = await repo.updateWorkProduct(tx, workProduct.companyId, workProduct.id, { stageId: to.id, enteredStageAt: now() });
    if (!moved) throw new NotFoundError("Work product not found", { workProductId: workProduct.id });
    await repo.insertWorkProductActivity(tx, { companyId: workProduct.companyId, workProductId: workProduct.id, kind: backward ? "sent_back" : "moved", fromStageId: workProduct.stageId, toStageId: to.id, actor: actorOf(by), taskId, note });
    // A person who moves the work forward approves it, and so does an agent's move after the person's approval of
    // the same file. Creating the work, or sending it back, approves nothing.
    const approved = !backward && (by?.kind === "user" || (await approvedSinceLastFile(tx, workProduct.companyId, workProduct.id)));
    const outcome = await enter(tx, moved, type, graph, to, by, note, taskId, approved, writtenTask);
    await cancelWrittenOutOfReach(tx, outcome.workProduct, graph, to, by);
    await recountFunctionWithin(tx, log, workProduct.companyId, workProduct.businessFunctionId);
    return outcome;
  }

  /**
   * Part E: after a move, a written task can start only when its stage is the one next stage of the new stage. Each
   * other written task is cancelled, with its activity. This covers a move back, a person's change request and a move out.
   *
   * It runs after the entry, so the task written for the new stage has started and has no mark.
   */
  async function cancelWrittenOutOfReach(tx: Executor, workProduct: repo.WorkProductRow, graph: Graph, to: repo.StageRow, by: RequestActor | null): Promise<void> {
    const forward = isOut(workProduct) ? [] : forwardOf(graph, to.id);
    const reachable = forward.length === 1 ? forward[0]!.id : null;
    const actor = actorOf(by) ?? SYSTEM_ACTOR;
    for (const task of await repo.openTasksOf(tx, workProduct.companyId, workProduct.id)) {
      if (!waitsForStage(task) || task.workProductStageId === reachable) continue;
      await deps.tasks.cancelWithin(tx, workProduct.companyId, task.id, actor, `The work went to ${to.name}. This task is no longer needed.`);
    }
  }

  /**
   * Where rule 4 stands after a done task: the work product, its type and graph, and the forward stages of its stage.
   * Null when the task has no work product, the work product is out or has no stage, or another task of it is open.
   */
  async function afterDone(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId"> & Partial<Pick<TaskRow, "workProductStageId">>): Promise<{ workProduct: repo.WorkProductRow; type: DeliverableTypeRow; graph: Graph; stage: repo.StageRow; forward: repo.StageRow[] } | null> {
    if (!task.workProductId) return null;
    const workProduct = await repo.findWorkProduct(tx, task.companyId, task.workProductId, { lock: true });
    if (!workProduct || isOut(workProduct) || !workProduct.stageId) return null;
    /*
     * A task of another stage does not move the work product. On 2026-11-25 the Producer sent Short 8 back from Script
     * from its own review task. A done of that task, after the work went back, would have moved the work on from Fact sheet.
     */
    if (task.workProductStageId && task.workProductStageId !== workProduct.stageId) return null;
    // Part E: a task written for the next stage waits for that stage. It does not hold the move.
    if ((await repo.openTasksOf(tx, task.companyId, workProduct.id, task.id)).some((other) => !waitsForStage(other))) return null;
    const type = await typeOf(tx, task.companyId, workProduct.typeId);
    const graph = await graphOf(tx, type);
    const stage = graph?.stages.find((candidate) => candidate.id === workProduct.stageId);
    // A done task never moves a work product out of a stage with `advancedByServer`. Only `moveByServer` does.
    if (!graph || !stage || stage.advancedByServer) return null;
    return { workProduct, type, graph, stage, forward: forwardOf(graph, stage.id) };
  }

  /** The one forward stage a done task moves the work product to, or null when rule 4 does not move it. */
  async function nextAfterDone(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<{ workProduct: repo.WorkProductRow; type: DeliverableTypeRow; graph: Graph; next: repo.StageRow } | null> {
    const step = await afterDone(tx, task);
    // Rule 4: two or more forward transitions are a choice, and the stage owner makes it.
    if (!step || step.forward.length !== 1) return null;
    return { workProduct: step.workProduct, type: step.type, graph: step.graph, next: step.forward[0]! };
  }

  /**
   * The list items for these rows: task counts, the task worked on now, the flags and the newest facts. A fixed
   * number of queries for any number of rows.
   */
  async function itemsOf(tx: Executor, companyId: string, rows: reads.WorkProductListRow[], factsPer: number | null) {
    const ids = rows.map((row) => row.workProduct.id);
    const taskRows = await reads.tasksOfWorkProducts(tx, companyId, ids);
    const openTasks = taskRows.filter((task) => reads.isOpen(task.status));
    const [waiting, running, factRows, previews] = await Promise.all([
      reads.tasksWaitingOnPerson(tx, companyId, openTasks),
      reads.runningOnTasks(tx, companyId, openTasks.map((task) => task.id)),
      reads.factsOfWorkProducts(tx, companyId, ids, factsPer),
      reads.previewsOfWorkProducts(tx, companyId, ids),
    ]);
    const taskById = new Map(taskRows.map((task) => [task.id, task]));
    const items = rows.map((row): WorkProductListItem => {
      const wp = row.workProduct;
      const mine = taskRows.filter((task) => task.workProductId === wp.id);
      const open = mine.filter((task) => reads.isOpen(task.status));
      // Newest run first, so the first one of this work product is the one that started last.
      const run = running.find((entry) => entry.taskId !== null && taskById.get(entry.taskId)?.workProductId === wp.id);
      const runTask = run?.taskId ? taskById.get(run.taskId) : undefined;
      return {
        id: wp.id,
        companyId: wp.companyId,
        title: wp.title,
        fields: wp.fields,
        function: row.fn,
        type: { id: row.type.id, key: row.type.key, label: row.type.label, isDeliverable: row.type.isDeliverable, deliverableMedia: (row.type.deliverableMedia as DeliverableMedia | null) ?? null },
        stage: row.stage,
        enteredStageAt: iso(wp.enteredStageAt),
        sentOutAt: iso(wp.sentOutAt),
        closedAt: iso(wp.closedAt),
        stopReason: wp.stopReason,
        source: wp.source as WorkProductListItem["source"],
        createdAt: wp.createdAt.toISOString(),
        updatedAt: wp.updatedAt.toISOString(),
        tasks: { done: mine.filter((task) => task.status === "done").length, total: mine.length, open: open.length },
        workingNow:
          run && runTask
            ? { agent: { id: run.agentId, name: run.agentName }, task: { id: runTask.id, identifier: runTask.identifier, title: runTask.title }, since: (run.startedAt ?? run.createdAt).toISOString() }
            : null,
        flags: {
          waitingOnYou: open.some((task) => waiting.has(task.id)),
          blocked: open.some((task) => task.status === "blocked"),
          blockedReason: open.map(reasonOf).find((reason) => reason !== null) ?? null,
        },
        latestFacts: factRows.filter((fact) => fact.workProductId === wp.id).slice(0, LATEST_FACTS).map(toFact),
        preview: previews.get(wp.id) ?? null,
      };
    });
    return { items, taskRows, waiting, factRows };
  }

  async function detailWithin(tx: Executor, companyId: string, id: string): Promise<WorkProductDetail> {
    const [row] = await reads.listWorkProductRows(tx, companyId, {}, 1, id);
    if (!row) throw new NotFoundError("Work product not found", { workProductId: id });
    const { items, taskRows, waiting, factRows } = await itemsOf(tx, companyId, [row], null);
    const item = items[0]!;
    const activityRows = await repo.listWorkProductActivity(tx, id);
    const deliverableDoc = await findDocumentByOwnerKey(tx, companyId, "work_product", id, WORK_PRODUCT_DELIVERABLE_KEY);
    const [deliverableRevisions, deliverableCurrent] = deliverableDoc
      ? await Promise.all([listRevisions(tx, companyId, deliverableDoc.id), deliverableDoc.currentRevisionId ? findRevisionById(tx, companyId, deliverableDoc.currentRevisionId) : Promise.resolve(null)])
      : [[], null];
    const sameFileAs = await reads.sameFileAsByRevision(tx, companyId, id, deliverableRevisions.map((revision) => ({ id: revision.id, number: revision.revisionNumber, sameFile: revision.sameFile })));
    const stageIds = [...new Set(activityRows.flatMap((entry) => [entry.fromStageId, entry.toStageId]).filter((stageId): stageId is string => stageId !== null))];
    const actors = [
      ...taskRows.flatMap((task) => (task.assigneeKind && task.assigneeId ? [{ kind: task.assigneeKind, id: task.assigneeId }] : [])),
      ...activityRows.flatMap((entry) => (entry.actorKind && entry.actorId ? [{ kind: entry.actorKind, id: entry.actorId }] : [])),
      ...deliverableRevisions.flatMap((revision) => (revision.authorKind && revision.authorId ? [{ kind: revision.authorKind, id: revision.authorId }] : [])),
    ];
    const [stages, transitions, names, people, artifactRows, approved] = await Promise.all([
      row.type.pipelineId ? reads.stagesWithOwners(tx, row.type.pipelineId) : Promise.resolve([]),
      row.type.pipelineId ? repo.transitionsOfPipeline(tx, row.type.pipelineId) : Promise.resolve([]),
      reads.stageNames(tx, stageIds),
      reads.actorNames(tx, companyId, actors),
      reads.artifactsOfWorkProduct(tx, companyId, id, taskRows.map((task) => task.id)),
      reads.approvedVersionOf(tx, companyId, id),
    ]);
    const taskById = new Map(taskRows.map((task) => [task.id, task]));
    const named = (kind: Actor["kind"] | null, actorId: string | null) => (kind && actorId ? { kind, id: actorId, name: people.get(`${kind}:${actorId}`) ?? null } : null);
    const stageRef = (stageId: string | null) => (stageId ? { id: stageId, name: names.get(stageId) ?? "" } : null);
    return {
      ...item,
      stages,
      transitions,
      tasks: {
        ...item.tasks,
        items: taskRows.map((task) => ({
          id: task.id,
          identifier: task.identifier,
          title: task.title,
          status: task.status,
          assignee: named(task.assigneeKind, task.assigneeId),
          stageId: task.workProductStageId,
          createdAt: task.createdAt.toISOString(),
          completedAt: iso(task.completedAt),
          waitsOnPerson: waiting.has(task.id),
          blockedReason: reasonOf(task),
        })),
      },
      activity: [...activityRows].reverse().map((entry) => {
        const task = entry.taskId ? taskById.get(entry.taskId) : undefined;
        return {
          id: entry.id,
          kind: entry.kind as WorkProductDetail["activity"][number]["kind"],
          fromStage: stageRef(entry.fromStageId),
          toStage: stageRef(entry.toStageId),
          actor: named(entry.actorKind, entry.actorId),
          task: task ? { id: task.id, identifier: task.identifier } : null,
          note: entry.note,
          createdAt: entry.createdAt.toISOString(),
        };
      }),
      artifacts: artifactRows.map((artifact) => ({ id: artifact.id, kind: artifact.kind, title: artifact.title, createdAt: artifact.createdAt.toISOString(), taskId: artifact.taskId, sha256: artifact.sha256 ?? null })),
      facts: factRows.map(toFact),
      deliverable:
        deliverableDoc && deliverableCurrent
          ? {
              documentId: deliverableDoc.id,
              title: deliverableDoc.title,
              body: deliverableCurrent.body,
              format: deliverableDoc.format,
              revisions: deliverableRevisions.map((revision) => ({
                id: revision.id,
                number: revision.revisionNumber,
                createdAt: revision.createdAt.toISOString(),
                author: named(revision.authorKind, revision.authorId),
                taskId: revision.taskId,
                note: revision.summary,
                mediaArtifactId: revision.mediaArtifactId,
                sameFileAs: sameFileAs.get(revision.id) ?? null,
              })),
            }
          : null,
      approved,
    };
  }

  /** A person's or an agent's write through the company routes. The source says which. */
  const sourceOf = (by: RequestActor): WorkProductSource => (by.kind === "agent" ? "agent" : by.kind === "system" ? "routine" : "person");

  const service = {
    /** The Work page: work products with their type, stage, task counts, who works on one now, flags and newest facts. */
    async list(companyId: string, query: WorkProductListQuery): Promise<{ items: WorkProductListItem[] }> {
      return deps.db.transaction(
        async (tx) => {
          const filter: reads.WorkProductFilter = {};
          if (query.teamId) filter.teamId = query.teamId;
          if (query.functionId) filter.functionId = query.functionId;
          if (query.typeId) filter.typeId = query.typeId;
          if (query.open !== undefined) filter.open = query.open;
          if (query.sentOut !== undefined) filter.sentOut = query.sentOut;
          const rows = await reads.listWorkProductRows(tx, companyId, filter, query.limit);
          return { items: (await itemsOf(tx, companyId, rows, LATEST_FACTS)).items };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },

    /** The work product page: the list item, the type's stages, every task, what happened, artifacts and facts. */
    async get(companyId: string, id: string): Promise<WorkProductDetail> {
      return deps.db.transaction((tx) => detailWithin(tx, companyId, id), { isolationLevel: "repeatable read", accessMode: "read only" });
    },

    /** A work product made through the company routes. It starts in its first stage. */
    async create(companyId: string, input: WorkProductCreate, by: RequestActor): Promise<WorkProductDetail> {
      return deps.db.transaction(async (tx) => {
        const { workProduct } = await service.createWithin(tx, { companyId, functionId: input.functionId, typeId: input.typeId, title: input.title, fields: input.fields, source: sourceOf(by), by });
        return detailWithin(tx, companyId, workProduct.id);
      });
    },

    /** A new title or new field values. The fields are checked against the type, as on create. */
    async patch(companyId: string, id: string, input: WorkProductPatch, by: RequestActor): Promise<WorkProductDetail> {
      return deps.db.transaction(async (tx) => {
        const workProduct = await repo.findWorkProduct(tx, companyId, id, { lock: true });
        if (!workProduct) throw new NotFoundError("Work product not found", { workProductId: id });
        const changes: repo.WorkProductChanges = {};
        if (input.title !== undefined) {
          const title = input.title.trim();
          if (title === "") throw new ValidationError("A work product needs a title", { field: "title" });
          if (title !== workProduct.title) changes.title = title;
        }
        if (input.fields !== undefined) {
          const type = await typeOf(tx, companyId, workProduct.typeId);
          validateTaskFields((type.fields as DeliverableField[] | null) ?? [], input.fields, true);
          if (JSON.stringify(input.fields) !== JSON.stringify(workProduct.fields)) changes.fields = input.fields;
        }
        if (Object.keys(changes).length > 0) {
          await repo.updateWorkProduct(tx, companyId, id, changes);
          const changed = [...(changes.title !== undefined ? ["title"] : []), ...(changes.fields !== undefined ? ["fields"] : [])];
          await repo.insertWorkProductActivity(tx, { companyId, workProductId: id, kind: "fields_changed", toStageId: workProduct.stageId, actor: actorOf(by), note: `Changed ${changed.join(" and ")}` });
        }
        return detailWithin(tx, companyId, id);
      });
    },

    /** A move through the company routes. Rule 5 decides whether it is allowed. */
    async move(companyId: string, id: string, input: WorkProductMove, by: RequestActor): Promise<WorkProductDetail> {
      const detail = await deps.db.transaction(async (tx) => {
        await service.moveWithin(tx, { companyId, workProductId: id, ...(input.stageId ? { toStageId: input.stageId } : {}), ...(input.stageKey ? { toStageKey: input.stageKey } : {}), by, note: input.note ?? null });
        return detailWithin(tx, companyId, id);
      });
      service.afterMove(companyId, detail.id, detail.sentOutAt, null);
      return detail;
    },

    /** A person stops the work product before its last stage. */
    async stop(companyId: string, id: string, input: WorkProductStop, by: RequestActor): Promise<WorkProductDetail> {
      return deps.db.transaction(async (tx) => {
        await service.stopWithin(tx, { companyId, workProductId: id, reason: input.reason, by, taskId: null });
        return detailWithin(tx, companyId, id);
      });
    },

    /**
     * The work product closes before its last stage, and the reason stays on it. Its open tasks are cancelled, so no
     * agent works on it and no person is asked about it. It does not go out, so it reaches no milestone and gets no
     * result check.
     *
     * On 2026-11-20 the Editor decided at Outline to write no page for "graphiti vs mem0", because a page of ours
     * already ranked 1. A done would have moved it to Draft. The person cancelled the Outline task, and the work
     * product stayed open at Outline with no task, shown as in progress.
     */
    async stopWithin(tx: Executor, input: { companyId: string; workProductId: string; reason: string; by: RequestActor | null; taskId: string | null }): Promise<WorkProductOutcome> {
      const workProduct = await repo.findWorkProduct(tx, input.companyId, input.workProductId, { lock: true });
      if (!workProduct) throw new NotFoundError("Work product not found", { workProductId: input.workProductId });
      if (isOut(workProduct)) throw new ConflictError("That work product is finished. It does not stop.", { workProductId: workProduct.id });
      const reason = input.reason.trim();
      if (reason === "") throw new ValidationError("Say why the work stops", { field: "reason" });
      const by = actorOf(input.by) ?? SYSTEM_ACTOR;
      for (const task of await repo.openTasksOf(tx, input.companyId, workProduct.id)) await deps.tasks.cancelWithin(tx, input.companyId, task.id, by);
      const updated = (await repo.updateWorkProduct(tx, input.companyId, workProduct.id, { closedAt: now(), stopReason: reason })) ?? workProduct;
      await repo.insertWorkProductActivity(tx, { companyId: input.companyId, workProductId: workProduct.id, kind: "closed", fromStageId: workProduct.stageId, actor: actorOf(input.by), taskId: input.taskId, note: reason });
      await recountFunctionWithin(tx, log, input.companyId, workProduct.businessFunctionId);
      // Task L2: a stop holds a lesson. The agent that wrote the current version looks back, with the reason.
      await deps.tasks.lookBackOnEndWithin(tx, input.companyId, updated, { ended: "stopped", note: reason, key: workProduct.id }, input.by ?? SYSTEM_ACTOR);
      log.info("a work product stopped", { companyId: input.companyId, workProductId: workProduct.id });
      return { workProduct: updated, openedTask: null };
    },

    /**
     * Part 5, after the commit of a move: a work product the move sent out goes to memory. A move into a terminal
     * stage is the only move that sets `sentOutAt`, so a work product that was out already never moves here.
     */
    afterMove(companyId: string, workProductId: string, sentOutAt: string | Date | null, taskId: string | null): void {
      if (sentOutAt && deps.memory) void deps.memory.retainPublished(companyId, { workProductId, taskId });
    },

    /**
     * Rule 8: a new work product. Its fields are checked against its type. It starts in the first stage of the
     * type, and that stage opens its task.
     */
    async createWithin(tx: Executor, input: WorkProductCreateInput): Promise<WorkProductOutcome> {
      const type = await typeOf(tx, input.companyId, input.typeId);
      if (type.businessFunctionId !== input.functionId) throw new ValidationError("That work product type belongs to another business function", { field: "typeId" });
      await requireDocumentWritten(tx, input.companyId, type, input.functionId);
      const title = input.title.trim();
      if (title === "") throw new ValidationError("A work product needs a title", { field: "title" });
      const fields = input.fields ?? {};
      validateTaskFields((type.fields as DeliverableField[] | null) ?? [], fields, true);
      const graph = await graphOf(tx, type);
      const first = graph?.stages[0] ?? null;
      const by = actorOf(input.by);
      const workProduct = await repo.insertWorkProduct(tx, {
        id: newId(),
        companyId: input.companyId,
        businessFunctionId: input.functionId,
        typeId: type.id,
        title,
        fields,
        stageId: first?.id ?? null,
        enteredStageAt: first ? now() : null,
        source: input.source,
        externalRef: input.externalRef ?? null,
        createdByKind: by?.kind ?? null,
        createdById: by?.id ?? null,
        createdByTaskId: input.createdByTaskId ?? null,
      });
      await repo.insertWorkProductActivity(tx, { companyId: input.companyId, workProductId: workProduct.id, kind: "created", toStageId: first?.id ?? null, actor: by, taskId: input.createdByTaskId ?? null });
      log.info("work product created", { companyId: input.companyId, workProductId: workProduct.id, typeId: type.id });
      // Part 5, Task 5.5: the first work product for an identity value creates its model. It reads only committed rows.
      if (deps.memory) void deps.memory.createEntityModel(input.companyId, { functionId: input.functionId, typeId: type.id, fields });
      if (!graph || !first) return { workProduct, openedTask: null };
      return enter(tx, workProduct, type, graph, first, input.by, null, input.createdByTaskId ?? null);
    },

    /**
     * Rule 5: a move. A move to a later stage needs a transition. A move to an earlier stage needs none, and is a
     * send-back: the new stage's task carries the note.
     */
    async moveWithin(tx: Executor, input: WorkProductMoveInput): Promise<WorkProductOutcome> {
      const workProduct = await repo.findWorkProduct(tx, input.companyId, input.workProductId, { lock: true });
      if (!workProduct) throw new NotFoundError("Work product not found", { workProductId: input.workProductId });
      if (isOut(workProduct)) throw new ConflictError("That work product is finished. It does not move.", { workProductId: workProduct.id });
      const type = await typeOf(tx, input.companyId, workProduct.typeId);
      const graph = await graphOf(tx, type);
      if (!graph) throw new ValidationError(`A ${type.label} has no stages to move through`, { field: "toStageId" });
      const wanted = input.toStageKey?.trim().toLowerCase();
      const to = input.toStageId
        ? graph.stages.find((stage) => stage.id === input.toStageId)
        : graph.stages.find((stage) => stage.key.toLowerCase() === wanted || stage.name.trim().toLowerCase() === wanted);
      if (!to) throw new NotFoundError(`That stage is not a stage of a ${type.label}. The stages are ${graph.stages.map((stage) => stage.name).join(", ")}.`, { field: input.toStageId ? "toStageId" : "toStageKey" });
      const fromIndex = graph.stages.findIndex((stage) => stage.id === workProduct.stageId);
      const from = graph.stages[fromIndex];
      if (from && from.id === to.id) return sendBackInStage(tx, workProduct, from, input);
      const backward = from !== undefined && graph.stages.indexOf(to) < fromIndex;
      if (from && !backward && !forwardOf(graph, from.id).some((stage) => stage.id === to.id)) {
        throw new ValidationError(`${from.name} cannot go straight to ${to.name}`, { field: "toStageId", from: from.name, to: to.name });
      }
      if (!backward && from?.advancedByServer) throw new ConflictError(MERGE_MOVES_THIS, { workProductId: workProduct.id });
      const writtenTask = backward ? null : await writtenTaskOfMove(tx, workProduct, to, input);
      if (!backward && to.advancedByServer) {
        if (input.by?.kind === "agent") {
          // A rule with the act `approve_preview` holds the done. A move must not skip it.
          const [rule] = await listHoldingRules(tx, input.companyId, workProduct.businessFunctionId, "approve_preview");
          if (rule) throw new ConflictError(`${RULE_HOLDS_PREVIEW} The rule says: ${rule.text}`, { code: "held_by_rule", workProductId: workProduct.id, ruleId: rule.id });
          const refusal = await pullRefusal(tx, await repo.pullRequestOfWorkProduct(tx, input.companyId, workProduct.id), input.by);
          if (refusal) throw new ConflictError(refusal, { code: "preview_not_ready", workProductId: workProduct.id });
        } else if (!canReview(await repo.pullRequestOfWorkProduct(tx, input.companyId, workProduct.id))) throw new ConflictError(NO_PULL_REQUEST_FOR_PERSON, { workProductId: workProduct.id });
      }
      /*
       * A move back out of a stage that a pull request serves ends that stage's task. An agent cannot close a task in a
       * stage with `advancedByServer`, and an open task stops the later stages. The pull request stays with the work product.
       */
      /*
       * Any other send-back ends the open tasks of the stage it leaves, except the task that sends it back. Their pending
       * requests are withdrawn with them, so a person is never asked to approve a version that went back.
       */
      if (backward && from) {
        const servedByPullRequest = servedByPullRequestOf(graph, from);
        for (const task of await repo.openTasksOf(tx, input.companyId, workProduct.id)) {
          if (task.workProductStageId !== from.id) continue;
          if (!servedByPullRequest && task.id === input.taskId) continue;
          await deps.tasks.cancelWithin(tx, input.companyId, task.id, input.by ? { kind: input.by.kind, id: input.by.id } : SYSTEM_ACTOR);
        }
      }
      const note = input.note?.trim() ? input.note.trim() : null;
      const outcome = await moveTo(tx, workProduct, type, graph, to, backward, input.by, note, input.taskId ?? null, writtenTask);
      if (backward && from && input.taskId && !servedByPullRequestOf(graph, from)) await finishSender(tx, input, from, to, note);
      /*
       * A move into a stage that a merge leaves finishes the stage before it, as its done would. An open task there would
       * stay open after the merge. Its parent would never hear that its children are done, and its dependents stay blocked.
       */
      if (!backward && from && to.advancedByServer) {
        const by = input.by ? { kind: input.by.kind, id: input.by.id } : SYSTEM_ACTOR;
        for (const task of await repo.openTasksOf(tx, input.companyId, workProduct.id)) {
          if (task.workProductStageId === from.id) await deps.tasks.doneWithin(tx, input.companyId, task.id, `The work moved on to ${to.name}.`, by);
        }
      }
      return backward ? { ...outcome, sentBack: true } : outcome;
    },

    /**
     * Part E: the stage an agent writes the task of with `create_task` and `stageKey`, with its owner and the work product.
     *
     * It locks the work product row, as `afterDone` does. Without the lock, a done can move the work product into that
     * stage between this check and the insert. The task would then wait in the current stage, and nothing would start it.
     * The server accepts only the one next stage, with an owner, that the server does not advance. One written task
     * for each stage is enough.
     */
    async nextStageFor(tx: Executor, companyId: string, workProductId: string, stageKey: string): Promise<{ workProduct: repo.WorkProductRow; stage: repo.StageRow; ownerAgentId: string }> {
      const workProduct = await repo.findWorkProduct(tx, companyId, workProductId, { lock: true });
      if (!workProduct) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId });
      if (isOut(workProduct)) throw new ValidationError("That work product is out. It has no next stage.", { field: "stageKey", workProductId });
      const graph = await graphOf(tx, await typeOf(tx, companyId, workProduct.typeId));
      const stages = graph?.stages ?? [];
      const wanted = stageKey.trim().toLowerCase();
      const stage = stages.find((candidate) => candidate.key.toLowerCase() === wanted || candidate.name.trim().toLowerCase() === wanted);
      if (!graph || !stage) throw new ValidationError(`That work product has no stage ${stageKey}. Its stages: ${stages.map((candidate) => candidate.key).join(", ")}.`, { field: "stageKey", stageKeys: stages.map((candidate) => candidate.key) });
      const current = graph.stages.find((candidate) => candidate.id === workProduct.stageId);
      const forward = current ? forwardOf(graph, current.id) : [];
      if (!current || !forward.some((candidate) => candidate.id === stage.id)) {
        throw new ValidationError(`${stage.name} is not the next stage of ${current?.name ?? "this work product"}. To send the work back, use move_work_product.`, { field: "stageKey" });
      }
      // The prompt reads the same rules, so it asks for the task only when the server accepts it.
      const refusal = writtenTaskRefusal(current.name, forward.length, { name: stage.name, owned: stage.ownerAgentId !== null, advancedByServer: stage.advancedByServer });
      if (refusal) throw new ValidationError(refusal, { field: "stageKey" });
      const [written] = await tx
        .select({ identifier: taskTable.identifier })
        .from(taskTable)
        .where(and(eq(taskTable.companyId, companyId), eq(taskTable.workProductId, workProduct.id), eq(taskTable.workProductStageId, stage.id), eq(taskTable.waitsForStage, true), notInArray(taskTable.status, ["done", "cancelled"])))
        .limit(1);
      if (written) throw new ConflictError(`The task of ${stage.name} is written: ${written.identifier}. Change it with update_task.`, { field: "stageKey", identifier: written.identifier });
      return { workProduct, stage, ownerAgentId: stage.ownerAgentId! };
    },

    /**
     * Rule 4: a task of the work product is done. With no other open task, and one forward transition from the
     * stage, the work product moves on. Answers null when it does not move.
     */
    async afterTaskDoneWithin(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId"> & Partial<Pick<TaskRow, "workProductStageId">>, by: RequestActor | null): Promise<WorkProductOutcome | null> {
      const last = await afterDone(tx, task);
      // The last task of a last stage with an owner is done: the work product goes out.
      if (last && last.forward.length === 0 && last.stage.ownerAgentId && isTerminal(last.graph, last.stage)) {
        const outcome = await goOut(tx, last.workProduct, last.type, last.stage, by, task.id);
        await recountFunctionWithin(tx, log, task.companyId, last.workProduct.businessFunctionId);
        return outcome;
      }
      const step = await nextAfterDone(tx, task);
      if (!step) return null;
      // An approval or another close path reaches this too. Each one needs a pull request to wait on.
      if (step.next.advancedByServer && !canReview(await repo.pullRequestOfWorkProduct(tx, task.companyId, step.workProduct.id))) throw new ConflictError(by?.kind === "agent" ? NO_PULL_REQUEST : NO_PULL_REQUEST_FOR_PERSON, { workProductId: step.workProduct.id });
      return moveTo(tx, step.workProduct, step.type, step.graph, step.next, false, by, null, task.id);
    },

    /**
     * Rule 4: the last task of the stage is done, and the stage has two or more forward transitions. Answers the
     * work product, its stage and the stages it can go to, so the stage owner is asked to choose. Null otherwise.
     */
    async choiceAfterDoneWithin(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<{ workProduct: repo.WorkProductRow; stage: repo.StageRow; options: repo.StageRow[] } | null> {
      const step = await afterDone(tx, task);
      if (!step || step.forward.length < 2) return null;
      return { workProduct: step.workProduct, stage: step.stage, options: step.forward };
    },

    /**
     * Rule 5 for a person's change request: the work product goes back to the latest earlier stage the reworker
     * owns, else to the stage just before. The stages after it run again, review among them. Null when the work
     * product is out, has no stage, or is in its first stage: then nothing moves.
     */
    async sendBackWithin(tx: Executor, input: { companyId: string; workProductId: string; reworkerAgentId: string | null; by: RequestActor | null; note: string; taskId: string | null }): Promise<WorkProductOutcome | null> {
      const workProduct = await repo.findWorkProduct(tx, input.companyId, input.workProductId, { lock: true });
      if (!workProduct || isOut(workProduct) || !workProduct.stageId) return null;
      const type = await typeOf(tx, input.companyId, workProduct.typeId);
      const graph = await graphOf(tx, type);
      if (!graph) return null;
      // A change asked on a preview stays on the same pull request. The same task reworks it, so nothing moves.
      if (forwardOf(graph, workProduct.stageId).some((stage) => stage.advancedByServer)) return null;
      const at = graph.stages.findIndex((stage) => stage.id === workProduct.stageId);
      const earlier = at < 0 ? [] : graph.stages.slice(0, at);
      const to = [...earlier].reverse().find((stage) => input.reworkerAgentId !== null && stage.ownerAgentId === input.reworkerAgentId) ?? earlier.at(-1);
      if (!to) return null;
      const note = input.note.trim() ? input.note.trim() : null;
      return moveTo(tx, workProduct, type, graph, to, true, input.by, note, input.taskId);
    },

    /**
     * Rule 7: true when this task's done would move a PRODUCES work product into its terminal stage. The
     * `send_out_deliverable` hold reads it.
     */
    /**
     * Where this task's done moves the work product: the next stage, its owner and its description. The approval that
     * holds the done says this, so the person knows what an approval starts. Null when the done moves nothing.
     */
    async nextStageOf(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<{ name: string; owner: string | null; description: string | null } | null> {
      const step = await nextAfterDone(tx, task);
      if (!step) return null;
      const owner = step.next.ownerAgentId ? ((await findAgent(tx, task.companyId, step.next.ownerAgentId))?.name ?? null) : null;
      return { name: step.next.name, owner, description: step.next.description.trim() || null };
    },

    async wouldSendOut(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<boolean> {
      const step = await nextAfterDone(tx, task);
      return step !== null && step.type.isDeliverable && isTerminal(step.graph, step.next);
    },

    /**
     * True when a rule can hold this task's done: its next stage is terminal, or the server moves work out of it. The
     * hold reads this, and the rules decide whether a person approves. `wouldSendOut` says only whether the work goes out.
     */
    async wouldHoldForApproval(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<boolean> {
      const step = await nextAfterDone(tx, task);
      return step !== null && (step.next.advancedByServer || (step.type.isDeliverable && isTerminal(step.graph, step.next)));
    },

    /** True when this task's done moves the work product into a stage with `advancedByServer`. A preview rule then holds the done until a person approves the preview. */
    async leadsToServerStage(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<boolean> {
      return (await nextAfterDone(tx, task))?.next.advancedByServer === true;
    },

    /** The commit a person approved on this task's work product. A later commit shows on the card. */
    async recordApprovalWithin(tx: Executor, task: Pick<TaskRow, "companyId" | "workProductId">, commit: string): Promise<void> {
      if (task.workProductId) await repo.setApprovedCommit(tx, task.companyId, task.workProductId, commit);
    },

    /** True when this task belongs to a stage with `advancedByServer`, so no done can close it. */
    async serverMovesOut(tx: Executor, task: Pick<TaskRow, "companyId" | "workProductStageId">): Promise<boolean> {
      if (!task.workProductStageId) return false;
      return (await repo.findStage(tx, task.companyId, task.workProductStageId))?.advancedByServer === true;
    },

    /**
     * Why this task's done must wait for the pull request, or null. It applies when the next stage has `advancedByServer`.
     * A person who marks it done may not have a preview to read, and the person is already here. An agent must wait for it.
     */
    /**
     * Why the stage owner's done must wait for a handed-over file, or null. It applies to a type with a file field, in
     * the stage just before the last stage: that stage makes the file. On 2026-11-19 the Editor built a Short in Build
     * and left it in a shared folder. The person saw no video on any page, and was asked to approve it unseen.
     */
    async fileRefusal(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId" | "workProductStageId" | "assigneeId">, by: RequestActor): Promise<string | null> {
      if (by.kind !== "agent" || !task.workProductId || !task.workProductStageId) return null;
      const workProduct = await repo.findWorkProduct(tx, task.companyId, task.workProductId);
      if (!workProduct || isOut(workProduct) || workProduct.stageId !== task.workProductStageId) return null;
      const type = await typeOf(tx, task.companyId, workProduct.typeId);
      if (!type.fields.some((field) => field.kind === "file")) return null;
      const graph = await graphOf(tx, type);
      const stage = graph?.stages.find((candidate) => candidate.id === workProduct.stageId);
      if (!graph || !stage || stage.ownerAgentId !== task.assigneeId) return null;
      if (!forwardOf(graph, stage.id).some((next) => isTerminal(graph, next))) return null;
      const [shown] = await tx
        .select({ id: artifacts.id })
        .from(artifacts)
        .where(and(eq(artifacts.companyId, task.companyId), or(eq(artifacts.workProductId, workProduct.id), inArray(artifacts.taskId, tx.select({ id: taskTable.id }).from(taskTable).where(eq(taskTable.workProductId, workProduct.id))))))
        .limit(1);
      if (shown) return null;
      return `Hand over the ${type.label.toLowerCase()} before you mark this task done. Call hand_over with the path of the file you built and workProductId ${workProduct.id}. The person sees the work product only through what was handed over. Hand over each new build the same way.`;
    },

    async previewRefusal(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">, by: RequestActor): Promise<string | null> {
      const step = await nextAfterDone(tx, task);
      if (!step?.next.advancedByServer) return null;
      return pullRefusal(tx, await repo.pullRequestOfWorkProduct(tx, task.companyId, step.workProduct.id), by);
    },

    /** The commit the approval on this task names. Null when the next stage does not need one. */
    async previewCommit(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<string | null> {
      const step = await nextAfterDone(tx, task);
      if (!step?.next.advancedByServer) return null;
      const pull = await repo.pullRequestOfWorkProduct(tx, task.companyId, step.workProduct.id);
      return pull ? commitOf(pull) : null;
    },

    /**
     * Why a person cannot approve this page now, or null. A push during a pending approval starts a new build, and the
     * link in the request can then show an older page. The approval names the commit of its hold, so a later commit
     * also refuses it, also with a ready preview. The engineer asks again, and that writes the new commit.
     */
    async approvalRefusal(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">, heldCommit: string | null): Promise<string | null> {
      const step = await nextAfterDone(tx, task);
      if (!step?.next.advancedByServer) return null;
      const pull = await repo.pullRequestOfWorkProduct(tx, task.companyId, step.workProduct.id);
      if (pull?.state === "pushing" && !pull.lastFailure) return APPROVE_PUSHING;
      if (!pull || !canReview(pull)) return APPROVE_NO_PULL_REQUEST;
      if (pull.previewState === "building") return APPROVE_BUILDS;
      return heldCommit !== null && commitOf(pull) !== heldCommit ? APPROVE_CHANGED : null;
    },

    /** What the approval says about the finished work: the link to read it at, or that it has no preview. Null on any other hold. */
    async previewSentence(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<string | null> {
      const step = await nextAfterDone(tx, task);
      if (!step?.next.advancedByServer) return null;
      const pull = await repo.pullRequestOfWorkProduct(tx, task.companyId, step.workProduct.id);
      // A host names the preview address, and an agent reads this sentence. So the address stays on the person's card.
      if (pull?.previewState === "ready" && pull.previewUrl) return "This request opens the finished work.";
      return `This work has no preview. Read the pull request: ${pull?.url ?? "no address yet"}`;
    },

    /**
     * The only path forward out of a stage with `advancedByServer`, such as a merge. It closes the stage's task, moves the
     * work product on, starts the look-back and retains the result. No person and no agent reaches this.
     */
    async moveByServer(companyId: string, workProductId: string, input: { resolution: string; note?: string | null; fromAnyStage?: boolean }): Promise<WorkProductOutcome> {
      const { outcome, taskId } = await deps.db.transaction(async (tx) => {
        const workProduct = await repo.findWorkProduct(tx, companyId, workProductId, { lock: true });
        if (!workProduct) throw new NotFoundError("Work product not found", { workProductId });
        if (isOut(workProduct)) throw new ConflictError("That work product is finished. It does not move.", { workProductId });
        const type = await typeOf(tx, companyId, workProduct.typeId);
        const graph = await graphOf(tx, type);
        const from = graph?.stages.find((stage) => stage.id === workProduct.stageId);
        // A person can merge at any time on GitHub. The work is then out, whichever stage it sat in here.
        const gate = from?.advancedByServer ? from : input.fromAnyStage ? graph?.stages.find((stage) => stage.advancedByServer) : undefined;
        if (!graph || !gate) throw new ConflictError("The server does not move a work product out of this stage.", { workProductId });
        const [next, ...others] = forwardOf(graph, gate.id);
        if (!next || others.length > 0) throw new ConflictError(`${gate.name} needs one stage after it.`, { workProductId });
        const goesOut = type.isDeliverable && isTerminal(graph, next);
        let closed: TaskRow | null = null;
        for (const task of await repo.openTasksOf(tx, companyId, workProductId)) {
          if (task.workProductStageId === gate.id) closed = await deps.tasks.doneByServerWithin(tx, companyId, task.id, input.resolution, SYSTEM_ACTOR, goesOut);
          else if (input.fromAnyStage) await deps.tasks.cancelWithin(tx, companyId, task.id, SYSTEM_ACTOR);
        }
        const moved = await moveTo(tx, workProduct, type, graph, next, false, SYSTEM_ACTOR, input.note?.trim() ? input.note.trim() : null, closed?.id ?? null);
        if (moved.workProduct.sentOutAt) await deps.tasks.lookBackWithin(tx, companyId, closed, moved.workProduct, SYSTEM_ACTOR);
        return { outcome: moved, taskId: closed?.id ?? null };
      });
      service.afterMove(companyId, workProductId, outcome.workProduct.sentOutAt, taskId);
      return outcome;
    },

    /**
     * A person closed the pull request with no merge. A work product on the two stages of that pull request goes back to the
     * stage before them, and that stage's task opens with the note. A work product that already moved back stays. Null then.
     */
    async sendBackFromPullRequest(companyId: string, workProductId: string, note: string): Promise<WorkProductOutcome | null> {
      return deps.db.transaction(async (tx) => {
        const workProduct = await repo.findWorkProduct(tx, companyId, workProductId, { lock: true });
        if (!workProduct || isOut(workProduct) || !workProduct.stageId) return null;
        const graph = await graphOf(tx, await typeOf(tx, companyId, workProduct.typeId));
        if (!graph) return null;
        const gate = graph.stages.findIndex((stage) => stage.advancedByServer);
        const before = graph.stages[gate - 2];
        const at = graph.stages.findIndex((stage) => stage.id === workProduct.stageId);
        if (gate < 2 || !before || at < gate - 1) return null;
        return service.moveWithin(tx, { companyId, workProductId, toStageId: before.id, by: SYSTEM_ACTOR, note });
      });
    },

    /**
     * Part C3: a commit came after the person approved the preview. A work product in the stage the merge leaves goes back to
     * the stage before it, so the preview rule holds the new commit. Null when the work product is elsewhere.
     */
    async backToPreview(companyId: string, workProductId: string, note: string): Promise<WorkProductOutcome | null> {
      return deps.db.transaction(async (tx) => {
        const workProduct = await repo.findWorkProduct(tx, companyId, workProductId, { lock: true });
        if (!workProduct || isOut(workProduct) || !workProduct.stageId) return null;
        const graph = await graphOf(tx, await typeOf(tx, companyId, workProduct.typeId));
        if (!graph) return null;
        const gate = graph.stages.findIndex((stage) => stage.advancedByServer);
        const preview = graph.stages[gate - 1];
        if (gate < 1 || !preview || graph.stages[gate]!.id !== workProduct.stageId) return null;
        return service.moveWithin(tx, { companyId, workProductId, toStageId: preview.id, by: SYSTEM_ACTOR, note });
      });
    },

    /** True when the server moves this work product out of the stage it sits in now. */
    async sitsInServerStage(tx: Executor, companyId: string, workProductId: string): Promise<boolean> {
      const workProduct = await repo.findWorkProduct(tx, companyId, workProductId);
      if (!workProduct?.stageId) return false;
      return (await repo.findStage(tx, companyId, workProduct.stageId))?.advancedByServer === true;
    },
  };
  return service;
}

export type WorkProductService = ReturnType<typeof createWorkProductService>;
