import { z } from "zod";
import { DOCUMENT_MAX_CHARS } from "./documents";

/** A copy of the Markdown the agent chose to share with this message. */
export const SharedMessageDocument = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(DOCUMENT_MAX_CHARS).refine(value => value.trim().length > 0, "Document cannot be blank"),
}).describe("Optional reading material. Give the document title and full Markdown text as sent.");
export type SharedMessageDocument = z.infer<typeof SharedMessageDocument>;

/** A preview links to the exact deployment and path under review. */
export const ReviewPreviewUrl = z.url({ protocol: /^https$/ }).max(8192)
  .regex(/^https:\/\/[^/@?#\\\s]+(?:[/?#]|$)/i, "Give a full HTTPS preview URL without credentials");

/** The words the boss reads. Structured actions come from the source request. */
export const RequestMessageDraft = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().max(20000).refine((value) => value.trim().length > 0, "Message cannot be blank"),
  document: SharedMessageDocument.optional(),
  deliveryKey: z.uuid(),
  threadId: z.uuid().optional(),
  revisionId: z.uuid().optional(),
  expectedAttemptId: z.uuid().optional(),
  expectedOwnerMessageId: z.uuid().optional(),
  previewUrl: ReviewPreviewUrl.optional(),
});
export type RequestMessageDraft = z.infer<typeof RequestMessageDraft>;

export const ReviewScope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("product_checkpoint"), workProductId: z.uuid(), stageId: z.uuid().nullable() }),
  z.object({ kind: z.literal("task_artifact"), artifactId: z.uuid() }),
]);
export type ReviewScope = z.infer<typeof ReviewScope>;

export const ReviewOffer = RequestMessageDraft.extend({ revisionId: z.uuid() });
export type ReviewOffer = z.infer<typeof ReviewOffer>;

export const RequestThreadFollowUp = RequestMessageDraft.omit({ threadId: true }).extend({
  authorAttemptId: z.uuid().optional(),
  disposition: z.enum(["answered", "withdrawn"]).optional(),
  replacementThreadId: z.uuid().optional(),
  beginRework: z.literal(true).optional().describe("The reply answers the owner and starts rework from their exact feedback. Include expectedAttemptId and expectedOwnerMessageId."),
});

export const AgentRequestMessage = z.object({
  threadId: z.uuid(),
  messageId: z.uuid(),
});
export type AgentRequestMessage = z.infer<typeof AgentRequestMessage>;
