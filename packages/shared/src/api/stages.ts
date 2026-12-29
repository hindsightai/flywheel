import { z } from "zod";
import { Actor } from "./actors";
import { Id, Slug } from "../domain/slug";

/**
 * A function's stages and the moves between them.
 *
 * The rows keep the name pipeline. The person never sees it. A task moved to a stage is assigned to the
 * stage's owner, and a move along an edge that is not drawn is refused.
 */

/** One field of a pipeline's intake form. Stored with the pipeline. No task reads it. */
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

export const StageReview = z.object({
  decisionScope: z.enum(["investigation", "direction", "exact_material"]).optional(),
  material: z.enum(["revision", "preview"]),
  authorizationLabel: z.string().trim().min(1).max(80),
  /** References resolved and frozen when the owner is asked to review. */
  ownerView: z.discriminatedUnion("primary", [
    z.object({ primary: z.literal("asset") }),
    z.object({ primary: z.literal("document") }),
    z.object({
      primary: z.literal("selection"),
      headings: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
      fields: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
    }).refine(view => view.headings.length + view.fields.length > 0, "Select at least one field or heading"),
  ]).optional(),
}).refine(review => review.material !== "preview" || !review.ownerView, "A preview is already the primary material")
  .refine(review => review.material !== "preview" || review.decisionScope !== "exact_material", "Exact material requires a pinned revision or asset");
export type StageReview = z.infer<typeof StageReview>;

export const PipelineStage = z
  .object({
    id: Id,
    key: Slug,
    name: z.string(),
    description: z.string(),
    position: z.number().int(),
    ownerAgentId: Id.nullable(),
    ownerAgentName: z.string().nullable(),
    isTerminal: z.boolean(),
    slaMinutes: z.number().int().positive().nullable(),
    /** The skill the tasks of this stage use: a skill of the pipeline's team or of the organization. Null: none. */
    skillId: Id.nullable(),
    /** How many open tasks are in this stage. */
    review: StageReview.nullable().optional(),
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
    review: StageReview.nullable().optional(),
    ownerAgentId: Id.nullable().default(null),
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
    review: StageReview.nullable().optional(),
    ownerAgentId: Id.nullable().optional(),
    isTerminal: z.boolean().optional(),
    slaMinutes: z.number().int().positive().max(525_600).nullable().optional(),
    /** A skill of the pipeline's team or of the organization. Null takes the skill off. Any other skill is refused. */
    skillId: Id.nullable().optional(),
  })
  .meta({ id: "PipelineStagePatch" });
export type PipelineStagePatch = z.infer<typeof PipelineStagePatch>;

/** An edge somebody drew. A move along one that is not here is refused. */
export const PipelineTransition = z.object({ fromStageId: Id, toStageId: Id }).meta({ id: "PipelineTransition" });
export type PipelineTransition = z.infer<typeof PipelineTransition>;

/** The whole set of edges at once. A graph changed one edge at a time has wrong states in between. */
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
    /** How many open tasks are in a stage of this pipeline. */
    openTaskCount: z.number().int().nonnegative(),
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
    /** Created with its stages. A pipeline with no stage has nowhere to put a task. */
    stages: z.array(PipelineStageCreate).max(40).default([]),
  })
  .meta({ id: "PipelineCreate" });
export type PipelineCreate = z.infer<typeof PipelineCreate>;

export const PipelinePatch = z
  .object({ name: z.string().min(1).max(120).optional(), description: z.string().max(5000).optional(), enabled: z.boolean().optional(), intakeForm: z.array(IntakeField).max(40).optional() })
  .meta({ id: "PipelinePatch" });
export type PipelinePatch = z.infer<typeof PipelinePatch>;

/** Per stage: how many open tasks are in it, when the oldest entered, how many are late and how many are blocked. */
export const PipelineHealth = z
  .object({
    pipelineId: Id,
    stages: z.array(
      z.object({
        stageId: Id,
        stageName: z.string(),
        openCount: z.number().int().nonnegative(),
        oldestEnteredAt: z.iso.datetime().nullable(),
        /** Open tasks past the stage's SLA. Zero where the stage has none. */
        overdueCount: z.number().int().nonnegative(),
        /** Open tasks with the status blocked. */
        blockedCount: z.number().int().nonnegative(),
      }),
    ),
  })
  .meta({ id: "PipelineHealth" });
export type PipelineHealth = z.infer<typeof PipelineHealth>;

/** One active rule on a stage, as an agent reads it. A null role binds each agent of the stage. */
export const StageRule = z.object({ text: z.string(), roleKey: z.string().nullable(), checkQuestion: z.string().nullable() }).meta({ id: "StageRule" });
export type StageRule = z.infer<typeof StageRule>;

/** The skill of a stage, with the number of its current version. */
export const StageSkill = z.object({ slug: Slug, name: z.string(), description: z.string(), version: z.number().int().positive().nullable() }).meta({ id: "StageSkill" });
export type StageSkill = z.infer<typeof StageSkill>;

/** One stage of a function in full, as `list_stages` gives it to an agent. */
export const StageDefinition = z
  .object({
    key: Slug,
    name: z.string(),
    position: z.number().int(),
    /** True when no stage follows this one. */
    isLast: z.boolean(),
    /** The keys of the work product types that use the stage. */
    typeKeys: z.array(z.string()),
    /** Output types the owner delivers personally under the accepted plan. */
    ownerHandoffFor: z.array(z.string()).optional(),
    owner: z.object({ id: Id, name: z.string() }).nullable(),
    description: z.string(),
    skill: StageSkill.nullable(),
    /** The keys of the stages that can follow this one. */
    nextStageKeys: z.array(Slug),
    /** The key of the earlier stage that a transition of this stage goes to. Null when the graph has none. */
    goesBackTo: Slug.nullable(),
    review: StageReview.nullable().optional(),
    rules: z.array(StageRule),
  })
  .meta({ id: "StageDefinition" });
export type StageDefinition = z.infer<typeof StageDefinition>;

export const StageDefinitionList = z.object({ businessFunctionId: Id, stages: z.array(StageDefinition) }).meta({ id: "StageDefinitionList" });
export type StageDefinitionList = z.infer<typeof StageDefinitionList>;

/** The function of a call. With none, the server uses the function of the run's task, else the agent's only function. */
export const FunctionOfCallQuery = z.object({ businessFunctionId: Id.optional() });

/**
 * What the team lead sends to `update_stage`: the stage by its key, and each part that changes. A null owner or a
 * null skill takes it off the stage. `typeKey` says which work product type, when 2 types have a stage with the key.
 */
export const AgentStageUpdate = z
  .object({
    businessFunctionId: Id.optional(),
    stageKey: z.string().trim().min(1).max(120),
    typeKey: z.string().trim().min(1).max(64).optional(),
    description: PipelineStagePatch.shape.description,
    review: StageReview.nullable().optional(),
    expectedDescription: PipelineStagePatch.shape.description,
    ownerAgentId: PipelineStagePatch.shape.ownerAgentId,
    skillSlug: Slug.nullable().optional(),
  })
  .refine((update) => update.description !== undefined || update.ownerAgentId !== undefined || update.skillSlug !== undefined || update.review !== undefined, { message: "Give description, ownerAgentId, skillSlug or review." })
  .meta({ id: "AgentStageUpdate" });
export type AgentStageUpdate = z.infer<typeof AgentStageUpdate>;

/**
 * What the team lead sends to `add_stage`: a new stage of its flow, before the stage `beforeStageKey`. The work that
 * went to that stage goes to the new stage first. `typeKey` says which work product type, when 2 types have a stage
 * with the key.
 */
export const AgentStageAdd = z
  .object({
    businessFunctionId: Id.optional(),
    typeKey: z.string().trim().min(1).max(64).optional(),
    key: Slug,
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).default(""),
    ownerAgentId: Id.nullable().default(null),
    skillSlug: Slug.nullable().default(null),
    beforeStageKey: z.string().trim().min(1).max(120),
    reason: z.string().trim().min(1).max(1000),
  })
  .meta({ id: "AgentStageAdd" });
export type AgentStageAdd = z.infer<typeof AgentStageAdd>;

/** What the team lead sends to `remove_stage`: the stage by its key, and why the flow no longer needs it. */
export const AgentStageRemove = z
  .object({
    businessFunctionId: Id.optional(),
    typeKey: z.string().trim().min(1).max(64).optional(),
    stageKey: z.string().trim().min(1).max(120),
    reason: z.string().trim().min(1).max(1000),
  })
  .meta({ id: "AgentStageRemove" });
export type AgentStageRemove = z.infer<typeof AgentStageRemove>;
