import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq, isNotNull, notInArray } from "drizzle-orm";
import { businessFunctions, tasks, type Executor } from "@hindsight-os/db";
import { findKind, findSolution, kindToolName, type Actor, type ConnectTaskPick, type ConnectTaskView, type SolutionConnection } from "@hindsight-os/shared";
import { NotFoundError, ValidationError } from "../errors";
import type { SetupService } from "./setup";
import type { ConnectorAppsService } from "./connector-apps";
import type { WaysToConnectService } from "./ways-to-connect";

type TaskRow = typeof tasks.$inferSelect;

export interface ConnectTasksServiceDeps {
  db: Executor;
  waysToConnect: Pick<WaysToConnectService, "toolsOfKind" | "toolkitsOfKind">;
  setup: Pick<SetupService, "signInDecidedWithin">;
  /** Asks Composio about the kind's tools before the task shows them. Optional: a test may leave it out. */
  connectorApps?: Pick<ConnectorAppsService, "checkToolkits">;
}

/** True when the kind of the slot lists the tool. */
const kindLists = (slot: SolutionConnection, identity: string): boolean => findKind(slot.kind)?.tools.some((tool) => tool.identity === identity) ?? false;

/** The origin of a tool's sign-in page, by identity. Read once from the catalogue. */
const SIGN_IN_ORIGINS = new Map(
  (catalogue as { connectors: { identity: string; signInUrl?: string | null }[] }).connectors.flatMap((entry) => {
    try {
      return entry.signInUrl ? [[entry.identity, new URL(entry.signInUrl).origin] as const] : [];
    } catch {
      return [];
    }
  }),
);

/** What proves a tool: the page a browser read, or the identities of the connector that read. */
export interface ReadSource {
  origin: string | null;
  identities: readonly string[];
}

/** True when the tool's sign-in page has the origin, or the tool is one of the identities. */
function isSourceOf(identity: string, source: ReadSource): boolean {
  if (source.identities.includes(identity)) return true;
  if (!source.origin) return false;
  try {
    return SIGN_IN_ORIGINS.get(identity) === new URL(source.origin).origin;
  } catch {
    return false;
  }
}

/**
 * The slot of one task row, or null when the task has no slot key.
 *
 * The task reads its slot from its function's entry: the task's function, the function's solution key, the
 * entry's connections, and the slot whose key is the task's slot key. Part 1: a task the lead raised with
 * suggest_connection carries its own slot in `setupSlot`. It is read when the entry has no slot with that key.
 */
export async function slotOfTask(executor: Executor, row: Pick<TaskRow, "companyId" | "businessFunctionId" | "setupSlotKey" | "setupSlot">): Promise<SolutionConnection | null> {
  if (!row.setupSlotKey) return null;
  if (row.businessFunctionId) {
    const [fn] = await executor.select({ solutionKey: businessFunctions.solutionKey }).from(businessFunctions).where(and(eq(businessFunctions.id, row.businessFunctionId), eq(businessFunctions.companyId, row.companyId)));
    const fromEntry = fn?.solutionKey ? findSolution(fn.solutionKey)?.startingWork.connections.find((connection) => connection.key === row.setupSlotKey) : undefined;
    // The lead may have named the tool the work needs. The stored slot keeps it.
    if (fromEntry) return row.setupSlot?.key === fromEntry.key && row.setupSlot.suggested ? { ...fromEntry, suggested: row.setupSlot.suggested } : fromEntry;
  }
  return row.setupSlot ?? null;
}

/** The connect task: the slot it came from, the tool the person picked, and the close when that tool connects. */
export function createConnectTasksService(deps: ConnectTasksServiceDeps) {
  const slotOfRow = slotOfTask;

  /** The task and its slot. A task with no slot, or of another organization, is not found. */
  async function slotOf(executor: Executor, companyId: string, taskId: string): Promise<{ task: TaskRow; slot: SolutionConnection }> {
    const [task] = await executor.select().from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)));
    const slot = task ? await slotOfRow(executor, task) : null;
    if (!task || !slot) throw new NotFoundError("This task connects no tool", { taskId });
    return { task, slot };
  }

  /**
   * A tool connected. Every open connect task whose slot kind lists the tool closes, unless its person picked
   * another tool of the kind.
   */
  async function connectedWithin(executor: Executor, companyId: string, identity: string, by: Actor): Promise<void> {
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
  }

  /**
   * A reading came through a tool: a signed-in browser on the measure's page, or a connector. That proves the
   * tool is reachable. Every open connect task of the function whose slot kind lists a tool that is the source of
   * the measure closes, unless its person picked another tool. The close is the one a saved sign-in makes.
   * The agent that recorded the reading is recorded as the one who settled the setup request.
   */
  async function readThroughWithin(executor: Executor, companyId: string, businessFunctionId: string, source: ReadSource, through: "browser" | "connector", by: Actor): Promise<void> {
    const open = await executor
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), isNotNull(tasks.setupSlotKey), notInArray(tasks.status, ["done", "cancelled"])));
    for (const task of open) {
      const slot = await slotOfRow(executor, task);
      const tools = slot ? (findKind(slot.kind)?.tools ?? []).filter((tool) => isSourceOf(tool.identity, source)) : [];
      const tool = task.setupToolIdentity === null ? tools[0] : tools.find((one) => one.identity === task.setupToolIdentity);
      if (!tool) continue;
      const how = through === "browser" ? "through the signed-in browser" : "through its connector";
      await deps.setup.signInDecidedWithin(executor, companyId, task.id, `Read ${tool.name} ${how}.`, true, by);
    }
  }

  /**
   * The connect task as the person sees it.
   *
   * With a person, the server first asks Composio about each tool of the kind. A tool already authorized there
   * shows as connected, and the open connect tasks it answers close, with no Connect click.
   */
  async function view(companyId: string, taskId: string, userId?: string): Promise<ConnectTaskView> {
    let { task, slot } = await slotOf(deps.db, companyId, taskId);
    let tools = await deps.waysToConnect.toolsOfKind(companyId, slot.kind, task.setupToolIdentity ?? slot.suggested);
    if (userId && deps.connectorApps) {
      const toolkits = deps.waysToConnect.toolkitsOfKind(slot.kind, "composio").map((entry) => entry.toolkit);
      await deps.connectorApps.checkToolkits(companyId, "composio", userId, toolkits);
      tools = await deps.waysToConnect.toolsOfKind(companyId, slot.kind, task.setupToolIdentity ?? slot.suggested);
      // An open task whose tool is connected closes now. The person picked no tool, or picked this one.
      // The picked tool answers first, then the suggested one, then any other connected tool of the kind.
      const connected = tools.tools.filter((tool) => tool.connected);
      const answer = task.setupToolIdentity !== null ? connected.find((tool) => tool.identity === task.setupToolIdentity) : (connected.find((tool) => tool.identity === slot.suggested) ?? connected[0]);
      if (answer && task.status !== "done" && task.status !== "cancelled") {
        await connectedWithin(deps.db, companyId, answer.identity, { kind: "user", id: userId });
        ({ task, slot } = await slotOf(deps.db, companyId, taskId));
      }
    }
    // Part 1: a task that holds nothing may be put off. A raised task and a recommended slot hold nothing.
    const optional = task.setupOptional || slot.level !== "required";
    return { taskId: task.id, slotKey: slot.key, label: slot.label, purpose: slot.purpose, picked: task.setupToolIdentity, suggested: slot.suggested, tools, optional };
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

    connectedWithin,
    readThroughWithin,
  };
}

export type ConnectTasksService = ReturnType<typeof createConnectTasksService>;
