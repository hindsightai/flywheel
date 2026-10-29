import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";
import { ApprovalStatus } from "./approvals";
import { BusinessFunctionStatus } from "./business-functions";
import { Case } from "./cases";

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

export const WaitingGroup = z
  .object({
    /** Null for a work item filed under no function. Those are grouped together and listed last. */
    businessFunctionId: Id.nullable(),
    businessFunctionName: z.string().nullable(),
    businessFunctionSlug: Slug.nullable(),
    businessFunctionStatus: BusinessFunctionStatus.nullable(),
    teamId: Id.nullable(),
    items: z.array(WaitingItem),
  })
  .meta({ id: "WaitingGroup" });
export type WaitingGroup = z.infer<typeof WaitingGroup>;

export const WaitingQueue = z.object({ groups: z.array(WaitingGroup) }).meta({ id: "WaitingQueue" });
export type WaitingQueue = z.infer<typeof WaitingQueue>;
