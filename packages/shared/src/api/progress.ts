import { MetricResult } from "./metric-result";
import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";
import { CalendarDay } from "./business-functions";
import { CalendarDate } from "../domain/dates";
import { MeasureBetter, MeasureUnit } from "./solutions";
import { GoalRead, Hypothesis, NorthStar, NorthStarValues } from "./outcome";

/**
 * Task 4.4: "Is this team getting better?"
 *
 * One function's numbers, one point per day, and the changes made to the team on the same days. The team page
 * draws it. An agent reads it to compare two values of one choice (Task 4.6).
 */

/**
 * The longest window the route answers, in days.
 *
 * A year of points per measure is a small answer. A longer window is refused.
 */
export const PROGRESS_MAX_DAYS = 366;

/** The window the route answers when the caller names none, in days, today included. */
export const PROGRESS_DEFAULT_DAYS = 30;

/**
 * One day of one measure.
 *
 * `value` is null on a day with no readings. `readings` is how many readings the day's value is over.
 */
export const ProgressPoint = z
  .object({
    day: CalendarDay,
    value: z.number().nullable(),
    readings: z.number().int().nonnegative(),
  })
  .meta({ id: "ProgressPoint" });
export type ProgressPoint = z.infer<typeof ProgressPoint>;

/**
 * The median of one choice value, over the window.
 *
 * `sampleSize` is how many readings the median is over: the newest reading of each deliverable that holds this
 * value. A reading with no deliverable counts on its own.
 */
export const ProgressChoiceMedian = z
  .object({
    value: z.string(),
    median: z.number(),
    sampleSize: z.number().int().positive(),
  })
  .meta({ id: "ProgressChoiceMedian" });
export type ProgressChoiceMedian = z.infer<typeof ProgressChoiceMedian>;

export const ProgressMeasure = z
  .object({
    measureId: Id,
    better: MeasureBetter,
    countsAllPublished: z.boolean().optional(),
    seriesChange: z.object({ version: z.number().int().positive(), previousName: z.string(), effectiveFrom: z.iso.datetime() }).optional(),
    metric: MetricResult.optional(),
    key: Slug,
    name: z.string(),
    unit: MeasureUnit,
    /** What supplies the number, named: `YouTube Studio`. */
    from: z.string(),
    /** One point per day of the window, oldest first. */
    points: z.array(ProgressPoint),
    /** The time of the newest reading in the window. Null when the window has none. */
    lastReadAt: z.iso.datetime().nullable(),
    /** One median per value of the choice the caller named, largest sample first. Null when no choice was named. */
    choices: z.array(ProgressChoiceMedian).nullable(),
    /** The target of the function's KPI on this measure. Null when the lead set none. */
    target: z.number().nullable(),
    /** The day the target is due. Null when the lead set no target. */
    targetBy: CalendarDate.nullable(),
    /** The value the team started from, read when the lead set the target. */
    baseline: z.number().nullable(),
    /** The day of the start value. */
    baselineAt: CalendarDate.nullable(),
  })
  .meta({ id: "ProgressMeasure" });
export type ProgressMeasure = z.infer<typeof ProgressMeasure>;

/**
 * What a change on the timeline is. A rule that an agent proposed and nobody answered is not a change yet.
 *
 * Part 6, Task 6.2: a deliverable type, a routine or a measure that a person or an agent declared after the install.
 * Part C3: `skill` is a new skill of the team, or a new version of one, that a person or an agent wrote.
 */
export const PROGRESS_CHANGE_KINDS = ["plan", "rule_added", "rule_changed", "rule_accepted", "rule_dropped", "charter", "deliverable_type", "routine", "measure", "skill"] as const;
export const ProgressChangeKind = z.enum(PROGRESS_CHANGE_KINDS);
export type ProgressChangeKind = z.infer<typeof ProgressChangeKind>;

/**
 * One change to the team, with its reason.
 *
 * `title` is the rule's sentence, or the name of the type, routine, measure or skill, and null for a revision. `revisionNumber` is the revision of the plan or
 * of a charter, or the version of a skill, and null for a rule. `agent` is the agent whose charter changed. The web builds the sentence
 * from these. `reason` is the reason the author gave, or null when the author gave none.
 */
export const ProgressChange = z
  .object({
    at: z.iso.datetime(),
    kind: ProgressChangeKind,
    title: z.string().nullable(),
    revisionNumber: z.number().int().positive().nullable(),
    /** The agent whose charter changed. `name` is null when the agent is no longer on the team. */
    agent: z.object({ id: Id, name: z.string().nullable() }).nullable(),
    reason: z.string().nullable(),
    author: Actor.nullable(),
  })
  .meta({ id: "ProgressChange" });
export type ProgressChange = z.infer<typeof ProgressChange>;

/** PRD 5.2: the north star on the team page, with its values today. */
export const ProgressNorthStar = NorthStar.extend({ values: NorthStarValues.nullable() }).meta({ id: "ProgressNorthStar" });
export type ProgressNorthStar = z.infer<typeof ProgressNorthStar>;

/** PRD 5.2: an active or a proposed goal on the team page. A proposed goal names the request that waits for the person. */
export const ProgressGoal = GoalRead.extend({
  /** The title of the goal's hypothesis. */
  hypothesisTitle: z.string().nullable(),
  /** The open request of a proposed goal. Null when no request waits. */
  request: z.object({ id: Id, taskIdentifier: z.string() }).nullable(),
}).meta({ id: "ProgressGoal" });
export type ProgressGoal = z.infer<typeof ProgressGoal>;

export const FunctionProgress = z
  .object({
    businessFunctionId: Id,
    /** The first day of the window, in UTC. */
    from: CalendarDay,
    /** The last day of the window, in UTC, included. */
    to: CalendarDay,
    /** The choice field the medians split by. Null when the caller named none. */
    choice: z.string().nullable(),
    measures: z.array(ProgressMeasure),
    /** Every change in the window, oldest first. */
    changes: z.array(ProgressChange),
    /** The active north star. Null when the function has none. */
    northStar: ProgressNorthStar.nullable(),
    /** The active and proposed goals, the oldest first. */
    goals: z.array(ProgressGoal),
    /** Every hypothesis of the function, the oldest first. */
    hypotheses: z.array(Hypothesis),
    /** Latest completed strategy review with an assessment from the function lead, or the latest completed review link. */
    latestStrategyReview: z.object({
      identifier: z.string(),
      assessment: z.object({
        excerpt: z.string(),
        body: z.string().optional(),
        at: z.iso.datetime(),
        author: z.object({ id: Id, name: z.string() }),
      }).optional(),
    }).nullable().optional(),
    runningHypothesisTests: z.array(z.object({ hypothesisId: Id, title: z.string(), reviewOn: CalendarDate })).optional(),
    /** The earliest start of scheduled work, when work waits on the schedule and no task is in progress. Else null. */
    nextStartsAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "FunctionProgress" });
export type FunctionProgress = z.infer<typeof FunctionProgress>;

export const ProgressQuery = z.object({
  metricKey: Slug.optional(),
  workProductId: Id.optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  campaign: z.string().min(1).max(240).optional(),
  from: CalendarDay.optional(),
  to: CalendarDay.optional(),
  /** A choice field of the function's deliverable type, such as `hook`. */
  choice: z.string().trim().min(1).max(60).optional(),
});
export type ProgressQuery = z.infer<typeof ProgressQuery>;
