import { z } from "zod";
import { AgentStatus } from "./agents";
import { LiveRun } from "./runtime";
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
    /** P9 W3: the sub-lines under the tiles and the strip of who did what. */
    running: Count,
    errored: Count,
    pendingApprovals: Count,
    spendMonthCents: Count,
    /**
     * How many of this month's runs the figure above does not include, because nothing could price them.
     *
     * "Month spend $70.16 of $2,500.00" counted 26 Claude runs and silently left out 153 Codex ones, so a
     * Codex-only company could never reach its cap and the tile read as a full account of the month. A number
     * that leaves things out has to say how many.
     */
    unpricedRunsMonth: Count,
    /**
     * How many of this month's runs a subscription paid for, so they cost zero.
     *
     * A tile reading "$0.00" beside a company that ran 565 times looks broken. The figure is right, because the
     * operator pays one plan price and no run adds to it. The count says why the figure is zero.
     */
    includedRunsMonth: Count,
    /** The company's own monthly policy, or null when it has none ("Unlimited"). */
    budgetMonthCents: Count.nullable(),
    /** The latest runs, live first, with who ran them and on what. */
    recentRuns: z.array(LiveRun),
    /** How many runs the company had in the last seven days beyond the ones above. */
    moreRuns: Count,
  })
  .meta({ id: "Overview" });
export type Overview = z.infer<typeof Overview>;

export const OVERVIEW_ACTIVITY_LIMIT = 20;

/** P9 W3: one bucket per calendar day (UTC), oldest first. Tasks are bucketed by the day they were created and segmented by where they are now. */
export const OverviewSeriesDay = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    runs: z.object({ completed: Count, failed: Count, cancelled: Count }),
    tasks: z.record(TaskStatus, Count),
    /** completed / (completed + failed) for the day, or null when nothing finished. */
    successRate: z.number().min(0).max(1).nullable(),
  })
  .meta({ id: "OverviewSeriesDay" });
export type OverviewSeriesDay = z.infer<typeof OverviewSeriesDay>;

export const OverviewSeries = z.object({ days: z.array(OverviewSeriesDay) }).meta({ id: "OverviewSeries" });
export type OverviewSeries = z.infer<typeof OverviewSeries>;

export const OverviewSeriesQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(14) });
export type OverviewSeriesQuery = z.infer<typeof OverviewSeriesQuery>;

export const OVERVIEW_RECENT_RUNS = 4;
