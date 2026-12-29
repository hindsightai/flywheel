import { authorizeMutation } from "../auth/run-authority";
import { planTaskIdWithin } from "./getting-started";
import { checkOptionalAsk } from "./north-stars";
import { functionDefinition } from "../repos/function-definition";
import { and, desc, eq, gte, isNotNull, notInArray, sql } from "drizzle-orm";
import { browserScopeOfFunction } from "../repos/browser-scope";
import { taskInteractions, tasks, type Database, type Executor } from "@hindsightai/db";
import { connectionWorkTitle, findKind, type ConnectionSuggestion, type Improvement, type SolutionConnection, type TaskCreateArgs } from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction } from "../repos/business-functions";
import { lockCompany } from "../repos/companies";
import type { AccessRequestService } from "./access-requests";
import { slotOfTask } from "./connect-tasks";
import type { InteractionService } from "./interactions";
import { setupRequestOf } from "./setup";
import { connectionDescription, instructionFor, originOfSlot } from "./solutions";
import type { TaskService } from "./tasks";
import type { WaysToConnectService } from "./ways-to-connect";

/** After the person declines a tool, the team does not raise the same kind again for this many days. */
export const DECLINE_GUARD_DAYS = 30;
const DAY_MS = 86_400_000;
/** What the team does with no tool in a slot that a lead raised. The prompt of a run prints it. */
export const RAISED_SLOT_FALLBACK = "The team goes on without it.";

export interface ImprovementServiceDeps {
  db: Database;
  log: Logger;
  tasks: Pick<TaskService, "createWithin">;
  interactions: Pick<InteractionService, "raiseSetupWithin">;
  accessRequests: Pick<AccessRequestService, "raiseWithin">;
  waysToConnect: Pick<WaysToConnectService, "toolsOfKind">;
  now?: () => Date;
}

type TaskRow = typeof tasks.$inferSelect;

/**
 * Part 1: ways to do better, and the lead's suggestion of a tool.
 *
 * A way to do better is an open setup task whose request holds nothing: a recommended tool, a tool the lead raised,
 * or an ask that does not block. None of them counts in "Waiting on you".
 *
 * The lead raises a tool with suggest_connection. It becomes the same optional connect task an install makes.
 * The lead does not raise a kind while a task for it is open, while the organization has a tool of it, or for
 * 30 days after the person declined one.
 */
export function createImprovementService(deps: ImprovementServiceDeps) {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());

  /** One open task and its pending optional request, as the person reads it. Null when it is not one. */
  async function toImprovement(executor: Executor, task: TaskRow, payload: Record<string, unknown>): Promise<Improvement | null> {
    if (!task.businessFunctionId) return null;
    const why = typeof payload.why === "string" ? payload.why : null;
    const cost = typeof payload.cost === "string" ? payload.cost : null;
    const base = { taskId: task.id, identifier: task.identifier, businessFunctionId: task.businessFunctionId, why, cost, createdAt: task.createdAt.toISOString() };
    if (task.setupSlotKey) {
      const slot = await slotOfTask(executor, task);
      if (!slot) return null;
      return { ...base, kind: "connection", label: slot.label, connectorKind: slot.kind, unlocks: slot.unlocks, fallback: slot.fallback };
    }
    return { ...base, kind: "ask", label: task.title, connectorKind: null, unlocks: task.description, fallback: "" };
  }

  /** The open optional setup tasks, oldest first. Under one function when one is named. */
  async function listWithin(executor: Executor, companyId: string, businessFunctionId: string | null): Promise<Improvement[]> {
    const rows = await executor
      .select({ task: tasks, payload: taskInteractions.payload })
      .from(tasks)
      .innerJoin(taskInteractions, eq(taskInteractions.taskId, tasks.id))
      .where(
        and(
          eq(tasks.companyId, companyId),
          ...(businessFunctionId ? [eq(tasks.businessFunctionId, businessFunctionId)] : []),
          notInArray(tasks.status, ["done", "cancelled"]),
          eq(taskInteractions.status, "pending"),
          sql`${taskInteractions.payload}->>'setup' = 'true'`,
          sql`${taskInteractions.payload}->>'optional' = 'true'`,
        ),
      )
      .orderBy(tasks.createdAt, tasks.id);
    const items: Improvement[] = [];
    for (const row of rows) {
      const item = await toImprovement(executor, row.task, row.payload);
      if (item) items.push(item);
    }
    return items;
  }

  /**
   * The slot the lead asks for. A slot key names a slot of the entry. A kind takes the entry's slot of that kind
   * when it has one. Otherwise the slot is built from the kind, and the lead's reason says what it unlocks.
   */
  function slotFor(connections: readonly SolutionConnection[], input: ConnectionSuggestion): SolutionConnection {
    const slot = slotOfSuggestion(connections, input);
    if (!input.tool) return slot;
    const tools = findKind(slot.kind)?.tools ?? [];
    if (!tools.some((tool) => tool.identity === input.tool)) {
      throw new ValidationError(`${slot.label} lists no tool called ${input.tool}. Give one of: ${tools.map((tool) => tool.identity).join(", ")}.`, { field: "tool", tool: input.tool });
    }
    return { ...slot, suggested: input.tool };
  }

  /** The slot a suggestion names, before the lead's tool is applied. */
  function slotOfSuggestion(connections: readonly SolutionConnection[], input: ConnectionSuggestion): SolutionConnection {
    if (input.slotKey) {
      const slot = connections.find((connection) => connection.key === input.slotKey);
      if (!slot) throw new ValidationError("This function's entry names no tool with that slot key. Give kind instead.", { field: "slotKey", slotKey: input.slotKey });
      return slot;
    }
    const kind = input.kind ? findKind(input.kind) : null;
    if (!kind) throw new ValidationError("Give slotKey or kind", { field: "kind" });
    const fromEntry = connections.find((connection) => connection.kind === kind.key);
    if (fromEntry) return fromEntry;
    return { key: `raised-${kind.key}`, label: kind.label, purpose: kind.job, kind: kind.key, suggested: null, level: "suggested", unlocks: input.why, fallback: RAISED_SLOT_FALLBACK };
  }

  /** The open connect tasks of the function, and the ones the person declined in the guard's days. */
  async function guardWithin(tx: Executor, companyId: string, businessFunctionId: string, slot: SolutionConnection): Promise<void> {
    const open = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), isNotNull(tasks.setupSlotKey), notInArray(tasks.status, ["done", "cancelled"])));
    for (const task of open) {
      if ((await slotOfTask(tx, task))?.kind !== slot.kind) continue;
      throw new ConflictError(`${task.identifier} already asks the boss for this kind of tool.`, { code: "already_suggested", taskId: task.id, identifier: task.identifier });
    }
    const since = new Date(now().getTime() - DECLINE_GUARD_DAYS * DAY_MS);
    const declined = await tx
      .select({ task: tasks, resolvedAt: taskInteractions.resolvedAt })
      .from(taskInteractions)
      .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
      .where(
        and(
          eq(taskInteractions.companyId, companyId),
          eq(tasks.businessFunctionId, businessFunctionId),
          isNotNull(tasks.setupSlotKey),
          eq(taskInteractions.status, "rejected"),
          sql`${taskInteractions.payload}->>'optional' = 'true'`,
          gte(taskInteractions.resolvedAt, since),
        ),
      )
      .orderBy(desc(taskInteractions.resolvedAt));
    for (const row of declined) {
      if (!row.resolvedAt || (await slotOfTask(tx, row.task))?.kind !== slot.kind) continue;
      const until = new Date(row.resolvedAt.getTime() + DECLINE_GUARD_DAYS * DAY_MS).toISOString();
      throw new ConflictError(`The boss declined this kind of tool on ${row.resolvedAt.toISOString().slice(0, 10)}. Do not ask again before ${until.slice(0, 10)}. Go on without it.`, {
        code: "dismissed_recently",
        taskId: row.task.id,
        identifier: row.task.identifier,
        until,
      });
    }
  }

  return {
    /** The ways to do better of one function. */
    async list(companyId: string, businessFunctionId: string): Promise<Improvement[]> {
      if (!(await findFunction(db, companyId, businessFunctionId))) throw new NotFoundError("Business function not found", { businessFunctionId });
      return listWithin(db, companyId, businessFunctionId);
    },

    /** The ways to do better of every function of the organization. */
    async listForCompany(companyId: string): Promise<Improvement[]> {
      return listWithin(db, companyId, null);
    },

    /**
     * suggest_connection: the lead tells the person a tool would make the work better.
     *
     * It makes an optional connect task with no assignee, like the connect task of an install. The request carries
     * the lead's reason and the cost. It holds nothing, so the work goes on without it.
     */
    async suggestConnection(companyId: string, agentId: string, input: ConnectionSuggestion, sourceTaskId?: string | null): Promise<Improvement> {
      const fn = await findFunction(db, companyId, input.businessFunctionId);
      if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId: input.businessFunctionId });
      const definition = await functionDefinition(db, fn.id, fn.solutionKey);
      const slot = slotFor(definition?.startingWork.connections ?? [], input);
      const tools = await deps.waysToConnect.toolsOfKind(companyId, slot.kind, slot.suggested, await browserScopeOfFunction(db, companyId, fn.id));
      const connected = tools.tools.find((tool) => tool.connected);
      if (connected) throw new ConflictError(`The organization already has ${connected.name} connected. Use it with list_connections.`, { code: "already_connected", identity: connected.identity });
      const actor: RequestActor = { kind: "agent", id: agentId };
      const improvement = await db.transaction(async (tx) => {
        await authorizeMutation(tx, { kind: "agent", id: agentId }, { companyId, standing: true });
        // Two suggestions at the same moment: the second reads the first's task.
        await lockCompany(tx, companyId);
        await checkOptionalAsk(tx, companyId, fn.id, agentId);
        if (sourceTaskId && !fn.planAcceptedAt && sourceTaskId === await planTaskIdWithin(tx, companyId, fn)) {
          throw new ConflictError("Record optional tools in the first plan. Suggest a connection when doing the work it would improve.", { code: "planning_optional_connection" });
        }
        await guardWithin(tx, companyId, fn.id, slot);
        const title = connectionWorkTitle(slot);
        const description = [connectionDescription(slot), `Why the team asks: ${input.why}`, `Without it: ${input.cost}`, "It holds nothing. The team goes on without it."].join("\n\n");
        const create: TaskCreateArgs = { title, description, status: "todo", priority: 0, assignee: null, parentTaskId: null, dueDate: null, businessFunctionId: fn.id };
        const task = await deps.tasks.createWithin(tx, companyId, create, actor, { silentAssign: false, setupSlotKey: slot.key, setupSlot: slot, setupOptional: true });
        await deps.interactions.raiseSetupWithin(tx, companyId, task.id, setupRequestOf(title, description, { instruction: instructionFor(slot), confirmLabel: "I connected it" }), { optional: true, why: input.why, cost: input.cost });
        // The sign-in beside the connect task, as at install. Saving the login closes the task.
        const origin = originOfSlot(slot);
        if (origin) await deps.accessRequests.raiseWithin(tx, companyId, { account: slot.label, purpose: slot.purpose, origins: [origin] }, actor, { taskId: task.id });
        const [row] = await tx.select().from(tasks).where(eq(tasks.id, task.id));
        return toImprovement(tx, row!, { why: input.why, cost: input.cost });
      });
      if (!improvement) throw new Error("The raised connect task has no slot");
      log.info("connection suggested", { companyId, agentId, businessFunctionId: fn.id, kind: slot.kind, taskId: improvement.taskId });
      return improvement;
    },
  };
}

export type ImprovementService = ReturnType<typeof createImprovementService>;
