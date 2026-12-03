import { z } from "zod";
import { AccessRequest } from "./access-requests";
import { InboxDecision, InboxItem } from "./inbox";
import { WaitingRule } from "./waiting";
export const MailboxRow = z.object({
  key: z.string(), view: z.enum(["required", "updates"]), since: z.string(),
  source: z.discriminatedUnion("kind", [
    z.object({kind: z.literal("decision"), decision: InboxDecision}),
    z.object({kind: z.literal("task"), item: InboxItem}),
    z.object({kind: z.literal("rule"), rule: WaitingRule}),
  ]),
  access: AccessRequest.nullable(),
});
export type MailboxRow = z.infer<typeof MailboxRow>;
export const Mailbox = z.object({rows: z.array(MailboxRow), needsActionCount: z.number().int().nonnegative()});
export type Mailbox = z.infer<typeof Mailbox>;
