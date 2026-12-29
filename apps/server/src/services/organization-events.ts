import { EventEmitter } from "node:events";
import { and, eq, gte, or, sql as dsql } from "drizzle-orm";
import type postgres from "postgres";
import { taskRelations, inboxSubjects, agents, agentWakeupRequests, documents, documentRevisions, pipelineStages, runs, taskActivity, taskComments, taskInteractions, tasks, users, workProductActivity, workProducts, type Executor } from "@hindsightai/db";
import {
  heldRequestFacts,
  OrganizationEvent,
  ORGANIZATION_EVENT_VERSION,
  plainSummary,
  TERMINAL_RUN_STATUSES,
  type ActorKind,
  type EventActor,
  type EventRequestCategory,
  type EventTask,
  type InteractionKind,
  type RunStatus,
  type TaskStatus,
  type WakeReason,
  type WorkProductActivityKind,
} from "@hindsightai/shared";
import type { Logger } from "../log";
import { ORGANIZATION_EVENTS_CHANNEL, parseNotice, type OrganizationNotice } from "../repos/organization-notify";
import { readingOfRequest } from "./waiting";

/**
 * Who an event is for, beside the event itself. The stream reads it to set `forYou` for each reader.
 *
 * `answeredBy` is the person whose answer or approval started the run, directly or through the task that run made.
 */
export interface EventAudience {
  silent?: boolean;
  taskId: string | null;
  answeredBy: string | null;
}

export interface PublishedEvent {
  event: OrganizationEvent;
  audience: EventAudience;
}

/** In-process fan-out of the organization's events, one channel per organization. */
export class OrganizationEventBus {
  private readonly emitter = new EventEmitter({ captureRejections: false });
  constructor() {
    this.emitter.setMaxListeners(10_000);
  }
  publish(item: PublishedEvent): void {
    this.emitter.emit(item.event.companyId, item);
  }
  subscribe(companyId: string, listener: (item: PublishedEvent) => void): () => void {
    this.emitter.on(companyId, listener);
    return () => this.emitter.off(companyId, listener);
  }
  listenerCount(companyId: string): number {
    return this.emitter.listenerCount(companyId);
  }
}

/** The wake reasons a person's answer or approval writes. */
const ANSWER_REASONS: ReadonlySet<WakeReason> = new Set<WakeReason>(["question_answered", "approval_approved"]);
/** A routine's run: the clock started it, or a routine made its task. Neither toasts on start or success. */
const CLOCK_REASONS: ReadonlySet<WakeReason> = new Set<WakeReason>(["timer", "scheduled"]);

const iso = (date: Date): string => date.toISOString();

async function actorOf(db: Executor, kind: ActorKind | null, id: string | null): Promise<EventActor> {
  if (kind === null || id === null) return { kind, id, name: null };
  if (kind === "agent") {
    const [row] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, id)).limit(1);
    return { kind, id, name: row?.name ?? null };
  }
  if (kind === "user") {
    const [row] = await db.select({ name: users.displayName }).from(users).where(eq(users.id, id)).limit(1);
    return { kind, id, name: row?.name ?? null };
  }
  return { kind, id, name: null };
}

async function agentOf(db: Executor, id: string | null): Promise<{ id: string; name: string } | null> {
  if (!id) return null;
  const [row] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, id)).limit(1);
  return row ? { id, name: row.name } : null;
}

type TaskFacts = EventTask & { createdByRunId: string | null };

async function taskOf(db: Executor, companyId: string, taskId: string | null): Promise<TaskFacts | null> {
  if (!taskId) return null;
  const [row] = await db
    .select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title, status: tasks.status, businessFunctionId: tasks.businessFunctionId, routineRunId: tasks.routineRunId, createdByRunId: tasks.createdByRunId })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)))
    .limit(1);
  if (!row) return null;
  return { id: row.id, identifier: row.identifier, title: row.title, status: row.status as TaskStatus, businessFunctionId: row.businessFunctionId, fromRoutine: row.routineRunId !== null, createdByRunId: row.createdByRunId };
}

const publicTask = ({ createdByRunId: _drop, ...task }: TaskFacts): EventTask => task;

/** The person whose answer woke this run, or null. */
async function answerOfRun(db: Executor, runId: string | null): Promise<string | null> {
  if (!runId) return null;
  const [row] = await db
    .select({ reason: agentWakeupRequests.reason, kind: agentWakeupRequests.requestedByKind, id: agentWakeupRequests.requestedById })
    .from(runs)
    .innerJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId))
    .where(eq(runs.id, runId))
    .limit(1);
  return row && ANSWER_REASONS.has(row.reason) && row.kind === "user" ? row.id : null;
}

/** The answer behind a run: its own wake, or the wake of the run that made its task. */
async function answerBehind(db: Executor, runId: string, task: TaskFacts | null): Promise<{ direct: string | null; any: string | null }> {
  const direct = await answerOfRun(db, runId);
  if (direct) return { direct, any: direct };
  return { direct: null, any: await answerOfRun(db, task?.createdByRunId ?? null) };
}

function requestCategory(kind: InteractionKind, payload: unknown): EventRequestCategory {
  const held = heldRequestFacts(payload);
  if (held?.kind === "tool_call") return "held_tool";
  if (held?.kind === "hire") return "held_hire";
  return kind === "approve" ? "approval" : "question";
}

const base = (id: string, companyId: string, at: Date) => ({ v: ORGANIZATION_EVENT_VERSION, id, companyId, at: iso(at), forYou: false });

async function describeRun(db: Executor, notice: Extract<OrganizationNotice, { source: "run" }>): Promise<PublishedEvent | null> {
  const [run] = await db.select().from(runs).where(and(eq(runs.companyId, notice.companyId), eq(runs.id, notice.id))).limit(1);
  if (!run) return null;
  const agent = (await agentOf(db, run.agentId)) ?? { id: run.agentId, name: "" };
  const task = await taskOf(db, run.companyId, run.taskId);
  const answer = await answerBehind(db, run.id, task);
  const routine = (task?.fromRoutine ?? false) || CLOCK_REASONS.has(run.invocationSource);
  const eventRun = { id: run.id, invocationSource: run.invocationSource, routine };
  const audience: EventAudience = { taskId: run.taskId, answeredBy: answer.any };
  if (notice.status === "running") {
    const event = { ...base(`${run.id}:started`, run.companyId, run.startedAt ?? run.createdAt), type: "run.started" as const, run: { ...eventRun, startedByAnswer: answer.direct !== null }, agent, task: task ? publicTask(task) : null };
    return { event: OrganizationEvent.parse(event), audience };
  }
  if (!TERMINAL_RUN_STATUSES.includes(notice.status) && notice.status !== "scheduled_retry") return null;
  // A requested pause ends a run, but the assignment remains open. Still refresh live views.
  if (notice.status === "cancelled" && run.taskId) {
    const [hold] = await db.select({ id: inboxSubjects.taskId }).from(inboxSubjects)
      .innerJoin(taskRelations, and(eq(taskRelations.taskId, inboxSubjects.taskId),
        eq(taskRelations.relatedTaskId, inboxSubjects.assignmentId), eq(taskRelations.kind, "blocks")))
      .where(and(eq(inboxSubjects.companyId, run.companyId), eq(inboxSubjects.assignmentId, run.taskId)));
    if (hold) audience.silent = true;
  }
  const since = run.startedAt ?? run.createdAt;
  const [waiting] = await db
    .select({ n: dsql<number>`count(*)::int` })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, run.companyId), eq(taskInteractions.status, "pending"), or(eq(taskInteractions.sourceRunId, run.id), run.taskId ? and(eq(taskInteractions.taskId, run.taskId), gte(taskInteractions.createdAt, since)) : undefined)));
  const [documents] = await db.select({ n: dsql<number>`count(distinct ${documentRevisions.documentId})::int` }).from(documentRevisions).where(and(eq(documentRevisions.companyId, run.companyId), eq(documentRevisions.runId, run.id)));
  const [made] = run.taskId
    ? await db.select({ n: dsql<number>`count(*)::int` }).from(workProducts).where(and(eq(workProducts.companyId, run.companyId), eq(workProducts.createdByTaskId, run.taskId), gte(workProducts.createdAt, since)))
    : [{ n: 0 }];
  const event = {
    ...base(`${run.id}:ended`, run.companyId, run.finishedAt ?? new Date()),
    type: "run.ended" as const,
    run: { ...eventRun, status: notice.status as RunStatus, outcome: run.outcome, failureCode: run.failureCode },
    agent,
    task: task ? publicTask(task) : null,
    produced: { waiting: waiting?.n ?? 0, documents: documents?.n ?? 0, workProducts: made?.n ?? 0 },
  };
  return { event: OrganizationEvent.parse(event), audience };
}

async function describeActivity(db: Executor, notice: Extract<OrganizationNotice, { source: "activity" }>): Promise<PublishedEvent | null> {
  const [row] = await db.select().from(taskActivity).where(and(eq(taskActivity.companyId, notice.companyId), eq(taskActivity.id, notice.id))).limit(1);
  if (!row) return null;
  const facts = await taskOf(db, row.companyId, row.taskId);
  if (!facts) return null;
  const task = publicTask(facts);
  const by = await actorOf(db, row.actorKind, row.actorId);
  const head = base(row.id, row.companyId, row.createdAt);
  const audience = { taskId: row.taskId, answeredBy: null };
  const data = row.data;
  const publish = (event: unknown): PublishedEvent => ({ event: OrganizationEvent.parse(event), audience });

  if (row.kind === "created") return publish({ ...head, type: "task.created", task, by });
  if (row.kind === "status_changed" && typeof data.before === "string" && typeof data.after === "string") return publish({ ...head, type: "task.status_changed", task, before: data.before, after: data.after, by });
  if (row.kind === "commented" && typeof data.commentId === "string") {
    const [comment] = await db.select({ body: taskComments.body, sourceTrust: taskComments.sourceTrust }).from(taskComments).where(eq(taskComments.id, data.commentId)).limit(1);
    // A quarantined comment has no summary: nobody may read it until a person publishes it.
    const summary = comment && !comment.sourceTrust ? plainSummary(comment.body) : "";
    return publish({ ...head, type: "task.comment_posted", task, commentId: data.commentId, author: by, summary });
  }
  if ((row.kind === "approval_requested" || row.kind === "question_asked") && typeof data.interactionId === "string") {
    const [request] = await db.select().from(taskInteractions).where(eq(taskInteractions.id, data.interactionId)).limit(1);
    // A request answered before the stream read it waits on nobody. The page still refreshes.
    if (request && request.status === "pending") {
      const reading = readingOfRequest(request.kind, request.payload);
      return publish({
        ...head,
        type: "request.waiting",
        task,
        request: { id: request.id, kind: request.kind, category: requestCategory(request.kind, request.payload), title: request.title, reads: reading.reads, documentId: reading.documentId, held: heldRequestFacts(request.payload) },
        agent: await agentOf(db, request.requestedByAgentId),
      });
    }
  }
  if (row.kind === "approval_decided" || row.kind === "question_answered") return publish({ ...head, type: "request.settled", task, requestId: typeof data.interactionId === "string" ? data.interactionId : null, by });
  return publish({ ...head, type: "task.updated", task, change: row.kind, by });
}

async function describeWorkProduct(db: Executor, notice: Extract<OrganizationNotice, { source: "work_product" }>): Promise<PublishedEvent | null> {
  const [row] = await db
    .select({ activity: workProductActivity, title: workProducts.title, businessFunctionId: workProducts.businessFunctionId })
    .from(workProductActivity)
    .innerJoin(workProducts, eq(workProducts.id, workProductActivity.workProductId))
    .where(and(eq(workProductActivity.companyId, notice.companyId), eq(workProductActivity.id, notice.id)))
    .limit(1);
  if (!row) return null;
  const { activity } = row;
  const [stage] = activity.toStageId ? await db.select({ id: pipelineStages.id, name: pipelineStages.name }).from(pipelineStages).where(eq(pipelineStages.id, activity.toStageId)).limit(1) : [];
  const event = {
    ...base(activity.id, activity.companyId, activity.createdAt),
    type: "work_product.stage_changed" as const,
    workProduct: { id: activity.workProductId, title: row.title, businessFunctionId: row.businessFunctionId },
    stage: stage ?? null,
    change: activity.kind as WorkProductActivityKind,
    taskId: activity.taskId,
    by: await actorOf(db, activity.actorKind, activity.actorId),
  };
  return { event: OrganizationEvent.parse(event), audience: { taskId: activity.taskId, answeredBy: null } };
}

/** Reads the row a notice names and writes the event a page reads. Null when there is nothing to say. */
export async function describeNotice(db: Executor, notice: OrganizationNotice): Promise<PublishedEvent | null> {
  if (notice.source === "revision") {
    const [row] = await db.select({ workProductId: documents.ownerId, at: documentRevisions.createdAt })
      .from(documentRevisions).innerJoin(documents, eq(documentRevisions.documentId, documents.id))
      .where(and(eq(documentRevisions.id, notice.id), eq(documentRevisions.companyId, notice.companyId),
        eq(documents.companyId, notice.companyId), eq(documents.ownerKind, "work_product"))).limit(1);
    if (!row) return null;
    return {
      event: OrganizationEvent.parse({ ...base(notice.id, notice.companyId, row.at),
        type: "work_product.revised", workProductId: row.workProductId }),
      audience: { taskId: null, answeredBy: null },
    };
  }
  if (notice.source === "hire") {
    const [agent] = await db.select({ id: agents.id }).from(agents)
      .where(and(eq(agents.companyId, notice.companyId), eq(agents.id, notice.id))).limit(1);
    if (!agent) return null;
    return { event: OrganizationEvent.parse({ ...base(agent.id, notice.companyId, new Date()), type: "agent.hired" }), audience: { taskId: null, answeredBy: null } };
  }
  if (notice.source === "run") return describeRun(db, notice);
  if (notice.source === "activity") return describeActivity(db, notice);
  return describeWorkProduct(db, notice);
}

export interface OrganizationEventServiceDeps {
  db: Executor;
  /** The raw client. LISTEN needs a connection of its own, and postgres.js keeps one for it. */
  sql: postgres.Sql;
  log: Logger;
}

/**
 * The organization's live events: the LISTEN side of `notifyOrganization`.
 *
 * Each notice arrives after its transaction committed. The service reads the row, writes one event and puts it on
 * the bus. Notices are handled one at a time, in the order Postgres sent them. A notice for an organization
 * nobody watches costs no read.
 */
export function createOrganizationEventService(deps: OrganizationEventServiceDeps) {
  const bus = new OrganizationEventBus();
  let chain: Promise<void> = Promise.resolve();
  let listening: Promise<{ unlisten: () => Promise<void> }> | null = null;

  async function handle(payload: string): Promise<void> {
    const notice = parseNotice(payload);
    if (!notice || bus.listenerCount(notice.companyId) === 0) return;
    try {
      const item = await describeNotice(deps.db, notice);
      if (item) bus.publish(item);
    } catch (err) {
      deps.log.warn("could not describe a live event", { source: notice.source, id: notice.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return {
    bus,
    /** Starts the LISTEN once. A failure is logged: the pages fall back to their polling. */
    start(): Promise<void> {
      // A client that cannot listen, such as the stand-in of a test with no database, gets no live events.
      if (typeof deps.sql.listen !== "function") return Promise.resolve();
      listening ??= Promise.resolve().then(() =>
        deps.sql.listen(ORGANIZATION_EVENTS_CHANNEL, (payload) => {
          chain = chain.then(() => handle(payload));
        }),
      );
      return listening.then(
        () => undefined,
        (err: unknown) => {
          deps.log.warn("could not listen for live events", { error: err instanceof Error ? err.message : String(err) });
          listening = null;
        },
      );
    },
    async stop(): Promise<void> {
      const current = listening;
      listening = null;
      if (current) await (await current.catch(() => null))?.unlisten();
      await chain;
    },
    /** Resolves when every notice received so far is handled. A test waits on it. */
    settled: (): Promise<void> => chain,
  };
}
