import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Actor, DeliverableField, Task } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findDeliverableType, type DeliverableTypeRow } from "../repos/business-functions";
import type { TaskRow } from "../repos/tasks";
import * as repo from "../repos/work-products";
import { validateTaskFields } from "./deliverable-fields";
import { reach } from "./milestones";
import type { TaskService } from "./tasks";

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
  tasks: Pick<TaskService, "createWithin">;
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
}

/** What a create or a move answers: the work product as it is now, and the task it opened, if one. */
export interface WorkProductOutcome {
  workProduct: repo.WorkProductRow;
  openedTask: Task | null;
}

/** The stages of one type, first stage first, and the transitions between them. */
interface Graph {
  stages: repo.StageRow[];
  edges: Array<{ fromStageId: string; toStageId: string }>;
}

const TITLE_MAX = 200;

const actorOf = (by: RequestActor | null): Actor | null => (by ? { kind: by.kind, id: by.id } : null);

const isOut = (row: repo.WorkProductRow) => row.sentOutAt !== null || row.closedAt !== null;

/** The stages that follow `stageId` along a transition, later in the order. An edge to an earlier stage is a send-back. */
function forwardOf(graph: Graph, stageId: string): repo.StageRow[] {
  const at = graph.stages.findIndex((stage) => stage.id === stageId);
  const targets = new Set(graph.edges.filter((edge) => edge.fromStageId === stageId).map((edge) => edge.toStageId));
  return graph.stages.filter((stage, index) => index > at && targets.has(stage.id));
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

function stageTaskTitle(stage: repo.StageRow, workProduct: repo.WorkProductRow): string {
  const title = `${stage.name}: ${workProduct.title}`;
  return title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title;
}

export function createWorkProductService(deps: WorkProductServiceDeps) {
  const { log } = deps;
  const now = deps.now ?? (() => new Date());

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
   */
  async function openStageTask(tx: Executor, workProduct: repo.WorkProductRow, stage: repo.StageRow, by: RequestActor | null, note: string | null): Promise<Task | null> {
    if (!stage.ownerAgentId) return null;
    const open = await repo.openTasksOf(tx, workProduct.companyId, workProduct.id);
    if (open.some((task) => task.workProductStageId === stage.id)) return null;
    const task = await deps.tasks.createWithin(
      tx,
      workProduct.companyId,
      {
        title: stageTaskTitle(stage, workProduct),
        description: note ?? "",
        status: "todo",
        priority: 0,
        assignee: { kind: "agent", id: stage.ownerAgentId },
        projectId: null,
        parentTaskId: null,
        dueDate: null,
        businessFunctionId: workProduct.businessFunctionId,
      },
      by,
      { workProduct: { id: workProduct.id, stageId: stage.id } },
    );
    return task;
  }

  /**
   * The work product is now in `stage`. A terminal stage puts it out. Any other stage opens its task.
   *
   * Rule 6: a PRODUCES type is sent out and reaches `first_published`. A TRACKS type is closed. A terminal stage
   * opens no task: the work is finished.
   */
  async function enter(tx: Executor, workProduct: repo.WorkProductRow, type: DeliverableTypeRow, graph: Graph, stage: repo.StageRow, by: RequestActor | null, note: string | null, taskId: string | null): Promise<WorkProductOutcome> {
    if (!isTerminal(graph, stage)) return { workProduct, openedTask: await openStageTask(tx, workProduct, stage, by, note) };
    const at = now();
    const changes: repo.WorkProductChanges = type.isDeliverable ? { sentOutAt: at } : { closedAt: at };
    const updated = (await repo.updateWorkProduct(tx, workProduct.companyId, workProduct.id, changes)) ?? workProduct;
    await repo.insertWorkProductActivity(tx, { companyId: workProduct.companyId, workProductId: workProduct.id, kind: type.isDeliverable ? "sent_out" : "closed", toStageId: stage.id, actor: actorOf(by), taskId });
    if (type.isDeliverable) await reach(tx, log, workProduct.companyId, workProduct.businessFunctionId, "first_published", { workProductId: workProduct.id, ...(taskId ? { taskId } : {}) });
    log.info(type.isDeliverable ? "a work product went out" : "a work product closed", { companyId: workProduct.companyId, workProductId: workProduct.id });
    return { workProduct: updated, openedTask: null };
  }

  /** The move itself, after the checks. Records `moved` or `sent_back`, then enters the stage. */
  async function moveTo(tx: Executor, workProduct: repo.WorkProductRow, type: DeliverableTypeRow, graph: Graph, to: repo.StageRow, backward: boolean, by: RequestActor | null, note: string | null, taskId: string | null): Promise<WorkProductOutcome> {
    const moved = await repo.updateWorkProduct(tx, workProduct.companyId, workProduct.id, { stageId: to.id, enteredStageAt: now() });
    if (!moved) throw new NotFoundError("Work product not found", { workProductId: workProduct.id });
    await repo.insertWorkProductActivity(tx, { companyId: workProduct.companyId, workProductId: workProduct.id, kind: backward ? "sent_back" : "moved", fromStageId: workProduct.stageId, toStageId: to.id, actor: actorOf(by), taskId, note });
    return enter(tx, moved, type, graph, to, by, note, taskId);
  }

  /**
   * Where rule 4 stands after a done task: the work product, its type and graph, and the forward stages of its stage.
   * Null when the task has no work product, the work product is out or has no stage, or another task of it is open.
   */
  async function afterDone(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<{ workProduct: repo.WorkProductRow; type: DeliverableTypeRow; graph: Graph; stage: repo.StageRow; forward: repo.StageRow[] } | null> {
    if (!task.workProductId) return null;
    const workProduct = await repo.findWorkProduct(tx, task.companyId, task.workProductId, { lock: true });
    if (!workProduct || isOut(workProduct) || !workProduct.stageId) return null;
    if ((await repo.openTasksOf(tx, task.companyId, workProduct.id, task.id)).length > 0) return null;
    const type = await typeOf(tx, task.companyId, workProduct.typeId);
    const graph = await graphOf(tx, type);
    const stage = graph?.stages.find((candidate) => candidate.id === workProduct.stageId);
    if (!graph || !stage) return null;
    return { workProduct, type, graph, stage, forward: forwardOf(graph, stage.id) };
  }

  /** The one forward stage a done task moves the work product to, or null when rule 4 does not move it. */
  async function nextAfterDone(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<{ workProduct: repo.WorkProductRow; type: DeliverableTypeRow; graph: Graph; next: repo.StageRow } | null> {
    const step = await afterDone(tx, task);
    // Rule 4: two or more forward transitions are a choice, and the stage owner makes it.
    if (!step || step.forward.length !== 1) return null;
    return { workProduct: step.workProduct, type: step.type, graph: step.graph, next: step.forward[0]! };
  }

  return {
    /**
     * Rule 8: a new work product. Its fields are checked against its type. It starts in the first stage of the
     * type, and that stage opens its task.
     */
    async createWithin(tx: Executor, input: WorkProductCreateInput): Promise<WorkProductOutcome> {
      const type = await typeOf(tx, input.companyId, input.typeId);
      if (type.businessFunctionId !== input.functionId) throw new ValidationError("That work product type belongs to another business function", { field: "typeId" });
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
      if (from && from.id === to.id) throw new ConflictError(`That work product is already in ${to.name}`, { workProductId: workProduct.id, stage: to.name });
      const backward = from !== undefined && graph.stages.indexOf(to) < fromIndex;
      if (from && !backward && !forwardOf(graph, from.id).some((stage) => stage.id === to.id)) {
        throw new ValidationError(`${from.name} cannot go straight to ${to.name}`, { field: "toStageId", from: from.name, to: to.name });
      }
      const note = input.note?.trim() ? input.note.trim() : null;
      return moveTo(tx, workProduct, type, graph, to, backward, input.by, note, input.taskId ?? null);
    },

    /**
     * Rule 4: a task of the work product is done. With no other open task, and one forward transition from the
     * stage, the work product moves on. Answers null when it does not move.
     */
    async afterTaskDoneWithin(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">, by: RequestActor | null): Promise<WorkProductOutcome | null> {
      const step = await nextAfterDone(tx, task);
      if (!step) return null;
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
    async wouldSendOut(tx: Executor, task: Pick<TaskRow, "id" | "companyId" | "workProductId">): Promise<boolean> {
      const step = await nextAfterDone(tx, task);
      return step !== null && step.type.isDeliverable && isTerminal(step.graph, step.next);
    },
  };
}

export type WorkProductService = ReturnType<typeof createWorkProductService>;
