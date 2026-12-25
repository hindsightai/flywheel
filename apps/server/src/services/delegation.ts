import { isClosed } from "../repos/tasks";
import type { Executor } from "@hindsightai/db";
import type { RequestActor } from "../auth/current-actor";
import * as repo from "../repos/tasks";
import type { WakeService } from "./wakes";

// An open coordination task owns its children's return, even after reassignment.
// Lock before counting so concurrent last siblings cannot both miss the return.
export async function returnDelegation(tx: Executor, wakes: Pick<WakeService, "enqueue">,
  closed: repo.TaskRow, actor: RequestActor, finish: string, stageHandedOn: boolean) {
  const { companyId } = closed;
  const parent = closed.parentTaskId ? await repo.lockTask(tx, companyId, closed.parentTaskId) : null;
  const reason = closed.status === "cancelled" ? "cancelled" : "children_completed";
  if (parent?.assigneeKind === "agent" && parent.assigneeId && !isClosed(parent.status)) {
    if (await repo.countOpenChildren(tx, companyId, parent.id)) return;
    await wakes.enqueue(tx, { companyId, agentId: parent.assigneeId, taskId: parent.id,
      reason, detail: finish, requestedBy: actor, payload: { childTaskId: closed.id } });
    return;
  }
  if (stageHandedOn) return;

  // Unbound work and work outliving setup have no active coordination task.
  if (closed.createdByKind !== "agent" || !closed.createdById) return;
  if (closed.assigneeKind !== "agent" || !closed.assigneeId || closed.assigneeId === closed.createdById) return;
  const summary = ({ id, identifier, title, status }: repo.TaskRow) => ({ id, identifier, title, status });
  let payload: Record<string, unknown> = { filedTask: summary(closed) };
  if (!closed.workProductId && parent?.assigneeKind === "agent" && parent.assigneeId === closed.createdById) {
    const group = (await repo.listChildren(tx, companyId, parent.id)).filter(child =>
      child.createdByKind === "agent" && child.createdById === closed.createdById &&
      child.assigneeKind === "agent" && child.assigneeId !== closed.createdById && !child.workProductId);
    if (group.some(child => !isClosed(child.status))) return;
    if (group.length > 1) payload = { filedTasks: group.map(summary), parentTaskId: parent.id };
  }
  // A separately assigned successor already carries the handoff.
  if (await repo.hasOpenSuccessor(tx, closed, closed.createdById)) return;
  await wakes.enqueue(tx, {
    companyId,
    agentId: closed.createdById,
    taskId: null,
    reason,
    detail: `filed:${finish}`,
    requestedBy: actor,
    payload,
  });
}
