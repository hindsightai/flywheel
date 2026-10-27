import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id } from "../domain/slug";
import { RoutineSchedule } from "./routines";

/**
 * P11c D3: whether this piece of work ends or repeats.
 *
 * A `project` is bounded. It hands its deliverable over once and then it is finished. A `routine` repeats. It hands
 * the same thing over on a cadence, which is how a number keeps being read. Both primitives already exist in the
 * product. The plan is what says which of them a company needs.
 */
export const WorkstreamKind = z.enum(["project", "routine"]);
export type WorkstreamKind = z.infer<typeof WorkstreamKind>;

/**
 * P11c D3: one piece of work on the plan the Boss approves.
 *
 * Nothing tied a key result to the work that moves it. The plan answered who and never how. A board of numbers sat
 * over a company with no stated way of reaching any of them. A workstream is that statement. Approving the plan
 * opens it: one project, one first task, and a routine when it repeats.
 *
 * This module imports nothing that imports `./approvals`. `api/chief.ts` already imports `api/approvals.ts` and
 * both need this type. Either home makes a cycle, and two hand-held copies is how two lists come apart.
 */
export const Workstream = z.object({
  /** What this piece of work is called. It becomes the project's name, so it reads as a thing a team does. */
  name: z.string().trim().min(1).max(80),
  kind: WorkstreamKind,
  /**
   * What it hands over. Required for both kinds: a bounded workstream hands it over once and a repeating one
   * hands it over every run. A project with no deliverable is a folder, which is the fault P10c R11 names.
   */
  deliverable: z.string().trim().min(1).max(200),
  /**
   * How often a repeating workstream runs. Null on a bounded one. The server validates it and refuses a cadence
   * that can never fire. A cadence that fails at approval fails after the Boss has clicked.
   */
  cadence: RoutineSchedule.nullable().default(null),
  /** The cadence in words. Filled by the server, never by the agent, so the page and the trigger agree. */
  cadenceDescribes: z.string().max(200).nullable().default(null),
  /**
   * The key result this work moves. Required for an initiative and refused for a project shape, where the one
   * deliverable is what the work serves. This is the tie: the project opened from it carries the same id.
   */
  movesKeyResultId: Id.nullable().default(null),
  /**
   * The hire on this same proposal that leads it, by name. Null means the lead hire takes it.
   *
   * By name because that is what the Boss reads and ticks, which is how `chooseHires` already works. The agent
   * does not exist yet: it is created when he approves.
   */
  ownerName: z.string().trim().max(120).nullable().default(null),
  /**
   * The day something outside this company fixes. Null means as soon as we can. That is what the Boss asked for
   * when he said there are external time constraints. The charter already forbids an invented date.
   */
  byDate: CalendarDate.nullable().default(null),
  /**
   * The guess this work is a test of. The Boss asked for a plan that says how we think we will deliver. A piece
   * of work that settles a named guess is the honest form of that. Approval points the assumption's `testTaskId`
   * at this workstream's first task.
   */
  testsAssumptionId: Id.nullable().default(null),
  /** That guess in words. Filled by the server from the assumption row, so the page shows no identifier. */
  testsAssumption: z.string().max(1000).nullable().default(null),
});
// No `.meta({ id })` on purpose. `OrgProposalHire` and `OrgProposalKeyResult` carry none either, so all three
// inline into the subject. A `.meta()` schema becomes a component, and `openapi.test.ts` pins that list.
export type Workstream = z.infer<typeof Workstream>;
export type WorkstreamInput = z.input<typeof Workstream>;

/** Eight. One approval the Boss cannot read in one sitting is not one approval moment. */
export const WORKSTREAMS_MAX = 8;
