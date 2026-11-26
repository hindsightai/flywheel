import { writtenTaskRefusal } from "../../repos/function-of-task";
import type { PromptInput, TaskWorkProduct } from "./input";

/**
 * Spec 2026-11-03: the work product a task is one step of. The task has a status and no stage. The work product has
 * the stage, and done on the last open task of a stage moves it on. So the prompt says what done does.
 */
export function workProductLines(wp: TaskWorkProduct, tools: PromptInput["tools"], canCreateTasks: boolean): string[] {
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  const lines = [`- Work product: ${JSON.stringify(wp.title)}, a ${flat(wp.label)}, workProductId ${wp.id}, typeId ${wp.typeId}. This task is one step of it.`];
  const values = Object.entries(wp.fields).filter(([, value]) => value !== undefined && value !== null && value !== "");
  if (values.length > 0) lines.push(`- Fields: ${values.map(([name, value]) => `${name} ${JSON.stringify(value)}`).join("; ")}`);
  if (wp.stage) lines.push(`- Stage now: ${JSON.stringify(wp.stage)}${wp.servedStage && wp.servedStage !== wp.stage ? `. This task was opened in ${JSON.stringify(wp.servedStage)}.` : ""}`);
  if (wp.stages.length > 0) lines.push(`- Its stages: ${wp.stages.map((stage) => (stage.owner ? `${flat(stage.name)} (${flat(stage.owner)})` : flat(stage.name))).join(" → ")}`);
  if (wp.resolution) lines.push(`- Resolution: ${JSON.stringify(wp.resolution)}`);
  lines.push(...deliverableLines(wp, tools));
  const done = wp.done;
  if (done.kind === "waits") lines.push(`- When this task is done: ${done.open === 1 ? "1 other task of it is open" : `${done.open} other tasks of it are open`}, so it does not move. Done on the last open task moves it.`);
  if (done.kind === "moves") {
    // Part E: the agent writes the next stage's task only when it sees create_task and the server accepts the task.
    const writes = canCreateTasks && done.toKey !== undefined && done.nextStages !== undefined && writtenTaskRefusal(wp.stage ?? "", done.nextStages, { name: done.to, owned: Boolean(done.owner), advancedByServer: done.advancedByServer === true }) === null;
    if (writes && done.written) lines.push(`- When this task is done: it moves to ${JSON.stringify(done.to)}. Its task is written: ${done.written}.`);
    else if (writes) lines.push(`- When this task is done: it moves to ${JSON.stringify(done.to)}. Before you mark it done, write the task of ${JSON.stringify(done.to)} with create_task: workProductId ${wp.id}, stageKey ${JSON.stringify(done.toKey)}. Write numbered steps for ${flat(done.owner ?? "")}. Say what to do, what to read, which skills to use, and what done means. If you write none, the server opens a task with the stage's description only.`);
    else lines.push(`- When this task is done: it moves to ${JSON.stringify(done.to)}. That stage opens a task for its owner.`);
  }
  if (done.kind === "sends_out") lines.push("- When this task is done: it goes out. A rule may hold the done for the person first. Then the person approves it, and their yes sends it out.");
  if (done.kind === "closes") lines.push("- When this task is done: it closes.");
  if (done.kind === "choice") lines.push(`- When this task is done: it does not move by itself. ${done.owner ? `${flat(done.owner)} chooses` : "The stage owner chooses"} the next stage with move_work_product: ${done.options.map(flat).join(" or ")}. The move gives the task of that stage in task.`);
  if (done.kind === "out") lines.push("- It is out. Done on this task does not move it.");
  if (done.kind !== "out") lines.push("- When a party outside the organization holds the work, give waitingOn on update_task with the name of the party. Do not block the task.");
  if (done.kind !== "out" && wp.stages.length > 0) {
    lines.push("- To send it back, move it with move_work_product to an earlier stage. Give a note that says what must change. The owner of that stage gets a new task. Send it back first, then mark this task done.");    // On 2026-11-20 the Editor decided at Outline that no page was needed. Done would have moved it to Draft.
    lines.push("- To stop it, when the work must not go on, call stop_work_product with the reason. Only the owner of its stage or the team lead stops it. Do not mark this task done after that.");
    lines.push("- When you own neither, write on this task why the work must not go on. Then call block_task with one sentence. The lead of your business function gets the task.");
  }
  return lines;
}

/**
 * Spec 2026-11-03: the deliverable lives in the work product's own document. Each stage writes its result into it as a
 * new version, so the work product page shows the newest version and every earlier one. A result in a task document is
 * hidden there: the page guessed from task documents and showed a draft for a published article.
 */
function deliverableLines(wp: TaskWorkProduct, tools: PromptInput["tools"]): string[] {
  const mcp = tools === "mcp";
  const read = mcp ? "read_deliverable" : "GET /api/v1/agents/me/deliverable";
  const write = mcp ? "write_deliverable" : "PUT /api/v1/agents/me/deliverable";
  const now = wp.deliverable
    ? `The deliverable is at version ${wp.deliverable.version}${wp.deliverable.note ? `. Its note: ${JSON.stringify(wp.deliverable.note.replace(/\s+/g, " ").trim())}` : ""}.`
    : "Nobody has written the deliverable yet.";
  return [
    `- Deliverable: the work product's own document holds it. ${now}`,
    `- Read the deliverable with ${read} before you start. Start from its current version.`,
    `- Write your stage's result into the deliverable with ${write}, as a new version. Send the whole text and a one-line note of what changed. Do not put the result in a task document. A task document holds working notes only.`,
  ];
}
