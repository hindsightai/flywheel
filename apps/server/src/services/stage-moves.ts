import { taskResults } from "@hindsightai/db";
import { producerOf } from "../repos/task-results";
import { type deliveryInventory } from "./assignment-delivery";
import { assertOwnerRelease } from "./owner-release";
import { verifiesAfterHandoff } from "@hindsightai/shared";
import { refreshWorkMemoryWithin } from "./work-product-memory";
import { captureLookbackWithin } from "./work-product-lookbacks";
import { retireStageReminders } from "../repos/wakes";
import { withdrawReviewsForWorkProduct } from "../repos/request-reviews";
import { toolInvocations, artifacts, tasks as taskTable, workProducts as workProductsTable, type Executor } from "@hindsightai/db";
import { pilotStoppedWithin, type GettingStartedService } from "./getting-started";
import { SYSTEM_ACTOR, type Actor, type Task } from "@hindsightai/shared";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import type { DeliverableTypeRow } from "../repos/business-functions";
import type { TaskRow } from "../repos/tasks";
import * as reads from "../repos/work-product-reads";
import * as repo from "../repos/work-products";
import { recountFunctionWithin } from "./facts";
import type { RunService } from "../runtime/runs";
import { recordFirstPublicationWithin } from "./milestones";
import { putResultCheckWithin } from "./schedule";
import { afterDone, changeGoesBackTo, closesInternally, graphOf, isOut, typeOf, waitsForStage, type Graph } from "./stage-graph";
import { pinCurrentEvidencePolicy, currentCompletionEvidence } from "./work-evidence";
import { workOutcomeSql } from "../repos/work-outcomes";
import { noOpenTask, noTaskYet, finalDeliveryRefusal } from "./stage-refusals";
import { type TaskHold, deliveryAuthorization } from "./rule-holds";
import type { TaskHoldSeam, TaskService } from "./tasks";
import { assertSignOffMedia } from "./version-media";
import type { WakeService } from "./wakes";

/** Each change of the stage of a work product: the entry, the move, the send-back, the stop and the way out. */

interface StageMoveDeps {
  holds?: TaskHoldSeam;
  log: Logger;
  /** The task create path, so a given stage task gets its identifier, its `created` activity and its wake. */
  tasks: Pick<TaskService, "createWithin" | "openTriggered" | "startWrittenWithin" | "cancelWithin" | "doneWithin" | "addCommentInTx">;
  /** The wake of the agent that the server asks for the task of the next stage. */
  wakes: Pick<WakeService, "enqueue">;
  /** The end of each run of a task that a stop closed. */
  runs: Pick<RunService, "cancelActiveForTask">;
  /** Part 3: the getting-started steps are built after the stage moves, so app.ts fills this in. */
  gettingStarted?: { current: Pick<GettingStartedService, "pilotWentOutWithin"> | null };
  now?: () => Date;
}

/** The first task of a work product that an item on the schedule creates. The task has the status `scheduled` until its start. */
export interface ScheduledStart {
  assignee: Actor;
  startsAt: Date;
  goalId: string | null;
}

interface WorkProductMoveInput {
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
  /** The task of the stage a forward move enters, written by the agent that moves it. */
  task?: WrittenStageTask | null;
}

/** The title and the description an agent writes for the task of the stage it moves a work product into. */
export interface WrittenStageTask {
  title: string;
  description: string;
  /** The documents that the writer attaches to the task. */
  documentIds?: string[] | undefined;
}

/** What a create or a move answers: the work product as it is now, and the task it opened, if one. */
export interface WorkProductOutcome {
  workProduct: repo.WorkProductRow;
  openedTask: Task | null;
  /** True when this move was a send-back, to an earlier stage or inside the stage. */
  sentBack?: boolean | undefined;
  /** What a person reads when the move did not happen: the server asked an agent for the task of the next stage. */
  asked?: string | undefined;
  held?: TaskHold;
}

const { forwardOf, isTerminal } = repo;

const TITLE_MAX = 200;

export const actorOf = (by: RequestActor | null): Actor | null => (by ? { kind: by.kind, id: by.id } : null);

/** The task of a stage that a person sends the work back to. Its text is the person's note. */
const changeTask = (workProduct: repo.WorkProductRow, note: string): WrittenStageTask => ({ title: `Change: ${workProduct.title}`.slice(0, TITLE_MAX), description: note });

export function createStageMoves(deps: StageMoveDeps) {
  const { log } = deps;
  const now = deps.now ?? (() => new Date());

  /**
   * The task that the creator or the mover gives for a stage: 1 task with that title and description, for the stage
   * owner, signed by `by`. With `scheduled`, the task goes to the assignee of the item. It waits for its start and
   * wakes nobody. A type with no stages gives no stage.
   */
  async function openGivenTask(tx: Executor, workProduct: repo.WorkProductRow, stage: repo.StageRow | null, by: RequestActor | null, given: WrittenStageTask, scheduled: ScheduledStart | null): Promise<Task> {
    return deps.tasks.createWithin(
      tx,
      workProduct.companyId,
      { title: given.title, description: given.description, status: scheduled ? "scheduled" : "todo", priority: 0, assignee: scheduled?.assignee ?? { kind: "agent", id: stage!.ownerAgentId! }, parentTaskId: null, dueDate: null, businessFunctionId: workProduct.businessFunctionId, ...(given.documentIds ? { documentIds: given.documentIds } : {}) },
      by,
      { workProduct: { id: workProduct.id, stageId: stage?.id ?? null }, ...(scheduled ? { silentAssign: true, startsAt: scheduled.startsAt, goalId: scheduled.goalId } : {}) },
    );
  }

  /**
   * The work product entered the stage of a task that an agent wrote for it. The task starts, with 1 wake.
   *
   * The task goes to the stage's current owner when its assignee is no longer active. The task does not record whether
   * the writer named the assignee, so an active assignee keeps the task, even when the stage has a new owner.
   */
  async function startWritten(tx: Executor, workProduct: repo.WorkProductRow, stage: repo.StageRow, taskId: string, by: RequestActor | null): Promise<Task> {
    const owner = stage.ownerAgentId!;
    const [row] = await tx.select({ assigneeKind: taskTable.assigneeKind, assigneeId: taskTable.assigneeId }).from(taskTable).where(and(eq(taskTable.companyId, workProduct.companyId), eq(taskTable.id, taskId)));
    const assignee = row?.assigneeKind === "agent" && row.assigneeId ? await findAgent(tx, workProduct.companyId, row.assigneeId) : null;
    const assigneeAgentId = assignee?.status === "active" ? assignee.id : owner;
    return deps.tasks.startWrittenWithin(tx, workProduct.companyId, taskId, { assigneeAgentId }, by);
  }

  /**
   * The work product is now in `stage`. A last stage with no owner puts it out. Any other stage starts the task that
   * an agent wrote for it, else it creates the task that the creator or the mover gives.
   *
   * A PRODUCES type is sent out and reaches `first_published`. A TRACKS type is closed.
   */
  async function enter(tx: Executor, workProduct: repo.WorkProductRow, type: DeliverableTypeRow, graph: Graph, stage: repo.StageRow, by: RequestActor | null, taskId: string | null, given: WrittenStageTask | null, moving = false, reviewedRevision?: string): Promise<WorkProductOutcome> {
    /*
     * A last stage with an owner is work: its owner gets the task, and the work product goes out when that task is done.
     * On 2026-11-19 the Upload stage of a video belonged to the Publisher. Entering it marked the video published,
     * and no task told the Publisher to upload it.
     */
    // The revision selected for delivery carries the decision or policy that authorized it.
    if (isTerminal(graph, stage)) {
      await assertSignOffMedia(tx, workProduct.companyId, workProduct.id, taskId ?? undefined);
      // Internal completion pins the saved version. Only an assignment review supplies an expected revision.
      const internal = await closesInternally(tx, workProduct, type, stage);
      if (reviewedRevision && !internal) throw new ConflictError("Internal review no longer matches this result.");
      if (internal) {
        const saved = await reads.currentDeliverableRevisionId(tx, workProduct.companyId, workProduct.id);
        if (reviewedRevision && saved !== reviewedRevision) throw new ConflictError("Internal review no longer matches this result.");
        if (!saved) throw new ConflictError("Save the result on this work product before finishing.");
        await tx.update(workProductsTable).set({ approvedRevisionId: saved, deliveryAuthorization: null }).where(eq(workProductsTable.id, workProduct.id));
      } else if (type.isDeliverable && (moving || taskId || !stage.ownerAgentId)) {
        const selected = await deliveryAuthorization(tx, workProduct);
        await tx.update(workProductsTable).set({ approvedRevisionId: selected.revisionId, deliveryAuthorization: selected }).where(eq(workProductsTable.id, workProduct.id));
      }
      await pinCurrentEvidencePolicy(tx, workProduct.companyId, workProduct);
      const entered = await repo.findWorkProduct(tx, workProduct.companyId, workProduct.id);
      if (!entered) throw new NotFoundError("Work product not found");
      if (!stage.ownerAgentId) {
        const gate = await currentCompletionEvidence(tx, entered.companyId, entered);
        if (gate && !gate.accepted && !verifiesAfterHandoff(gate.definition)) return { workProduct: entered, openedTask: null };
        return goOut(tx, entered, type, stage, by, taskId);
      }
    }
    const written = (await repo.openTasksOf(tx, workProduct.companyId, workProduct.id)).find((task) => task.workProductStageId === stage.id && waitsForStage(task));
    if (written) return { workProduct, openedTask: await startWritten(tx, workProduct, stage, written.id, by) };
    if (!stage.ownerAgentId) return { workProduct, openedTask: null };
    if (given) return { workProduct, openedTask: await openGivenTask(tx, workProduct, stage, by, given, null) };
    // No path may leave a stage that has an owner with no task. The agent that finishes the stage before writes it.
    throw new ConflictError(await noTaskYet(tx, workProduct, stage), { code: "next_task_not_written", workProductId: workProduct.id, stageKey: stage.key, stageName: stage.name });
  }

  // Caller holds the product lock. Only the persisted outcome determines result eligibility.
  type OutcomeCause =
    | { kind: "stage" | "verification"; taskId: string | null }
    | { kind: "stop" }
    | { kind: "publication"; observationId: string; publicationTimePrecision?: "day" | "instant" | "observed_by" }
    | { kind: "publication"; revisionId: string };

  async function applyOutcomeWithin(tx: Executor, work: repo.WorkProductRow, cause: OutcomeCause, scheduleAfter?: Date) {
    if (cause.kind === "publication") await recountFunctionWithin(tx, log, work.companyId, work.businessFunctionId);
    await captureLookbackWithin(tx, work);
    await refreshWorkMemoryWithin(tx, work.id);
    if (cause.kind === "stop") return;

    const [row] = await tx.select({ outcome: workOutcomeSql() }).from(workProductsTable).where(eq(workProductsTable.id, work.id));
    if (!row?.outcome.completedAt) return;
    const type = await typeOf(tx, work.companyId, work.typeId);
    if (!type.isDeliverable) return;
    const at = new Date(row.outcome.completedAt);
    const published = row.outcome.status === "published";
    const taskId = cause.kind === "publication" ? null : cause.taskId;
    if (published) {
      const { kind, ...source } = cause;
      await recordFirstPublicationWithin(tx, work, at, kind === "publication" ? source : (taskId ? { taskId } : {}));
    }
    await putResultCheckWithin(tx, deps.tasks, log, work, type, taskId, at, published, scheduleAfter);
  }

  /** The work product is out. A PRODUCES type is sent out and reaches `first_published`. A TRACKS type is closed. */
  async function goOut(tx: Executor, workProduct: repo.WorkProductRow, type: DeliverableTypeRow, stage: repo.StageRow, by: RequestActor | null, taskId: string | null): Promise<WorkProductOutcome> {
    await assertOwnerRelease(tx, workProduct);
    const internal = type.completedBy === "internal_assignment" && !workProduct.finalPolicyId;
    if (type.isDeliverable && !internal) {
      const selected = await deliveryAuthorization(tx, workProduct);
      if (workProduct.approvedRevisionId && workProduct.approvedRevisionId !== selected.revisionId) {
        const [call] = await tx.select({ id: toolInvocations.id }).from(toolInvocations).where(eq(toolInvocations.deliveryWorkProductId, workProduct.id)).limit(1);
        const [handoff] = await tx.select({ id: artifacts.id }).from(artifacts).where(and(eq(artifacts.workProductId, workProduct.id), eq(artifacts.deliveryRevisionId, workProduct.approvedRevisionId))).limit(1);
        if (call || handoff) throw new ConflictError("Reconcile the revision already sent before completing delivery.");
      }
      await tx.update(workProductsTable).set({ approvedRevisionId: selected.revisionId, deliveryAuthorization: selected }).where(eq(workProductsTable.id, workProduct.id));
      workProduct = { ...workProduct, approvedRevisionId: selected.revisionId, deliveryAuthorization: selected };
    }
    const refusal = await finalDeliveryRefusal(tx, workProduct);
    if (refusal) throw new ConflictError(refusal);
    const evidence = await currentCompletionEvidence(tx, workProduct.companyId, workProduct);
    const at = now();
    if (internal && !workProduct.approvedRevisionId) throw new ConflictError("Save the result on this work product before finishing.");
    const sendsOut = type.isDeliverable && !internal;
    const changes: repo.WorkProductChanges = sendsOut ? { sentOutAt: at } : { closedAt: at };
    const updated = (await repo.updateWorkProduct(tx, workProduct.companyId, workProduct.id, changes)) ?? workProduct;
    await repo.insertWorkProductActivity(tx, { companyId: workProduct.companyId, workProductId: workProduct.id, kind: sendsOut ? "sent_out" : "closed", toStageId: stage.id, actor: actorOf(by), taskId, observationId: evidence?.observation?.id ?? null });
    if (internal && (await producerOf(tx, updated.companyId, updated.id))?.mode === "assignment")
      await refreshWorkMemoryWithin(tx, updated.id);
    else await applyOutcomeWithin(tx, updated, { kind: "stage", taskId });
    log.info(sendsOut ? "a work product went out" : "a work product closed", { companyId: workProduct.companyId, workProductId: workProduct.id });
    // Part 3: the pilot that goes out ends the pilot step, whether a rule asked the boss first or not.
    await deps.gettingStarted?.current?.pilotWentOutWithin(tx, workProduct.companyId, workProduct.id, actorOf(by) ?? SYSTEM_ACTOR);
    return { workProduct: updated, openedTask: null };
  }

  /**
   * A review inside a stage that fails: the work goes back to the stage owner, and the stage stays.
   *
   * On 2026-11-19 the Editor built a draft in Build and filed "Review the draft" for the Reviewer in the same stage.
   * The Reviewer found four defects. A move to an earlier stage would have thrown the build away, a move to Build
   * was refused. It blocked its task and the work stopped. Now a move to the stage the work product is in, with a
   * note and a task, from an agent's own open task there, opens that task for the stage owner. It counts as a failed
   * review. The send-back marks the reviewer's task done, and the work product waits for the owner's task.
   */
  async function sendBackInStage(tx: Executor, workProduct: repo.WorkProductRow, stage: repo.StageRow, input: WorkProductMoveInput): Promise<WorkProductOutcome> {
    const note = input.note?.trim() ?? "";
    const own = input.taskId ? (await repo.openTasksOf(tx, input.companyId, workProduct.id)).find((task) => task.id === input.taskId && task.workProductStageId === stage.id) : undefined;
    const owner = stage.ownerAgentId;
    if (input.by?.kind !== "agent") throw new ConflictError(`That work product is already in ${stage.name}`, { workProductId: workProduct.id, stage: stage.name });
    if (!note || !own || !owner || input.by.id === owner) {
      throw new ConflictError(`That work product is already in ${stage.name}. To send it back to the owner of ${stage.name}, move it to ${stage.name} from your own open task of it, with a note that says what must change.`, { workProductId: workProduct.id, stage: stage.name });
    }
    const given = await writtenTaskOfMove(tx, workProduct, stage, input, true);
    await repo.insertWorkProductActivity(tx, { companyId: workProduct.companyId, workProductId: workProduct.id, kind: "sent_back", fromStageId: stage.id, toStageId: stage.id, actor: actorOf(input.by), taskId: own.id, note });
    const openedTask = given ? await openGivenTask(tx, workProduct, stage, input.by, given, null) : null;
    await finishSender(tx, input, own.id, stage, note);
    return { workProduct, openedTask, sentBack: true };
  }

  /**
   * A send-back finishes the task that sends the work back, for every sender. It is done after the send-back, so its
   * done moves nothing. The close withdraws each request to the person that waits on the task. On 2026-11-25 the
   * Producer sent Short 8 back from its review task MYORGA-990 in Script, and the task stayed open. The done of the new
   * Fact sheet task then did not move the work, so no agent wrote the Script task.
   */
  async function finishSender(tx: Executor, input: WorkProductMoveInput, taskId: string, to: repo.StageRow, note: string | null): Promise<void> {
    const [sender] = await tx.select({ status: taskTable.status }).from(taskTable).where(and(eq(taskTable.companyId, input.companyId), eq(taskTable.id, taskId)));
    if (!sender || !reads.isOpen(sender.status)) return;
    const by = input.by ? { kind: input.by.kind, id: input.by.id } : SYSTEM_ACTOR;
    // A done that a rule held left its resolution on the task. That done did not happen, so the send-back replaces it.
    await tx.update(taskTable).set({ resolution: null }).where(and(eq(taskTable.companyId, input.companyId), eq(taskTable.id, taskId)));
    await deps.tasks.doneWithin(tx, input.companyId, taskId, `Sent the work back to ${to.name}.${note ? ` ${note}` : ""}`, by, { sentBack: true });
  }

  /**
   * An agent that moves a work product writes the task of the stage it enters, as the agent that finishes a stage
   * does with `create_task`. This holds for a move forward, a move back and a send-back inside the stage. On
   * 2026-11-25 the Producer moved Short 8 to Script with `move_work_product`. The Editor's task got only the stage
   * line, and the Producer posted the steps as a comment.
   *
   * The move needs the text when the stage has an owner, and it has no written task. A person's move forward gives
   * none. A person's move back gives a note, and the note is the task.
   */
  async function writtenTaskOfMove(tx: Executor, workProduct: repo.WorkProductRow, to: repo.StageRow, input: WorkProductMoveInput, backward: boolean): Promise<WrittenStageTask | null> {
    const given = input.task ? { ...input.task, title: input.task.title.trim(), description: input.task.description.trim() } : null;
    if (!to.ownerAgentId) return null;
    // The task that sends the work back inside its stage is the sender's own. It is no task of the owner.
    const open = (await repo.openTasksOf(tx, input.companyId, workProduct.id, input.taskId ?? null)).filter((task) => task.workProductStageId === to.id);
    const written = open.find((task) => waitsForStage(task));
    if (written) {
      if (given) throw new ConflictError(`The task of ${to.name} is written: ${written.identifier}. Change it with update_task, and move the work without a task.`, { field: "task", identifier: written.identifier });
      return null;
    }
    if (given && given.title && given.description) return given;
    if (input.by?.kind === "agent") throw new ValidationError(`The server did not move the work. ${to.name} has an owner and no task, and the call gave no title and description of a task.`, { field: "task", stage: to.name });
    if (!backward) return null;
    const note = input.note?.trim() ?? "";
    if (!note) throw new ValidationError("Say what must change.", { field: "note" });
    return changeTask(workProduct, note);
  }

  /**
   * A person asked for a move into a stage that has an owner and no task. The server writes no task. It tells the
   * agent of an open task of the current stage, on that task. Answers what the person reads. A 409 when no agent holds
   * an open task of the current stage. `nextStages` is how many next stages the current stage has.
   */
  async function askForNextTaskWithin(tx: Executor, workProduct: repo.WorkProductRow, from: repo.StageRow, next: repo.StageRow, nextStages: number, by: RequestActor): Promise<string> {
    const open = (await repo.openTasksOf(tx, workProduct.companyId, workProduct.id)).filter((task) => task.workProductStageId === from.id && !waitsForStage(task));
    const rows = open.length > 0 ? await tx.select().from(taskTable).where(and(eq(taskTable.companyId, workProduct.companyId), inArray(taskTable.id, open.map((task) => task.id)))) : [];
    const ofAgents = rows.filter((row) => row.assigneeKind === "agent" && row.assigneeId !== null);
    const target = ofAgents.find((row) => row.assigneeId === from.ownerAgentId) ?? ofAgents[0];
    if (!target) throw new ConflictError(noOpenTask(from, next, open.length), { code: "next_task_not_written", workProductId: workProduct.id, stageKey: next.key, stageName: next.name });
    const [names, agent] = await Promise.all([reads.actorNames(tx, workProduct.companyId, [{ kind: by.kind, id: by.id }]), findAgent(tx, workProduct.companyId, target.assigneeId!)]);
    const asker = names.get(`${by.kind}:${by.id}`) ?? "A person";
    const comment = await deps.tasks.addCommentInTx(tx, workProduct.companyId, target.id, { body: `${asker} asked to move this work to ${next.name}. ${next.name} has no task yet.` }, null, { silent: true });
    await deps.wakes.enqueue(tx, { companyId: workProduct.companyId, agentId: target.assigneeId!, taskId: target.id, reason: "commented", detail: comment.id, requestedBy: by, payload: { commentIds: [comment.id] } });
    const writer = agent?.name ?? "The agent";
    // A done moves the work only along a single next stage. With more, the agent moves it with `move_work_product`.
    const moves = nextStages === 1 ? `The work moves when ${writer} marks that task done.` : `${from.name} has ${nextStages} next stages, so the work moves when ${writer} moves it to ${next.name}.`;
    return `${next.name} has no task yet. ${writer} was asked to write it on ${target.identifier}. ${moves}`;
  }

  /**
   * The move itself, after the checks. Records `moved` or `sent_back`, then enters the stage.
   *
   * Every move goes through here, so every move recounts the count measures of the function. The readings
   * commit with the move. A count that fails does not fail the move.
   */
  async function moveTo(tx: Executor, workProduct: repo.WorkProductRow, type: DeliverableTypeRow, graph: Graph, to: repo.StageRow, backward: boolean, by: RequestActor | null, note: string | null, taskId: string | null, given: WrittenStageTask | null, reviewedRevision?: string): Promise<WorkProductOutcome> {
    if (!backward) await assertOwnerRelease(tx, workProduct);
    const moved = await repo.updateWorkProduct(tx, workProduct.companyId, workProduct.id, { stageId: to.id, enteredStageAt: now(), finalPolicyId: null });
    if (!moved) throw new NotFoundError("Work product not found", { workProductId: workProduct.id });
    await repo.insertWorkProductActivity(tx, { companyId: workProduct.companyId, workProductId: workProduct.id, kind: backward ? "sent_back" : "moved", fromStageId: workProduct.stageId, toStageId: to.id, actor: actorOf(by), taskId, note });
    await refreshWorkMemoryWithin(tx, moved.id);
    const outcome = await enter(tx, moved, type, graph, to, by, taskId, given, true, reviewedRevision);
    await cancelWrittenOutOfReach(tx, outcome.workProduct, graph, to, by);
    await recountFunctionWithin(tx, log, workProduct.companyId, workProduct.businessFunctionId);
    return outcome;
  }

  /**
   * After a move, a written task can start only when its stage is the one next stage of the new stage. Each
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
   * The work product closes before its last stage, and the reason stays on it. Its open tasks are cancelled, so no
   * agent works on it and no person is asked about it. It does not go out, so it reaches no milestone and gets no
   * result check. Answers the tasks that it closed, for `afterStop`.
   *
   * On 2026-11-20 the Editor decided at Outline to write no page for "graphiti vs mem0", because a page of ours
   * already ranked 1. A done would have moved it to Draft. The person cancelled the Outline task, and the work
   * product stayed open at Outline with no task, shown as in progress.
   */
  async function stopWithin(tx: Executor, input: { companyId: string; workProductId: string; reason: string; by: RequestActor | null; taskId: string | null }): Promise<WorkProductOutcome & { closedTaskIds: string[] }> {
    const workProduct = await repo.findWorkProduct(tx, input.companyId, input.workProductId, { lock: true });
    if (!workProduct) throw new NotFoundError("Work product not found", { workProductId: input.workProductId });
    if (isOut(workProduct)) throw new ConflictError("That work product is finished. It does not stop.", { workProductId: workProduct.id });
    const reason = input.reason.trim();
    if (reason === "") throw new ValidationError("Say why the work stops", { field: "reason" });
    const by = actorOf(input.by) ?? SYSTEM_ACTOR;
    const closedTaskIds = (await repo.openTasksOf(tx, input.companyId, workProduct.id)).map((task) => task.id);
    for (const taskId of closedTaskIds) await deps.tasks.cancelWithin(tx, input.companyId, taskId, by);
    const updated = (await repo.updateWorkProduct(tx, input.companyId, workProduct.id, { closedAt: now(), stopReason: reason })) ?? workProduct;
    await withdrawReviewsForWorkProduct(tx, input.companyId, workProduct.id);
    // Part 3: a stopped pilot frees the pilot step, so the team makes a new one.
    await pilotStoppedWithin(tx, input.companyId, workProduct.id);
    await repo.insertWorkProductActivity(tx, { companyId: input.companyId, workProductId: workProduct.id, kind: "closed", fromStageId: workProduct.stageId, actor: actorOf(input.by), taskId: input.taskId, note: reason });
    await recountFunctionWithin(tx, log, input.companyId, workProduct.businessFunctionId);
    await applyOutcomeWithin(tx, updated, { kind: "stop" });
    log.info("a work product stopped", { companyId: input.companyId, workProductId: workProduct.id });
    return { workProduct: updated, openedTask: null, closedTaskIds };
  }

  /**
   * After the commit of a stop, each live run of a task that the stop closed is asked to end. The run that made the
   * stop ends by itself. On 2026-11-27 a person stopped an article, and the run of its task wrote a new version of
   * it 4 minutes later.
   */
  async function afterStop(companyId: string, closedTaskIds: readonly string[], by: RequestActor | null): Promise<void> {
    const own = by?.kind === "agent" ? (by.runId ?? null) : null;
    for (const taskId of closedTaskIds) await deps.runs.cancelActiveForTask(companyId, taskId, "The work product of this task was stopped", own);
  }

  /**
   * A move. A move to a later stage needs a transition. A move to an earlier stage needs none, and is a
   * send-back: an agent gives the task of that stage, and the note stays in the history. A person's note is the task.
   */
  async function moveWithin(tx: Executor, input: WorkProductMoveInput): Promise<WorkProductOutcome> {
    const workProduct = await repo.findWorkProduct(tx, input.companyId, input.workProductId, { lock: true });
    if (!workProduct) throw new NotFoundError("Work product not found", { workProductId: input.workProductId });
    if((await producerOf(tx, input.companyId, workProduct.id))?.mode === "assignment") throw new ConflictError("Finish the assignment to deliver this result.");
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
    const given = await writtenTaskOfMove(tx, workProduct, to, input, backward);
    // A person gives no task with a move forward. When the stage has an owner and no task, the server asks an agent of the current stage for it.
    if (!backward && from && !given && input.by && input.by.kind !== "agent" && to.ownerAgentId) {
      const written = (await repo.openTasksOf(tx, input.companyId, workProduct.id)).some((task) => task.workProductStageId === to.id && waitsForStage(task));
      if (!written) {
        return { workProduct, openedTask: null, asked: await askForNextTaskWithin(tx, workProduct, from, to, forwardOf(graph, from.id).length, input.by) };
      }
    }
    /*
     * A send-back cancels the open tasks of the stage it leaves, and marks done the task that sends it back. Their
     * pending requests are withdrawn with them, so a person is never asked to approve a version that went back.
     */
    if (backward && from) {
      for (const task of await repo.openTasksOf(tx, input.companyId, workProduct.id)) {
        if (task.workProductStageId !== from.id) continue;
        if (task.id === input.taskId) continue;
        await deps.tasks.cancelWithin(tx, input.companyId, task.id, input.by ? { kind: input.by.kind, id: input.by.id } : SYSTEM_ACTOR);
      }
    }
    const note = input.note?.trim() ? input.note.trim() : null;
    if (!backward && from && type.isDeliverable && isTerminal(graph, to) && deps.holds && !(await closesInternally(tx, workProduct, type, to))) {
      const candidates = await repo.openTasksOf(tx, input.companyId, workProduct.id);
      const source = candidates.find(task => task.id === input.taskId && task.workProductStageId === from.id)
        ?? candidates.find(task => task.workProductStageId === from.id && !task.waitsForStage);
      const [task] = source ? await tx.select().from(taskTable).where(eq(taskTable.id, source.id)) : [];
      if (task) {
        const held = await deps.holds.guardTaskWithin(tx, input.companyId, task, input.by, undefined,
          { workProductId: workProduct.id, fromStageId: from.id, toStageId: to.id, note, task: given });
        if (held) return { workProduct, openedTask: null, held };
      } else await deliveryAuthorization(tx, workProduct);
    }
    const outcome = await moveTo(tx, workProduct, type, graph, to, backward, input.by, note, input.taskId ?? null, given);
    if (backward && from && input.taskId) await finishSender(tx, input, input.taskId, to, note);
    return backward ? { ...outcome, sentBack: true } : outcome;
  }

  /** A prerequisite may outlive its stage. Resume only a prepared handoff from this visit to the current stage. */
  async function resumePreparedHandoff(tx: Executor, companyId: string, workProductId: string): Promise<WorkProductOutcome | null> {
    const work = await repo.findWorkProduct(tx, companyId, workProductId, { lock: true });
    if (!work || isOut(work) || !work.stageId || !work.enteredStageAt) return null;
    const open = await repo.openTasksOf(tx, companyId, workProductId);
    if (!open.length || open.some(task => !waitsForStage(task))) return null;
    const [completed] = await tx.select({ id: taskTable.id }).from(taskTable).where(and(
      eq(taskTable.companyId, companyId), eq(taskTable.workProductId, workProductId),
      eq(taskTable.workProductStageId, work.stageId), eq(taskTable.status, "done"),
      gte(taskTable.completedAt, work.enteredStageAt),
    )).orderBy(desc(taskTable.completedAt), desc(taskTable.id)).limit(1);
    if (!completed) return null;
    const type = await typeOf(tx, companyId, work.typeId);
    const graph = await graphOf(tx, type);
    if (!graph) return null;
    const forward = forwardOf(graph, work.stageId);
    const next = forward[0];
    // A deferred handoff cannot choose a branch or authorize sign-off on behalf of a reviewer.
    if (forward.length !== 1 || !next || isTerminal(graph, next) || !open.some(task => task.workProductStageId === next.id)) return null;
    return moveTo(tx, work, type, graph, next, false, null, "Resumed the queued stage task after the remaining work closed.", completed.id, null);
  }

  // Corrections keep the original closure, activity and lookback generation.
  async function pinCorrection(tx: Executor, work: repo.WorkProductRow, type: DeliverableTypeRow,
    revisionId: string, hasFile: boolean) {
    if (type.completedBy !== "internal_assignment" || !work.approvedRevisionId)
      throw new ConflictError("Cannot revise this closed result.");
    if (work.approvedRevisionId === revisionId) return;
    if (hasFile || type.deliverableMedia) throw new ConflictError("Use the file delivery workflow.");
    await tx.update(workProductsTable).set({ approvedRevisionId: revisionId, updatedAt: now() })
      .where(and(eq(workProductsTable.companyId, work.companyId), eq(workProductsTable.id, work.id)));
    await refreshWorkMemoryWithin(tx, work.id);
  }

  async function releaseAssignmentItem(tx: Executor, task: TaskRow, by: RequestActor | null,
    result: Awaited<ReturnType<typeof deliveryInventory>>["items"][number], reviewed: boolean) {
    const work = await repo.findWorkProduct(tx, task.companyId, result.workProductId, { lock: true });
    if (!result.revisionId || !work || work.createdByTaskId !== task.id || result.reference ||
        work.sentOutAt || work.deliveryAuthorization || work.stopReason || work.finalPolicyId ||
        work.businessFunctionId !== task.businessFunctionId)
      throw new ConflictError("Delivery state changed for " + result.key);
    const type = await typeOf(tx, task.companyId, work.typeId);
    if (work.closedAt) return pinCorrection(tx, work, type, result.revisionId, !!result.file);
    const graph = await graphOf(tx, type);
    const first = graph?.stages[0];
    if (type.completedBy !== "internal_assignment" || !graph || !first || first.id !== work.stageId ||
        (reviewed && first.ownerAgentId !== task.assigneeId))
      throw new ConflictError("Workflow changed for " + result.key);
    const next = forwardOf(graph, first.id);
    const end = next[0];
    if (next.length !== 1 || !end || end.ownerAgentId || !isTerminal(graph, end))
      throw new ConflictError("This result needs a stage task: " + result.key);
    const { workProduct } = await moveTo(tx, work, type, graph, end, false, by, null, task.id, null, result.revisionId);
    if (!workProduct.closedAt || workProduct.sentOutAt || workProduct.approvedRevisionId !== result.revisionId)
      throw new ConflictError("Could not close the saved revision of " + result.key);
  }

  /**
   * A task of the work product is done. With no other open task, and one forward transition from the
   * stage, the work product moves on. Answers null when it does not move.
   */
  async function afterTaskDoneWithin(tx: Executor, task: TaskRow, by: RequestActor | null,
    delivery?: { results: Awaited<ReturnType<typeof deliveryInventory>>["items"]; reviewed: boolean },
  ): Promise<WorkProductOutcome | null> {
    if (!task.workProductId) {
      if (!delivery || task.status !== "done") return null;
      for (const result of delivery.results) await releaseAssignmentItem(tx, task, by, result, delivery.reviewed);
      return null;
    }
    const last = await afterDone(tx, task);
    if (!last) {
      if (!task.workProductId || !task.workProductStageId) return null;
      return resumePreparedHandoff(tx, task.companyId, task.workProductId);
    }
    // The last task of a last stage with an owner is done: the work product goes out.
    if (last.forward.length === 0 && last.stage.ownerAgentId && isTerminal(last.graph, last.stage)) {
      const outcome = await goOut(tx, last.workProduct, last.type, last.stage, by, task.id);
      await retireStageReminders(tx, task.companyId, task.id, now());
      await recountFunctionWithin(tx, log, task.companyId, last.workProduct.businessFunctionId);
      return outcome;
    }
    const next = last.forward[0];
    if (last.forward.length !== 1 || !next) return null;
    if (last.type.completedBy === "internal_assignment" && isTerminal(last.graph, next) && !next.ownerAgentId) {
      // A single production task may own several independently versioned results. Close them atomically.
      const siblings = await tx.select({ sibling: workProductsTable }).from(taskResults)
        .innerJoin(workProductsTable, and(eq(workProductsTable.id, taskResults.workProductId),
          eq(workProductsTable.companyId, task.companyId)))
        .where(and(eq(taskResults.companyId, task.companyId), eq(taskResults.taskId, task.id),
          eq(taskResults.bindingKind, "producer"))).for("update");
      for (const { sibling } of siblings) {
        if (isOut(sibling) || sibling.stopReason) continue;
        if (sibling.createdByTaskId !== task.id || sibling.typeId !== last.type.id)
          throw new ConflictError("Invalid companion result.");
        if (sibling.stageId !== last.stage.id || sibling.finalPolicyId) throw new ConflictError("An additional result has a different delivery process.");
        await moveTo(tx, sibling, last.type, last.graph, next, false, by, null, task.id, null);
      }
    }
    return moveTo(tx, last.workProduct, last.type, last.graph, next, false, by, null, task.id, null);
  }

  /**
   * A person's change request: the work product goes back to the latest earlier stage the reworker
   * owns, else to the stage just before. The stages after it run again, review among them. The person's note is
   * the task of that stage. Null when the work product is out, has no stage, or is in its first stage: then
   * nothing moves.
   */
  async function sendBackWithin(tx: Executor, input: { companyId: string; workProductId: string; reworkerAgentId: string | null; by: RequestActor | null; note: string; taskId: string | null }): Promise<WorkProductOutcome | null> {
    const workProduct = await repo.findWorkProduct(tx, input.companyId, input.workProductId, { lock: true });
    if (!workProduct || isOut(workProduct) || !workProduct.stageId) return null;
    const type = await typeOf(tx, input.companyId, workProduct.typeId);
    const graph = await graphOf(tx, type);
    if (!graph) return null;
    const to = changeGoesBackTo(graph, workProduct.stageId, input.reworkerAgentId);
    if (!to) return null;
    const note = input.note.trim();
    return moveTo(tx, workProduct, type, graph, to, true, input.by, note, input.taskId, to.ownerAgentId ? changeTask(workProduct, note) : null);
  }

  /**
   * A person marked this task done, and the next stage has an owner and no task. The server asks an agent of the
   * current stage for that task. Answers what the person reads.
   */
  async function askForNextTaskOfTaskWithin(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId"> & Partial<Pick<TaskRow, "workProductStageId">>, by: RequestActor): Promise<string> {
    const step = await afterDone(tx, task);
    const next = step?.forward[0];
    if (!step || !next) throw new NotFoundError("Work product not found", { taskId: task.id });
    return askForNextTaskWithin(tx, step.workProduct, step.stage, next, step.forward.length, by);
  }

  async function finishOwnerlessWithin(tx: Executor, companyId: string, id: string, actor: RequestActor) {
    const work = await repo.findWorkProduct(tx, companyId, id, { lock: true });
    if (!work || isOut(work)) return;
    const type = await typeOf(tx, companyId, work.typeId);
    const graph = await graphOf(tx, type);
    const stage = graph?.stages.find(s => s.id === work.stageId);
    if (graph && stage && !stage.ownerAgentId && isTerminal(graph, stage)) await goOut(tx, work, type, stage, actor, null);
  }

  return { applyOutcomeWithin, resumePreparedHandoff, finishOwnerlessWithin, openGivenTask, enter, moveWithin, sendBackWithin, afterTaskDoneWithin, stopWithin, afterStop, askForNextTaskOfTaskWithin };
}

export type StageMoves = ReturnType<typeof createStageMoves>;
