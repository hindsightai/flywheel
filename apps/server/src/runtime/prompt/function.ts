import { PACING_DEFAULTS } from "@hindsight-os/shared";
import { oneLine } from "./safe-text";
import type { FunctionDocumentLine, PromptInput } from "./types";

/** The most characters of the note of a document's last change that its line prints. */
export const DOCUMENT_NOTE_MAX_CHARS = 120;

/**
 * The business function section: rows only. Its name and ids, each stage with its key and its owner, each type with
 * its fields, the counts of the server, the work products that wait to go out against the cap, each measure that an agent reads, and each document of the function with its size and its last change. It prints only on a run with a task.
 */
export function functionSection(input: PromptInput): string[] {
  const fn = input.businessFunction;
  if (!input.task || !fn) return [];
  const ids = [fn.functionId ? ` businessFunctionId ${fn.functionId}.` : "", fn.pipelineId ? ` pipelineId ${fn.pipelineId}.` : ""].join("");
  const lines = ["", "## Your business function", `- Name: ${JSON.stringify(fn.name)}.${ids}`];
  const stages = fn.stages ?? [];
  if (stages.length > 0) lines.push(`- Stages: ${stages.map((stage) => `${JSON.stringify(oneLine(stage.name))}${stage.key ? `, key ${JSON.stringify(stage.key)}` : ""}, ${stage.owner ? `owner ${oneLine(stage.owner)}` : "no owner"}`).join("; ")}`);
  for (const type of fn.functionId ? (fn.deliverables ?? []) : []) {
    const fields = type.fields.map((f) => (f.required ? `${f.name} (required)` : f.name)).join(", ");
    lines.push(`- Type: ${JSON.stringify(type.label)},${type.key ? ` typeKey ${JSON.stringify(type.key)},` : ""} typeId ${type.id}. ${type.sendsOut === false ? "It is tracked." : "It goes out."}${fields ? ` Fields: ${fields}.` : ""}${type.identityField ? ` Identity field: ${type.identityField}.` : ""}`);
  }
  // The server's own counts. An agent that counted lines in its own document reported 0 after 3.
  const counts = fn.counts ?? [];
  if (counts.length > 0) lines.push(`- Counted by the server today: ${counts.map((count) => `${count.name} ${count.unit === "percent" ? `${count.value}%` : count.value}`).join("; ")}.`);
  if (typeof fn.wipCap === "number") lines.push(`- Waiting to go out: ${fn.waitingToGoOut ?? 0} of ${fn.wipCap}.`);
  for (const measure of fn.measures ?? []) lines.push(`- Measure: ${JSON.stringify(measure.name)}, key ${JSON.stringify(measure.key)}${measure.origin ? `, read on ${measure.origin}` : ""}.`);
  for (const d of input.functionDocuments ?? []) lines.push(documentLine(d, input.documentPromptChars ?? PACING_DEFAULTS.documentPromptChars));
  return lines;
}

/** Who attached a document, as a heading and a line say it. */
export const attachedBy = (by: string | null): string => (by === null ? "the routine of this task" : JSON.stringify(by));

/**
 * The line of 1 document that does not print in full. An attached document also says who attached it and why it does
 * not print. `limit` is the most characters of attached documents that the prompt prints.
 */
export function documentLine(d: FunctionDocumentLine, limit: number): string {
  const note = d.note ? oneLine(d.note) : "";
  const lastChange = note ? ` Last change: ${JSON.stringify(note.length > DOCUMENT_NOTE_MAX_CHARS ? `${note.slice(0, DOCUMENT_NOTE_MAX_CHARS - 1)}…` : note)}` : "";
  const why = d.attached?.left === "hidden" ? "its text is hidden until a person publishes it" : `the attached documents are over the limit of ${limit.toLocaleString("en-US")} characters`;
  const attached = d.attached ? ` Attached by ${attachedBy(d.attached.by)}. Not printed: ${why}.` : "";
  return `- Document: ${JSON.stringify(d.title)}, key ${JSON.stringify(d.key)}, documentId ${d.id}, ${d.chars.toLocaleString("en-US")} ${d.chars === 1 ? "character" : "characters"}, changed ${d.changedOn}.${attached}${lastChange}`;
}
