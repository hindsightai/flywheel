import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";
import { ApprovalStatus } from "./approvals";
import { BusinessFunctionStatus } from "./business-functions";
import { Case } from "./cases";
import { InteractionKind } from "./interactions";

/**
 * Waiting on a person: every work item a person owes, grouped by the function that owns it.
 *
 * A work item owes a person when it carries an ask. The queue holds setup work on day zero and finished
 * deliverables after that. Both are work items with an ask, and the screen is the same screen.
 *
 * The answer is grouped rather than flat, because the screen filters by person and then by function. The
 * function supplies the name, the status and the team each row is read under.
 */

/** One step of a work item's approval chain: an approval on the work, and where it got to. */
export const WaitingApprovalStep = z
  .object({
    approvalId: Id,
    title: z.string(),
    status: ApprovalStatus,
    /** Who decided it. Null while nobody has. */
    decidedBy: Actor.nullable(),
    decidedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "WaitingApprovalStep" });
export type WaitingApprovalStep = z.infer<typeof WaitingApprovalStep>;

export const WaitingItem = z
  .object({
    case: Case,
    /** The chain, oldest first. Empty for a work item nobody has sent for approval. */
    chain: z.array(WaitingApprovalStep),
  })
  .meta({ id: "WaitingItem" });
export type WaitingItem = z.infer<typeof WaitingItem>;

/**
 * A question the team holds for the person, on a task.
 *
 * Three sources, one row. An interaction an agent raised with `ask_user_questions`, a task an agent stopped
 * on with a sentence, or an approval an agent asked for on a task. The person owes all three.
 */
export const WaitingQuestion = z
  .object({
    /** The interaction id, the task id for a stopped task, or the approval id for an approval. */
    id: Id,
    /** Every interaction kind, plus `blocked` for a task an agent stopped on and `approval` for an approval it asked for. */
    kind: z.enum([...InteractionKind.options, "blocked", "approval"]),
    title: z.string(),
    taskId: Id,
    taskIdentifier: z.string(),
    taskTitle: z.string(),
    agentId: Id.nullable(),
    agentName: z.string().nullable(),
    /** The work item the task does, when it does one. */
    caseId: Id.nullable(),
    since: z.iso.datetime(),
  })
  .meta({ id: "WaitingQuestion" });
export type WaitingQuestion = z.infer<typeof WaitingQuestion>;

/**
 * A rule an agent proposed, which waits for the person to accept it or drop it.
 *
 * Task 2.5: the lead proposes rules from the setup answers. Only the person makes a proposal a rule. The person
 * decides it in the Rules block of the team page, so the row carries the team's slug.
 */
export const WaitingRule = z
  .object({
    /** The id of the proposed rule. */
    id: Id,
    kind: z.literal("rule"),
    text: z.string(),
    /** Why the agent proposed it. The server refuses a proposal with no reason. */
    reason: z.string().nullable(),
    agentId: Id.nullable(),
    agentName: z.string().nullable(),
    /** The team page that holds the Rules block. Null for a rule proposed for every team. */
    teamSlug: Slug.nullable(),
    since: z.iso.datetime(),
  })
  .meta({ id: "WaitingRule" });
export type WaitingRule = z.infer<typeof WaitingRule>;

export const WaitingGroup = z
  .object({
    /** Null for a work item filed under no function. Those are grouped together and listed last. */
    businessFunctionId: Id.nullable(),
    businessFunctionName: z.string().nullable(),
    businessFunctionSlug: Slug.nullable(),
    businessFunctionStatus: BusinessFunctionStatus.nullable(),
    teamId: Id.nullable(),
    items: z.array(WaitingItem),
    /** What the team asks the person under this function, oldest first. */
    questions: z.array(WaitingQuestion),
    /** The rules an agent proposed under this function, oldest first. */
    rules: z.array(WaitingRule),
  })
  .meta({ id: "WaitingGroup" });
export type WaitingGroup = z.infer<typeof WaitingGroup>;

export const WaitingQueue = z.object({ groups: z.array(WaitingGroup) }).meta({ id: "WaitingQueue" });
export type WaitingQueue = z.infer<typeof WaitingQueue>;
