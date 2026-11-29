import { writtenTaskRefusal } from "../../repos/function-of-task";
import type { StageInFull } from "../../repos/stage-definitions";
import { oneLine } from "./safe-text";
import type { PromptInput } from "./types";

/** The line that opens a stage in full. `place` says where the stage is from the stage of the work product. */
const stageLine = (place: "Next" | "Earlier", stage: StageInFull): string => `- ${place} stage: ${JSON.stringify(oneLine(stage.name))}, key ${JSON.stringify(stage.key)}, ${stage.owner ? `owner ${oneLine(stage.owner.name)}` : "no owner"}.`;

/**
 * The description, the skill and each rule of a stage whose task the agent writes. Each line gives the stage, because
 * the section prints 2 or more stages. A part that the stage does not have gets no line. The Skills section has the
 * description of a skill that the run holds, so the line of that skill gives the slug only.
 */
function partsOfStage(stage: StageInFull, held: PromptInput["skills"]): string[] {
  const of = JSON.stringify(oneLine(stage.name));
  const lines: string[] = [];
  const description = oneLine(stage.description);
  if (description !== "") lines.push(`- Description of ${of}: ${description}`);
  const { slug, description: when } = stage.skill ?? {};
  const skill = held.some((one) => one.slug === slug && one.description === when) ? "" : oneLine(when ?? "");
  if (slug) lines.push(`- Skill of ${of}: ${slug}.${skill ? ` ${skill}` : ""}`);
  for (const rule of stage.rules) {
    const text = oneLine(rule.text);
    const check = oneLine(rule.checkQuestion ?? "");
    if (text !== "") lines.push(`- Rule of ${of}: ${text}${check ? ` Check: ${check}` : ""}`);
  }
  return lines;
}

/**
 * The work product a task is one step of: its fields, its deliverable, the version that the person approved, the
 * notes of its moves, what done on the task does, and the next stage. The task has a status and no stage. The work
 * product has the stage, and done on the last open task of a stage moves it on.
 *
 * The next stage is in full while the agent must write its task. Each earlier stage is in full, because a send-back
 * goes to 1 of them with a task. The section "Your stage" has the stage of the task, so that stage is never in full here.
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
  // The section "Your stage" has the description, the skill and the rules of the stage of the task.
  const parts = (stage: StageInFull) => (stage.key === wp.taskStage?.key ? [] : partsOfStage(stage, input.skills));
  if (done.kind === "waits") lines.push(`- When this task is done: ${done.open === 1 ? "1 other task of it is open" : `${done.open} other tasks of it are open`}, so it does not move. Done on the last open task moves it.`);
  if (done.kind === "moves") {
    lines.push(`- When this task is done: it moves to ${JSON.stringify(done.to)}.`);
    if (done.toKey !== undefined) {
      // `create_task` refuses a task for a next stage with no owner. The prompt and the refusal read 1 function, so they cannot disagree.
      const refused = writtenTaskRefusal(wp.stage ?? "", done.nextStages ?? 1, { name: done.to, owned: Boolean(done.owner) }) !== null;
      const task = refused ? "" : done.written ? ` Its task is written: ${done.written}.` : " Its task: not written.";
      lines.push(`- Next stage: ${JSON.stringify(done.to)}, key ${JSON.stringify(done.toKey)}, ${done.owner ? `owner ${oneLine(done.owner)}` : "no owner"}.${task}`);
      if (done.stage) lines.push(...parts(done.stage));
    }
  }
  if (done.kind === "sends_out") lines.push("- When this task is done: it goes out. A rule may hold the done for the person first. Then the person approves it, and their yes sends it out.");
  if (done.kind === "closes") lines.push("- When this task is done: it closes.");
  if (done.kind === "choice") {
    lines.push(`- When this task is done: it does not move by itself. ${done.owner ? `${oneLine(done.owner)} chooses` : "The stage owner chooses"} the next stage: ${done.options.map(oneLine).join(" or ")}.`);
    for (const stage of done.stages ?? []) lines.push(stageLine("Next", stage), ...parts(stage));
  }
  if (done.kind === "out") lines.push("- It is out. Done on this task does not move it.");
  for (const stage of wp.earlier ?? []) lines.push(stageLine("Earlier", stage), ...parts(stage));
  return lines;
}
