import { z } from "zod";
import { Id } from "../domain/slug";
import { ActivityFeedItem } from "./overview";
import { Run } from "./runtime";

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
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "AgentAction" });
export type AgentAction = z.infer<typeof AgentAction>;

export const AgentActionList = z.object({ items: z.array(AgentAction), nextCursor: z.string().nullable() }).meta({ id: "AgentActionList" });
export type AgentActionList = z.infer<typeof AgentActionList>;

export const AGENT_ACTION_RESULTS = ["all", "allowed", "refused"] as const;
export const AgentActionResultFilter = z.enum(AGENT_ACTION_RESULTS);
export type AgentActionResultFilter = z.infer<typeof AgentActionResultFilter>;

export const TIMELINE_KINDS = ["task", "run", "approval", "agent", "decision", "note"] as const;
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
