import type { Executor } from "@hindsight-os/db";
import { agentWaitsOnPerson, findPendingForTask } from "./interactions";
import { listOpenBlockersForTask } from "./task-relations";
import { findPendingForTask as pendingToolApproval } from "./tool-action-requests";

/** A real dependency or human decision still holds this assignment. */
export async function taskHasOtherWorkHold(tx: Executor, companyId: string, taskId: string): Promise<boolean> {
  if ((await listOpenBlockersForTask(tx, companyId, taskId)).length) return true;
  if (await findPendingForTask(tx, companyId, taskId)) return true;
  if (await agentWaitsOnPerson(tx, companyId, taskId)) return true;
  return !!(await pendingToolApproval(tx, companyId, taskId));
}
