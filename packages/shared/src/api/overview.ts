import { z } from "zod";
import { AgentStatus } from "./agents";
import { TaskActivity, TaskStatus, TaskSummary } from "./tasks";

/** One activity row with the task it belongs to, so the overview feed needs no second query. */
export const ActivityFeedItem = z.object({ activity: TaskActivity, task: TaskSummary }).meta({ id: "ActivityFeedItem" });
export type ActivityFeedItem = z.infer<typeof ActivityFeedItem>;

const Count = z.number().int().nonnegative();

/** Spec §6 overview: counts (every status key present) and the 20 most recent activity rows. */
export const Overview = z
  .object({
    agentsByStatus: z.record(AgentStatus, Count),
    tasksByStatus: z.record(TaskStatus, Count),
    /** The current user's inbox size. */
    awaitingYou: Count,
    recentActivity: z.array(ActivityFeedItem),
  })
  .meta({ id: "Overview" });
export type Overview = z.infer<typeof Overview>;

export const OVERVIEW_ACTIVITY_LIMIT = 20;
