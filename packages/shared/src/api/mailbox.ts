import { TaskComment } from "./tasks";
import { z } from "zod";
import { AccessRequest } from "./access-requests";
import { InboxDecision, InboxItem } from "./inbox";
import { WaitingRule } from "./waiting";
export const MailboxRow = z.object({
  businessFunctionId: z.uuid().nullable().optional(),
  teamSlug: z.string().nullable().optional(),
  sender: z.string().optional(),
  key: z.string(),
  view: z.enum(["required", "updates"]),
  since: z.string(),
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("decision"), decision: InboxDecision }),
    z.object({ kind: z.literal("login"), identityId: z.string(), connectionId: z.string(), name: z.string() }),
    z.object({ kind: z.literal("task"), item: InboxItem }),
    z.object({ kind: z.literal("rule"), rule: WaitingRule }),
  ]),
  access: AccessRequest.nullable(),
});
export type MailboxRow = z.infer<typeof MailboxRow>;
export const Mailbox = z.object({
  teamNeedsActionCounts: z.record(z.string(), z.number().int().nonnegative()).optional(),
  rows: z.array(MailboxRow),
  needsActionCount: z.number().int().nonnegative(),
});
export type Mailbox = z.infer<typeof Mailbox>;

export const MailThread = z.object({
  introductionFor: z.uuid().nullable(),
  id: z.uuid(),
  subject: z.string(),
  agentId: z.uuid(),
  role: z.string(),
  team: z.string().nullable(),
  teamSlug: z.string().nullable(),
  updatedAt: z.iso.datetime(),
  preview: z.string(),
  unread: z.boolean(),
});
export type MailThread = z.infer<typeof MailThread>;
export const MailThreadList = z.object({ items: z.array(MailThread) });
export const MailReply = z.object({ deliveryKey: z.uuid(), body: z.string().trim().min(1).max(10000) });
export const MailCompose = MailReply.extend({ agentId: z.uuid(), subject: z.string().trim().min(1).max(160) });

export const FeedbackItem = z.object({
  connection: z.boolean(),
  teamSlug: z.string().nullable(),
  sender: z.string(),
  id: z.uuid(),
  taskId: z.uuid(),
  identifier: z.string(),
  subject: z.string(),
  course: z.string(),
  question: z.string(),
  outcome: z.string().nullable(),
  at: z.iso.datetime(),
  agentId: z.uuid().nullable(),
});
export type FeedbackItem = z.infer<typeof FeedbackItem>;
export const FeedbackList = z.object({ items: z.array(FeedbackItem) });
export const MailThreadId = z.object({ id: z.uuid() });
export const MailMessageList = z.object({ items: z.array(TaskComment) });
export const MailReceipt = z.object({
  actor: z.string().nullable(),
  teamSlug: z.string().nullable(),
  id: z.string(),
  title: z.string(),
  outcome: z.string(),
  at: z.iso.datetime(),
  taskId: z.uuid().nullable(),
});
export type MailReceipt = z.infer<typeof MailReceipt>;
export const MailReceipts = z.object({ items: z.array(MailReceipt) });
