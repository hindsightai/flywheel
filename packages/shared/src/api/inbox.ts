import { z } from "zod";
import { Agent } from "./agents";
import { Task } from "./tasks";

/** Why a task is in the inbox (spec §6, P2). `needs_you` wins over everything (a stall only the operator can clear); `waiting` is a stall the runtime will clear itself. */
export const InboxReason = z.enum(["needs_you", "awaiting_review", "assigned_to_you", "waiting"]);
export type InboxReason = z.infer<typeof InboxReason>;

export const InboxItem = z
  .object({
    task: Task,
    reason: InboxReason,
    /** Roadmap P0: no read mark for the current user, or activity on the task since it. */
    unread: z.boolean(),
  })
  .meta({ id: "InboxItem" });
export type InboxItem = z.infer<typeof InboxItem>;

/**
 * An agent hired by another agent, waiting for the operator. The whole agent travels with it — name, title, and the
 * charter the hiring agent wrote — so the inbox can show who the hire is and why it is wanted without a second call,
 * and `requestedBy` is the agent that asked (null only if it has since been deleted).
 */
export const InboxHire = z.object({ agent: Agent, requestedBy: Agent.nullable() }).meta({ id: "InboxHire" });
export type InboxHire = z.infer<typeof InboxHire>;

/** Dismissed tasks are left out until something happens on them. `unreadCount` is the sidebar badge. */
export const Inbox = z
  .object({ items: z.array(InboxItem), unreadCount: z.number().int().nonnegative(), hires: z.array(InboxHire) })
  .meta({ id: "Inbox" });
export type Inbox = z.infer<typeof Inbox>;
