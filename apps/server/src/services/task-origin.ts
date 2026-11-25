import type { Executor } from "@hindsight-os/db";
import type { Actor, TaskOrigin } from "@hindsight-os/shared";
import { solutionOfTask } from "../repos/function-of-task";
import * as repo from "../repos/tasks";

/** The origin walk follows at most this many runs back. A longer chain answers no origin. */
const MAX_ORIGIN_STEPS = 5;

/**
 * Who asked for the task. The walk follows `createdByRunId` to the task that run worked on, and repeats.
 * A check-in run works on no task, so the walk then follows the parent. It stops at a person, a routine or a
 * catalog entry. It answers null for an agent that worked on no task and gave no parent.
 */
export async function originOf(tx: Executor, companyId: string, row: repo.TaskRow, fromSolution: { key: string; name: string } | null): Promise<TaskOrigin | null> {
  const via: Actor[] = [];
  let current: repo.TaskRow | null = row;
  for (let steps = 0; current && steps <= MAX_ORIGIN_STEPS; steps++) {
    if (current.routineRunId) {
      const routine = await repo.findRoutineOfRun(tx, companyId, current.routineRunId);
      return routine ? { kind: "routine", routine: { id: routine.id, name: routine.name }, run: current.routineRunId, via } : null;
    }
    if (current.createdByKind === "user" && current.createdById) return { kind: "person", by: { kind: "user", id: current.createdById }, via, run: row.createdByRunId };
    if (current.createdByKind === "system") {
      const solution = current.id === row.id ? fromSolution : await solutionOfTask(tx, companyId, current.id);
      return solution ? { kind: "entry", solution, via } : null;
    }
    if (current.createdByKind !== "agent" || !current.createdById || !current.createdByRunId) return null;
    via.unshift({ kind: "agent", id: current.createdById });
    const taskId: string | null = (await repo.findTaskOfRun(tx, companyId, current.createdByRunId)) ?? current.parentTaskId;
    current = taskId ? await repo.findTask(tx, companyId, taskId) : null;
  }
  return null;
}

/** The origin of a task by id, or null when the task is gone or nothing says. */
export async function originOfTask(tx: Executor, companyId: string, taskId: string): Promise<TaskOrigin | null> {
  const row = await repo.findTask(tx, companyId, taskId);
  if (!row) return null;
  return originOf(tx, companyId, row, row.createdByKind === "system" ? await solutionOfTask(tx, companyId, row.id) : null);
}
