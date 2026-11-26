import type { WakeReason } from "@hindsight-os/shared";
import type { AnsweredInteraction, PromptInput } from "./input";
import { PLAN_OPENS_THE_WORK } from "./mission-and-plan";
import { arr, fence, str } from "./safe-text";

type Payload = Record<string, unknown>;

/** A continuation after a run that moved the work: the agent stopped with nothing scheduled and asked nobody anything. */
const CARRY_ON_WORDS = "Your last run moved this task forward, then stopped with nothing scheduled. Do the next step you named in the thread. When only a person can decide something, ask with ask_user_questions or request_approval. A comment does not reach them.";

const WAKE_WORDS: Record<WakeReason, string> = {
  assigned: "This task was assigned to you.",
  reassigned: "This task was handed to you from another agent.",
  commented: "Someone commented on your task.",
  mentioned: "You were mentioned.",
  children_completed: "Every subtask of this task is finished.",
  continuation: "Your last run ended without changing the task; finish what you started or say what blocks you.",
  dependency_cleared: "A task that was blocking this one is done.",
  reopened: "This task was reopened.",
  cancelled: "A related task was cancelled.",
  approval_approved: "Your request was approved.",
  checked_out: "You checked this task out.",
  scheduled: "You asked to be woken now.",
  timer: "This is your scheduled check-in. Look at your inbox and continue the most important open task.",
  manual: "The operator woke you.",
  retry: "Your previous run failed; this is a retry.",
  recovery: "Your previous run was interrupted by a restart; continue from the thread.",
  question_answered: "The operator answered what you asked.",
  supervision: "You were woken to supervise. What looks stuck is listed below; the company is one call away (company_status).",
  // Nothing enqueues this reason any more. The database enum keeps it, so the words stay plain.
  task_closed_by_other: "Someone else closed this task.",
  look_back: "This deliverable is done. It was sent back or failed a review first. Look back on it.",
  scheduled_start: "Planned work starts now.",
  plan_ahead: "Plan the schedule.",
  goal_ended: "A goal reached its end day. Review the goal.",
  strategy_review: "Review the strategy against the north star.",
  setup_change: "The person asked for a change to how the team works. Make it.",
  reflection: "Look back on a piece of work and on the trace of your runs on it.",
};

const LEAD_PAGE_WORDS =
  "You lead this team. Nobody moves the team tasks listed below. Read each task and its thread with get_task_context. When its work is done, close it with update_task. When it is not done, add a comment that tells its assignee the next step, or reassign it.";

/** The label the asking agent wrote for an id, quoted; an id whose option the payload no longer carries shows as the id. */
function labelFor(options: unknown, id: string): string {
  const hit = arr(options).find((o) => typeof o === "object" && o !== null && str((o as { id?: unknown }).id) === id) as { label?: unknown } | undefined;
  return JSON.stringify(hit ? str(hit.label) : id);
}

/**
 * Rendered the way this file already renders people's text: our labels on the outside, and every sentence a person typed
 * in its own `fence`. Titles, names and the labels the asking agent wrote are `JSON.stringify`d on their label line, so
 * none of them can open a section of its own.
 */
function renderAnswer(a: AnsweredInteraction): string[] {
  const out: string[] = ["", `### ${JSON.stringify(a.title)} — ${a.status} by ${JSON.stringify(a.answeredBy)} (${a.answeredAt})`];
  switch (a.kind) {
    case "questions": {
      for (const raw of arr(a.payload.questions)) {
        const q = raw as { id?: unknown; prompt?: unknown; options?: unknown };
        const given = arr(a.result.answers).find((x) => str((x as { questionId?: unknown }).questionId) === str(q.id)) as { optionIds?: unknown; otherText?: unknown } | undefined;
        out.push("", `You asked: ${JSON.stringify(str(q.prompt))}`);
        const chosen = arr(given?.optionIds).map((id) => labelFor(q.options, str(id)));
        out.push(chosen.length > 0 ? `They chose: ${chosen.join(", ")}` : "They chose none of the options.");
        const other = str(given?.otherText).trim();
        if (other) out.push("They typed this instead:", fence(other));
      }
      break;
    }
    case "confirmation":
    case "checkbox_confirmation": {
      out.push("", `You asked: ${JSON.stringify(str(a.payload.prompt))}`, a.status === "rejected" ? "They declined." : "They approved.");
      if (a.kind === "checkbox_confirmation") {
        const ticked = arr(a.result.selectedOptionIds).map((id) => labelFor(a.payload.options, str(id)));
        out.push(ticked.length > 0 ? `They ticked: ${ticked.join(", ")}` : "They ticked nothing.");
      }
      break;
    }
    case "item_verdicts": {
      out.push("", `You asked: ${JSON.stringify(str(a.payload.prompt))}`);
      for (const raw of arr(a.result.verdicts)) {
        const v = raw as { id?: unknown; verdict?: unknown; reason?: unknown };
        const label = labelFor(a.payload.items, str(v.id));
        out.push(`- ${label}: ${str(v.verdict)}`);
        const why = str(v.reason).trim();
        // The fence opens at column 0, never indented under the bullet, so the backtick run is the only thing that ends it.
        if (why) out.push(`Why they said that about ${label}:`, fence(why));
      }
      break;
    }
    case "suggested_tasks": {
      // `accept` with no `selectedClientKeys` created every suggestion (the service's `selected ?? payload.tasks`).
      const keys = a.result.selectedClientKeys === undefined ? null : arr(a.result.selectedClientKeys).map((k) => str(k));
      const taken = arr(a.payload.tasks)
        .filter((t) => keys === null || keys.includes(str((t as { clientKey?: unknown }).clientKey)))
        .map((t) => JSON.stringify(str((t as { title?: unknown }).title)));
      out.push("", a.status === "rejected" || taken.length === 0 ? "They created none of the tasks you suggested." : `They created these as subtasks of this task: ${taken.join(", ")}`);
      break;
    }
    case "approve": {
      out.push("", `You asked for approval: ${JSON.stringify(str(a.payload.title))}`, a.status === "rejected" ? "They refused it. The act did not happen." : "They approved it.");
      if (a.result.effectState === "failed" && a.status !== "rejected") out.push(`The act failed: ${str(a.result.effectError)}`);
      // Part 9, Task 9.3: a yes on the plan opens the work.
      const effect = a.payload.effect as { kind?: unknown } | undefined;
      if (effect?.kind === "accept_plan" && a.status === "accepted" && a.result.effectState !== "failed") out.push(PLAN_OPENS_THE_WORK);
      const note = str(a.result.note).trim();
      if (note) out.push("They wrote:", fence(note));
      break;
    }
  }
  // Every verb but `verdicts` can carry one reason, and a decline usually does; `item_verdicts` carries one per item instead.
  const reason = str(a.result.reason).trim();
  if (reason) out.push("Their reason, in their words:", fence(reason));
  return out;
}

/** Why the run started, the supervisor's words, and what looks stuck. */
export function wakeSection(input: PromptInput, payload: Payload): string[] {
  const lines: string[] = [];
  // A lead is paged with its team's stalls. It has no company_status, so the supervisor's words would send it to a tool it cannot call.
  const leadPage = input.wakeReason === "supervision" && typeof payload.teamId === "string";
  // A task this agent filed for another agent closed. The wake binds no task, so the payload names it.
  const filed = typeof payload.filedTask === "object" && payload.filedTask !== null ? (payload.filedTask as Record<string, unknown>) : null;
  const filedWords = filed
    ? `A task you filed ${filed.status === "cancelled" ? "was cancelled" : "is done"}: ${String(filed.identifier ?? "?")} ${JSON.stringify(String(filed.title ?? ""))}. Read its result with get_task_context. Then file the work that this result makes possible, or say why none is needed.`
    : null;
  const carryOn = input.wakeReason === "continuation" && payload.carryOn === true ? CARRY_ON_WORDS : null;
  lines.push("", "## Why you were woken", leadPage ? LEAD_PAGE_WORDS : (filedWords ?? carryOn ?? WAKE_WORDS[input.wakeReason]));
  if (typeof payload.supervisorInstructions === "string" && payload.supervisorInstructions.trim()) {
    // Above the comments and the thread: the supervisor woke this agent to say something, and that something is why the run exists.
    lines.push("", "## The supervisor asks", "The company's supervisor woke you with these instructions. Follow them before anything else on this task.", fence(payload.supervisorInstructions));
  }
  if (input.wakeReason === "supervision") {
    const stalls = Array.isArray(payload.stalls) ? (payload.stalls as Array<Record<string, unknown>>) : [];
    lines.push("", "## What looks stuck");
    if (stalls.length === 0) lines.push("Nothing specific paged you; this is your schedule. Look at the company and decide what, if anything, needs you.");
    for (const stall of stalls) {
      lines.push(`- ${JSON.stringify(String(stall.taskIdentifier ?? "?"))}: ${String(stall.cause ?? "unknown")}${typeof stall.stoppedForMinutes === "number" ? `, stopped ${stall.stoppedForMinutes} min` : ""}`);
      // An agent that blocked its task for the lead says what it needs. The lead does that, or tells it how.
      if (typeof stall.detail === "string" && stall.detail.trim()) lines.push(`  ${String(stall.agent ?? "The agent")} blocked it and wrote:`, fence(stall.detail));
    }
  }
  return lines;
}

/** A person asked for a change. */
export function sentBackSection(input: PromptInput, payload: Payload): string[] {
  const lines: string[] = [];
  // A person sent a deliverable back. The note is why the run exists, so it comes before the thread.
  const sentBack = typeof payload.sentBack === "object" && payload.sentBack !== null ? (payload.sentBack as Record<string, unknown>) : null;
  // Part 5: a look-back run is about a deliverable that went out. A send-back on it is history, not a change to make.
  if (sentBack && input.wakeReason !== "look_back") {
    // The work product goes out when the last task before its last stage is done.
    // Task 3.15: a request the agent made itself names the tool that asks again. A deliverable names none.
    const again = typeof sentBack.again === "string" && sentBack.again ? sentBack.again : null;
    if (again) lines.push("", "## A person asked for a change", `A person asked for a change to ${String(sentBack.identifier ?? "your task")}. Make the change, then call ${again} again. The person sees it again.`);
    else lines.push("", "## A person sent a deliverable back", `A person asked for a change to ${String(sentBack.identifier ?? "a deliverable")} before it goes out. Its work product is back in your stage. Make the change, then mark the task done with update_task. The work product then moves through its stages again, and the person sees it again.`);
    if (typeof sentBack.note === "string" && sentBack.note.trim()) lines.push("The person wrote:", fence(sentBack.note));
  }
  return lines;
}

/** A work product waits for the stage owner to choose its next stage. */
export function choiceSection(payload: Payload): string[] {
  const lines: string[] = [];
  // Spec 2026-11-03, rule 4: the last task of a stage with two or more next stages is done. The stage owner chooses.
  const choice = typeof payload.workProductChoice === "object" && payload.workProductChoice !== null ? (payload.workProductChoice as Record<string, unknown>) : null;
  if (choice) {
    const options = Array.isArray(choice.options) ? (choice.options as Array<Record<string, unknown>>).map((option) => String(option.name ?? option.key ?? "?")) : [];
    lines.push(
      "",
      "## A work product waits for you to choose its next stage",
      `${JSON.stringify(String(choice.title ?? "A work product"))} (workProductId ${String(choice.workProductId ?? "?")}) is in ${String(choice.stage ?? "your stage")}, and its last task, ${String(choice.identifier ?? "?")}, is done.`,
      `It can go to ${options.join(" or ")}. Move it to one of them with move_work_product. Write the task of that stage in task: what to do this time, what to read first, and what done means.`,
    );
  }
  return lines;
}

/** The comments that came with the wake. */
export function wakeCommentLines(input: PromptInput): string[] {
  const lines: string[] = [];
  for (const c of input.wakeComments) lines.push("", `${JSON.stringify(c.author)} wrote (${c.createdAt}):`, fence(c.body));
  return lines;
}

/** What the person answered. */
export function answersSection(input: PromptInput): string[] {
  const lines: string[] = [];
  if (input.answers.length > 0) {
    // Directly under the wake reason, above everything older: for a `question_answered` run this is why the run exists.
    lines.push("", "## What the operator answered", "These are questions you asked and what the operator did with them. Act on the answer; do not ask again.");
    for (const a of input.answers) lines.push(...renderAnswer(a));
  }
  return lines;
}
