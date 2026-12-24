import { oneLine, oneSentence } from "./safe-text";
import type { FunctionDocumentLine, PromptInput } from "./types";

/** The most characters of the note of a document's last change that its line prints. */
export const DOCUMENT_NOTE_MAX_CHARS = 120;

/**
 * The business function section: rows only. Its name and ids, its folder, the other functions from its catalog entry, each stage with its key and its owner, each type with
 * its fields, the counts of the server, the work products that wait to go out against the cap, each measure that an agent reads, and each document of the function with its size and its last change. It prints only on a run with a task.
 */
export function functionSection(input: PromptInput): string[] {
  const fn = input.businessFunction;
  if (!input.task || !fn) return [];
  const ids = [fn.functionId ? ` businessFunctionId ${fn.functionId}.` : "", fn.pipelineId ? ` pipelineId ${fn.pipelineId}.` : ""].join("");
  const lines = ["", "## Your business function", `- Name: ${JSON.stringify(fn.name)}.${ids}`];
  if (fn.folder) lines.push(`- Folder of this function: ${fn.folder}. The files of this function's own work are kept here.`);
  // Two installs of one entry follow the same skills, and those skills name the same files and the same kind of account.
  const others = fn.sameEntry ?? [];
  for (const other of others) lines.push(`- Another function from the same catalog entry: ${JSON.stringify(oneLine(other.name))}, businessFunctionId ${other.functionId}, folder ${other.folder}.`);
  if (others.length > 0) lines.push("- The work, the folders, the files and the accounts of each other function belong to that function. The folder of a function does not include the folders of other functions. This run works only on its own function.");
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
  for (const d of input.functionDocuments ?? []) lines.push(documentLine(d));
  if (input.methodChanges?.length) {
    lines.push("Current team methods take precedence over historical findings. Existing approval and publishing rules still apply.");
    for (const change of input.methodChanges) lines.push("- " + JSON.stringify(oneLine(change)));
  }
  return lines;
}

/**
 * The line of 1 document. The line of an attached document also says who attached it. It says so when the agent may
 * not read the text.
 */
export function documentLine(d: FunctionDocumentLine): string {
  const note = d.note ? oneLine(d.note) : "";
  const lastChange = note ? ` Last change: ${JSON.stringify(note.length > DOCUMENT_NOTE_MAX_CHARS ? `${note.slice(0, DOCUMENT_NOTE_MAX_CHARS - 1)}…` : note)}` : "";
  const attached = d.attached ? ` Attached by ${d.attached.by === null ? "the routine of this task" : JSON.stringify(d.attached.by)}.${d.attached.hidden ? " Not printed: its text is hidden until the boss publishes it." : ""}` : "";
  // What belongs in the document goes right after its title, so an agent reads it before it writes there.
  const named = d.purpose ? `${JSON.stringify(d.title)}. For: ${oneSentence(d.purpose)} Key` : `${JSON.stringify(d.title)}, key`;
  return `- Document: ${named} ${JSON.stringify(d.key)}, documentId ${d.id}, ${d.chars.toLocaleString("en-US")} ${d.chars === 1 ? "character" : "characters"}, changed ${d.changedOn}.${attached}${lastChange}`;
}
