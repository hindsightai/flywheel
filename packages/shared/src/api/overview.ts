import { MetricResult } from "./metric-result";
import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { MeasureUnit } from "./solutions";

const Count = z.number().int().nonnegative();
const Instant = z.iso.datetime();

/**
 * What a team does now, in one word.
 *
 * `working`: an agent of the team has a run in progress. `setting_up`: a function of the team is still in setup.
 * `paused`: the team has functions and every one is paused. `idle`: anything else.
 */
export const OverviewTeamStatus = z.enum(["working", "setting_up", "paused", "idle"]);
export type OverviewTeamStatus = z.infer<typeof OverviewTeamStatus>;

/** The value of one measure on one UTC day, and the newest reading time of that day. */
export const OverviewReading = z.object({ value: z.number(), readAt: Instant }).meta({ id: "OverviewReading" });
export type OverviewReading = z.infer<typeof OverviewReading>;

/** The overview reads this many days with a reading for the trend line. */
export const OVERVIEW_TREND_DAYS = 8;

/**
 * The main measure of a team.
 *
 * It is the first measure that the team's first business function declared. A day's value follows the progress
 * screen: each deliverable counts once with its newest reading, a count is a sum, and a percent is a mean.
 */
export const OverviewMeasure = z
  .object({
    id: Id,
    businessFunctionId: Id,
    businessFunctionName: z.string(),
    metric: MetricResult.optional(),
    name: z.string(),
    unit: MeasureUnit,
    /** The newest day with a reading. Null when the measure has no reading. */
    latest: OverviewReading.nullable(),
    /** The day with a reading before `latest`. Null when there is one reading or none. */
    previous: OverviewReading.nullable(),
    /** Up to `OVERVIEW_TREND_DAYS` days with a reading, oldest first. The last one is `latest`. */
    trend: z.array(OverviewReading),
  })
  .meta({ id: "OverviewMeasure" });
export type OverviewMeasure = z.infer<typeof OverviewMeasure>;

/** One team of the organization, as the overview row shows it. */
export const OverviewTeam = z
  .object({
    id: Id,
    slug: Slug,
    name: z.string(),
    status: OverviewTeamStatus,
    /** The requests and proposed rules of the team in Waiting on you. The rail counts the same list. */
    waitingCount: Count,
    /** When the oldest of those started to wait. Null when nothing waits. */
    oldestWaitingSince: Instant.nullable(),
    /** Null when no function of the team declares a measure. */
    mainMeasure: OverviewMeasure.nullable(),
    /**
     * The cost events of this calendar month (UTC), in cents.
     *
     * An event counts for the team of its task's function. An event with no task, or with a task under no
     * function, counts for the team of its agent. An event with neither counts for no team.
     */
    spendMonthCents: Count,
    /** This month's events of the team that no price covers. The figure above leaves them out. */
    unpricedRunsMonth: Count,
    /** This month's events of the team that a subscription paid for. They add zero to the figure. */
    includedRunsMonth: Count,
  })
  .meta({ id: "OverviewTeam" });
export type OverviewTeam = z.infer<typeof OverviewTeam>;

/**
 * The organization overview: what waits on the person, and one row per team.
 *
 * The teams with the oldest waiting item come first. The teams with nothing waiting follow, by name.
 */
export const Overview = z
  .object({
    /** Everything in Waiting on you, for the whole organization. A request under no team counts here too. */
    waitingCount: Count,
    oldestWaitingSince: Instant.nullable(),
    teams: z.array(OverviewTeam),
  })
  .meta({ id: "Overview" });
export type Overview = z.infer<typeof Overview>;
