import type { Executor } from "@hindsightai/db";
import { SYSTEM_ACTOR, type Task, type WakeReason } from "@hindsightai/shared";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";

/** 1 fact of a task that the server starts: its label, and a text or a list. */
export type Fact = readonly [label: string, value: string | readonly string[]];

export interface TriggeredTask {
  companyId: string;
  businessFunctionId: string | null;
  agentId: string;
  title: string;
  /** The agent starts now, with this wake reason. Or the task starts at a later time, and its start wakes the agent. */
  start: { wake: WakeReason } | { at: Date };
  facts: readonly Fact[];
  /** The slug of the skill that holds the method. The description gives it as the last fact. */
  skill: string;
  /** The columns that 1 kind of task sets. They go to `createWithin` as they are. */
  links?: { goalId?: string | null; resultOfWorkProductId?: string; resultOffsetHours?: number; noteSourceId?: string; ruleId?: string };
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** The description of a task that the server starts: 1 Markdown list item for each fact, then the skill. */
export function factsDescription(facts: readonly Fact[], skill: string): string {
  const lines: string[] = [];
  for (const [label, value] of [...facts, ["Skill", skill] as const]) {
    if (typeof value !== "string") lines.push(`- ${label}:`, ...value.map((item) => `  - ${oneLine(item)}`));
    else if (value.includes("\n")) lines.push(`- ${label}:`, ...value.split("\n").map((line) => `  > ${line}`.trimEnd()));
    else lines.push(`- ${label}: ${value}`);
  }
  return lines.join("\n");
}

/**
 * The text of 1 fact in a description that `factsDescription` wrote. Null when the description has no fact with the
 * label, or the fact is a list.
 */
export function factOf(description: string, label: string): string | null {
  const lines = description.split("\n");
  const at = lines.findIndex((line) => line === `- ${label}:` || line.startsWith(`- ${label}: `));
  if (at === -1) return null;
  if (lines[at] !== `- ${label}:`) return lines[at]!.slice(`- ${label}: `.length);
  const quoted: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith("  >")) break;
    quoted.push(line.slice("  > ".length));
  }
  return quoted.length > 0 ? quoted.join("\n") : null;
}

// Read only the quoted setup record on a system task. Keep the complete task text for
// execution and editing. Never use the catalog description as the operator's instruction.
export function setupBrief(description: string): string | undefined {
  const answers = factOf(description, "What the boss told the team");
  if (!answers) return;
  const sections = answers.split(/^## /m).slice(1);
  for (const heading of ["What the boss wants", "Additional instructions from the boss"]) {
    const value = sections.find(section => section.startsWith(heading + "\n"))?.slice(heading.length).trim();
    if (value) return value;
  }
}


/** Creates a task that the server starts, for 1 agent. The server signs it. */
export async function openTriggeredTask(tx: Executor, deps: { tasks: Pick<TaskService, "createWithin">; wakes: Pick<WakeService, "enqueue"> }, input: TriggeredTask): Promise<Task> {
  const reason = "wake" in input.start ? input.start.wake : null;
  const task = await deps.tasks.createWithin(
    tx,
    input.companyId,
    { title: input.title, description: factsDescription(input.facts, input.skill), status: reason ? "todo" : "scheduled", priority: 0, assignee: { kind: "agent", id: input.agentId }, parentTaskId: null, dueDate: null, businessFunctionId: input.businessFunctionId },
    null,
    { silentAssign: true, createdBy: SYSTEM_ACTOR, ...("at" in input.start ? { startsAt: input.start.at } : {}), ...(reason && reason !== "assigned" ? { openedWith: reason } : {}), ...input.links },
  );
  if (reason) await deps.wakes.enqueue(tx, { companyId: input.companyId, agentId: input.agentId, taskId: task.id, reason, detail: task.id, requestedBy: SYSTEM_ACTOR, payload: { mutation: reason } });
  return task;
}
