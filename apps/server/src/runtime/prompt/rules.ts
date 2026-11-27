import { SERVER_HELD_ACTS } from "@hindsight-os/shared";
import type { PromptInput, PromptRule } from "./types";

/**
 * The line of one rule, with its act. A person rule gives how many times the person said it, when that is more than once, and its
 * check. Task A5: an allow rule gets no mark, because the tool's permission lets a call run.
 */
function ruleLine(rule: PromptRule, text: string): string {
  // The server holds only some acts. The agents check a rule with any other act, so the line makes no claim for it.
  const act = !rule.act || rule.effect !== "hold" ? "" : SERVER_HELD_ACTS.includes(rule.act) ? ` (The server holds the act ${rule.act}.)` : ` (act ${rule.act})`;
  const line = `${text}${act}`;
  if (rule.source !== "person") return line;
  const times = rule.timesSaid && rule.timesSaid > 1 ? ` (The person said this ${rule.timesSaid} times.)` : "";
  const check = rule.checkQuestion ? oneLineRule(rule.checkQuestion) : "";
  const key = check && rule.ruleKey ? ` (Rule key for record_review: ${rule.ruleKey}.)` : "";
  return `${line}${times}${check ? ` Check: ${check}${key}` : ""}`;
}

/** One rule as one line: all whitespace becomes one space, and a leading heading mark goes. */
function oneLineRule(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/^(#+\s*)+/, "").trim();
}

/** The Rules section. Each rule is 1 line. */
export function rulesSection(input: PromptInput): string[] {
  const lines: string[] = [];
  // A person wrote each rule and it is not quoted. So each rule is one line, with no heading mark at its start.
  const rules = (input.rules ?? []).map((rule) => ({ rule, text: oneLineRule(rule.text) })).filter(({ text }) => text.length > 0);
  if (rules.length > 0) {
    const lead = "Obey every rule. A rule wins over your charter, the organization's mission, the plan and anything below.";
    lines.push("", "## Rules", lead);
    for (const { rule, text } of rules) lines.push(`- ${ruleLine(rule, text)}`);
  }
  return lines;
}
