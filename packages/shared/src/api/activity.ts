import { z } from "zod";
import { Id } from "../domain/slug";
import { Actor } from "./actors";
import { Run, type WakeReason } from "./runtime";
import { TaskActivity, TaskSummary, type TaskOrigin } from "./tasks";

/** One activity row with the task it belongs to, so the feed needs no second query. */
export const ActivityFeedItem = z.object({ activity: TaskActivity, task: TaskSummary }).meta({ id: "ActivityFeedItem" });
export type ActivityFeedItem = z.infer<typeof ActivityFeedItem>;

/** The feed holds the 20 most recent activity rows. */
export const ACTIVITY_FEED_LIMIT = 20;

/** The company Activity hub: recent runs, today's run and cost counts, and the activity feed. Costs beyond the two numbers are P3. */
export const ActivityHub = z
  .object({
    runs: z.array(Run),
    today: z.object({ runs: z.number().int(), costCents: z.number().int(), failed: z.number().int() }),
    feed: z.array(ActivityFeedItem),
  })
  .meta({ id: "ActivityHub" });
export type ActivityHub = z.infer<typeof ActivityHub>;

/**
 * One action an agent took, as an auditor reads it.
 *
 * `result` is `allowed` or the code the refusal carried, rather than a status number: an agent repeatedly
 * trying something it is not allowed to do is the most interesting thing in this log, and it should read as
 * such without anybody interpreting a 403.
 */
/**
 * On whose behalf the run acted: the origin of the run's task (a person, a routine or a catalog entry).
 * A run with no task that a timer or a schedule started acted for the clock. Null when nothing says.
 */
export const AgentActionOnBehalfOf = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("person"), by: Actor }),
    z.object({ kind: z.literal("routine"), routine: z.object({ id: Id, name: z.string() }) }),
    z.object({ kind: z.literal("entry"), solution: z.object({ key: z.string(), name: z.string() }) }),
    z.object({ kind: z.literal("clock") }),
  ])
  .meta({ id: "AgentActionOnBehalfOf" });
export type AgentActionOnBehalfOf = z.infer<typeof AgentActionOnBehalfOf>;

/** What a run did to a task. `worked` is the run's own task. */
export const RunTaskTouchKind = z.enum(["worked", "created", "changed", "commented"]).meta({ id: "RunTaskTouchKind" });
export type RunTaskTouchKind = z.infer<typeof RunTaskTouchKind>;

/** The tasks a run touched or made. Each task is in the list one time, with every kind of touch. */
export const RunTaskIds = z
  .object({ taskIds: z.array(Id), touches: z.array(z.object({ taskId: Id, kinds: z.array(RunTaskTouchKind) })) })
  .meta({ id: "RunTaskIds" });
export type RunTaskIds = z.infer<typeof RunTaskIds>;

/** A run with no task that one of these started acted for the clock. */
export const CLOCK_WAKES: readonly WakeReason[] = ["timer", "scheduled"];

/**
 * On whose behalf a run acted, from its task's origin, or from what woke it when it has no task.
 *
 * The audit tab and the run page both read this, so they say the same thing for one run.
 */
export function onBehalfOfRun(origin: TaskOrigin | null, hasTask: boolean, wake: WakeReason | null): AgentActionOnBehalfOf | null {
  if (!hasTask) return wake && CLOCK_WAKES.includes(wake) ? { kind: "clock" } : null;
  if (!origin) return null;
  if (origin.kind === "person") return { kind: "person", by: origin.by };
  if (origin.kind === "routine") return { kind: "routine", routine: origin.routine };
  return { kind: "entry", solution: origin.solution };
}

export const AgentAction = z
  .object({
    id: Id,
    agentId: Id,
    agentName: z.string(),
    action: z.string(),
    status: z.number().int(),
    result: z.string(),
    runId: Id.nullable(),
    taskId: Id.nullable(),
    taskIdentifier: z.string().nullable(),
    onBehalfOf: AgentActionOnBehalfOf.nullable().default(null),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "AgentAction" });
export type AgentAction = z.infer<typeof AgentAction>;

export const AgentActionList = z.object({ items: z.array(AgentAction), nextCursor: z.string().nullable() }).meta({ id: "AgentActionList" });
export type AgentActionList = z.infer<typeof AgentActionList>;

export const AGENT_ACTION_RESULTS = ["all", "allowed", "refused"] as const;
export const AgentActionResultFilter = z.enum(AGENT_ACTION_RESULTS);
export type AgentActionResultFilter = z.infer<typeof AgentActionResultFilter>;

/** The filters the agent actions read takes. `from` is inclusive and `to` is exclusive. */
export const AgentActionQuery = z.object({
  result: AgentActionResultFilter.default("all"),
  agentId: Id.optional(),
  taskId: Id.optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
});
export type AgentActionQuery = z.infer<typeof AgentActionQuery>;

export const TIMELINE_KINDS = ["task", "run", "approval", "agent", "decision", "note", "permission"] as const;
export const TimelineKind = z.enum(TIMELINE_KINDS);
export type TimelineKind = z.infer<typeof TimelineKind>;

/**
 * One chronological feed across every kind of thing that happens in a company.
 *
 * Flat, small rows, newest first. It is the surface somebody opens to answer "what happened on Tuesday",
 * which is a question about order rather than about any one entity — so a row carries a sentence and a
 * link, and the entity's own page carries the rest.
 */
export const TimelineEntry = z
  .object({
    kind: TimelineKind,
    id: Id,
    at: z.iso.datetime(),
    /** Already rendered: the activity sentences are composed from codes by the web, and this joins them. */
    summary: z.string(),
    actorName: z.string().nullable(),
    href: z.string().nullable(),
  })
  .meta({ id: "TimelineEntry" });
export type TimelineEntry = z.infer<typeof TimelineEntry>;

export const Timeline = z.object({ items: z.array(TimelineEntry), nextCursor: z.string().nullable() }).meta({ id: "Timeline" });
export type Timeline = z.infer<typeof Timeline>;

export const CompanyNote = z.object({ body: z.string().min(1).max(5000) }).meta({ id: "CompanyNote" });
export type CompanyNote = z.infer<typeof CompanyNote>;
