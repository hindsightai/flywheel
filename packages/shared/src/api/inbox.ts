import { z } from "zod";
import { Task } from "./tasks";

/** Why a task is in the inbox (spec §6). `awaiting_review` wins when both apply. */
export const InboxReason = z.enum(["assigned_to_you", "awaiting_review"]);
export type InboxReason = z.infer<typeof InboxReason>;

export const InboxItem = z.object({ task: Task, reason: InboxReason }).meta({ id: "InboxItem" });
export type InboxItem = z.infer<typeof InboxItem>;

export const Inbox = z.object({ items: z.array(InboxItem) }).meta({ id: "Inbox" });
export type Inbox = z.infer<typeof Inbox>;
