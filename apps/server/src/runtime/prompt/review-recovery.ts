import { payloadOf } from "./payload";
import { fence } from "./safe-text";
import type { PromptInput } from "./types";

export const OWNER_FEEDBACK_DIRECTIONS = "The owner’s feedback is awaiting an answer, a revision, or both. The original request tool returns the decision with an answer or clarification. reply_to_request with beginRework: true, expectedAttemptId and expectedOwnerMessageId records the response and starts revision work from the owner’s exact message. Execution remains unauthorized.";

export function reviewRecoverySection(input: PromptInput): string[] {
  const review = payloadOf(input).reviewRecovery as Record<string, unknown> | undefined;
  if (!review) return [];
  const lines = ["", "## Missing review approval", `Request thread ${String(review.threadId)}${typeof review.subject === "string" ? `: ${JSON.stringify(review.subject)}` : ""}.`,
    `Task ${String(review.taskIdentifier)} shows revision ${String(review.revisionId)} and still needs the boss's approval.`];
  if (review.escalated === true) {
    lines.push("Previous recovery runs left this review without an approval request. Ask its owner to restore the approval in the same thread.");
    return lines;
  }
  if (review.expectedOwnerMessageId) {
    lines.push(`The owner handed this decision back with intent ${String(review.intent)}. Include expectedAttemptId ${String(review.expectedAttemptId)} and expectedOwnerMessageId ${String(review.expectedOwnerMessageId)} in the draft. Give your answer or change summary in its body.`);
  }
  if (review.intent === "feedback") lines.push(OWNER_FEEDBACK_DIRECTIONS);
  if (review.documentReviewInteractionId) lines.push(`Owner edits and anchored comments are available through read_document_review with interactionId ${String(review.documentReviewInteractionId)}.`);
  if (typeof review.lastReply === "string") lines.push("The boss last wrote:", fence(review.lastReply));
  lines.push(`Read the owner's reply in this thread. When the work is ready, resume this checkpoint using request_review with scope.kind product_checkpoint, workProductId ${String(review.workProductId)}, stageId ${String(review.stageId)}, this draft.threadId and the revision you checked. The server resolves the existing decision.`);
  return lines;
}
