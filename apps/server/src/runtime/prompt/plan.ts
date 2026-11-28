import { PLAN_MAX_CHARS } from "@hindsight-os/shared";
import type { PromptInput } from "./types";
import { hasText, safeBody } from "./safe-text";

/** The line that ends a plan the prompt had to cut. */
export const PLAN_CUT_NOTE = `(The prompt shows the first ${PLAN_MAX_CHARS.toLocaleString("en-US")} characters of the plan.)`;

/** The Plan section. The team lead wrote the plan, so it is not quoted. The team follows it unless a rule says otherwise. */
export function planSection(input: PromptInput): string[] {
  const p = input.plan;
  if (!p) return [];
  const body = hasText(p.body) ? safeBody(p.body, { cut: { maxChars: PLAN_MAX_CHARS, note: PLAN_CUT_NOTE } }) : "";
  // The lead sees the section even for an empty plan, because writing it is the lead's first duty.
  if (body.length === 0 && !p.byLead) return [];
  const owner = p.byLead ? `- You lead ${JSON.stringify(p.functionName)}. businessFunctionId ${p.businessFunctionId}.` : `- The lead of ${JSON.stringify(p.functionName)} owns the plan.`;
  return ["", "## Plan", owner, p.acceptedAt ? `- Plan: accepted on ${p.acceptedAt}.` : "- Plan: not accepted.", "", body.length > 0 ? body : "The plan has no text yet.", ""];
}
