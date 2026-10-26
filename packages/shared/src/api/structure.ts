import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id } from "../domain/slug";
import { BlockedReasonCode } from "./blockers";
import { GoalDetail, GoalTreeNode } from "./goals";
import { KeyResult } from "./key-results";
import { ObjectiveDecision } from "./okr-tree";
import { Project, ProjectStatus } from "./projects";
import { TaskIdentifier, TaskStatus } from "./tasks";

/**
 * P10c R25; spec §7.2. Everything the objective page draws, in one shape.
 *
 * One shape rather than four reads, and one shape rather than two: the page and the endpoint are the same thing,
 * and the web's `lib/api/structure.ts` imports this rather than describing it a second time. A page that trusts an
 * unparsed body renders `undefined` as a number, and "0 sub-objectives" on a company that has four is the kind of
 * wrong the Boss cannot see.
 */

/**
 * Spec §8.3: who is on a project, and whether they stay. A temp is hired for one project and retired when it
 * closes (R20, R22), which is a different badge — so the flag travels with the name rather than being inferred
 * from an agents list the page would have to fetch and join by hand.
 */
export const StructureAgent = z
  .object({ id: Id, name: z.string().max(200), temporary: z.boolean() })
  .meta({ id: "StructureAgent" });
export type StructureAgent = z.infer<typeof StructureAgent>;

/** Every task status key is present, zeros included, so a project row reads the counts without asking whether the key exists. */
export const TaskCountsByStatus = z.record(TaskStatus, z.number().int().min(0)).meta({ id: "TaskCountsByStatus" });
export type TaskCountsByStatus = z.infer<typeof TaskCountsByStatus>;

/**
 * A project as the objective page shows it: the project record, and the two things a row needs that the record
 * does not carry — who is on it and how its tasks stand.
 *
 * The name `ProjectSummary` was taken (spec §7.2), and this is not a summary anyway: it is the project plus its
 * people and its numbers.
 */
export const StructureProject = Project.extend({ agents: z.array(StructureAgent), tasksByStatus: TaskCountsByStatus }).meta({ id: "StructureProject" });
export type StructureProject = z.infer<typeof StructureProject>;

/** One sub-objective, with its numbers and the work pointed at it. R26 fixes the order; R27 fixes what lands here. */
export const StructureNode = z
  .object({ goal: GoalTreeNode, keyResults: z.array(KeyResult), projects: z.array(StructureProject) })
  .meta({ id: "StructureNode" });
export type StructureNode = z.infer<typeof StructureNode>;

/**
 * The size of the plan, as the header's four figures.
 *
 * `keyResultsOnFindings` is here and not derived on the page because the figure the Boss needs is how much of his
 * board rests on something the company established rather than on a guess, and that subtraction (`keyResults -
 * keyResultsOnFindings`) is only honest if both numbers are counted over the same set of rows.
 */
export const StructureCounts = z
  .object({
    subObjectives: z.number().int().min(0),
    keyResults: z.number().int().min(0),
    /** Only the numbers whose basis kind is `finding`: a target resting on a fact the company wrote down. */
    keyResultsOnFindings: z.number().int().min(0),
    projectsByStatus: z.record(ProjectStatus, z.number().int().min(0)),
    openWithBoss: z.number().int().min(0),
  })
  .meta({ id: "StructureCounts" });
export type StructureCounts = z.infer<typeof StructureCounts>;

/**
 * R29: one thing that is waiting for the Boss, by the rule `isNeedsYou()`. `kind` says which record it is, because
 * the two are opened in different places — a task by its identifier, a project by its id.
 */
export const OpenWithBossItem = z
  .object({
    kind: z.enum(["task", "project"]),
    id: Id,
    /** The task's identifier, or the project's key: what the record is called where the Boss already knows it. */
    identifier: z.string().min(1).max(60),
    title: z.string().min(1).max(500),
    /** Null when nobody holds it — the page then says so rather than naming an agent that does not exist. */
    agentName: z.string().max(200).nullable(),
    /** Null on a project: only a task carries a blocked reason, and the page draws no kind badge without one. */
    blockedCode: BlockedReasonCode.nullable(),
    sinceDays: z.number().int().min(0),
  })
  .meta({ id: "OpenWithBossItem" });
export type OpenWithBossItem = z.infer<typeof OpenWithBossItem>;

/**
 * Work that is not waiting on the Boss: what an agent is doing right now, and what has stopped without him.
 *
 * This held `in_progress` alone. One company's release candidate PDF, the only task that moves "Print-ready
 * field guides delivered" off zero, sat blocked on a dependency for sixty-four minutes. A `dependency` blocker
 * is not a needs-you code, so it was absent from his list as well, and the objective page said "Nobody is
 * working on this objective right now" about its own critical path.
 */
export const InFlightItem = z
  .object({
    taskId: Id,
    identifier: TaskIdentifier,
    title: z.string().min(1).max(200),
    agentName: z.string().max(200).nullable(),
    dueDate: CalendarDate.nullable(),
    /** Null while the work moves; the code it stopped on otherwise. */
    blockedCode: BlockedReasonCode.nullable(),
  })
  .meta({ id: "InFlightItem" });
export type InFlightItem = z.infer<typeof InFlightItem>;

export const ObjectiveStructure = z
  .object({
    objective: GoalDetail,
    /** What the Chief did with the Boss's words, and the note she owes him for it. Null when the goal is not hers. */
    decision: z.object({ decision: ObjectiveDecision, note: z.string() }).nullable(),
    counts: StructureCounts,
    /** R26: the sub-objectives, depth first, siblings in the order they were recorded. The objective itself is not one of them. */
    nodes: z.array(StructureNode),
    /** R28: the work that serves the objective itself and carries no number. */
    objectiveProjects: z.array(StructureProject),
    openWithBoss: z.array(OpenWithBossItem),
    inFlight: z.array(InFlightItem),
  })
  .meta({ id: "ObjectiveStructure" });
export type ObjectiveStructure = z.infer<typeof ObjectiveStructure>;
