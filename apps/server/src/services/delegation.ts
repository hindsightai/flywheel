import type { Executor } from "@hindsightai/db";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, ValidationError } from "../errors";
import * as repo from "../repos/tasks";
import type { WakeService } from "./wakes";

type Destination = Pick<repo.TaskRow, "businessFunctionId" | "teamId">;

/** Validate while holding the parent's row lock. Structural links alone carry no return. */
export function checkCoordinator(parent: repo.TaskRow | null, child: Destination) {
  if (!parent) throw new ValidationError("A required return needs a coordinating task.", { field: "parentTaskId" });
  if (repo.isClosed(parent.status)) throw new ConflictError("The coordinating task is closed.", { parentTaskId: parent.id });
  if ((parent.businessFunctionId && child.businessFunctionId && parent.businessFunctionId !== child.businessFunctionId) ||
      (parent.teamId && child.teamId && parent.teamId !== child.teamId)) {
    throw new ConflictError("The coordinator must be in the same team and function.", { parentTaskId: parent.id });
  }
}

/** The caller holds the task lock, also taken when a new obligation is admitted. */
export async function assertNoOutstandingReturns(tx: Executor, task: repo.TaskRow) {
  const outstandingTaskIds = await repo.openReturnIds(tx, task.companyId, task.id);
  if (outstandingTaskIds.length) {
    throw new ConflictError("Wait for the required tasks or transfer their returns before finishing.", {
      code: "outstanding_delegation", taskId: task.id, outstandingTaskIds,
    });
  }
}

type Completion =
  | { kind: "record" | "wait" }
  | { kind: "resume"; taskId: string }
  | { kind: "transferred"; taskId: string; via: ("stage" | "dependency")[] };

/** Only a current, locked coordinator can receive a return. A wake is a signal to read the tree. */
export async function completeDelegation(tx: Executor, wakes: Pick<WakeService, "enqueue">,
  closed: repo.TaskRow, actor: RequestActor, finish: string,
  transition: { stageTaskId: string | null; dependencyTaskIds: ReadonlySet<string> }): Promise<Completion> {
  if (closed.returnMode === "record" || !closed.parentTaskId) return { kind: "record" };
  const { companyId } = closed;
  const parent = await repo.lockTask(tx, companyId, closed.parentTaskId);
  if (!parent || repo.isClosed(parent.status)) return { kind: "record" };
  if (await repo.countOpenChildren(tx, companyId, parent.id)) return { kind: "wait" };
  if (parent.assigneeKind !== "agent" || !parent.assigneeId) return { kind: "record" };
  const via: ("stage" | "dependency")[] = [];
  if (transition.stageTaskId === parent.id) via.push("stage");
  if (transition.dependencyTaskIds.has(parent.id)) via.push("dependency");
  if (via.length) return { kind: "transferred", taskId: parent.id, via };
  await wakes.enqueue(tx, { companyId, agentId: parent.assigneeId, taskId: parent.id,
    reason: closed.status === "cancelled" ? "cancelled" : "children_completed",
    detail: finish, requestedBy: actor, payload: { childTaskId: closed.id } });
  return { kind: "resume", taskId: parent.id };
}

type Relation = { parentTaskId: string | null; returnMode: "parent" | "record" };
type Intent = { parentTaskId?: string | null | undefined; returnMode?: Relation["returnMode"] | undefined; independenceReason?: string | undefined };
type DelegationContext = {
  callerId?: string | null;
  pendingChoice?: boolean;
  plan?: boolean;
  lateAnswer?: boolean;
  stageStep?: boolean;
  nextStage?: boolean;
  current?: Relation;
};

/** The only automatic destination is the authenticated caller, already locked by mutation authority. */
export function resolveDelegation(context: DelegationContext, requested: Intent): Relation | { conflict: string } {
  const { callerId, current, stageStep, nextStage } = context;
  if (nextStage) return requested.returnMode === "parent"
    ? { conflict: "A required return cannot wait for the next stage." }
    : { parentTaskId: null, returnMode: "record" };
  if (context.pendingChoice && callerId && !stageStep) {
    if (requested.returnMode === "record" && requested.independenceReason?.trim() && !requested.parentTaskId)
      return { parentTaskId: null, returnMode: "record" };
    if (requested.returnMode === "record" || (requested.parentTaskId !== undefined && requested.parentTaskId !== callerId))
      return { conflict: "Return required evidence to this assignment. For independent background work, omit the parent and give returnMode record and an independenceReason explaining why it cannot change the decision." };
    return { parentTaskId: callerId, returnMode: "parent" };
  }
  const defaultParent = current ? current.parentTaskId : context.plan && requested.returnMode !== "parent" ? null : callerId ?? null;
  const parentTaskId = requested.parentTaskId === undefined ? defaultParent : requested.parentTaskId;
  const followUp = context.lateAnswer && parentTaskId === callerId;
  const returnMode = requested.returnMode ?? (!parentTaskId || stageStep || followUp ? "record"
    : current?.parentTaskId ? current.returnMode : "parent");
  return { parentTaskId, returnMode };
}
