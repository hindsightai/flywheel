import { newId, type Database, type Executor } from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY, type Actor, type DeliverableField, type Task, type WorkProductCreate, type WorkProductDetail, type WorkProductFact, type WorkProductListItem, type WorkProductListQuery, type WorkProductMove, type WorkProductPatch } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { toBlockedReason } from "../db/blocked";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findDeliverableType, type DeliverableTypeRow } from "../repos/business-functions";
import { findDocumentByOwnerKey, findRevisionById, listRevisions } from "../repos/documents";
import type { TaskRow } from "../repos/tasks";
import * as reads from "../repos/work-product-reads";
import * as repo from "../repos/work-products";
import { validateTaskFields } from "./deliverable-fields";
import type { MemoryService } from "./memory";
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
  /** Part 5: the model of an identity value, and the send-out. Neither can fail the write. */
  memory?: Pick<MemoryService, "createEntityModel" | "retainPublished"> | undefined;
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

function stageTaskDescription(stage: repo.StageRow, note: string | null): string {
  const done = stage.description.trim() === "" ? "" : `Done when the work product meets this stage: ${stage.description.trim()}`;
  return [note?.trim() ?? "", done].filter((part) => part !== "").join("\n\n");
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
   *
   * The server moves a work product out of a stage with `advancedByServer`, so nothing is for the owner to do on entry.
   * That task opens as waiting, with no wake. A later event on GitHub wakes the owner.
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
        description: stageTaskDescription(stage, note),
        status: "todo",
        priority: 0,
        assignee: { kind: "agent", id: stage.ownerAgentId },
        projectId: null,
        parentTaskId: null,
        dueDate: null,
        businessFunctionId: workProduct.businessFunctionId,
      },
      by,
      { workProduct: { id: workProduct.id, stageId: stage.id }, ...(stage.advancedByServer ? { silentAssign: true, waitingOn: "The pull request on GitHub" } : {}) },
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
        type: { id: row.type.id, key: row.type.key, label: row.type.label, isDeliverable: row.type.isDeliverable },
        stage: row.stage,
        enteredStageAt: iso(wp.enteredStageAt),
        sentOutAt: iso(wp.sentOutAt),
        closedAt: iso(wp.closedAt),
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
    const stageIds = [...new Set(activityRows.flatMap((entry) => [entry.fromStageId, entry.toStageId]).filter((stageId): stageId is string => stageId !== null))];
    const actors = [
      ...taskRows.flatMap((task) => (task.assigneeKind && task.assigneeId ? [{ kind: task.assigneeKind, id: task.assigneeId }] : [])),
      ...activityRows.flatMap((entry) => (entry.actorKind && entry.actorId ? [{ kind: entry.actorKind, id: entry.actorId }] : [])),
      ...deliverableRevisions.flatMap((revision) => (revision.authorKind && revision.authorId ? [{ kind: revision.authorKind, id: revision.authorId }] : [])),
    ];
    const [stages, transitions, names, people, artifactRows] = await Promise.all([
      row.type.pipelineId ? reads.stagesWithOwners(tx, row.type.pipelineId) : Promise.resolve([]),
      row.type.pipelineId ? repo.transitionsOfPipeline(tx, row.type.pipelineId) : Promise.resolve([]),
      reads.stageNames(tx, stageIds),
      reads.actorNames(tx, companyId, actors),
      reads.artifactsOfWorkProduct(tx, companyId, id, taskRows.map((task) => task.id)),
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
      artifacts: artifactRows.map((artifact) => ({ id: artifact.id, kind: artifact.kind, title: artifact.title, createdAt: artifact.createdAt.toISOString(), taskId: artifact.taskId })),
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
              })),
            }
          : null,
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
  return service;
}

export type WorkProductService = ReturnType<typeof createWorkProductService>;
