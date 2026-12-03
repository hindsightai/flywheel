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
  if (typeof review.lastReply === "string") lines.push("The boss last wrote:", fence(review.lastReply));
  lines.push("If this exact revision is still ready and there is no live approval, use request_review with the original subject, this draft.threadId, and a new deliveryKey. Ask the boss to approve the version shown in that thread. Leave the decision to the boss.");
  return lines;
}
