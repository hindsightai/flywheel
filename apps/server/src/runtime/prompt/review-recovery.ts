import { payloadOf } from "./payload";
import { fence } from "./safe-text";
import type { PromptInput } from "./types";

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
  if (typeof review.lastReply === "string") lines.push("The boss last wrote:", fence(review.lastReply));
  lines.push(`Read the owner's reply in this thread. When the work is ready, resume this checkpoint using request_review with scope.kind product_checkpoint, workProductId ${String(review.workProductId)}, stageId ${String(review.stageId)}, this draft.threadId and the revision you checked. The server resolves the existing decision.`);
  return lines;
}
