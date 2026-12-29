import { DELIVERY_OWNER, DELIVERY_REVIEWER } from "./execution";
import { CHARTER_MAX_CHARS } from "@hindsightai/shared";
import { safeBody } from "./safe-text";
import type { PromptInput } from "./types";

/** The line that ends a charter the prompt had to cut. */
export const CHARTER_CUT_NOTE = `(The prompt shows the first ${CHARTER_MAX_CHARS.toLocaleString("en-US")} characters of the charter.)`;

/** The charter's body, made safe the same way as a plan. The title line stays, as a low heading. */
export function charterBody(body: string): string {
  return safeBody(body, { keepTitle: true, cut: { maxChars: CHARTER_MAX_CHARS, note: CHARTER_CUT_NOTE } });
}

/**
 * The system prompt: who the agent is, and its charter. The agent writes its own charter, so the charter gets the
 * plan's safety: a limit, low headings and closed fences.
 */
export function systemPrompt(input: PromptInput): string {
  const charter = charterBody(input.agent.charter);
  const identity = [`You are ${input.agent.name}, ${input.agent.title} at ${input.company.name}.`, charter ? `\n${charter}` : ""].join("\n").trim();
  if (input.execution?.kind === "lookback") return identity +
    "\nReview only the assigned case. Use the supplied evidence and scoped learning tools. Finish with complete_lookback and stop.";
  if (input.execution?.kind !== "delivery") return identity;
  const instructions = input.execution.phase === "owner" ? DELIVERY_OWNER : DELIVERY_REVIEWER;
  return identity + "\n\n# Instructions for this run\n" + instructions;
}
