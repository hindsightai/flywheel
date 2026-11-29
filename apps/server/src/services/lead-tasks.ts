import type { Executor } from "@hindsight-os/db";
import type { Task, WakeReason } from "@hindsight-os/shared";
import { leadOfFunction } from "../repos/function-of-task";
import type { TaskService } from "./tasks";
import type { Fact } from "./triggered-tasks";

/** The skill of each task that asks the lead to change how the team works. */
export const SETUP_SKILL = "changing-how-the-team-works";

/** The wake reasons of the tasks that the server opens for the lead. Each such task is the reason of the changes made on it. */
export const REASON_WAKES = ["setup_change", "rule_made", "rule_changed", "rule_removed"] as const satisfies readonly WakeReason[];

/** The label of the fact that holds the text of a rule that the person made or changed. */
export const RULE_FACT = "Rule of the person";
/** The label of the fact that holds the text of a rule that the person removed. */
export const REMOVED_RULE_FACT = "Rule that the person removed";

/** The longest title of a task. */
const TITLE_MAX = 200;

export interface LeadTask {
  companyId: string;
  businessFunctionId: string;
  /** The whole title. A title above 200 characters is cut. */
  title: string;
  wake: WakeReason;
  facts: readonly Fact[];
  /** The note of the person that opens the task. Left out for each other reason. */
  noteSourceId?: string;
}

/**
 * Opens 1 task for the lead of a function, with the facts of a reason to change how the team works. The server
 * decides that the task opens, and no model does. The lead decides what changes. Answers null when the function has
 * no lead. Then no task opens, and the caller writes the warning.
 */
export async function openTaskForLead(tx: Executor, deps: { tasks: Pick<TaskService, "openTriggered"> }, input: LeadTask): Promise<Task | null> {
  const lead = await leadOfFunction(tx, input.companyId, input.businessFunctionId);
  if (!lead) return null;
  const title = input.title.replace(/\s+/g, " ");
  return deps.tasks.openTriggered(tx, {
    companyId: input.companyId,
    businessFunctionId: input.businessFunctionId,
    agentId: lead,
    title: title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title,
    start: { wake: input.wake },
    facts: input.facts,
    skill: SETUP_SKILL,
    ...(input.noteSourceId ? { links: { noteSourceId: input.noteSourceId } } : {}),
  });
}
