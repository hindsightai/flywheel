import { rejectProjectScope } from "./retired-project-input";
import { z } from "zod";
import { Actor } from "./actors";
import { AttachedDocumentIds, TaskStatus } from "./tasks";
import { Id, Slug } from "../domain/slug";
import { ReasonLinkFields } from "./reason-link";

/**
 * How a routine starts.
 *
 * An interval is "every N minutes from the last firing". A cron expression is the five standard fields in a
 * named timezone, because "every weekday at 09:00" means nine in the morning where the company is — a
 * schedule that drifts by an hour twice a year is a schedule nobody trusts.
 */
export const IntervalSchedule = z.object({ kind: z.literal("interval"), everyMinutes: z.number().int().min(1).max(525_600) }).meta({ id: "IntervalSchedule" });
export const CronSchedule = z
  .object({ kind: z.literal("cron"), expression: z.string().min(1).max(100), timeZone: z.string().min(1).max(64).default("UTC") })
  .meta({ id: "CronSchedule" });
export const RoutineSchedule = z.discriminatedUnion("kind", [IntervalSchedule, CronSchedule]).meta({ id: "RoutineSchedule" });
export type RoutineSchedule = z.infer<typeof RoutineSchedule>;

export const ROUTINE_TRIGGER_KINDS = ["schedule", "public"] as const;
export const RoutineTriggerKind = z.enum(ROUTINE_TRIGGER_KINDS);
export type RoutineTriggerKind = z.infer<typeof RoutineTriggerKind>;

export const ROUTINE_RUN_TRIGGERS = ["schedule", "public", "manual", "test"] as const;
export const RoutineRunTrigger = z.enum(ROUTINE_RUN_TRIGGERS);
export type RoutineRunTrigger = z.infer<typeof RoutineRunTrigger>;

export const ROUTINE_RUN_OUTCOMES = ["materialised", "skipped", "refused"] as const;
export const RoutineRunOutcome = z.enum(ROUTINE_RUN_OUTCOMES);
export type RoutineRunOutcome = z.infer<typeof RoutineRunOutcome>;

/**
 * What starts a routine, as the product shows it.
 *
 * A public trigger carries its address — the `publicId` in the URL other people's systems post to — and
 * never its secret. The secret is shown once, when it is minted or rotated, and is a hash from then on.
 */
export const RoutineTrigger = z
  .object({
    id: Id,
    kind: RoutineTriggerKind,
    enabled: z.boolean(),
    schedule: RoutineSchedule.nullable(),
    /** In words, so nobody has to read cron to know when their routine runs. */
    describes: z.string(),
    nextDueAt: z.iso.datetime().nullable(),
    lastFiredAt: z.iso.datetime().nullable(),
    publicId: z.string().nullable(),
    /** The URL to post to. Null on a schedule trigger. */
    publicUrl: z.string().nullable(),
    secretRotatedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "RoutineTrigger" });
export type RoutineTrigger = z.infer<typeof RoutineTrigger>;

/** The secret, the once. Returned by create and by rotate, and never by a read. */
export const RoutineTriggerSecret = RoutineTrigger.extend({ secret: z.string() }).meta({ id: "RoutineTriggerSecret" });
export type RoutineTriggerSecret = z.infer<typeof RoutineTriggerSecret>;

export const RoutineTriggerCreate = z
  .object({ kind: RoutineTriggerKind, schedule: RoutineSchedule.nullable().default(null), enabled: z.boolean().default(true) })
  .meta({ id: "RoutineTriggerCreate" });
export type RoutineTriggerCreate = z.infer<typeof RoutineTriggerCreate>;

export const RoutineTriggerPatch = z
  .object({ schedule: RoutineSchedule.nullable().optional(), enabled: z.boolean().optional() })
  .meta({ id: "RoutineTriggerPatch" });
export type RoutineTriggerPatch = z.infer<typeof RoutineTriggerPatch>;

/** One firing, whether or not it produced anything. A fire that did nothing is still a run. */
export const RoutineRun = z
  .object({
    id: Id,
    routineId: Id,
    routineName: z.string(),
    triggerId: Id.nullable(),
    trigger: RoutineRunTrigger,
    outcome: RoutineRunOutcome,
    taskId: Id.nullable(),
    taskIdentifier: z.string().nullable(),
    /** Where the task it made is now. Null for a firing that made nothing. */
    taskStatus: TaskStatus.nullable(),
    /** What the agent wrote when it last finished the task. Null until an agent has finished once. */
    summary: z.string().nullable(),
    detail: z.string(),
    startedBy: Actor.nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "RoutineRun" });
export type RoutineRun = z.infer<typeof RoutineRun>;

export const RoutineRunList = z.object({ items: z.array(RoutineRun) }).meta({ id: "RoutineRunList" });
export type RoutineRunList = z.infer<typeof RoutineRunList>;

/** What a firing does while the last task the routine made is still open. */
export const RoutineOnOverlap = z.enum(["skip", "queue_one", "queue_all"]).meta({ id: "RoutineOnOverlap" });
export type RoutineOnOverlap = z.infer<typeof RoutineOnOverlap>;

/** What a routine does with the times it missed while it was off. `catch_up` fires up to 3 of them. */
export const RoutineOnMissed = z.enum(["skip", "catch_up"]).meta({ id: "RoutineOnMissed" });
export type RoutineOnMissed = z.infer<typeof RoutineOnMissed>;

/** A skill a routine names. Its description says when to use it. */
export const RoutineSkill = z
  .object({ id: Id, slug: z.string(), name: z.string(), description: z.string() })
  .meta({ id: "RoutineSkill" });
export type RoutineSkill = z.infer<typeof RoutineSkill>;

/** The slugs of the skills a routine names. Each is a skill of the function's team or an organization skill. */
const RoutineSkillSlugs = z.array(z.string().min(1).max(200)).max(20);

/**
 * A recurring piece of work, written once.
 *
 * In the company that is actually in daily use this is how most work starts, so the row carries what the
 * list needs to be scanned: who owns it, when it last ran and how that went.
 */
export const Routine = z
  .object({
    id: Id,
    name: z.string(),
    description: z.string(),
    instructions: z.string(),
    taskTitle: z.string(),
    agentId: Id.nullable(),
    agentName: z.string().nullable(),
    /** The function this routine runs for. Null for a routine written outside a function. */
    businessFunctionId: Id.nullable(),
    priority: z.number().int().min(0).max(4),
    enabled: z.boolean(),
    /** True when `onOverlap` is `skip`. Kept for readers written before the policy. */
    skipWhenOpen: z.boolean(),
    onOverlap: RoutineOnOverlap,
    onMissed: RoutineOnMissed,
    /** Skip a firing when no task of the routine's function changed since its last task. */
    skipWhenQuiet: z.boolean(),
    /**
     * Plan 2026-11-24, Part C: the key of a routine that the server keeps for every business function.
     * Nobody can delete a kept routine. Null for every other routine.
     */
    keptKey: z.string().nullable(),
    /** Plan 2026-11-24, Part B: the skills the routine gives to the run of its task, with the agent's own skills. */
    skills: z.array(RoutineSkill),
    /** The documents that each task of the routine gets as attached, in the order of the list. */
    documentIds: z.array(Id),
    triggers: z.array(RoutineTrigger),
    /** The last firing, so the list can say when and how it went without a second request. */
    lastRun: RoutineRun.nullable(),
    /** The soonest any of its enabled triggers is due. Null when nothing is scheduled. */
    nextDueAt: z.iso.datetime().nullable(),
    /** True when `nextDueAt` is more than 5 minutes in the past: the clock did not fire it. */
    late: z.boolean(),
    /** The due time it missed, when `late`. Null otherwise. */
    lateSince: z.iso.datetime().nullable(),
    revisionCount: z.number().int().positive(),
    createdBy: Actor.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Routine" });
export type Routine = z.infer<typeof Routine>;

export const RoutineList = z.object({ items: z.array(Routine) }).meta({ id: "RoutineList" });
export type RoutineList = z.infer<typeof RoutineList>;

const RoutineCreateShape = z
  .object({
    name: z.string().min(1).max(120),
    description: z.string().max(5000).default(""),
    instructions: z.string().max(50_000).default(""),
    /** `{date}`, `{time}` and `{name}` are substituted, so a month of runs does not read as one repeated line. */
    taskTitle: z.string().min(1).max(200),
    agentId: Id.nullable().default(null),
    /**
     * The function this routine runs for, when a solution made it.
     *
     * It holds the routine back while that function is still setting up. Null for a routine somebody wrote by
     * hand, which answers to nobody and runs on its clock.
     */
    businessFunctionId: Id.nullable().default(null),
    priority: z.number().int().min(0).max(4).default(0),
    enabled: z.boolean().default(true),
    /** Read only when `onOverlap` is absent: on is `skip`, off is `queue_all`. */
    skipWhenOpen: z.boolean().default(true),
    onOverlap: RoutineOnOverlap.optional(),
    onMissed: RoutineOnMissed.default("skip"),
    skipWhenQuiet: z.boolean().default(false),
    /** The slugs of the skills the routine gives to the run of its task. */
    skills: RoutineSkillSlugs.default([]),
    /** The documents that each task of the routine gets as attached. */
    documentIds: AttachedDocumentIds.default([]),
    /** Created with its first trigger, so a routine is never a definition with no way to start. */
    trigger: RoutineTriggerCreate.nullable().default(null),
    /** Part 6, Task 6.2: why the team needs the routine. An agent must give one. The progress route lists it. */
    reason: z.string().trim().min(1).max(1000).optional(),
  });
export const RoutineCreate = rejectProjectScope(RoutineCreateShape, "projectId").meta({ id: "RoutineCreate" });
export type RoutineCreate = z.infer<typeof RoutineCreate>;

const RoutinePatchShape = z
  .object({
    name: z.string().min(1).max(120).optional(),
    description: z.string().max(5000).optional(),
    instructions: z.string().max(50_000).optional(),
    taskTitle: z.string().min(1).max(200).optional(),
    agentId: Id.nullable().optional(),
    priority: z.number().int().min(0).max(4).optional(),
    enabled: z.boolean().optional(),
    /** Read only when `onOverlap` is absent: on is `skip`, off is `queue_all`. */
    skipWhenOpen: z.boolean().optional(),
    onOverlap: RoutineOnOverlap.optional(),
    onMissed: RoutineOnMissed.optional(),
    skipWhenQuiet: z.boolean().optional(),
    /** The slugs of the skills the routine gives to its task's run. The list replaces the whole list. */
    skills: RoutineSkillSlugs.optional(),
    /** The documents that each task of the routine gets as attached. The list replaces the whole list. */
    documentIds: AttachedDocumentIds.optional(),
    /** A new clock for the routine's one schedule trigger. A routine with no schedule trigger, or with two, is refused. */
    schedule: RoutineSchedule.optional(),
    /** Explicit opt-in for the single schedule. Independent of manual and public triggers. */
    scheduleEnabled: z.boolean().optional(),
    /** The sentence that goes on the revision this patch writes. An agent must give it: it is the reason for the change. */
    summary: z.string().max(500).optional(),
    /** PRD 4.11: the hypothesis, goal or test the change names as its reason. */
    ...ReasonLinkFields,
  });
export const RoutinePatch = rejectProjectScope(RoutinePatchShape, "projectId").meta({ id: "RoutinePatch" });
export type RoutinePatch = z.infer<typeof RoutinePatch>;

/**
 * Task 8.2: what one coming fire does under the routine's policy.
 *
 * `runs` makes a task. `skipped_if_open` makes one only if the task before it is closed by then. `off` makes none
 * while the routine is off.
 */
export const RoutineFireOutcome = z.enum(["runs", "skipped_if_open", "off"]).meta({ id: "RoutineFireOutcome" });
export type RoutineFireOutcome = z.infer<typeof RoutineFireOutcome>;

/** The next fires of every enabled clock on a routine, soonest first. */
export const RoutineNextFires = z
  .object({ items: z.array(z.object({ at: z.iso.datetime(), triggerId: Id, outcome: RoutineFireOutcome })) })
  .meta({ id: "RoutineNextFires" });
export type RoutineNextFires = z.infer<typeof RoutineNextFires>;

/** Every version of the definition, so a change can be undone. */
export const RoutineRevision = z
  .object({ revisionNumber: z.number().int().positive(), definition: z.record(z.string(), z.unknown()), summary: z.string().nullable(), author: Actor.nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "RoutineRevision" });
export type RoutineRevision = z.infer<typeof RoutineRevision>;

export const RoutineRevisionList = z.object({ items: z.array(RoutineRevision) }).meta({ id: "RoutineRevisionList" });
export type RoutineRevisionList = z.infer<typeof RoutineRevisionList>;

/** What a fire did. `test` fires materialise nothing by design, so somebody can prove the wiring works first. */
export const RoutineFireResult = z.object({ run: RoutineRun }).meta({ id: "RoutineFireResult" });
export type RoutineFireResult = z.infer<typeof RoutineFireResult>;

export const RoutineFolderCreate = z.object({ name: z.string().min(1).max(80), slug: Slug.optional() }).meta({ id: "RoutineFolderCreate" });
export type RoutineFolderCreate = z.infer<typeof RoutineFolderCreate>;
