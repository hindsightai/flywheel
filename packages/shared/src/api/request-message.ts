import { z } from "zod";

/** A preview links to the exact deployment and path under review. */
export const ReviewPreviewUrl = z.url({ protocol: /^https$/ }).max(8192)
  .regex(/^https:\/\/[^/@?#\\\s]+(?:[/?#]|$)/i, "Give a full HTTPS preview URL without credentials");

/** The words the boss reads. Structured actions come from the source request. */
export const RequestMessageDraft = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().max(20000).refine((value) => value.trim().length > 0, "Message cannot be blank"),
  deliveryKey: z.uuid(),
  threadId: z.uuid().optional(),
  revisionId: z.uuid().optional(),
  expectedAttemptId: z.uuid().optional(),
  previewUrl: ReviewPreviewUrl.optional(),
});
export type RequestMessageDraft = z.infer<typeof RequestMessageDraft>;

export const ReviewOffer = RequestMessageDraft.extend({ revisionId: z.uuid() });
export type ReviewOffer = z.infer<typeof ReviewOffer>;

export const RequestThreadFollowUp = RequestMessageDraft.omit({ threadId: true }).extend({
  authorAttemptId: z.uuid().optional(),
});

export const AgentRequestMessage = z.object({
  threadId: z.uuid(),
  messageId: z.uuid(),
});
export type AgentRequestMessage = z.infer<typeof AgentRequestMessage>;
