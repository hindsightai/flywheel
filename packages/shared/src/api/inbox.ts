import { z } from "zod";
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

/** Dismissed tasks are left out until something happens on them. `unreadCount` is the sidebar badge. */
export const Inbox = z.object({ items: z.array(InboxItem), unreadCount: z.number().int().nonnegative() }).meta({ id: "Inbox" });
export type Inbox = z.infer<typeof Inbox>;
