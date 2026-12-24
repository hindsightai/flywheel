import { PLAN_MAX_CHARS } from "@hindsightai/shared";
import type { PromptInput } from "./types";
import { hasText, safeBody } from "./safe-text";

/** The line that ends a plan the prompt had to cut. */
export const PLAN_CUT_NOTE = `(The prompt shows the first ${PLAN_MAX_CHARS.toLocaleString("en-US")} characters of the plan.)`;

/** The Plan section. The team lead wrote the plan, so it is not quoted. The team follows it unless a rule says otherwise. */
export function planSection(input: PromptInput): string[] {
  const p = input.plan;
  if (!p) return [];
  const body = hasText(p.body) ? safeBody(p.body, { cut: { maxChars: PLAN_MAX_CHARS, note: PLAN_CUT_NOTE } }) : "";
  if (p.optionalPlanning) {
    if (!body && !p.byLead) return [];
    const guidance = p.byLead
      ? [`For ongoing work, maintain shared strategy with write_plan (businessFunctionId ${p.businessFunctionId}) when it helps future decisions. Revisit it when results or feedback change the approach. For a single task, use a task document with key "plan" only if useful. Keep working without waiting for plan approval.`]
      : [];
    return ["", "## Operating context", ...guidance, ...(body ? ["Current strategy", "", body] : []), ""];
  }
  // Explicit plan-first workflows show the lead the pending step.
  if (body.length === 0 && !p.byLead) return [];
  const owner = p.byLead ? `- You lead ${JSON.stringify(p.functionName)}. businessFunctionId ${p.businessFunctionId}.` : `- The lead of ${JSON.stringify(p.functionName)} owns the plan.`;
  return ["", "## Plan", owner, p.acceptedAt ? `- Plan: accepted on ${p.acceptedAt}.` : "- Plan: not accepted.", "", body.length > 0 ? body : "The plan has no text yet.", ""];
}
