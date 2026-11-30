import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { NorthStarBody, NorthStarMeasureKeys, NorthStarStatement } from "../domain/north-star";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";
import { HeldActResult } from "./held-acts";
import { Days } from "./pacing";
import { Task, TaskDescription, TaskTitle } from "./tasks";
import { WorkProductFields } from "./work-products";

/**
 * A team that owns an outcome: the north star, goals and their pace, the schedule, hypotheses, team tests and the
 * record of decisions. The field rules come from PRD sections 4.1, 4.2, 4.9, 4.10 and 5.1.
 */

/** Why an act happened, in the actor's words. */
const Reason = z.string().trim().min(1).max(1000);
const Approach = z.string().trim().min(1).max(1000);
const Amount = z.number();

// ---- The north star (PRD 4.1) ----

export const NORTH_STAR_STATUSES = ["active", "ended"] as const;
export const NorthStarStatus = z.enum(NORTH_STAR_STATUSES);
export type NorthStarStatus = z.infer<typeof NorthStarStatus>;

export const NorthStar = z
  .object({
    id: Id,
    companyId: Id,
    businessFunctionId: Id,
    /** The north star in one line. */
    statement: z.string(),
    /** The fuller text, in markdown. Null for a north star that has only its one line. */
    body: z.string().nullable(),
    measureKeys: z.array(Slug).min(1),
    /** The value at which the outcome is delivered. Null for a north star with no end. */
    doneValue: z.number().nullable(),
    status: NorthStarStatus,
    /**
     * The person who confirmed it: who set it, approved it, or picked its goal on the Start form. Null when no rule
     * asked a person. A north star exists only once it is confirmed, and `createdAt` is when.
     */
    confirmedByUserId: Id.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "NorthStar" });
export type NorthStar = z.infer<typeof NorthStar>;

/** One measure of a north star on one day. */
export const NorthStarMeasureValues = z
  .object({
    measureKey: Slug,
    /** Null when the measure has no settled reading. */
    current: z.number().nullable(),
    /** The rate of change over the last `trendDays`. Null with too few readings. */
    trend: z.number().nullable(),
  })
  .meta({ id: "NorthStarMeasureValues" });
export type NorthStarMeasureValues = z.infer<typeof NorthStarMeasureValues>;

/** The values of a north star on one day, one entry for each measure in order. The server computes them from settled readings. */
export const NorthStarValues = z
  .object({
    day: CalendarDate,
    measures: z.array(NorthStarMeasureValues).min(1),
    /** The day the first measure reaches the done value at its trend. Null with no done value, or a trend that does not move toward it. */
    projectedDoneOn: CalendarDate.nullable(),
  })
  .meta({ id: "NorthStarValues" });
export type NorthStarValues = z.infer<typeof NorthStarValues>;

/** What a person sends to set the north star. */
export const NorthStarSet = z
  .object({
    statement: NorthStarStatement,
    body: NorthStarBody.nullable().default(null),
    measureKeys: NorthStarMeasureKeys,
    doneValue: Amount.nullable().default(null),
  })
  .meta({ id: "NorthStarSet" });
export type NorthStarSet = z.infer<typeof NorthStarSet>;
export type NorthStarSetInput = z.input<typeof NorthStarSet>;

/** What an agent sends to change the north star. The act is `change_north_star`. */
export const NorthStarChange = z
  .object({
    businessFunctionId: Id,
    statement: NorthStarStatement,
    body: NorthStarBody.nullable().default(null),
    measureKeys: NorthStarMeasureKeys,
    doneValue: Amount.nullable().default(null),
    reason: Reason,
  })
  .meta({ id: "NorthStarChange" });
export type NorthStarChange = z.infer<typeof NorthStarChange>;

/** What an agent reads: the active north star and its values today. Both are null for a function with no north star. */
export const NorthStarRead = z
  .object({
    northStar: NorthStar.nullable(),
    values: NorthStarValues.nullable(),
  })
  .meta({ id: "NorthStarRead" });
export type NorthStarRead = z.infer<typeof NorthStarRead>;

// ---- Goals and their pace (PRD 4.2, 4.3) ----

export const GOAL_STATUSES = ["proposed", "active", "declined", "met", "missed", "dropped"] as const;
export const GoalStatus = z.enum(GOAL_STATUSES);
export type GoalStatus = z.infer<typeof GoalStatus>;

export const GOAL_SHAPES = ["linear", "compound"] as const;
export const GoalShape = z.enum(GOAL_SHAPES);
export type GoalShape = z.infer<typeof GoalShape>;

export const Goal = z
  .object({
    id: Id,
    companyId: Id,
    businessFunctionId: Id,
    hypothesisId: Id,
    measureKey: Slug,
    /** The value of the measure on `startOn`. */
    startValue: z.number(),
    target: z.number(),
    startOn: CalendarDate,
    endOn: CalendarDate,
    shape: GoalShape,
    approach: z.string(),
    status: GoalStatus,
    /** The reason given when the goal ended. Null while it runs. */
    decision: z.string().nullable(),
    /** Since when the goal has no planned work ahead. Null while it has some. */
    planQuietSince: z.iso.datetime().nullable(),
    /** The reason of the last hold_plan while the goal is quiet. Null when it is not quiet. */
    planQuietReason: z.string().nullable(),
    createdBy: Actor.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Goal" });
export type Goal = z.infer<typeof Goal>;

export const PACE_STATUSES = ["no-data", "on-pace", "behind", "far-behind"] as const;
export const PaceStatus = z.enum(PACE_STATUSES);
export type PaceStatus = z.infer<typeof PaceStatus>;

/** A rate: per day for `linear`, the daily growth for `compound`. */
export const PaceRate = z.object({ kind: GoalShape, rate: z.number() }).meta({ id: "PaceRate" });
export type PaceRate = z.infer<typeof PaceRate>;

/** The pace of a goal on one day. The server computes it from settled readings. */
export const GoalPace = z
  .object({
    goalId: Id,
    day: CalendarDate,
    current: z.number().nullable(),
    expectedNow: z.number(),
    neededRate: PaceRate.nullable(),
    actualRate: PaceRate.nullable(),
    projected: z.number().nullable(),
    status: PaceStatus,
  })
  .meta({ id: "GoalPace" });
export type GoalPace = z.infer<typeof GoalPace>;

/** What an agent sends to set a goal. The act is `set_goal`. */
export const GoalCreate = z
  .object({
    businessFunctionId: Id,
    hypothesisId: Id,
    measureKey: Slug,
    /** The value of the measure on `startOn`. The server reads it from the measure when it is absent. */
    startValue: Amount.optional(),
    target: Amount,
    startOn: CalendarDate,
    endOn: CalendarDate,
    shape: GoalShape.default("linear"),
    approach: Approach,
    reason: Reason,
  })
  .refine((goal) => goal.endOn > goal.startOn, { message: "The end day must come after the start day.", path: ["endOn"] })
  .meta({ id: "GoalCreate" });
export type GoalCreate = z.infer<typeof GoalCreate>;
export type GoalCreateInput = z.input<typeof GoalCreate>;

/** What an agent sends to change an active goal. The act is `set_goal`. */
export const GoalChange = z
  .object({
    target: Amount.optional(),
    endOn: CalendarDate.optional(),
    approach: Approach.optional(),
    reason: Reason,
  })
  .refine((change) => change.target !== undefined || change.endOn !== undefined || change.approach !== undefined, {
    message: "Give a target, an end day or an approach.",
    path: ["target"],
  })
  .meta({ id: "GoalChange" });
export type GoalChange = z.infer<typeof GoalChange>;

/** What an agent sends to end a goal. The act is `decide_goal`. */
export const GoalDecide = z
  .object({
    status: z.enum(["met", "missed", "dropped"]),
    reason: Reason,
  })
  .meta({ id: "GoalDecide" });
export type GoalDecide = z.infer<typeof GoalDecide>;

/** `hold_plan`: the answer to "Plan the schedule" that adds no work for a goal now, with the reason (PRD 4.6). */
export const GoalHoldPlan = z.object({ reason: Reason }).meta({ id: "GoalHoldPlan" });
export type GoalHoldPlan = z.infer<typeof GoalHoldPlan>;

/**
 * Plan 2026-11-24, Task C2: one reason why the team needs a plan now. `read_plan_needs` returns a list of them.
 * `goal-ended` names a goal that was declined or dropped with work in backlog. `more-results` counts the result
 * checks past `maxPlanReasons`.
 */
export const PlanNeedReason = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("no-work"), goalId: Id, windowEnd: CalendarDate }),
    z.object({ kind: z.literal("result-read"), taskId: Id, title: z.string(), goalId: Id.nullable(), finishedAt: z.iso.datetime() }),
    z.object({ kind: z.literal("goal-ended"), goalId: Id, status: z.enum(["declined", "dropped"]), tasks: z.number().int(), inBacklog: z.literal(true).optional() }),
    z.object({ kind: z.literal("more-results"), goalId: z.null(), count: z.number().int() }),
  ])
  .meta({ id: "PlanNeedReason" });
export type PlanNeedReason = z.infer<typeof PlanNeedReason>;

/** The reasons to plan, and each active goal of the function with its approach. No reason means nothing to plan. */
export const PlanNeeds = z
  .object({
    reasons: z.array(PlanNeedReason),
    goals: z.array(z.object({ id: Id, measureKey: Slug, target: z.number(), endOn: CalendarDate, approach: z.string() })),
  })
  .meta({ id: "PlanNeeds" });
export type PlanNeeds = z.infer<typeof PlanNeeds>;

/** The warnings of a goal. The server warns and does not refuse (PRD 4.2). */
export const GOAL_WARNINGS = ["ends-before-results"] as const;
export const GoalWarning = z.enum(GOAL_WARNINGS);
export type GoalWarning = z.infer<typeof GoalWarning>;
/** Each warning in words, as the request and the lead's prompt show it. */
export const GOAL_WARNING_WORDS: Record<GoalWarning, string> = { "ends-before-results": "This goal ends before the results of its work can be read." };

/**
 * What `set_goal` and `decide_goal` answer. `goal` is the goal as it is now. While a rule holds the act, a new goal is
 * `proposed` and a change waits in `request`. `warnings` names what the server warns about.
 */
export const GoalSetResult = HeldActResult.extend({
  goal: Goal,
  warnings: z.array(GoalWarning),
}).meta({ id: "GoalSetResult" });
export type GoalSetResult = z.infer<typeof GoalSetResult>;

/** A goal with its pace today. The pace is null for a goal that does not run: proposed, declined or ended. */
export const GoalRead = Goal.extend({ pace: GoalPace.nullable(), warnings: z.array(GoalWarning).default([]) }).meta({ id: "GoalRead" });
export type GoalRead = z.infer<typeof GoalRead>;

export const GoalList = z.object({ items: z.array(GoalRead) }).meta({ id: "GoalList" });
export type GoalList = z.infer<typeof GoalList>;

/** What the lead sends when it plans no work for a goal now (PRD 4.6). */
export const HoldPlan = z.object({ reason: Reason }).meta({ id: "HoldPlan" });
export type HoldPlan = z.infer<typeof HoldPlan>;

// ---- The schedule (PRD 4.4) ----

/** The most items one `schedule_work` call takes. It limits the size of the request (decision 8 of the plan). */
export const SCHEDULE_ITEMS_MAX = 50;

/** One piece of planned work. */
export const ScheduleItem = z
  .object({
    title: TaskTitle,
    description: TaskDescription.default(""),
    assignee: Actor,
    /** The key of the deliverable type the work makes. Null for work that makes none. */
    deliverableType: Slug.nullable().default(null),
    /** The values of the fields of the deliverable type. An item with no type takes none. */
    fields: WorkProductFields.default({}),
    startsAt: z.iso.datetime(),
    /** The goal the work serves. Null for work that serves none. */
    goalId: Id.nullable().default(null),
  })
  .meta({ id: "ScheduleItem" });
export type ScheduleItem = z.infer<typeof ScheduleItem>;

/** What an agent sends to put work on the schedule. The act is `schedule_work`. */
export const ScheduleCreate = z
  .object({
    businessFunctionId: Id,
    items: z.array(ScheduleItem).min(1).max(SCHEDULE_ITEMS_MAX),
  })
  .meta({ id: "ScheduleCreate" });
export type ScheduleCreate = z.infer<typeof ScheduleCreate>;

/** What an agent sends to move or cancel one scheduled task. It gives one of the two fields. */
export const ScheduleChange = z
  .object({
    startsAt: z.iso.datetime().optional(),
    cancel: z.literal(true).optional(),
  })
  .refine((change) => (change.startsAt !== undefined) !== (change.cancel !== undefined), {
    message: "Give a new start time or cancel, and not both.",
    path: ["startsAt"],
  })
  .meta({ id: "ScheduleChange" });
export type ScheduleChange = z.infer<typeof ScheduleChange>;

/**
 * What `schedule_work` answers. `items` holds the scheduled tasks as they are now. While a rule holds the act, `items`
 * is empty and the request waits for a person.
 */
export const ScheduleResult = HeldActResult.extend({ items: z.array(Task) }).meta({ id: "ScheduleResult" });
export type ScheduleResult = z.infer<typeof ScheduleResult>;

// ---- Hypotheses (PRD 4.9) ----

export const HYPOTHESIS_STATUSES = ["proposed", "testing", "held", "failed", "dropped"] as const;
export const HypothesisStatus = z.enum(HYPOTHESIS_STATUSES);
export type HypothesisStatus = z.infer<typeof HypothesisStatus>;

export const HYPOTHESIS_SCOPES = ["piece", "team"] as const;
export const HypothesisScope = z.enum(HYPOTHESIS_SCOPES);
export type HypothesisScope = z.infer<typeof HypothesisScope>;

/** The statuses that close a hypothesis. Each needs a decision. */
const DECIDED_STATUSES: readonly HypothesisStatus[] = ["held", "failed", "dropped"];

/** The key of the memory tag `hypothesis:<slug>`. It is unique in the team. */
export const HypothesisSlug = Slug;

/** The direction and the size of the effect, and the day by which it should show. */
export const HypothesisExpected = z
  .object({
    direction: z.enum(["up", "down"]),
    size: z.string().trim().min(1).max(200),
    showsBy: CalendarDate,
  })
  .meta({ id: "HypothesisExpected" });
export type HypothesisExpected = z.infer<typeof HypothesisExpected>;

/** The most characters in the note of one link of evidence. */
export const EVIDENCE_NOTE_MAX = 1000;

export const EVIDENCE_KINDS = ["goal", "test", "team-test", "reading", "finding", "change"] as const;

/** One link from a hypothesis to what speaks for it or against it. */
export const HypothesisEvidence = z
  .object({
    kind: z.enum(EVIDENCE_KINDS),
    /** The id of the record the link names. */
    ref: z.string().min(1).max(200),
    note: z.string().max(EVIDENCE_NOTE_MAX).default(""),
  })
  .meta({ id: "HypothesisEvidence" });
export type HypothesisEvidence = z.infer<typeof HypothesisEvidence>;

/** The most links of evidence that one hypothesis keeps. It bounds the size of the row. */
export const EVIDENCE_MAX = 200;
const Evidence = z.array(HypothesisEvidence).max(EVIDENCE_MAX);

export const Hypothesis = z
  .object({
    id: Id,
    companyId: Id,
    teamId: Id,
    businessFunctionId: Id,
    slug: HypothesisSlug,
    title: z.string(),
    statement: z.string(),
    measureKey: Slug,
    expected: HypothesisExpected,
    scope: HypothesisScope,
    status: HypothesisStatus,
    evidence: Evidence,
    /** The decision, with its numbers. Null until the status is held, failed or dropped. */
    decision: z.string().nullable(),
    decidedOn: CalendarDate.nullable(),
    createdBy: Actor.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Hypothesis" });
export type Hypothesis = z.infer<typeof Hypothesis>;

/** What an agent sends to propose a hypothesis. The server sets the status `proposed`, and a slug when none is given. */
export const HypothesisCreate = z
  .object({
    businessFunctionId: Id,
    slug: HypothesisSlug.optional(),
    title: z.string().trim().min(3).max(120),
    statement: z.string().trim().min(20).max(1000),
    measureKey: Slug,
    expected: HypothesisExpected,
    scope: HypothesisScope,
    evidence: Evidence.default([]),
  })
  .meta({ id: "HypothesisCreate" });
export type HypothesisCreate = z.infer<typeof HypothesisCreate>;
export type HypothesisCreateInput = z.input<typeof HypothesisCreate>;

/** What an agent sends to change the status of a hypothesis. The act is `decide_hypothesis`. */
export const HypothesisDecide = z
  .object({
    status: HypothesisStatus,
    decision: z.string().trim().min(1).max(2000).optional(),
    evidence: Evidence.optional(),
    reason: Reason,
  })
  .refine((change) => !DECIDED_STATUSES.includes(change.status) || change.decision !== undefined, {
    message: "Give the decision, with its numbers, for held, failed or dropped.",
    path: ["decision"],
  })
  .meta({ id: "HypothesisDecide" });
export type HypothesisDecide = z.infer<typeof HypothesisDecide>;

export const HypothesisList = z.object({ items: z.array(Hypothesis) }).meta({ id: "HypothesisList" });
export type HypothesisList = z.infer<typeof HypothesisList>;

// ---- Team tests (PRD 4.10) ----

export const TEAM_TEST_STATUSES = ["running", "due", "decided"] as const;
export const TeamTestStatus = z.enum(TEAM_TEST_STATUSES);
export type TeamTestStatus = z.infer<typeof TeamTestStatus>;

/** One period of a team test: its days, and whether the change is in place. */
export const TeamTestPlannedPeriod = z
  .object({ startOn: CalendarDate, endOn: CalendarDate, withChange: z.boolean() })
  .meta({ id: "TeamTestPlannedPeriod" });
export type TeamTestPlannedPeriod = z.infer<typeof TeamTestPlannedPeriod>;

/** One period of a team test, with the median, the spread and the count of its settled readings. */
export const TeamTestPeriod = z
  .object({
    startOn: CalendarDate,
    endOn: CalendarDate,
    withChange: z.boolean(),
    median: z.number().nullable(),
    spread: z.number().nullable(),
    count: z.number().int().nonnegative(),
  })
  .meta({ id: "TeamTestPeriod" });
export type TeamTestPeriod = z.infer<typeof TeamTestPeriod>;

export const TeamTest = z
  .object({
    id: Id,
    companyId: Id,
    businessFunctionId: Id,
    hypothesisId: Id,
    measureKey: Slug,
    change: z.string(),
    startOn: CalendarDate,
    periodDays: Days,
    alternate: z.boolean(),
    reviewOn: CalendarDate,
    reviewTaskId: Id.nullable(),
    status: TeamTestStatus,
    /** The periods the server compares, from the start day, the period length and the settle time of the measure. */
    periods: z.array(TeamTestPlannedPeriod),
    /** The days the team makes or reverts the change. One day, or three with alternate periods. */
    switchDays: z.array(CalendarDate),
    /** The periods with their values. Null until the review day. */
    result: z.object({ periods: z.array(TeamTestPeriod) }).nullable(),
    /** `kept` or `reverted`. Null until decided. */
    decision: z.string().nullable(),
    reason: z.string().nullable(),
    otherCausesChecked: z.string().nullable(),
    decidedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "TeamTest" });
export type TeamTest = z.infer<typeof TeamTest>;

/** What an agent sends to start a team test. */
export const TeamTestCreate = z
  .object({
    businessFunctionId: Id,
    hypothesisId: Id,
    measureKey: Slug,
    change: z.string().trim().min(1).max(1000),
    startOn: CalendarDate,
    periodDays: Days,
    /** True for alternate periods: change, revert, change. */
    alternate: z.boolean().default(false),
  })
  .meta({ id: "TeamTestCreate" });
export type TeamTestCreate = z.infer<typeof TeamTestCreate>;
export type TeamTestCreateInput = z.input<typeof TeamTestCreate>;

/** What an agent sends to decide a team test. It names the other causes it checked. */
export const TeamTestDecide = z
  .object({
    decision: z.enum(["kept", "reverted"]),
    otherCausesChecked: z.string().trim().min(1).max(2000),
    reason: Reason,
  })
  .meta({ id: "TeamTestDecide" });
export type TeamTestDecide = z.infer<typeof TeamTestDecide>;

// ---- The record of decisions (PRD 4.11) ----

export const DECISION_KINDS = ["goal", "test", "team-test", "hypothesis", "change"] as const;
export const EFFECTS = ["helped", "hurt", "no-change"] as const;
/** The most characters of the title that one row of "Decisions from results" shows. */
export const DECISION_TITLE_MAX = 500;

/** One row of "Decisions from results". */
export const DecisionRow = z
  .object({
    kind: z.enum(DECISION_KINDS),
    /** The id of the goal, test, team test, hypothesis or change. */
    subjectId: Id,
    title: z.string().max(DECISION_TITLE_MAX),
    decidedOn: CalendarDate,
    decision: z.string(),
    /** The measure the decision is about. Null for a change that names none. */
    measureKey: Slug.nullable(),
    /** The median of the north star's measure over `decisionWindowDays` before the decision, and after it. */
    before: z.number().nullable(),
    after: z.number().nullable(),
    /** False until the days after the decision have settled. */
    settled: z.boolean(),
    /** Null until the comparison is settled. */
    effect: z.enum(EFFECTS).nullable(),
  })
  .meta({ id: "DecisionRow" });
export type DecisionRow = z.infer<typeof DecisionRow>;

/** "Decisions from results" of one function, with the two counts that say whether the loop works (PRD 4.11). */
export const DecisionList = z
  .object({
    items: z.array(DecisionRow),
    /** The count of decisions. */
    decisions: z.number().int().nonnegative(),
    /** The count of settled decisions that the north star's measure followed with a gain. */
    gains: z.number().int().nonnegative(),
    /** The days before and after each decision that the server compares. */
    windowDays: Days,
  })
  .meta({ id: "DecisionList" });
export type DecisionList = z.infer<typeof DecisionList>;
