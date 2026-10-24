import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id, TaskKey } from "../domain/slug";
import { Actor } from "./actors";

export const ProjectStatus = z.enum(["planned", "active", "completed", "cancelled"]);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

const ProjectName = z.string().trim().min(1).max(120);
const ProjectSummary = z.string().max(20000);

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
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "ProjectPatch" });
export type ProjectPatch = z.infer<typeof ProjectPatch>;

export const ProjectList = z.object({ items: z.array(Project) }).meta({ id: "ProjectList" });
export type ProjectList = z.infer<typeof ProjectList>;
