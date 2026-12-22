import { z } from "zod";
import { Id } from "../domain/slug";
import { HeldRequestFacts } from "../held-request";
import { ActorKind } from "./actors";
import { InteractionKind } from "./interactions";
import { FailureCode, RunOutcome, RunStatus, WakeReason } from "./runtime";
import { TaskStatus } from "./tasks";
import { WaitingReads } from "./waiting";
import { WorkProductActivityKind } from "./work-products";

/**
 * The live events of one organization, as the organization stream sends them.
 *
 * One frame per change. The SSE `event` field is the `type`, and the `id` field is the event `id`. The field
 * names are stable. A change that breaks a field adds a new `v`, and a reader drops a `v` it does not know.
 *
 * `forYou` is true when the reader is part of the task, or when the reader's answer started the run. A page
 * refreshes on every event. A toast speaks only when `forYou` is true.
 */
export const ORGANIZATION_EVENT_VERSION = 1 as const;

/** The SSE event names. The web listens to each one. */
export const ORGANIZATION_EVENT_TYPES = [
  "agent.hired",
  "work_product.revised",
  "run.started",
  "run.ended",
  "task.created",
  "task.status_changed",
  "task.comment_posted",
  "task.updated",
  "request.waiting",
  "request.settled",
  "work_product.stage_changed",
] as const;
export const OrganizationEventType = z.enum(ORGANIZATION_EVENT_TYPES);
export type OrganizationEventType = z.infer<typeof OrganizationEventType>;

/** The task an event is about. `fromRoutine` is true when a routine made the task. */
export const EventTask = z.object({ id: Id, identifier: z.string(), title: z.string(), status: TaskStatus, businessFunctionId: Id.nullable(), fromRoutine: z.boolean() }).meta({ id: "EventTask" });
export type EventTask = z.infer<typeof EventTask>;

/** Who made a change. `kind` is null when nobody we know made it, for example a message from a stranger. */
export const EventActor = z.object({ kind: ActorKind.nullable(), id: Id.nullable(), name: z.string().nullable() }).meta({ id: "EventActor" });
export type EventActor = z.infer<typeof EventActor>;

export const EventAgent = z.object({ id: Id, name: z.string() }).meta({ id: "EventAgent" });
export type EventAgent = z.infer<typeof EventAgent>;

const envelope = {
  v: z.literal(ORGANIZATION_EVENT_VERSION),
  /** Stable per change. A reader drops an id it already saw. */
  id: z.string().min(1),
  companyId: Id,
  /** When the change was written. */
  at: z.iso.datetime(),
  forYou: z.boolean(),
};

/** `routine` is true for a run on a task a routine made, or a run the clock started. */
const EventRun = z.object({ id: Id, invocationSource: WakeReason, routine: z.boolean() });

export const RunStartedEvent = z
  .object({
    ...envelope,
    type: z.literal("run.started"),
    run: EventRun.extend({
      /** True when a person's answer or approval woke the agent for this run. */
      startedByAnswer: z.boolean(),
    }),
    agent: EventAgent,
    task: EventTask.nullable(),
  })
  .meta({ id: "RunStartedEvent" });

/** What the run left for a person: requests that now wait, and documents and work products it made. */
export const RunProduced = z.object({ waiting: z.number().int().min(0), documents: z.number().int().min(0), workProducts: z.number().int().min(0) }).meta({ id: "RunProduced" });
export type RunProduced = z.infer<typeof RunProduced>;

export const RunEndedEvent = z
  .object({
    ...envelope,
    type: z.literal("run.ended"),
    run: EventRun.extend({ status: RunStatus, outcome: RunOutcome.nullable(), failureCode: FailureCode.nullable() }),
    agent: EventAgent,
    task: EventTask.nullable(),
    produced: RunProduced,
  })
  .meta({ id: "RunEndedEvent" });

export const TaskCreatedEvent = z.object({ ...envelope, type: z.literal("task.created"), task: EventTask, by: EventActor }).meta({ id: "TaskCreatedEvent" });

export const TaskStatusChangedEvent = z
  .object({ ...envelope, type: z.literal("task.status_changed"), task: EventTask, before: TaskStatus, after: TaskStatus, by: EventActor })
  .meta({ id: "TaskStatusChangedEvent" });

/** A comment or a progress note. `summary` is the first line in plain text, at most 140 characters. */
export const TaskCommentPostedEvent = z
  .object({ ...envelope, type: z.literal("task.comment_posted"), task: EventTask, commentId: Id, author: EventActor, summary: z.string().max(140) })
  .meta({ id: "TaskCommentPostedEvent" });

/** Any other change to a task: an assignee, a blocker, a relation. `change` is the task activity kind. */
export const TaskUpdatedEvent = z.object({ ...envelope, type: z.literal("task.updated"), task: EventTask, change: z.string(), by: EventActor }).meta({ id: "TaskUpdatedEvent" });

/**
 * What a request is, in the words a person reads: an approval, a question, or a held tool call or hire.
 */
export const EventRequestCategory = z.enum(["approval", "question", "held_tool", "held_hire"]);
export type EventRequestCategory = z.infer<typeof EventRequestCategory>;

export const RequestWaitingEvent = z
  .object({
    ...envelope,
    type: z.literal("request.waiting"),
    task: EventTask,
    request: z.object({
      id: Id,
      kind: InteractionKind,
      category: EventRequestCategory,
      title: z.string(),
      /** The same fields the Waiting on you list carries, so a link lands on the decision. */
      reads: WaitingReads.nullable(),
      documentId: Id.nullable(),
      held: HeldRequestFacts.nullable(),
    }),
    /** The agent that asked. Null for a request the server made, such as a setup request. */
    agent: EventAgent.nullable(),
  })
  .meta({ id: "RequestWaitingEvent" });

export const RequestSettledEvent = z
  .object({ ...envelope, type: z.literal("request.settled"), task: EventTask, requestId: Id.nullable(), by: EventActor })
  .meta({ id: "RequestSettledEvent" });

export const WorkProductStageChangedEvent = z
  .object({
    ...envelope,
    type: z.literal("work_product.stage_changed"),
    workProduct: z.object({ id: Id, title: z.string(), businessFunctionId: Id.nullable() }),
    /** The stage the work product is in now. Null when it has none. */
    stage: z.object({ id: Id, name: z.string() }).nullable(),
    change: WorkProductActivityKind,
    taskId: Id.nullable(),
    by: EventActor,
  })
  .meta({ id: "WorkProductStageChangedEvent" });

export const OrganizationEvent = z
  .discriminatedUnion("type", [z.object({ ...envelope, type: z.literal("work_product.revised"), workProductId: Id }).meta({ id: "WorkProductRevisedEvent" }), z.object({ ...envelope, type: z.literal("agent.hired") }).meta({ id: "AgentHiredEvent" }), RunStartedEvent, RunEndedEvent, TaskCreatedEvent, TaskStatusChangedEvent, TaskCommentPostedEvent, TaskUpdatedEvent, RequestWaitingEvent, RequestSettledEvent, WorkProductStageChangedEvent])
  .meta({ id: "OrganizationEvent" });
export type OrganizationEvent = z.infer<typeof OrganizationEvent>;
export type OrganizationEventOf<T extends OrganizationEventType> = Extract<OrganizationEvent, { type: T }>;

/** The task an event is about, by id, or null for an event about no task. */
export function eventTaskId(event: OrganizationEvent): string | null {
  if (event.type === "agent.hired" || event.type === "work_product.revised") return null;
  if (event.type === "work_product.stage_changed") return event.taskId;
  return event.task?.id ?? null;
}

const SUMMARY_MAX = 140;

/**
 * The first line of a comment in plain text, at most 140 characters.
 *
 * It drops Markdown marks, keeps the text of a link, and cuts at a word with an ellipsis.
 */
export function plainSummary(markdown: string): string {
  const line =
    markdown
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l !== "" && !/^(```|---|\*\*\*)/u.test(l)) ?? "";
  const plain = line
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/u, "")
    .replace(/(\*\*|__|`|~~)/gu, "")
    .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$|[.,;:!?])/gu, "$1$2")
    .replace(/\s+/gu, " ")
    .trim();
  if (plain.length <= SUMMARY_MAX) return plain;
  const cut = plain.slice(0, SUMMARY_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > SUMMARY_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
