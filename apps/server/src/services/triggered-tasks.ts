import type { Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR, type Task, type WakeReason } from "@hindsight-os/shared";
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
  links?: { goalId?: string | null; resultOfWorkProductId?: string; resultOffsetHours?: number; reflectsOnWorkProductId?: string; noteSourceId?: string };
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

/** Creates a task that the server starts, for 1 agent. The server signs it. */
export async function openTriggeredTask(tx: Executor, deps: { tasks: Pick<TaskService, "createWithin">; wakes: Pick<WakeService, "enqueue"> }, input: TriggeredTask): Promise<Task> {
  const reason = "wake" in input.start ? input.start.wake : null;
  const task = await deps.tasks.createWithin(
    tx,
    input.companyId,
    { title: input.title, description: factsDescription(input.facts, input.skill), status: reason ? "todo" : "scheduled", priority: 0, assignee: { kind: "agent", id: input.agentId }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: input.businessFunctionId },
    null,
    { silentAssign: true, createdBy: SYSTEM_ACTOR, ...("at" in input.start ? { startsAt: input.start.at } : {}), ...(reason && reason !== "assigned" ? { openedWith: reason } : {}), ...input.links },
  );
  if (reason) await deps.wakes.enqueue(tx, { companyId: input.companyId, agentId: input.agentId, taskId: task.id, reason, detail: task.id, requestedBy: SYSTEM_ACTOR, payload: { mutation: reason } });
  return task;
}
