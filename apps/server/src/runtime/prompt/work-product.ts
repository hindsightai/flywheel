import { writtenTaskRefusal } from "../../repos/function-of-task";
import { oneLine } from "./safe-text";
import type { PromptInput } from "./types";

/**
 * The work product a task is one step of: its fields, its deliverable, the version that the person approved, the
 * notes of its moves, what done on the task does, and the next stage. The task has a status and no stage. The work product has the stage, and done on the last open task of a
 * stage moves it on.
 */
export function workProductSection(input: PromptInput): string[] {
  const wp = input.task?.workProduct;
  if (!wp) return [];
  const lines = ["", "## The work product", `- Work product: ${JSON.stringify(wp.title)}, a ${oneLine(wp.label)}, workProductId ${wp.id}, typeId ${wp.typeId}. This task is one step of it.`];
  const values = Object.entries(wp.fields).filter(([, value]) => value !== undefined && value !== null && value !== "");
  if (values.length > 0) lines.push(`- Fields: ${values.map(([name, value]) => `${name} ${JSON.stringify(value)}`).join("; ")}`);
  if (wp.resolution) lines.push(`- Resolution: ${JSON.stringify(wp.resolution)}`);
  const version = wp.deliverable;
  const note = version?.note ? oneLine(version.note) : "";
  lines.push(version ? `- Deliverable: version ${version.version}, written ${version.writer ? `by ${oneLine(version.writer)} ` : ""}on ${version.writtenOn}${note ? `. Its note: ${JSON.stringify(note)}` : ""}.` : "- Deliverable: nobody has written it yet.");
  if (wp.approved) lines.push(`- Approved by the person: version ${wp.approved.version}, on ${wp.approved.on}.`);
  for (const move of wp.moves ?? []) lines.push(`- ${move.kind === "sent_back" ? "Sent back" : "Moved"} on ${move.on}${move.by ? ` by ${oneLine(move.by)}` : ""}, from ${oneLine(move.from)} to ${oneLine(move.to)}: ${JSON.stringify(oneLine(move.note))}`);
  const done = wp.done;
  if (done.kind === "waits") lines.push(`- When this task is done: ${done.open === 1 ? "1 other task of it is open" : `${done.open} other tasks of it are open`}, so it does not move. Done on the last open task moves it.`);
  if (done.kind === "moves") {
    lines.push(`- When this task is done: it moves to ${JSON.stringify(done.to)}.`);
    if (done.toKey !== undefined) {
      // `create_task` refuses a task for a next stage with no owner. The prompt and the refusal read 1 function, so they cannot disagree.
      const refused = writtenTaskRefusal(wp.stage ?? "", done.nextStages ?? 1, { name: done.to, owned: Boolean(done.owner) }) !== null;
      const task = refused ? "" : done.written ? ` Its task is written: ${done.written}.` : " Its task: not written.";
      lines.push(`- Next stage: ${JSON.stringify(done.to)}, key ${JSON.stringify(done.toKey)}, ${done.owner ? `owner ${oneLine(done.owner)}` : "no owner"}.${task}`);
    }
  }
  if (done.kind === "sends_out") lines.push("- When this task is done: it goes out. A rule may hold the done for the person first. Then the person approves it, and their yes sends it out.");
  if (done.kind === "closes") lines.push("- When this task is done: it closes.");
  if (done.kind === "choice") lines.push(`- When this task is done: it does not move by itself. ${done.owner ? `${oneLine(done.owner)} chooses` : "The stage owner chooses"} the next stage: ${done.options.map(oneLine).join(" or ")}.`);
  if (done.kind === "out") lines.push("- It is out. Done on this task does not move it.");
  return lines;
}
