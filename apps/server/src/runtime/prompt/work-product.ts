import { writtenTaskRefusal } from "../../repos/function-of-task";
import type { StageInFull } from "../../repos/stage-definitions";
import { oneLine } from "./safe-text";
import type { PromptInput } from "./types";

/** The line that opens 1 next stage of a choice. */
const stageLine = (stage: StageInFull): string => `- Next stage: ${JSON.stringify(oneLine(stage.name))}, key ${JSON.stringify(stage.key)}, ${stage.owner ? `owner ${oneLine(stage.owner.name)}` : "no owner"}.`;

/**
 * The description, the skill and each rule of a stage whose task the agent writes. Each line gives the stage, because
 * a choice prints 2 or more stages. A part that the stage does not have gets no line. The Skills section has the
 * description of a skill that the run holds, so the line of that skill gives the slug only. The run holds the skill of
 * a next stage as a file, so the line gives its path, as "Your stage" gives the path of the skill of the task's stage.
 * A harness that does not read files has the body in the Skills section, so the line gives no path.
 */
function partsOfStage(stage: StageInFull, held: PromptInput["skills"], skillId: string | null): string[] {
  const of = JSON.stringify(oneLine(stage.name));
  const lines: string[] = [];
  const description = oneLine(stage.description);
  if (description !== "") lines.push(`- Description of ${of}: ${description}`);
  const { slug, description: when } = stage.skill ?? {};
  const skill = held.some((one) => one.slug === slug && one.description === when) ? "" : oneLine(when ?? "");
  // 2 skills can have 1 slug, so the id finds the file. A skill that the run does not hold has no file here.
  const file = skillId ? held.find((one) => one.nextStageSkillId === skillId)?.path : undefined;
  if (slug) lines.push(`- Skill of ${of}: ${slug}.${skill ? ` ${skill}` : ""}${file ? ` File: ${file}` : ""}`);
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
 * A next stage is in full while the agent must write its task. No other stage is in full: `list_stages` gives it. The
 * section "Your stage" has the stage of the task, so that stage is never in full here.
 */
export function workProductSection(input: PromptInput): string[] {
  const wp = input.task?.workProduct;
  if (!wp) return [];
  const lines = ["", "## The work product", `- Work product: ${JSON.stringify(wp.title)}, a ${oneLine(wp.label)}, workProductId ${wp.id}, typeId ${wp.typeId}. This task is one step of it.`];
  if (wp.definitionVersion) lines.push(`- Work type definition v${wp.definitionVersion}: ${JSON.stringify(oneLine(wp.definitionReason ?? ""))}.`);
  const values = Object.entries(wp.fields).filter(([, value]) => value !== undefined && value !== null && value !== "");
  if (values.length > 0) lines.push(`- Fields: ${values.map(([name, value]) => `${name} ${JSON.stringify(value)}`).join("; ")}`);
  if (wp.resolution) lines.push(`- Resolution: ${JSON.stringify(wp.resolution)}`);
  const version = wp.deliverable;
  const note = version?.note ? oneLine(version.note) : "";
  lines.push(version ? `- Deliverable: version ${version.version}, written ${version.writer ? `by ${oneLine(version.writer)} ` : ""}on ${version.writtenOn}${note ? `. Its note: ${JSON.stringify(note)}` : ""}.` : "- Deliverable: nobody has written it yet.");
  if (wp.ownerDecisions?.length) {
    lines.push("Accepted owner decisions (full text and protected values in read_deliverable):");
    for (const decision of wp.ownerDecisions) lines.push(`- ${decision.scope}: ${JSON.stringify(oneLine(decision.approved).slice(0, 600))} (baselineId ${decision.id}, threadId ${decision.threadId}).`);
  }
  if (wp.approved) lines.push(`- Approved by the boss: version ${wp.approved.version}, on ${wp.approved.on}.`);
  for (const move of wp.moves ?? []) lines.push(`- ${move.kind === "sent_back" ? "Sent back" : "Moved"} on ${move.on}${move.by ? ` by ${oneLine(move.by)}` : ""}, from ${oneLine(move.from)} to ${oneLine(move.to)}: ${JSON.stringify(oneLine(move.note))}`);
  const done = wp.done;
  // The section "Your stage" has the description, the skill and the rules of the stage of the task.
  const skillIdOf = (stage: StageInFull) => wp.nextStageSkills?.find((one) => one.stageKey === stage.key)?.skillId ?? null;
  const parts = (stage: StageInFull) => (stage.key === wp.taskStage?.key ? [] : partsOfStage(stage, input.skills, skillIdOf(stage)));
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
  if (wp.ownerHandoff && done.kind === "sends_out" && version && wp.approved?.version === version.version) {
    lines.push("- The boss already approved this version for manual delivery. Mark the preparation task done when the copy is ready. Flywheel then asks the boss to confirm delivery. Do not ask for approval again, send the copy or record delivery yourself.");
  } else if (wp.ownerHandoff) lines.push("- The boss delivers the approved version. Prepare the copy for the boss. Flywheel handles approval and confirmation of delivery. No agent publishes it or sends it to an audience.");
  else if (done.kind === "sends_out") lines.push("- When this task is done: it goes out. A rule may hold the done for the boss first. Then the boss approves it, and the yes sends it out.");
  if (done.kind === "closes") lines.push("- When this task is done: it closes.");
  if (done.kind === "choice") {
    lines.push(`- When this task is done: it does not move by itself. ${done.owner ? `${oneLine(done.owner)} chooses` : "The stage owner chooses"} the next stage: ${done.options.map(oneLine).join(" or ")}.`);
    for (const stage of done.stages ?? []) lines.push(stageLine(stage), ...parts(stage));
  }
  if (done.kind === "out") lines.push("- It is out. Done on this task does not move it.");
  return lines;
}
