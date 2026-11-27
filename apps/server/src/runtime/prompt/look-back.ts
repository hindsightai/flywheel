import { arr, payloadOf } from "./payload";
import { fence } from "./safe-text";
import type { PromptInput } from "./types";

/**
 * Part 5, Task 5.3: the look-back. The agent says what went wrong, why, and what it will do differently.
 *
 * The notes are quoted, because a person or a reviewer wrote them. The section asks for a charter change only
 * when the lesson is a better way to do the agent's part.
 */
export function lookBackSection(input: PromptInput): string[] {
  // A deliverable closed after a bad outcome. The look-back is why the run exists.
  if (input.wakeReason !== "look_back") return [];
  const payload = payloadOf(input);
  const lookBack = typeof payload.lookBack === "object" && payload.lookBack !== null ? (payload.lookBack as Record<string, unknown>) : {};
  const identifier = typeof lookBack.identifier === "string" && lookBack.identifier ? lookBack.identifier : (input.task?.identifier ?? "This deliverable");
  const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const sendBacks = count(lookBack.sendBacks);
  const failedReviews = count(lookBack.failedReviews);
  // Task L2: a person stopped the work or refused to send it out. That note is the main reason for the run.
  const ended = lookBack.ended === "stopped" || lookBack.ended === "refused" ? lookBack.ended : null;
  const endNote = typeof lookBack.endNote === "string" ? lookBack.endNote.trim() : "";
  // Only a person's stop or refusal is the person's words. An agent's stop names the agent and its title.
  const by = typeof lookBack.endedBy === "object" && lookBack.endedBy !== null ? (lookBack.endedBy as Record<string, unknown>) : {};
  const stopper =
    by.kind === "person"
      ? { who: "A person", says: "The person" }
      : by.kind === "agent" && typeof by.name === "string"
        ? { who: `The agent ${JSON.stringify(by.name)}${typeof by.title === "string" && by.title ? ` (${by.title})` : ""}`, says: "That agent" }
        : { who: "The server", says: "The server" };
  const opening =
    ended === "stopped"
      ? `${stopper.who} stopped the work on ${identifier} before it went out.`
      : ended === "refused"
        ? `${stopper.who} refused to send ${identifier} out.`
        : `${identifier} is done.`;
  const lines = ["", "## Look back on this deliverable", `${opening} Send-backs by a person: ${sendBacks}. Failed reviews: ${failedReviews}.`];
  if (ended && endNote) lines.push(ended === "stopped" ? `${stopper.says} gave this reason:` : `${stopper.says} wrote:`, fence(endNote));
  if (ended && by.kind !== "person") lines.push("These are not the person's words. Do not record them as a rule from the person.");
  const notes = arr(lookBack.notes).filter((n): n is Record<string, unknown> => typeof n === "object" && n !== null && typeof (n as Record<string, unknown>).note === "string");
  if (ended && notes.length > 0) lines.push("Earlier notes on this work:");
  for (const n of notes) lines.push(n.kind === "failed_review" ? "A reviewer wrote:" : "A person wrote:", fence(String(n.note)));
  const record = input.tools === "mcp" ? "Call record_lookback with whatWentWrong, why and nextTime." : "POST /api/v1/agents/me/lookbacks with taskId $HOS_TASK_ID, whatWentWrong, why and nextTime.";
  lines.push(
    "Answer three questions about your own work. Read the thread first.",
    "1. What went wrong?",
    "2. Why did it go wrong?",
    "3. What will you do differently next time?",
    `${record} Give the facts: what the person or the reviewer asked for, and what you did.`,
    "Is the lesson a better way to do your part? Then change your charter too, and put the reason in the summary.",
    ended === "stopped"
      ? "Do not change the task. The work stopped."
      : ended === "refused"
        ? "Record the look-back first. Then do what the thread of the task asks."
        : "Do not change the task. It is done and it went out.",
  );
  return lines;
}
