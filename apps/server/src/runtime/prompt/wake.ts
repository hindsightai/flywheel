import type { WakeReason } from "@hindsight-os/shared";
import { payloadOf } from "./payload";
import { fence } from "./safe-text";
import type { PromptInput } from "./types";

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

/** Why the run started, the supervisor's words, and what looks stuck. */
export function wakeSection(input: PromptInput): string[] {
  const payload = payloadOf(input);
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
