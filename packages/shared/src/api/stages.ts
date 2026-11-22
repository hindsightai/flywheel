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
