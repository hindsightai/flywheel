import { and, eq, isNotNull, notInArray } from "drizzle-orm";
import { businessFunctions, tasks, type Executor } from "@hindsight-os/db";
import { findKind, findSolution, kindToolName, type Actor, type ConnectTaskPick, type ConnectTaskView, type SolutionConnection } from "@hindsight-os/shared";
import { NotFoundError, ValidationError } from "../errors";
import type { SetupService } from "./setup";
import type { WaysToConnectService } from "./ways-to-connect";

type TaskRow = typeof tasks.$inferSelect;

export interface ConnectTasksServiceDeps {
  db: Executor;
  waysToConnect: Pick<WaysToConnectService, "toolsOfKind">;
  setup: Pick<SetupService, "signInDecidedWithin">;
}

/** True when the kind of the slot lists the tool. */
const kindLists = (slot: SolutionConnection, identity: string): boolean => findKind(slot.kind)?.tools.some((tool) => tool.identity === identity) ?? false;

/**
 * The connect task: the slot it came from, the tool the person picked, and the close when that tool connects.
 *
 * The task reads its slot from its function's entry: the task's function, the function's solution key, the
 * entry's connections, and the slot whose key is the task's slot key.
 */
export function createConnectTasksService(deps: ConnectTasksServiceDeps) {
  /** The slot of one task row, or null when the task has no slot key or the entry no longer has that slot. */
  async function slotOfRow(executor: Executor, row: TaskRow): Promise<SolutionConnection | null> {
    if (!row.setupSlotKey || !row.businessFunctionId) return null;
    const [fn] = await executor.select({ solutionKey: businessFunctions.solutionKey }).from(businessFunctions).where(and(eq(businessFunctions.id, row.businessFunctionId), eq(businessFunctions.companyId, row.companyId)));
    if (!fn) return null;
    return findSolution(fn.solutionKey)?.startingWork.connections.find((connection) => connection.key === row.setupSlotKey) ?? null;
  }

  /** The task and its slot. A task with no slot, or of another organization, is not found. */
  async function slotOf(executor: Executor, companyId: string, taskId: string): Promise<{ task: TaskRow; slot: SolutionConnection }> {
    const [task] = await executor.select().from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)));
    const slot = task ? await slotOfRow(executor, task) : null;
    if (!task || !slot) throw new NotFoundError("This task connects no tool", { taskId });
    return { task, slot };
  }

  async function view(companyId: string, taskId: string): Promise<ConnectTaskView> {
    const { task, slot } = await slotOf(deps.db, companyId, taskId);
    const tools = await deps.waysToConnect.toolsOfKind(companyId, slot.kind, task.setupToolIdentity ?? slot.suggested);
    return { taskId: task.id, slotKey: slot.key, label: slot.label, purpose: slot.purpose, picked: task.setupToolIdentity, suggested: slot.suggested, tools };
  }

  return {
    slotOf,
    view,

    /** The person picks one tool of the kind. The pick is no answer: it records nothing else. */
    async pick(companyId: string, taskId: string, input: ConnectTaskPick, _by: Actor): Promise<ConnectTaskView> {
      const { task, slot } = await slotOf(deps.db, companyId, taskId);
      if (!kindLists(slot, input.identity)) throw new ValidationError("Pick a tool that does this job", { field: "identity" });
      await deps.db.update(tasks).set({ setupToolIdentity: input.identity, updatedAt: new Date() }).where(and(eq(tasks.id, task.id), eq(tasks.companyId, companyId)));
      return view(companyId, taskId);
    },

    /**
     * A tool connected. Every open connect task whose slot kind lists the tool closes, unless its person picked
     * another tool of the kind.
     */
    async connectedWithin(executor: Executor, companyId: string, identity: string, by: Actor): Promise<void> {
      const open = await executor
        .select()
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), isNotNull(tasks.setupSlotKey), notInArray(tasks.status, ["done", "cancelled"])));
      const name = kindToolName(identity) ?? identity;
      for (const task of open) {
        const slot = await slotOfRow(executor, task);
        if (!slot || !kindLists(slot, identity)) continue;
        if (task.setupToolIdentity !== null && task.setupToolIdentity !== identity) continue;
        await deps.setup.signInDecidedWithin(executor, companyId, task.id, `Connected ${name}.`, true, by);
      }
    },
  };
}

export type ConnectTasksService = ReturnType<typeof createConnectTasksService>;
