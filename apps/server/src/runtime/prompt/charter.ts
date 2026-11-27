import { CHARTER_DOCUMENT, CHARTER_MAX_CHARS, HOW_YOU_WORK, WRITING_STYLE_INSTRUCTION } from "@hindsight-os/shared";
import { missionBody } from "./safe-text";
import type { PromptInput } from "./types";

/** The heading `HOW_YOU_WORK` opens with; everything from it on is the shared rules, not this agent's own charter. */
const RULES_HEADING = "## How you work";

/**
 * The agent's own charter, with the company's working rules as they read today.
 *
 * `composeCharter` baked `HOW_YOU_WORK` into the charter at hire and the row never changed again, so fixing a
 * rule fixed it only for companies created afterwards. A rule that told agents to wait for a person stopped
 * three companies, and after it was corrected every agent already hired went on waiting, because each carried
 * its own frozen copy. Rules are the company's, not the hire's.
 *
 * The agent-specific part above the rules is kept exactly as it is, including any edit the Boss made to it.
 */
export function withCurrentRules(charter: string): string {
  const own = charter.split(RULES_HEADING)[0] ?? charter;
  // The agent writes its own charter. So it gets the plan's safety: a limit, low headings and closed fences.
  return `${charterBody(own)}\n\n${HOW_YOU_WORK}`.trim();
}

/** The line that ends a charter the prompt had to cut. */
export const CHARTER_CUT_NOTE = "(The rest of the charter is cut. Shorten it.)";

/** The charter's body, made safe the same way as a plan. The title line stays, as a low heading. */
export function charterBody(body: string): string {
  return missionBody(body, { cutNote: CHARTER_CUT_NOTE, keepTitle: true, maxChars: CHARTER_MAX_CHARS });
}

/** Task 2.8: every agent owns its charter, and changes it with a reason. */
export const CHARTER_OWNED = "Your charter is yours. When you learn a better way to do your part, change it and give the reason.";

/** The agent owns its charter, and here is how it changes it. In the task prompt, because a resumed session gets no system prompt. */
export function charterLines(input: PromptInput): string[] {
  // An absent ownerId means the agent itself.
  const how = input.tools === "mcp" ? "call upsert_document" : "POST /api/v1/agents/me/documents";
  const owner = input.agent.id ? `, ownerId ${input.agent.id}` : "";
  return ["", CHARTER_OWNED, `To change it, ${how} with ownerKind "agent"${owner}, key "${CHARTER_DOCUMENT.key}" and title ${JSON.stringify(CHARTER_DOCUMENT.title)}. Send the whole new body. Put the reason in the summary.`];
}

/** The system prompt: who the agent is, its charter with the rules of today, and the writing rule. */
export function systemPrompt(input: PromptInput): string {
  const charter = withCurrentRules(input.agent.charter);
  // Every run gets the writing rule, after the charter, so an organization that edits a charter cannot drop it.
  return [`You are ${input.agent.name}, ${input.agent.title} at ${input.company.name}.`, charter ? `\n${charter}` : "", `\n${WRITING_STYLE_INSTRUCTION}`].join("\n").trim();
}
