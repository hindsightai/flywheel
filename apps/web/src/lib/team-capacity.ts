import type { TaskListItem } from "@hindsight-os/shared";
import { afterOf, futurePublication } from "@/components/teams/board-lanes";
import { boardTasks, isOpenTask, type TeamWork } from "@/lib/team-work";

export interface FunctionWait {
  functionId: string;
  name: string;
  queued: number;
  privateReleases: number;
  olderRevisions: number;
  retries: number;
  limitRetries: number;
  awaitingCheck: boolean;
  evidenceCheckAt?: string;
  capacity: { waiting: number; cap: number } | null;
  releaseAt: string | null;
}

/** A dependency is an intentional wait only when every named blocker leads to a known wait in the same function. */
export function teamCapacity(work: TeamWork, now: number) {
  const board = boardTasks(work.items, work.functions, work.team.agentIds);
  const functions = new Map(work.functions.map(fn => [fn.id, fn]));
  const byIdentifier = new Map(work.items.map(task => [task.identifier, task]));
  const groups = new Map<string, FunctionWait>();
  const waitGroup = (functionId: string) => {
    let group = groups.get(functionId);
    if (!group) {
      group = { functionId, name: functions.get(functionId)!.name, queued: 0, privateReleases: 0, olderRevisions: 0, retries: 0, limitRetries: 0, awaitingCheck: false, capacity: null, releaseAt: null };
      groups.set(functionId, group);
    }
    return group;
  };
  const waiting = new Map<string, string>();
  const explained = new Set<string>();
  const dependents = new Map<string, TaskListItem[]>();
  const remaining = new Map<string, number>();
  const latestCapacityAt = new Map<string, number>();
  for (const task of work.items) {
    if (task.status === "done" || task.status === "cancelled") continue;
    const reason = task.blockedReason;
    const fn = reason?.code === "wip_cap" ? reason.params.capacityFunctionId ?? task.businessFunctionId : task.businessFunctionId;
    if (typeof fn !== "string" || !functions.has(fn)) continue;
    if (task.finalStageWait?.waitsOnBoss) {
      explained.add(task.id);
      continue;
    }
    const { nextCheckAt, releaseAt, detail } = task.publicationWait ?? {};
    if (detail === "older_revision") {
      waitGroup(fn).olderRevisions++;
      explained.add(task.id);
      continue;
    }
    if ((detail === "upload_retry" || detail === "upload_limit") && nextCheckAt && Date.parse(nextCheckAt) > now) {
      const group = waitGroup(fn);
      if (detail === "upload_limit") group.limitRetries++;
      else group.retries++;
      explained.add(task.id);
      continue;
    }
    const pendingCheck = !reason && (task.status === "todo" || task.status === "in_progress")
      && releaseAt && nextCheckAt && Date.parse(nextCheckAt) > now;
    if (futurePublication(task, now) || pendingCheck) {
      const group = waitGroup(fn);
      if (detail === "private_release") group.privateReleases++;
      if (pendingCheck) group.awaitingCheck = true;
      const at = task.finalStageWait?.nextCheckAt ?? task.publicationWait!.releaseAt!;
      if (task.finalStageWait) {
        if (!group.evidenceCheckAt || Date.parse(at) < Date.parse(group.evidenceCheckAt)) group.evidenceCheckAt = at;
      } else if (Date.parse(at) > now && (!group.releaseAt || Date.parse(at) < Date.parse(group.releaseAt))) group.releaseAt = at;
      waiting.set(task.id, fn);
    } else if (reason?.code === "wip_cap" && !task.publicationWait) {
      waiting.set(task.id, fn);
      const group = waitGroup(fn);
      const { waiting: count, cap } = reason.params;
      if (Date.parse(reason.since) >= (latestCapacityAt.get(fn) ?? -Infinity)) {
        latestCapacityAt.set(fn, Date.parse(reason.since));
        const valid = typeof count === "number" && Number.isInteger(count)
          && typeof cap === "number" && Number.isInteger(cap) && cap > 0 && count >= cap;
        group.capacity = valid ? { waiting: count, cap } : null;
      }
    } else if (reason?.code === "dependency" && !task.publicationWait) {
      const blockers = new Set(afterOf(task));
      remaining.set(task.id, blockers.size);
      for (const identifier of blockers) {
        const blocker = byIdentifier.get(identifier);
        if (blocker?.businessFunctionId !== fn) continue;
        const children = dependents.get(blocker.id) ?? [];
        children.push(task);
        dependents.set(blocker.id, children);
      }
    }
  }
  // Walk outwards from verified waits. Missing references and cycles never become verified.
  for (const [id, fn] of waiting) {
    for (const task of dependents.get(id) ?? []) {
      if (task.businessFunctionId !== fn) continue;
      const left = remaining.get(task.id)! - 1;
      remaining.set(task.id, left);
      if (!left) waiting.set(task.id, fn);
    }
  }
  for (const task of board) {
    const fn = waiting.get(task.id);
    if (fn && !task.publicationWait && !task.finalStageWait) waitGroup(fn).queued++;
  }
  const stalled = board.filter(task => isOpenTask(task, now) && !waiting.has(task.id) && !explained.has(task.id) && task.blockedReason?.code !== "browser_capacity");
  return { stalled, waits: [...groups.values()].filter(group => group.queued > 0 || group.evidenceCheckAt || group.awaitingCheck || group.privateReleases || group.olderRevisions || group.retries || group.limitRetries) };
}
