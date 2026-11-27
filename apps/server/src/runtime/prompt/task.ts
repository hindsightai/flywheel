import type { PromptInput, TaskResults } from "./types";
import { fence } from "./safe-text";
import { workProductLines } from "./work-product";

/** At most this many finished tasks in each results section. */
export const RESULTS_MAX_TASKS = 20;

/** Each summary is cut to this many characters. */
export const RESULT_SUMMARY_MAX_CHARS = 500;

/** At most this many documents of each finished task. */
export const RESULT_DOCUMENTS_MAX = 10;

/** One line, cut to the cap. A summary with a line break in it cannot open a section. */
function resultSummary(summary: string | null): string {
  const flat = (summary ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return "none";
  return JSON.stringify(flat.length > RESULT_SUMMARY_MAX_CHARS ? `${flat.slice(0, RESULT_SUMMARY_MAX_CHARS - 1)}…` : flat);
}

function renderResults(lines: string[], heading: string, results: TaskResults | null | undefined, noun: string): void {
  if (!results || results.shown.length === 0) return;
  lines.push("", heading, "Each task is done. Read a document only when you need its full text.");
  const shown = results.shown.slice(0, RESULTS_MAX_TASKS);
  for (const r of shown) {
    lines.push(`- ${r.identifier}: ${JSON.stringify(r.title)}`, `  Summary: ${resultSummary(r.summary)}`);
    if (r.documents.length > 0) {
      const named = r.documents.slice(0, RESULT_DOCUMENTS_MAX).map((d) => `${JSON.stringify(d.title)} (key: ${d.key}, id: ${d.id})`);
      const more = r.documents.length - RESULT_DOCUMENTS_MAX;
      lines.push(`  Documents: ${named.join("; ")}${more > 0 ? `; and ${more} more` : ""}`);
    }
  }
  const left = Math.max(results.total, results.shown.length) - shown.length;
  if (left > 0) lines.push(`${left} more ${noun} are not shown.`);
}

/** The Task section: its fields, its work product and its description. */
export function taskSection(input: PromptInput): string[] {
  const lines: string[] = [];
  const t = input.task;
  if (!t) return lines;
  lines.push("", "## Task", `- Identifier: ${t.identifier}`, `- Title: ${JSON.stringify(t.title)}`, `- Status: ${t.status}`, `- Priority: ${["none", "urgent", "high", "medium", "low"][t.priority] ?? "none"}`);
  const wp = t.workProduct;
  if (wp) lines.push(...workProductLines(wp, input.tools, input.canCreateTasks === true));
  if (t.description.trim()) lines.push("", "Description:", fence(t.description));
  return lines;
}

/** The parent, the subtasks, and what the finished tasks produced. */
export function taskTreeSection(input: PromptInput): string[] {
  const lines: string[] = [];
  const t = input.task;
  if (!t) return lines;
  if (t.parent) lines.push("", "## Parent", `${t.parent.identifier}: ${JSON.stringify(t.parent.title)}`);
  if (t.children.length > 0) {
    lines.push("", "## Subtasks");
    for (const c of t.children) lines.push(`- ${c.identifier} (${c.status}): ${JSON.stringify(c.title)}`);
  }
  renderResults(lines, "## What the finished subtasks produced", t.childResults, "finished subtasks");
  renderResults(lines, "## What the tasks this task depends on produced", t.inputResults, "finished tasks this task depends on");
  return lines;
}
