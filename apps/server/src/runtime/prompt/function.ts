import { oneLine } from "./safe-text";
import type { PromptInput } from "./types";

/**
 * The business function section: rows only. Its name and ids, each stage with its key and its owner, each type with
 * its fields, the counts of the server, the work products that wait to go out against the cap, each measure that an agent reads, and the documents of the team. It prints only on a run with a task.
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
  for (const d of input.documents.filter((document) => document.ofFunction && document.id)) lines.push(`- Document: ${JSON.stringify(d.title)}, key ${JSON.stringify(d.key)}, documentId ${d.id}.`);
  return lines;
}
