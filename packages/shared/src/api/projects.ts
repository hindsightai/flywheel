import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id, TaskKey } from "../domain/slug";
import { Actor } from "./actors";

export const ProjectStatus = z.enum(["planned", "active", "completed", "cancelled"]);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

const ProjectName = z.string().trim().min(1).max(120);
const ProjectSummary = z.string().max(20000);
/**
 * P10c R11: what the project hands over when it is complete, named as a thing rather than as an activity. Six
 * hundred characters is a deliverable; anything longer is a brief, and a brief belongs in the summary.
 */
const Deliverable = z.string().max(600);

export const Project = z
  .object({
    id: Id,
    companyId: Id,
    /** Immutable, unique per company, and never equal to the company's task key (spec §5). */
    key: TaskKey,
    name: ProjectName,
    summary: ProjectSummary,
    status: ProjectStatus,
    /** P3: why the project is paused — the operator's hand, or a budget that ran out. Null when it is not paused. */
    pauseReason: z.enum(["manual", "budget", "supervisor"]).nullable(),
    goalId: Id.nullable(),
    /** P10b D11: the key result this project exists to move, set when a hire is given the project that owns their number. Null for a project that is not against one. */
    keyResultId: Id.nullable(),
    lead: Actor.nullable(),
    startDate: CalendarDate.nullable(),
    targetDate: CalendarDate.nullable(),
    /** P10c R9, R10: the project this one is part of. One level only — a project that has a parent may not itself be a parent. */
    parentProjectId: Id.nullable(),
    /** P10c R11: what this project hands over. Empty on every project that predates P10c, which is how those still read. */
    deliverable: Deliverable,
    /** P10c R12: the artifact that satisfies the deliverable, when the deliverable is a document rather than a state of the world. */
    deliverableArtifactId: Id.nullable(),
    nextTaskNumber: z.number().int().min(1),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Project" });
export type Project = z.infer<typeof Project>;

export const ProjectCreate = z
  .object({
    key: TaskKey,
    name: ProjectName,
    summary: ProjectSummary.default(""),
    status: ProjectStatus.default("planned"),
    goalId: Id.nullable().default(null),
    keyResultId: Id.nullable().default(null),
    lead: Actor.nullable().default(null),
    startDate: CalendarDate.nullable().default(null),
    targetDate: CalendarDate.nullable().default(null),
    /**
     * P10c R15: the three new fields are optional here and required on the agent door (`AgentProjectCreate`). A
     * person opens a project and fills it in later — the Boss made five of them that way on the walk — and refusing
     * them now would be the shape telling him he had used his own product wrong.
     */
    parentProjectId: Id.nullable().default(null),
    deliverable: Deliverable.default(""),
    deliverableArtifactId: Id.nullable().default(null),
  })
  .meta({ id: "ProjectCreate" });
export type ProjectCreate = z.infer<typeof ProjectCreate>;
export type ProjectCreateInput = z.input<typeof ProjectCreate>;

export const ProjectPatch = z
  .object({
    name: ProjectName.optional(),
    summary: ProjectSummary.optional(),
    status: ProjectStatus.optional(),
    goalId: Id.nullable().optional(),
    keyResultId: Id.nullable().optional(),
    lead: Actor.nullable().optional(),
    startDate: CalendarDate.nullable().optional(),
    targetDate: CalendarDate.nullable().optional(),
    /** P10c: a project opened before this phase can be given a parent, an end and something it hands over. */
    parentProjectId: Id.nullable().optional(),
    deliverable: Deliverable.optional(),
    deliverableArtifactId: Id.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "ProjectPatch" });
export type ProjectPatch = z.infer<typeof ProjectPatch>;

/**
 * P10c R13, R14: what an agent must give to open a project.
 *
 * The Boss walked into four projects named after metrics, with no dates, no deliverable and twenty-eight tasks
 * between them. A project an agent opens is a bounded piece of work or it is a folder, so the fields that bound
 * it are required here while `ProjectCreate` leaves them to the person who opened the project by hand. The key
 * is derived from the name when it is not given (`deriveProjectKey`).
 *
 * `targetDate` is the exception, and this reverses R15 on the Boss's call. An agent cannot know when a project
 * ends: the team runs in minutes and the world does not, so a required field made the Chief invent a month and
 * the board then reported a date nobody had chosen. It is nullable, and the charter says to set one only when
 * something outside fixes the day.
 */
export const AgentProjectCreate = z
  .object({
    name: ProjectName,
    key: TaskKey.optional(),
    summary: ProjectSummary.default(""),
    deliverable: z.string().trim().min(1).max(600),
    startDate: CalendarDate,
    targetDate: CalendarDate.nullable().default(null),
    goalId: Id.nullable().default(null),
    keyResultId: Id.nullable().default(null),
    parentProjectId: Id.nullable().default(null),
    /** The caller leads what it opened unless it hands the project to somebody else. */
    leadAgentId: Id.nullable().default(null),
  })
  // R14 still holds wherever there is an end to check: a project ends on the day it starts, or after it.
  .refine((project) => project.targetDate === null || project.targetDate >= project.startDate, { path: ["targetDate"], message: "A project ends on the day it starts, or after it" })
  .meta({ id: "AgentProjectCreate" });
export type AgentProjectCreate = z.infer<typeof AgentProjectCreate>;
export type AgentProjectCreateInput = z.input<typeof AgentProjectCreate>;

export const ProjectList = z.object({ items: z.array(Project) }).meta({ id: "ProjectList" });
export type ProjectList = z.infer<typeof ProjectList>;
