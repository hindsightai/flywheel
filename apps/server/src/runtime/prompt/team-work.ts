import type { PromptInput } from "./types";
import { fence } from "./safe-text";

const TEAM_WORK_LEAD =
  "You lead this team. Get each open task moving. A blocked task names what its agent needs: do it, or open the task it needs with create_task, or tell the agent the next step in a comment on the task. A task with no movement needs a comment that names the next step, or a new assignee. Close a task whose work is done with update_task.";

const TEAM_WORK_MEMBER =
  "These are your team's open tasks. Work any task assigned to you. When a blocked task waits on work you own, do that work. A comment does not wake the lead: block your own task with block_task to reach it.";

/**
 * The team's open tasks, with the agent's words on each blocked one. Only a run with no task shows them, and a
 * supervision run lists what looks stuck in their place.
 *
 * On 2026-11-19 the Editor and the Producer were woken by hand, read only "The operator woke you", and ended with
 * "I have no open task" while three tasks of the team waited on them.
 */
export function teamWorkSection(input: PromptInput): string[] {
  const work = input.teamWork;
  if (input.task || !work || input.wakeReason === "supervision") return [];
  const lines = ["", "## Your team's open work"];
  if (work.tasks.length === 0) return [...lines, "Your team has no open task."];
  lines.push(work.leads ? TEAM_WORK_LEAD : TEAM_WORK_MEMBER);
  for (const task of work.tasks) {
    lines.push(`- ${task.identifier} ${JSON.stringify(task.title)}: ${task.status}, ${task.assignee ?? "nobody"}${task.blockedReasonCode ? `, blocked (${task.blockedReasonCode})` : ""}`);
    const detail = task.blockedReasonParams?.detail;
    if (typeof detail === "string" && detail.trim()) lines.push(fence(detail));
  }
  return lines;
}

export const TEAM_RUNTIME_FAULTS_WORDS =
  "The server recorded these faults in your teammates' own runtime. The server handles each one. Do not ask the person for another setup, and do not route the work around it. When a fault has a fix, the server has asked the person for that fix on one card. When a fault has no fix, the server retries and shows the problem where it shows its own health.";

/** The runtime faults of the agent's teammates, each with its fix when one is known. */
export function teamRuntimeFaultsSection(input: PromptInput): string[] {
  const faults = input.teamRuntimeFaults ?? [];
  if (faults.length === 0) return [];
  const lines = ["", "## Runtime faults on your team", TEAM_RUNTIME_FAULTS_WORDS];
  for (const fault of faults) {
    lines.push(`- ${fault.agent}${fault.task ? ` on ${fault.task}` : ""}: ${fault.fix ? `the fix is the setting ${JSON.stringify(fault.fix.setting)} set to ${fault.fix.value}.` : "no fix is known."}`, fence(fault.error));
  }
  return lines;
}
