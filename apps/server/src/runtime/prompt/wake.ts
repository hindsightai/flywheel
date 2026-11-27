import type { WakeReason } from "@hindsight-os/shared";
import { payloadOf } from "./payload";
import { fence } from "./safe-text";
import type { PromptInput } from "./types";

/** A continuation after a run that moved the work: the agent stopped with nothing scheduled and asked nobody anything. */
const CARRY_ON_WORDS = "Your last run moved this task forward, then stopped with nothing scheduled. Do the next step you named in the thread. When only a person can decide something, ask with ask_user_questions or request_approval. A comment does not reach them.";

/** The fact of each wake reason. A sentence holds no order and no value. The line after it says who asked and when. */
export const WAKE_FACTS: Record<WakeReason, string> = {
  assigned: "This task was assigned to you.",
  reassigned: "This task was handed to you from another agent.",
  commented: "Someone commented on your task.",
  mentioned: "You were mentioned.",
  children_completed: "Every subtask of this task is finished.",
  continuation: "Your last run ended and did not change the task.",
  dependency_cleared: "A task that was blocking this one is done.",
  reopened: "This task was reopened.",
  cancelled: "A related task was cancelled.",
  approval_approved: "Your request was approved.",
  checked_out: "You checked this task out.",
  scheduled: "You asked to be woken now.",
  timer: "This is your scheduled check-in.",
  manual: "Someone woke you by hand.",
  retry: "Your previous run failed. This run is a retry.",
  recovery: "A restart interrupted your previous run.",
  question_answered: "The person answered your request.",
  supervision:
    "You lead this team. Nobody moves the team tasks listed below. Read each task and its thread with get_task_context. When its work is done, close it with update_task. When it is not done, add a comment that tells its assignee the next step, or reassign it.",
  // Nothing enqueues this reason any more. The database enum keeps it, so the words stay plain.
  task_closed_by_other: "Someone else closed this task.",
  look_back: "This deliverable is done. It was sent back or failed a review first.",
  scheduled_start: "Planned work starts now.",
  plan_ahead: "The schedule of your function is due for its plan.",
  goal_ended: "A goal reached its end day.",
  strategy_review: "The review of the strategy is due.",
  setup_change: "The person asked for a change to how the team works.",
  reflection: "A reflection on a piece of work is due.",
};

/** Why the run started, and what looks stuck. */
export function wakeSection(input: PromptInput): string[] {
  const payload = payloadOf(input);
  const lines: string[] = [];
  // A task this agent filed for another agent closed. The wake binds no task, so the payload names it.
  const filed = typeof payload.filedTask === "object" && payload.filedTask !== null ? (payload.filedTask as Record<string, unknown>) : null;
  const filedWords = filed
    ? `A task you filed ${filed.status === "cancelled" ? "was cancelled" : "is done"}: ${String(filed.identifier ?? "?")} ${JSON.stringify(String(filed.title ?? ""))}. Read its result with get_task_context. Then file the work that this result makes possible, or say why none is needed.`
    : null;
  const carryOn = input.wakeReason === "continuation" && payload.carryOn === true ? CARRY_ON_WORDS : null;
  lines.push("", "## Why you run", filedWords ?? carryOn ?? WAKE_FACTS[input.wakeReason]);
  if (input.wake) lines.push(`- Asked by ${input.wake.by ? JSON.stringify(input.wake.by) : "the server"} at ${input.wake.at}.`);
  if (input.wakeReason === "supervision") {
    const stalls = Array.isArray(payload.stalls) ? (payload.stalls as Array<Record<string, unknown>>) : [];
    lines.push("", "## What looks stuck");
    if (stalls.length === 0) lines.push("No task is listed.");
    for (const stall of stalls) {
      lines.push(`- ${JSON.stringify(String(stall.taskIdentifier ?? "?"))}: ${String(stall.cause ?? "unknown")}${typeof stall.stoppedForMinutes === "number" ? `, stopped ${stall.stoppedForMinutes} min` : ""}`);
      // An agent that blocked its task for the lead says what it needs. The lead does that, or tells it how.
      if (typeof stall.detail === "string" && stall.detail.trim()) lines.push(`  ${String(stall.agent ?? "The agent")} blocked it and wrote:`, fence(stall.detail));
    }
  }
  return lines;
}

/** A person asked for a change. */
export function sentBackSection(input: PromptInput): string[] {
  const payload = payloadOf(input);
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
export function choiceSection(input: PromptInput): string[] {
  const payload = payloadOf(input);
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
