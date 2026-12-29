import { KickoffPath } from "./kickoff-path";
import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { RESULT_AFTER_HOURS_MAX, PacingChange, PacingSettings } from "./pacing";

export const BUSINESS_FUNCTION_STATUSES = ["setting_up", "running", "paused"] as const;
export const BusinessFunctionStatus = z.enum(BUSINESS_FUNCTION_STATUSES);
export type BusinessFunctionStatus = z.infer<typeof BusinessFunctionStatus>;

/** The seven traits, in the order the spec names them. A screen reads a trait; no screen reads a preset name. */
export const TRAIT_NAMES = ["reviewableOutput", "owedToAPerson", "hasStages", "waitsOutside", "hasWindow", "hasArms", "manyInstances"] as const;
export type TraitName = (typeof TRAIT_NAMES)[number];

/**
 * Seven yes or no answers about the work a function does.
 *
 * Four teams need four different screens, and the fifth customer would break a fourth named kind of work. So
 * the database holds the answers and the screen reads them: a screen asks whether `reviewableOutput` is yes, and
 * never whether the work is an artifact.
 */
export const FunctionTraits = z
  .object({
    /** Is there something to look at before it goes out? Draws the gallery and the player. */
    reviewableOutput: z.boolean().default(false),
    /** Is a named person holding this up? Draws the Waiting on you queue. */
    owedToAPerson: z.boolean().default(false),
    /** Does the work move through steps? Draws the board columns. */
    hasStages: z.boolean().default(false),
    /** Does it wait on somebody outside the company? Draws a waiting-on column and a chase button. */
    waitsOutside: z.boolean().default(false),
    /** Is there a clock on it? Draws "9 days late", and time to resolve. */
    hasWindow: z.boolean().default(false),
    /** Does the team test what it tries? The server keeps the tests, and the team compares the values of a choice side by side, with sample sizes. */
    hasArms: z.boolean().default(false),
    /** Are there hundreds, all alike? Draws a list instead of a gallery. */
    manyInstances: z.boolean().default(false),
  })
  .meta({ id: "FunctionTraits" });
export type FunctionTraits = z.infer<typeof FunctionTraits>;

/** Every trait false: what a function gets when the caller names none. */
export const NO_TRAITS: FunctionTraits = FunctionTraits.parse({});

export const FIELD_KINDS = ["text", "number", "date", "money", "file", "boolean"] as const;
export const FieldKind = z.enum(FIELD_KINDS);
export type FieldKind = z.infer<typeof FieldKind>;

/**
 * One field of a type's own field list.
 *
 * A `short_video` holds a duration and a sha256; an `invoice` holds a vendor, an amount and a due date. These do
 * not overlap, so the fields are data a work item carries rather than columns, and a new type needs no migration.
 */
export const DeliverableField = z
  .object({
    name: Slug,
    label: z.string().trim().min(1).max(120).optional(),
    meaning: z.string().trim().min(1).max(500).optional(),
    kind: FieldKind.default("text"),
    required: z.boolean().default(false),
    /**
     * True for the field that says which thing a work item is about, such as a card's competitor.
     *
     * A type keeps one open work item per value. Filing a second one with the same value updates the first.
     */
    identity: z.boolean().default(false),
    /**
     * True for a field that records a choice the team made, such as a video's hook.
     *
     * A reading of the deliverable copies each choice into the fact's dimensions, so a number can be split by it.
     */
    choice: z.boolean().default(false),
  })
  .meta({ id: "DeliverableField" });
export type DeliverableField = z.infer<typeof DeliverableField>;

/** A type's field list. At most one field is the identity, so one value names one open work item. */
export const DeliverableFields = z
  .array(DeliverableField)
  .max(60)
  .refine((fields) => fields.filter((field) => field.identity).length <= 1, "Mark at most one field as the identity");

/**
 * The one file a type delivers, when it delivers one: a video or a picture. Each version of its deliverable names that
 * file, a sign-off needs it, and the publish step uploads only the approved file. Null for a type that delivers text.
 * A type declares it. Nothing infers it from a field (MYORGA-818).
 */
export const DeliverableMedia = z.enum(["video", "image", "audio", "file"]);
export type DeliverableMedia = z.infer<typeof DeliverableMedia>;

export const DeliverableType = z
  .object({
    id: Id,
    businessFunctionId: Id,
    key: Slug,
    label: z.string(),
    fields: z.array(DeliverableField),
    activeVersion: z.number().int().positive().optional(),
    /** The act that finishes one, such as `publish`. Null for a type nothing completes. */
    completedBy: z.string().nullable(),
    /** The one file the type delivers. Null for a type that delivers text. */
    deliverableMedia: DeliverableMedia.nullable(),
    /** This type's own size limit, in bytes. Null leaves the deliverable ceiling in place. */
    maxBytes: z.number().int().positive().nullable(),
    /** True for what leaves the company. False for a type the function only tracks. */
    isDeliverable: z.boolean(),
    /** The stages one of this type moves through. Null for a type with no stages. The Work page draws a lane per stage. */
    pipelineId: Id.nullable(),
    /** The hours after a work product goes out before its result can be read. Null when the type does not say. */
    resultAfterHours: z.number().int().nonnegative().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "DeliverableType" });
export type DeliverableType = z.infer<typeof DeliverableType>;

export const DeliverableTypeCreate = z
  .object({
    key: Slug,
    label: z.string().trim().min(1).max(120),
    fields: DeliverableFields.default([]),
    completedBy: z.string().max(60).nullable().default(null),
    /** The one file the type delivers. Null for a type that delivers text. */
    deliverableMedia: DeliverableMedia.nullable().default(null),
    maxBytes: z.number().int().positive().nullable().default(null),
    isDeliverable: z.boolean().default(true),
    /** The hours after a work product goes out before its result can be read. Null when the type does not say. */
    resultAfterHours: z.number().int().nonnegative().max(RESULT_AFTER_HOURS_MAX).nullable().default(null),
    /** Task G1: the hours after one goes out at which its result is read, one check for each. Null reads once, at `resultAfterHours`. */
    resultReadsAtHours: z.array(z.number().int().positive().max(RESULT_AFTER_HOURS_MAX)).max(6).nullable().optional(),
    /** Part 6, Task 6.2: why the team needs the type. An agent must give one. The progress route lists it. */
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .meta({ id: "DeliverableTypeCreate" });
export type DeliverableTypeCreate = z.infer<typeof DeliverableTypeCreate>;
export type DeliverableTypeCreateInput = z.input<typeof DeliverableTypeCreate>;

export const COMMITMENT_KINDS = ["clock_slot", "rate", "response_window"] as const;
export const CommitmentKind = z.enum(COMMITMENT_KINDS);
export type CommitmentKind = z.infer<typeof CommitmentKind>;

/** A time of day, as `08:00`. What a `clock_slot` promise is made of. */
export const ClockTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "Use a time of day, such as 08:00");

/** A calendar day, as `2026-10-28`. The shape alone lets `2026-13-45` through, so the day is rebuilt and compared. */
export const CalendarDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a day, such as 2026-10-28")
  .refine((day) => {
    const at = new Date(`${day}T00:00:00Z`);
    const pad = (n: number) => String(n).padStart(2, "0");
    return !Number.isNaN(at.getTime()) && `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}` === day;
  }, "Use a day that exists, such as 2026-10-28");

/**
 * What a function promises: the timing, and the cap on work in progress.
 *
 * One shape with a `kind`, not three. Every screen that asks what a function promises reads all three shapes,
 * and the cap applies to all three. The fields the kind does not use are null.
 */
export const Commitment = z
  .object({
    id: Id,
    businessFunctionId: Id,
    kind: CommitmentKind,
    /** `clock_slot`: the times work goes out. Empty for the other two kinds. */
    times: z.array(ClockTime),
    /** `clock_slot`: the zone those times are read in. */
    timezone: z.string().nullable(),
    /** `rate`: how many per period. */
    count: z.number().int().positive().nullable(),
    /** `rate`: the period those go in. */
    periodMinutes: z.number().int().positive().nullable(),
    /** `response_window`: how long after something happens the answer is owed. */
    withinMinutes: z.number().int().positive().nullable(),
    /** How many finished items may wait at once. Null is no cap. */
    wipCap: z.number().int().positive().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Commitment" });
export type Commitment = z.infer<typeof Commitment>;

export const CommitmentUpsert = z
  .object({
    kind: CommitmentKind,
    times: z.array(ClockTime).max(48).default([]),
    timezone: z.string().max(60).nullable().default(null),
    count: z.number().int().positive().max(100_000).nullable().default(null),
    periodMinutes: z.number().int().positive().max(525_600).nullable().default(null),
    withinMinutes: z.number().int().positive().max(525_600).nullable().default(null),
    wipCap: z.number().int().positive().max(100_000).nullable().default(null),
  })
  .meta({ id: "CommitmentUpsert" });
export type CommitmentUpsert = z.infer<typeof CommitmentUpsert>;
export type CommitmentUpsertInput = z.input<typeof CommitmentUpsert>;

/**
 * set_cadence: the lead of a function sets its promise, with the reason.
 *
 * An entry may leave the cadence to the person. The lead reads the person's answer and sets the promise here.
 */
export const CommitmentSet = z
  .object({
    businessFunctionId: Id,
    commitment: CommitmentUpsert,
    reason: z.string().min(1).max(1000),
  })
  .meta({ id: "CommitmentSet" });
export type CommitmentSet = z.infer<typeof CommitmentSet>;

export const COMMITMENT_SLOT_STATUSES = ["filled", "skipped"] as const;
export const CommitmentSlotStatus = z.enum(COMMITMENT_SLOT_STATUSES);
export type CommitmentSlotStatus = z.infer<typeof CommitmentSlotStatus>;

/** One clock slot that passed. A skipped slot carries its reason and is never made up. */
export const CommitmentSlot = z
  .object({
    id: Id,
    businessFunctionId: Id,
    slotAt: z.iso.datetime(),
    status: CommitmentSlotStatus,
    taskId: Id.nullable(),
    reason: z.string(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "CommitmentSlot" });
export type CommitmentSlot = z.infer<typeof CommitmentSlot>;

/** One slot as the function page shows it: the slot, and the title of the task that filled it. */
export const CommitmentSlotView = CommitmentSlot.extend({ taskTitle: z.string().nullable() }).meta({ id: "CommitmentSlotView" });
export type CommitmentSlotView = z.infer<typeof CommitmentSlotView>;

/**
 * One day of clock slots, and the record since the first slot passed.
 *
 * The day is read in the commitment's timezone, so a slot at 18:00 Chicago sits on the Chicago day it names.
 * `since` is null until a slot has passed, and the totals count every slot since then, on this day or not.
 */
export const CommitmentSlotDay = z
  .object({
    day: CalendarDay,
    timezone: z.string(),
    slots: z.array(CommitmentSlotView),
    since: z.iso.datetime().nullable(),
    totals: z.object({ skipped: z.number().int().nonnegative(), filled: z.number().int().nonnegative() }),
  })
  .meta({ id: "CommitmentSlotDay" });
export type CommitmentSlotDay = z.infer<typeof CommitmentSlotDay>;

export const CommitmentSlotRecord = z
  .object({
    slotAt: z.iso.datetime(),
    status: CommitmentSlotStatus,
    taskId: Id.nullable().default(null),
    reason: z.string().max(500).default(""),
  })
  .meta({ id: "CommitmentSlotRecord" });
export type CommitmentSlotRecord = z.infer<typeof CommitmentSlotRecord>;
export type CommitmentSlotRecordInput = z.input<typeof CommitmentSlotRecord>;

const FunctionName = z.string().trim().min(1).max(120);

/**
 * Part 1: the moments a person gains confidence in the team, in the order they come. The product records the first
 * time each function reaches each one. Spec section 7.
 */
export const MILESTONE_KEYS = ["installed", "first_finding", "plan_written", "plan_accepted", "first_published"] as const;
export const MilestoneKey = z.enum(MILESTONE_KEYS);
export type MilestoneKey = z.infer<typeof MilestoneKey>;

/** The first time a function reached a milestone. */
export const FunctionMilestone = z.object({ key: MilestoneKey, reachedAt: z.iso.datetime() }).meta({ id: "FunctionMilestone" });
export type FunctionMilestone = z.infer<typeof FunctionMilestone>;

/** Part 3: where a getting-started step stands. A step with no row yet is `not_started`. */
export const GETTING_STARTED_STEP_STATUSES = ["done", "open", "not_started"] as const;
export const GettingStartedStepStatus = z.enum(GETTING_STARTED_STEP_STATUSES);
export type GettingStartedStepStatus = z.infer<typeof GettingStartedStepStatus>;

/** Part 3: one getting-started step of a function, with the task the lead got for it. */
export const FunctionGettingStartedStep = z
  .object({
    key: z.string(),
    goal: z.string(),
    status: GettingStartedStepStatus,
    /** The step's task. Null before the step opens, or when the step opened without one. */
    taskId: Id.nullable(),
    taskIdentifier: z.string().nullable(),
    taskTitle: z.string().nullable(),
    doneAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "FunctionGettingStartedStep" });
export type FunctionGettingStartedStep = z.infer<typeof FunctionGettingStartedStep>;

export const ReviewedDecision = z.object({
  summary: z.string(), documentId: z.uuid(), revisionId: z.uuid(), revisionNumber: z.number().int().positive(),
});

export const FunctionDashboardLifecycle = z.object({
  reviewedDecision: ReviewedDecision.optional(),
  delivery:z.object({
    /** Exhausted reply: null for the task itself, otherwise the viewer’s private Inbox thread. */
    followUpThread: Id.nullish(),
    identifier:z.string(), title:z.string(), phase:z.enum(["working","responding","missingDisposition","reviewing","changes","unresolved","accepted","blocked","queued"]),
    outputs:z.array(z.object({key:z.string(),title:z.string(),workProductId:Id.nullable()}))
  }).optional(),
  /** The plan task can keep running during setup after the decision has closed. */
  assignment: z.object({ brief: z.string().nullable().optional(), identifier: z.string(), title: z.string(), status: z.string() }).optional(),
  setupTaskId: Id.optional(),
  introductionTaskId: Id.optional(),
  leadQueued: z.literal(true).optional(),
  businessFunctionId: Id,
  phase: z.enum(["kickoff", "ongoing"]),
  lead: z.object({ id: Id, name: z.string() }).nullable(),
  firstDelivery: z.string().nullable(),
  currentTask: z.object({ id: Id, identifier: z.string(), title: z.string() }).nullable(),
  steps: z.array(FunctionGettingStartedStep),
  findings: z.array(z.object({ documentId: Id, title: z.string(), taskIdentifier: z.string() })),
  plan: z.object({
    excerpt: z.string().optional(),
    documentId: Id.nullable(), taskIdentifier: z.string().nullable(), status: z.enum(["preparing", "draft", "awaiting_approval", "accepted", "optional"]), acceptedAt: z.iso.datetime().nullable(),
  }),
  requests: z.array(z.object({ id: Id, title: z.string(), verb: z.enum(["answer", "approve"]), taskIdentifier: z.string(), inboxItem: z.string() })),
  startedWork: z.object({ kind: z.enum(["task", "work_product"]), id: Id, at: z.iso.datetime() }).nullable(),
}).meta({ id: "FunctionDashboardLifecycle" });
export type FunctionDashboardLifecycle = z.infer<typeof FunctionDashboardLifecycle>;

export const BusinessFunction = z
  .object({
    id: Id,
    companyId: Id,
    /** One team owns a function. */
    teamId: Id,
    name: FunctionName,
    /** Immutable, unique per company. */
    slug: Slug,
    /** Which solution it came from. */
    solutionKey: z.string(),
    lookbacksEnabled: z.boolean().optional(),
    status: BusinessFunctionStatus,
    /** Its stages, as a pipeline. Null until the stages exist. */
    pipelineId: Id.nullable(),
    traits: FunctionTraits,
    /** The types it tracks and produces. */
    deliverableTypes: z.array(DeliverableType),
    /** What it promises. Null for a function that promises nothing yet. */
    commitment: Commitment.nullable(),
    /** The task that holds the function's standing instructions. The board does not show it. Null when it has none. */
    standingTaskId: Id.nullable(),
    /** The agent that leads the function. Null when the function has no lead yet. */
    leadAgentId: z.uuid().nullable(),
    /** Part 1: the milestones the function reached, the first time each, oldest first. */
    milestones: z.array(FunctionMilestone),
    /** Part 3: the steps the entry declares, in its order. Empty when the entry declares none. */
    gettingStarted: z.array(FunctionGettingStartedStep),
    /** The pacing settings in effect: the function's values over the organization's over the defaults. */
    pacing: PacingSettings,
    /** The agent that reads the results of the function's work. Null means the lead reads them. */
    resultReaderAgentId: Id.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "BusinessFunction" });
export type BusinessFunction = z.infer<typeof BusinessFunction>;

export const BusinessFunctionList = z.object({ items: z.array(BusinessFunction) }).meta({ id: "BusinessFunctionList" });
export type BusinessFunctionList = z.infer<typeof BusinessFunctionList>;

/**
 * A function, its types and its promise, in one write.
 *
 * Instantiating a solution makes all three, and a function with no type is one no work item can name. So they
 * arrive together rather than as three calls a caller can stop halfway through.
 */
export const BusinessFunctionCreate = z
  .object({
    teamId: Id,
    name: FunctionName,
    slug: Slug,
    solutionKey: z.string().max(120).default(""),
    kickoffPath: KickoffPath.optional(),
    lookbacksEnabled: z.boolean().nullable().optional(),
    status: BusinessFunctionStatus.default("setting_up"),
    pipelineId: Id.nullable().default(null),
    traits: FunctionTraits.default(NO_TRAITS),
    deliverableTypes: z.array(DeliverableTypeCreate).max(20).default([]),
    commitment: CommitmentUpsert.nullable().default(null),
  })
  .meta({ id: "BusinessFunctionCreate" });
export type BusinessFunctionCreate = z.infer<typeof BusinessFunctionCreate>;
export type BusinessFunctionCreateInput = z.input<typeof BusinessFunctionCreate>;

export const BusinessFunctionPatch = z
  .object({
    teamId: Id.optional(),
    kickoffPath: KickoffPath.optional(),
    lookbacksEnabled: z.boolean().nullable().optional(),
    name: FunctionName.optional(),
    status: BusinessFunctionStatus.optional(),
    pipelineId: Id.nullable().optional(),
    /** The whole set of seven, replaced. A function can differ from the preset it came from. */
    traits: FunctionTraits.optional(),
    /** The promise, replaced. Null takes it away. */
    commitment: CommitmentUpsert.nullable().optional(),
    /** Some of the pacing settings. Each one is written over the stored values. The others stay. */
    pacing: PacingChange.optional(),
    /** The agent of the function's team that reads results. Null gives the job back to the lead. */
    resultReaderAgentId: Id.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "BusinessFunctionPatch" });
export type BusinessFunctionPatch = z.infer<typeof BusinessFunctionPatch>;

const definitionEdit = z.object({
  typeId:Id, expectedVersion:z.number().int().positive(), reason:z.string().trim().min(1).max(1000),
  requiredSkills:z.array(z.object({skillId:Id,versionId:Id})).max(32).optional(),
  fields:DeliverableFields.refine(fields => new Set(fields.map(f => f.name)).size === fields.length,"Each field needs a distinct key"),
});
export const ChangeWorkDefinition = z.discriminatedUnion("action",[
  definitionEdit.extend({action:z.literal("preview")}).strict(),
  definitionEdit.extend({action:z.literal("apply")}).strict(),
  z.strictObject({action:z.literal("read"),typeId:Id,version:z.number().int().positive().optional()}),
  z.strictObject({action:z.literal("adopt_policy"),typeId:Id,expectedVersion:z.number().int().positive(),policyId:Id,stageId:Id,
    items:z.array(z.strictObject({id:Id,previousPolicyId:Id.nullable()})).min(1).max(100),reason:z.string().trim().min(1).max(1000)}),
  z.strictObject({action:z.literal("migrate"),typeId:Id,expectedVersion:z.number().int().positive(),reason:z.string().trim().min(1).max(1000),
    items:z.array(z.strictObject({id:Id,fromVersion:z.number().int().positive(),values:z.record(z.string(),z.unknown())})).min(1).max(100)}),
]);
export type ChangeWorkDefinition = z.infer<typeof ChangeWorkDefinition>;
