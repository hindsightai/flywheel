import { z } from "zod";

/** The words the boss reads. Structured actions come from the source request. */
export const RequestMessageDraft = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().max(20000).refine((value) => value.trim().length > 0, "Message cannot be blank"),
  deliveryKey: z.uuid(),
  threadId: z.uuid().optional(),
});
export type RequestMessageDraft = z.infer<typeof RequestMessageDraft>;

export const AgentRequestMessage = z.object({
  threadId: z.uuid(),
  messageId: z.uuid(),
});
export type AgentRequestMessage = z.infer<typeof AgentRequestMessage>;
