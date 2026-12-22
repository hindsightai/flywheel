import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { BusinessFunctionStatus } from "./business-functions";
import { HeldRequestFacts } from "../held-request";
import { InteractionKind } from "./interactions";
import { RuleOffer } from "./rules";

/**
 * Waiting on you: every pending request, grouped by the function its task works for.
 *
 * Task 3.15: a request is an `approve` request or a request to answer. The queue holds setup requests on day zero
 * and finished deliverables after that. Beside them sit the rules an agent proposed.
 *
 * The answer is grouped rather than flat, because the screen filters by person and then by function. The
 * function supplies the name, the status and the team each row is read under.
 */

/** What the person does about a request: approve an act, or answer a question. */
export const WaitingVerb = z.enum(["approve", "answer"]);
export type WaitingVerb = z.infer<typeof WaitingVerb>;

/**
 * What a person reads before they decide an `approve` request. A deliverable opens the review page. A
 * plan or a document opens its task with the document expanded. A hire or an action opens its task with the form.
 */
export const WaitingReads = z.enum(["plan", "document", "deliverable", "hire", "goal", "action"]);
export type WaitingReads = z.infer<typeof WaitingReads>;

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
    requestAttemptId: Id.optional(),
    verb: WaitingVerb,
    /** A person reads this one before they approve it: a plan, a hire or work on a preview. "Approve all" skips it. */
    readFirst: z.boolean().default(false),
    /** What the person reads before they decide. Null when the request has nothing to read. */
    reads: WaitingReads.nullable().default(null),
    /** The document the person reads, when the request names one. A link to the request opens it on the task. */
    documentId: Id.nullable().default(null),
    title: z.string(),
    /**
     * A held tool call or a held hire, read from the request's payload. The web writes the title and the reason from
     * it, so a request stored with an old title reads the same as a new one. Null for every other request.
     */
    held: HeldRequestFacts.nullable().default(null),
    taskId: Id,
    taskIdentifier: z.string(),
    taskTitle: z.string(),
    /** The function the task works for. Null for a task under no function. */
    businessFunctionId: Id.nullable(),
    agentId: Id.nullable(),
    agentName: z.string().nullable(),
    /** When the request last became pending. */
    since: z.iso.datetime(),
    /** How long the request has waited, in whole seconds, when the server answered. */
    ageSeconds: z.number().int().min(0),
  })
  .meta({ id: "WaitingQuestion" });
export type WaitingQuestion = z.infer<typeof WaitingQuestion>;

/**
 * A rule that waits for the person: a rule an agent proposed, or a rule in force that offers to stop asking.
 *
 * Task 2.5: the lead proposes rules from the setup answers. Only the person makes a proposal a rule. The person
 * decides it in the Rules block of the team page, so the row carries the team's slug.
 *
 * Part E3: a hold that the person approved in a row with no change, as many times as the setting says, offers to stop asking. The row carries
 * the offers, so the person takes one here, with the same answers as on the rules screen.
 */
export const WaitingRule = z
  .object({
    /** The id of the rule. */
    id: Id,
    kind: z.literal("rule"),
    text: z.string(),
    /** Why the agent proposed it. The server refuses a proposal with no reason. Null on an offer. */
    reason: z.string().nullable(),
    /** The agent that proposed it. Null on an offer. */
    agentId: Id.nullable(),
    agentName: z.string().nullable(),
    /** The function of the rule. Null for a rule for every team. */
    businessFunctionId: Id.nullable(),
    /** The team page that holds the Rules block. Null for a rule for every team. */
    teamSlug: Slug.nullable(),
    /** Approvals with no change asked, in a row. The offers rest on it. */
    cleanInARow: z.number().int(),
    /** What the product offers to change on the rule. Empty on a proposal. */
    offers: z.array(RuleOffer),
    since: z.iso.datetime(),
  })
  .meta({ id: "WaitingRule" });
export type WaitingRule = z.infer<typeof WaitingRule>;

/**
 * A sign-in an agent or a setup step asked for, that nobody answered yet. The person signs in or declines on the
 * Connectors page. The agent that asked waits for it, so it waits on the person like a request.
 */
export const WaitingSignIn = z
  .object({
    /** The id of the access request. */
    id: Id,
    kind: z.literal("sign_in"),
    /** The account the ask names, in the asker's words. */
    account: z.string(),
    /** What the team does with the account. */
    purpose: z.string(),
    /** What the agent saw in the browser with a saved login that already signs in. Null for each other sign-in. */
    seenInBrowser: z.string().nullable(),
    /** The agent that asked. Null when a person's setup step asked. */
    agentId: Id.nullable(),
    agentName: z.string().nullable(),
    since: z.iso.datetime(),
  })
  .meta({ id: "WaitingSignIn" });
export type WaitingSignIn = z.infer<typeof WaitingSignIn>;

export const WaitingGroup = z
  .object({
    /** Null for a task under no function. Those are grouped together and listed last. */
    businessFunctionId: Id.nullable(),
    businessFunctionName: z.string().nullable(),
    businessFunctionSlug: Slug.nullable(),
    businessFunctionStatus: BusinessFunctionStatus.nullable(),
    teamId: Id.nullable(),
    /** What the team asks the person under this function, oldest first. */
    questions: z.array(WaitingQuestion),
    /** The rules an agent proposed under this function, oldest first. */
    rules: z.array(WaitingRule),
    /** The sign-ins asked for under this function, oldest first. */
    signIns: z.array(WaitingSignIn),
  })
  .meta({ id: "WaitingGroup" });
export type WaitingGroup = z.infer<typeof WaitingGroup>;

export const WaitingQueue = z
  .object({
    groups: z.array(WaitingGroup),
    /**
     * The tasks whose `approve` request the person sent back for a change. They wait on their agent, so no group
     * holds them. The board shows them in its Being changed lane.
     */
    changeRequestedTaskIds: z.array(Id),
  })
  .meta({ id: "WaitingQueue" });
export type WaitingQueue = z.infer<typeof WaitingQueue>;
