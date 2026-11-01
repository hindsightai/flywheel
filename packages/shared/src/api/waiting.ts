import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";
import { ApprovalStatus } from "./approvals";
import { BusinessFunctionStatus } from "./business-functions";
import { Case } from "./cases";
import { InteractionKind } from "./interactions";

/**
 * Waiting on a person: every pending request, grouped by the function its task works for.
 *
 * Task 3.15: a request is an `approve` request or a request to answer. The queue holds setup requests on day zero
 * and finished deliverables after that. Beside them sit the rules an agent proposed.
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

/** What the person does about a request: approve an act, or answer a question. */
export const WaitingVerb = z.enum(["approve", "answer"]);
export type WaitingVerb = z.infer<typeof WaitingVerb>;

/**
 * Task 3.15: one pending request on a task. Every request has a task.
 *
 * An `approve` request asks the person to approve. Every other kind asks them to answer. A setup request is one of
 * these too.
 */
export const WaitingQuestion = z
  .object({
    /** The request id. */
    id: Id,
    kind: InteractionKind,
    verb: WaitingVerb,
    title: z.string(),
    taskId: Id,
    taskIdentifier: z.string(),
    taskTitle: z.string(),
    /** The function the task works for. Null for a task under no function. */
    businessFunctionId: Id.nullable(),
    agentId: Id.nullable(),
    agentName: z.string().nullable(),
    /** Task 3.17 drops this field. A task names no case. Always null. */
    caseId: Id.nullable(),
    /** When the request last became pending. */
    since: z.iso.datetime(),
    /** How long the request has waited, in whole seconds, when the server answered. */
    ageSeconds: z.number().int().min(0),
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
    /** Task 3.15: always empty. Work items are gone, and Task 3.17 drops the field with the screen that reads it. */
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
