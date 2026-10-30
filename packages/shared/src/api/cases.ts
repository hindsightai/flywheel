import { z } from "zod";
import { Actor } from "./actors";
import { Label } from "./attachments";
import { Id, Slug } from "../domain/slug";

export const CASE_STATUSES = ["open", "resolved", "cancelled"] as const;
export const CaseStatus = z.enum(CASE_STATUSES);
export type CaseStatus = z.infer<typeof CaseStatus>;

export const CASE_EVENT_KINDS = ["created", "transitioned", "claimed", "released", "blocked", "unblocked", "resolved", "reopened", "note", "automation", "linked", "unlinked"] as const;
export const CaseEventKind = z.enum(CASE_EVENT_KINDS);
export type CaseEventKind = z.infer<typeof CaseEventKind>;

export const AUTOMATION_OUTCOMES = ["ran", "skipped", "failed"] as const;
export const AutomationOutcome = z.enum(AUTOMATION_OUTCOMES);
export type AutomationOutcome = z.infer<typeof AutomationOutcome>;

/**
 * What happens when a case arrives in a stage.
 *
 * One kind, and it is the one this product can keep honestly: create a task, assigned to the stage's owner,
 * through the same code path that materialises a routine's task. Paperclip's other automations need its LLM
 * pipeline, which D5 keeps out — and an automation that claimed to do something it cannot would be worse
 * than none.
 */
export const StageAutomation = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("none") }),
    z.object({
      kind: z.literal("create_task"),
      taskTitle: z.string().min(1).max(200),
      instructions: z.string().max(50_000).default(""),
      /** `stage_owner` follows the stage's owner, so reassigning the stage moves the work with it. */
      assignTo: z.union([z.literal("stage_owner"), z.literal("nobody"), Id]).default("stage_owner"),
    }),
  ])
  .meta({ id: "StageAutomation" });
export type StageAutomation = z.infer<typeof StageAutomation>;

/**
 * What a work item asks a person for.
 *
 * Two verbs and no more. `decide` carries the options a person picks from; `do` carries the job handed to them,
 * such as signing in to an account. Setup is work items in the normal queue, so the question lives here rather
 * than in a wizard of its own.
 */
export const CaseAsk = z
  .discriminatedUnion("verb", [
    z.object({
      verb: z.literal("decide"),
      options: z
        .array(z.object({ key: Slug, label: z.string().min(1).max(200), detail: z.string().max(2000).default("") }))
        .min(1)
        .max(20),
    }),
    z.object({ verb: z.literal("do"), instruction: z.string().min(1).max(5000), confirmLabel: z.string().min(1).max(60) }),
  ])
  .meta({ id: "CaseAsk" });
export type CaseAsk = z.infer<typeof CaseAsk>;

/**
 * What a person sends back to a work item that asks them something.
 *
 * One shape for both verbs. One route answers both, and the server knows which verb the work item carries.
 * A `decide` ask needs `optionKey`, and takes one of the keys it offered. A `do` ask needs `confirmed`, which
 * is the person saying they did the thing. The note goes on the timeline either way.
 */
export const CaseAnswer = z
  .object({
    /** The option the person picked. Needed by a `decide` ask and ignored by a `do` ask. */
    optionKey: Slug.optional(),
    /** The person did it. Needed by a `do` ask and ignored by a `decide` ask. */
    confirmed: z.boolean().optional(),
    /** The person will not do it. The team carries on without it. A `do` ask only. */
    declined: z.boolean().optional(),
    /** What the person wants on the record with the answer. */
    note: z.string().max(5000).default(""),
  })
  .meta({ id: "CaseAnswer" });
export type CaseAnswer = z.infer<typeof CaseAnswer>;
export type CaseAnswerInput = z.input<typeof CaseAnswer>;

/**
 * The party outside the company a work item waits on.
 *
 * The words whoever handed the work over used: a team at a customer, an auditor, a bank. There is no row to
 * point at, because the party is outside the company.
 */
export const WaitingParty = z.string().trim().min(1).max(200);

/** One field of a pipeline's intake form. */
export const IntakeField = z
  .object({
    key: Slug,
    label: z.string().min(1).max(120),
    kind: z.enum(["text", "number", "choice"]).default("text"),
    required: z.boolean().default(false),
    options: z.array(z.string().min(1).max(120)).max(50).default([]),
  })
  .meta({ id: "IntakeField" });
export type IntakeField = z.infer<typeof IntakeField>;

export const PipelineStage = z
  .object({
    id: Id,
    key: Slug,
    name: z.string(),
    description: z.string(),
    position: z.number().int(),
    ownerAgentId: Id.nullable(),
    ownerAgentName: z.string().nullable(),
    automation: StageAutomation,
    isTerminal: z.boolean(),
    slaMinutes: z.number().int().positive().nullable(),
    /** How many open cases are sitting here. What the pipeline page is read for. */
    openCount: z.number().int().nonnegative(),
  })
  .meta({ id: "PipelineStage" });
export type PipelineStage = z.infer<typeof PipelineStage>;

export const PipelineStageCreate = z
  .object({
    key: Slug,
    name: z.string().min(1).max(120),
    description: z.string().max(2000).default(""),
    position: z.number().int().min(0).default(0),
    ownerAgentId: Id.nullable().default(null),
    automation: StageAutomation.default({ kind: "none" }),
    isTerminal: z.boolean().default(false),
    slaMinutes: z.number().int().positive().max(525_600).nullable().default(null),
  })
  .meta({ id: "PipelineStageCreate" });
export type PipelineStageCreate = z.infer<typeof PipelineStageCreate>;

export const PipelineStagePatch = z
  .object({
    name: z.string().min(1).max(120).optional(),
    description: z.string().max(2000).optional(),
    position: z.number().int().min(0).optional(),
    ownerAgentId: Id.nullable().optional(),
    automation: StageAutomation.optional(),
    isTerminal: z.boolean().optional(),
    slaMinutes: z.number().int().positive().max(525_600).nullable().optional(),
  })
  .meta({ id: "PipelineStagePatch" });
export type PipelineStagePatch = z.infer<typeof PipelineStagePatch>;

/**
 * An edge somebody drew. A move along one that is not here is refused.
 *
 * An edge says where work may go and nothing about who may send it. P5 moved that question to the `stops`
 * table, which holds one setting per act rather than a flag per edge.
 */
export const PipelineTransition = z.object({ fromStageId: Id, toStageId: Id }).meta({ id: "PipelineTransition" });
export type PipelineTransition = z.infer<typeof PipelineTransition>;

/**
 * The whole set at once.
 *
 * A pipeline's transitions are a graph, and a graph is edited as a graph: adding one edge at a time means
 * every intermediate state is a pipeline somebody could be routing work through, and half of them are wrong.
 */
export const PipelineTransitionsPut = z.object({ transitions: z.array(PipelineTransition).max(400) }).meta({ id: "PipelineTransitionsPut" });
export type PipelineTransitionsPut = z.infer<typeof PipelineTransitionsPut>;

export const Pipeline = z
  .object({
    id: Id,
    key: Slug,
    name: z.string(),
    description: z.string(),
    enabled: z.boolean(),
    intakeForm: z.array(IntakeField),
    stages: z.array(PipelineStage),
    transitions: z.array(PipelineTransition),
    openCaseCount: z.number().int().nonnegative(),
    createdBy: Actor.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Pipeline" });
export type Pipeline = z.infer<typeof Pipeline>;

export const PipelineList = z.object({ items: z.array(Pipeline) }).meta({ id: "PipelineList" });
export type PipelineList = z.infer<typeof PipelineList>;

export const PipelineCreate = z
  .object({
    key: Slug,
    name: z.string().min(1).max(120),
    description: z.string().max(5000).default(""),
    intakeForm: z.array(IntakeField).max(40).default([]),
    /** Created with its stages, because a pipeline with none is a pipeline nothing can enter. */
    stages: z.array(PipelineStageCreate).max(40).default([]),
  })
  .meta({ id: "PipelineCreate" });
export type PipelineCreate = z.infer<typeof PipelineCreate>;

export const PipelinePatch = z
  .object({ name: z.string().min(1).max(120).optional(), description: z.string().max(5000).optional(), enabled: z.boolean().optional(), intakeForm: z.array(IntakeField).max(40).optional() })
  .meta({ id: "PipelinePatch" });
export type PipelinePatch = z.infer<typeof PipelinePatch>;

/** How a pipeline is doing: per stage, how many are open, how long the oldest has waited, and how many are late. */
export const PipelineHealth = z
  .object({
    pipelineId: Id,
    stages: z.array(
      z.object({
        stageId: Id,
        stageName: z.string(),
        openCount: z.number().int().nonnegative(),
        oldestEnteredAt: z.iso.datetime().nullable(),
        /** Open cases past the stage's SLA. Zero where the stage has none. */
        overdueCount: z.number().int().nonnegative(),
        blockedCount: z.number().int().nonnegative(),
      }),
    ),
  })
  .meta({ id: "PipelineHealth" });
export type PipelineHealth = z.infer<typeof PipelineHealth>;

export const CaseEvent = z
  .object({ id: Id, kind: CaseEventKind, data: z.record(z.string(), z.unknown()), actor: Actor.nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "CaseEvent" });
export type CaseEvent = z.infer<typeof CaseEvent>;

export const CaseEventList = z.object({ items: z.array(CaseEvent) }).meta({ id: "CaseEventList" });
export type CaseEventList = z.infer<typeof CaseEventList>;

export const CaseBlocker = z
  .object({ id: Id, cause: z.string(), detail: z.string(), since: z.iso.datetime(), resolvedAt: z.iso.datetime().nullable(), createdBy: Actor.nullable() })
  .meta({ id: "CaseBlocker" });
export type CaseBlocker = z.infer<typeof CaseBlocker>;

export const CaseBlockerList = z.object({ items: z.array(CaseBlocker) }).meta({ id: "CaseBlockerList" });
export type CaseBlockerList = z.infer<typeof CaseBlockerList>;

export const CaseBlockerCreate = z.object({ cause: z.string().min(1).max(60), detail: z.string().max(2000).default("") }).meta({ id: "CaseBlockerCreate" });
export type CaseBlockerCreate = z.infer<typeof CaseBlockerCreate>;

export const CaseTaskLink = z
  .object({
    taskId: Id,
    taskIdentifier: z.string(),
    taskTitle: z.string(),
    taskStatus: z.string(),
    role: z.enum(["work", "output"]),
    /** Who has the task. The board puts this face on the card. */
    assignee: Actor.nullable(),
    /** Why the task stopped, in the words the agent wrote. Null while it moves. */
    blocked: z.object({ code: z.string(), params: z.record(z.string(), z.unknown()) }).nullable(),
  })
  .meta({ id: "CaseTaskLink" });
export type CaseTaskLink = z.infer<typeof CaseTaskLink>;

export const AutomationExecution = z
  .object({ id: Id, stageId: Id.nullable(), stageName: z.string().nullable(), outcome: AutomationOutcome, detail: z.string(), taskId: Id.nullable(), taskIdentifier: z.string().nullable(), attempt: z.number().int().positive(), createdAt: z.iso.datetime() })
  .meta({ id: "AutomationExecution" });
export type AutomationExecution = z.infer<typeof AutomationExecution>;

export const AutomationExecutionList = z.object({ items: z.array(AutomationExecution) }).meta({ id: "AutomationExecutionList" });
export type AutomationExecutionList = z.infer<typeof AutomationExecutionList>;

export const Case = z
  .object({
    id: Id,
    identifier: z.string(),
    title: z.string(),
    description: z.string(),
    fields: z.record(z.string(), z.unknown()),
    status: CaseStatus,
    priority: z.number().int().min(0).max(4),
    pipelineId: Id.nullable(),
    pipelineKey: Slug.nullable(),
    stageId: Id.nullable(),
    stageName: z.string().nullable(),
    claimedByAgentId: Id.nullable(),
    claimedByAgentName: z.string().nullable(),
    claimedAt: z.iso.datetime().nullable(),
    parentCaseId: Id.nullable(),
    /** The function that owns this work item. Null for a work item made before P2, or made outside a function. */
    businessFunctionId: Id.nullable(),
    /** Set when the work item is a deliverable. Null when it is a work product. The solution decided which. */
    deliverableTypeId: Id.nullable(),
    /** What it asks a person for. Null when it asks nothing. */
    asks: CaseAsk.nullable(),
    /**
     * P4.3: the party outside the company this work waits on. Null when nothing outside holds it.
     *
     * A blocker is our word for something we did. A customer holding an invoice is not that, so the party is
     * its own field. The pair is set together: a party always carries the time its wait began.
     */
    waitingOn: z.string().nullable(),
    /** P4.3: when the wait began. Null when `waitingOn` is null. */
    waitingSince: z.iso.datetime().nullable(),
    enteredStageAt: z.iso.datetime().nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    resolution: z.string().nullable(),
    labels: z.array(Label),
    /** Open blockers only. A case with one is not moving, and the card says why. */
    blockers: z.array(CaseBlocker),
    tasks: z.array(CaseTaskLink),
    /** Where it may go next, from the transitions somebody drew. Empty in a terminal stage. */
    nextStages: z.array(z.object({ stageId: Id, stageName: z.string() })),
    childCount: z.number().int().nonnegative(),
    createdBy: Actor.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Case" });
export type Case = z.infer<typeof Case>;

export const CaseList = z.object({ items: z.array(Case) }).meta({ id: "CaseList" });
export type CaseList = z.infer<typeof CaseList>;

export const CaseCreate = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(50_000).default(""),
    fields: z.record(z.string(), z.unknown()).default({}),
    priority: z.number().int().min(0).max(4).default(0),
    /** A case with no pipeline stands on its own; one with a pipeline enters its first stage. */
    pipelineId: Id.nullable().default(null),
    parentCaseId: Id.nullable().default(null),
    labelIds: z.array(Id).max(20).default([]),
    /**
     * P2: the business function this piece of work belongs to.
     *
     * Optional rather than defaulted, so every caller that filed a case before P2 still compiles. A case with no
     * function is a case nobody filed under one, which is what those callers mean.
     */
    businessFunctionId: Id.nullable().optional(),
    /** P2: which declared type it is. Its field list is checked against `fields` on the way in. */
    deliverableTypeId: Id.nullable().optional(),
    /** P2: what it asks a person for. Absent for work that asks nothing. */
    asks: CaseAsk.nullable().optional(),
    /** P4.3: the party outside the company this work waits on. A party with no time starts its wait now. */
    waitingOn: WaitingParty.nullable().optional(),
    /** P4.3: when the wait began. A time with no party is refused: nothing would say who is holding the work. */
    waitingSince: z.iso.datetime().nullable().optional(),
  })
  .meta({ id: "CaseCreate" });
export type CaseCreate = z.infer<typeof CaseCreate>;

export const CaseBatchCreate = z.object({ cases: z.array(CaseCreate).min(1).max(100) }).meta({ id: "CaseBatchCreate" });
export type CaseBatchCreate = z.infer<typeof CaseBatchCreate>;

export const CasePatch = z
  .object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(50_000).optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
    priority: z.number().int().min(0).max(4).optional(),
    parentCaseId: Id.nullable().optional(),
    /** P2: the business function this piece of work belongs to. */
    businessFunctionId: Id.nullable().optional(),
    /** P2: which declared type it is. Changing it re-checks `fields` against the new type's list. */
    deliverableTypeId: Id.nullable().optional(),
    /** P2: what it asks a person for. Null takes the ask away. */
    asks: CaseAsk.nullable().optional(),
    /** P4.3: the party outside the company this work waits on. Null ends the wait and clears the time with it. */
    waitingOn: WaitingParty.nullable().optional(),
    /** P4.3: when the wait began. A time with no party is refused. */
    waitingSince: z.iso.datetime().nullable().optional(),
  })
  .meta({ id: "CasePatch" });
export type CasePatch = z.infer<typeof CasePatch>;

/**
 * A move, and the wait the move starts or ends.
 *
 * A step such as `submitted` hands the work to somebody outside the company, so the move that enters it names
 * that party. A move that leaves nothing waiting sends `waitingOn: null`, which ends the wait. A move that
 * sends neither leaves the wait as it was.
 */
export const CaseTransition = z
  .object({ toStageId: Id, note: z.string().max(2000).default(""), waitingOn: WaitingParty.nullable().optional() })
  .meta({ id: "CaseTransition" });
export type CaseTransition = z.infer<typeof CaseTransition>;

export const CaseResolve = z.object({ resolution: z.string().max(5000).default("") }).meta({ id: "CaseResolve" });
export type CaseResolve = z.infer<typeof CaseResolve>;

export const CaseNote = z.object({ body: z.string().min(1).max(10_000) }).meta({ id: "CaseNote" });
export type CaseNote = z.infer<typeof CaseNote>;

export const CaseLabelsPut = z.object({ labelIds: z.array(Id).max(20) }).meta({ id: "CaseLabelsPut" });
export type CaseLabelsPut = z.infer<typeof CaseLabelsPut>;

export const CaseTaskLinkPut = z.object({ taskId: Id, role: z.enum(["work", "output"]).default("work") }).meta({ id: "CaseTaskLinkPut" });
export type CaseTaskLinkPut = z.infer<typeof CaseTaskLinkPut>;

/**
 * The case and its children, as a tree.
 *
 * A complaint that turns out to be three complaints is one case with three children, and the question people
 * ask is "is the whole thing done", which is a property of the tree rather than of any one node.
 */
/**
 * One level deep, deliberately.
 *
 * A recursive schema has no OpenAPI representation this generator can emit, and the product does not need
 * one: a case has children, and each child says how many of its own it has, which is what the page renders
 * and what somebody asking "is the whole thing done" needs. Arbitrary depth would be a shape nobody looks at
 * and a document nobody can generate.
 */
export const CaseTree = z.object({ root: Case, children: z.array(z.object({ case: Case, childCount: z.number().int().nonnegative() })) }).meta({ id: "CaseTree" });
export type CaseTree = z.infer<typeof CaseTree>;

/** The case plus how its children stand: what somebody means by "where are we with this". */
export const CaseRollup = z
  .object({
    caseId: Id,
    status: CaseStatus,
    total: z.number().int().nonnegative(),
    open: z.number().int().nonnegative(),
    resolved: z.number().int().nonnegative(),
    blocked: z.number().int().nonnegative(),
    /** True when every one of them, including this case, is finished. */
    allDone: z.boolean(),
  })
  .meta({ id: "CaseRollup" });
export type CaseRollup = z.infer<typeof CaseRollup>;

/**
 * Everything an agent needs to work a case, in one read.
 *
 * The alternative is six requests from a harness that is paying by the token for each of them, and a prompt
 * assembled from six answers that may not agree with each other.
 */
export const CaseContextPack = z
  .object({
    case: Case,
    pipeline: z.object({ key: Slug, name: z.string(), stageName: z.string().nullable(), nextStages: z.array(z.string()) }).nullable(),
    events: z.array(CaseEvent),
    documents: z.array(z.object({ id: Id, key: z.string(), title: z.string() })),
    children: z.array(z.object({ id: Id, identifier: z.string(), title: z.string(), status: CaseStatus })),
  })
  .meta({ id: "CaseContextPack" });
export type CaseContextPack = z.infer<typeof CaseContextPack>;

/** The cases that need somebody: blocked, past their stage's SLA, or unclaimed in a stage that has an owner. */
export const CaseAttention = z
  .object({ items: z.array(z.object({ case: Case, reason: z.enum(["blocked", "overdue", "unclaimed"]), since: z.iso.datetime() })) })
  .meta({ id: "CaseAttention" });
export type CaseAttention = z.infer<typeof CaseAttention>;
