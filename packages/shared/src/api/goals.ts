import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";
import { KeyResult, KeyResultSummary } from "./key-results";
import { TaskStatus, TaskSummary } from "./tasks";

/** P10a: `draft` is the Chief of Staff's OKR board before the Boss has agreed to it; "That's right, Chief" moves it to `active`. */
export const GoalStatus = z.enum(["active", "achieved", "abandoned", "draft"]);
export type GoalStatus = z.infer<typeof GoalStatus>;

const GoalTitle = z.string().trim().min(1).max(200);
const GoalDescription = z.string().max(20000);

const goalShape = {
  id: Id,
  companyId: Id,
  /** Immutable; used in document paths and the `goal:` memory tag (spec §5, §7a). */
  slug: Slug,
  title: GoalTitle,
  description: GoalDescription,
  status: GoalStatus,
  parentGoalId: Id.nullable(),
  owner: Actor.nullable(),
  targetDate: CalendarDate.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const Goal = z.object(goalShape).meta({ id: "Goal" });
export type Goal = z.infer<typeof Goal>;

export const GoalCreate = z
  .object({
    title: GoalTitle,
    /** Derived from the title with `slugify` when omitted. */
    slug: Slug.optional(),
    description: GoalDescription.default(""),
    status: GoalStatus.default("active"),
    parentGoalId: Id.nullable().default(null),
    owner: Actor.nullable().default(null),
    targetDate: CalendarDate.nullable().default(null),
  })
  .meta({ id: "GoalCreate" });
export type GoalCreate = z.infer<typeof GoalCreate>;
export type GoalCreateInput = z.input<typeof GoalCreate>;

/** The slug is immutable; `.strict()` turns an attempt into a 400. */
export const GoalPatch = z
  .object({
    title: GoalTitle.optional(),
    description: GoalDescription.optional(),
    status: GoalStatus.optional(),
    parentGoalId: Id.nullable().optional(),
    owner: Actor.nullable().optional(),
    targetDate: CalendarDate.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "GoalPatch" });
export type GoalPatch = z.infer<typeof GoalPatch>;

export const GoalList = z.object({ items: z.array(Goal) }).meta({ id: "GoalList" });
export type GoalList = z.infer<typeof GoalList>;

/** Every status key is present, empty arrays included, so the goal page can render fixed columns. */
export const TasksByStatus = z.record(TaskStatus, z.array(TaskSummary)).meta({ id: "TasksByStatus" });
export type TasksByStatus = z.infer<typeof TasksByStatus>;

/** Spec §6 goal `get`: the goal with its stage tasks (linked through `tasks.goal_id` only) grouped by status, and its key results in position order (P10a). */
export const GoalDetail = z.object({ ...goalShape, tasks: TasksByStatus, keyResults: z.array(KeyResult) }).meta({ id: "GoalDetail" });
export type GoalDetail = z.infer<typeof GoalDetail>;

/**
 * P10b: the tree is the board now, so a node carries what a board row shows — the description the decision and its
 * note live in, the numbers on the leaves, and the name of whoever owns it. `ownerName` is resolved by the service
 * because the tree is read whole and a client cannot look up four actors per node; it is absent, not null, when the
 * node has no owner, which is the common case while the board is still a draft.
 */
export const GoalTreeNode = z
  .object({
    id: Id,
    slug: Slug,
    title: GoalTitle,
    description: GoalDescription,
    status: GoalStatus,
    targetDate: CalendarDate.nullable(),
    ownerName: z.string().max(200).optional(),
    /** Empty on every node that has children: key results belong on the leaves (P10b). */
    keyResults: z.array(KeyResultSummary),
    get children(): z.ZodArray<typeof GoalTreeNode> {
      return z.array(GoalTreeNode);
    },
  })
  .meta({ id: "GoalTreeNode" });
export type GoalTreeNode = z.infer<typeof GoalTreeNode>;

export const GoalTree = z.object({ roots: z.array(GoalTreeNode) }).meta({ id: "GoalTree" });
export type GoalTree = z.infer<typeof GoalTree>;
