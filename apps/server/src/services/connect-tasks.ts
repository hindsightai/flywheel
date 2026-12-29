import { mutationTransaction } from "../auth/run-authority";
import type { RequestActor } from "../auth/current-actor";
import { activePackage } from "./package-installations";
import catalogue from "@hindsightai/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq, isNotNull, notInArray } from "drizzle-orm";
import { accessRequests, businessFunctions, tasks, type Database, type Executor } from "@hindsightai/db";
import { findKind, findSolution, kindToolName, type AccessRequest, type Actor, type ConnectTaskConnection, type ConnectTaskPick, type ConnectTaskView, type SolutionConnection } from "@hindsightai/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { toAccessRequest } from "../repos/access-requests";
import { browserScopeOfTask, signInToolsOfScope } from "../repos/browser-scope";
import { lockCompany } from "../repos/companies";
import type { AccessRequestService } from "./access-requests";
import type { RecordAnswer } from "./answers-document";
import type { SetupService } from "./setup";
import type { ConnectorAppsService } from "./connector-apps";
import type { ConnectorConnectService } from "./connector-connect";
import type { WaysToConnectService } from "./ways-to-connect";

type TaskRow = typeof tasks.$inferSelect;

export interface ConnectTasksServiceDeps {
  db: Database;
  waysToConnect: Pick<WaysToConnectService, "toolsOfKind" | "toolkitsOfKind" | "waysFor">;
  setup: Pick<SetupService, "signInDecidedWithin">;
  /** Writes a connection into the function's answers document. */
  recordAnswerWithin: RecordAnswer;
  /** Asks Composio about the kind's tools before the task shows them. Optional: a test may leave it out. */
  connectorApps?: Pick<ConnectorAppsService, "checkToolkits">;
  /** Lists the accounts an aggregator holds for a tool, so the team's account is checked before it is saved. */
  connectorConnect?: Pick<ConnectorConnectService, "status">;
  /** Raises a new sign-in request for a connect task. The app builds the access requests later, so it sets this then. */
  accessRequests?: Pick<AccessRequestService, "raiseWithin">;
}

const PROVIDER_NAMES = { composio: "Composio", arcade: "Arcade" } as const;

/**
 * Where a connection came from, for the connect tasks it closes. `scope` is a connection one function scope sees:
 * a saved login, or what the task's own panel read. It closes the tasks of that scope only. `organization` is a
 * connection the whole organization holds: a direct connection or an aggregator account. It closes every task,
 * except a task of a function that signs in apart whose entry signs in to the tool (see `signInToolsOfScope`).
 */
export type ConnectedFrom = { scope: string | null } | "organization";

/** The heading of the section in the answers document that says which account the team uses. */
export const connectionHeading = (tool: string): string => `Which ${tool} account the team uses`;

/** The sentences under that heading. The agents read them, so they name the account the agents give in each call. */
export function connectionAnswer(tool: string, connection: ConnectTaskConnection): string {
  if (connection.through === "browser") return `The team signs in to ${tool} in its browser, with its saved login. Use the browser for ${tool} work.`;
  const provider = PROVIDER_NAMES[connection.through];
  if (!connection.account) return `The team uses ${tool} through ${provider}.`;
  return `The team uses the ${tool} account "${connection.account}" in ${provider}. Name "${connection.account}" as the account in each ${tool} call through ${provider}.`;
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
    const definition = (await activePackage(executor,row.businessFunctionId))?.definition.solution ?? (fn?.solutionKey ? findSolution(fn.solutionKey) : undefined);
    const fromEntry = definition?.startingWork.connections.find(connection => connection.key === row.setupSlotKey);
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
   * another tool of the kind, or the connection does not reach the task's function (see `ConnectedFrom`).
   */
  async function connected(companyId: string, identity: string, by: Actor, from: ConnectedFrom): Promise<void> {
    await mutationTransaction(deps.db, async tx => {
      if (!await lockCompany(tx, companyId, "no key update")) throw new NotFoundError("Organization not found");
      const open = await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), isNotNull(tasks.setupSlotKey), notInArray(tasks.status, ["done", "cancelled"])))
        .orderBy(tasks.id).for("update");
      const name = kindToolName(identity) ?? identity;
      for (const task of open) {
        const slot = await slotOfRow(tx, task);
        if (!slot || !kindLists(slot, identity)) continue;
        if (task.setupToolIdentity !== null && task.setupToolIdentity !== identity) continue;
        const scope = await browserScopeOfTask(tx, companyId, task.id);
        if (from === "organization" ? (await signInToolsOfScope(tx, companyId, scope)).has(identity) : from.scope !== scope) continue;
        await deps.setup.signInDecidedWithin(tx, companyId, task.id, `Connected ${name}.`, true, by);
      }
    });
  }

  /**
   * A reading came through a tool: a signed-in browser on the measure's page, or a connector. That proves the
   * tool is reachable. Every open connect task of the function whose slot kind lists a tool that is the source of
   * the measure closes, unless its person picked another tool. The close is the one a saved sign-in makes.
   * The agent that recorded the reading is recorded as the one who settled the setup request.
   */
  async function readThroughWithin(executor: Executor, companyId: string, businessFunctionId: string, source: ReadSource, through: "browser" | "connector", by: RequestActor): Promise<void> {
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
    // The task's function sees only its own saved logins when it signs in apart.
    const scope = await browserScopeOfTask(deps.db, companyId, task.id);
    let tools = await deps.waysToConnect.toolsOfKind(companyId, slot.kind, task.setupToolIdentity ?? slot.suggested, scope);
    if (userId && deps.connectorApps) {
      const toolkits = deps.waysToConnect.toolkitsOfKind(slot.kind, "composio").map((entry) => entry.toolkit);
      await deps.connectorApps.checkToolkits(companyId, "composio", userId, toolkits);
      tools = await deps.waysToConnect.toolsOfKind(companyId, slot.kind, task.setupToolIdentity ?? slot.suggested, scope);
      // An open task whose tool is connected closes now. The person picked no tool, or picked this one.
      // The picked tool answers first, then the suggested one, then any other connected tool of the kind.
      const available = tools.tools.filter((tool) => tool.connected);
      const answer = task.setupToolIdentity !== null ? available.find((tool) => tool.identity === task.setupToolIdentity) : (available.find((tool) => tool.identity === slot.suggested) ?? available[0]);
      if (answer && task.status !== "done" && task.status !== "cancelled") {
        await connected(companyId, answer.identity, { kind: "user", id: userId }, { scope });
        ({ task, slot } = await slotOf(deps.db, companyId, taskId));
      }
    }
    // Part 1: a task that holds nothing may be put off. A raised task and a recommended slot hold nothing.
    const optional = task.setupOptional || slot.level !== "required";
    const teamName = await teamNameOf(task);
    return { taskId: task.id, slotKey: slot.key, label: slot.label, purpose: slot.purpose, picked: task.setupToolIdentity, suggested: slot.suggested, tools, optional, teamName, connection: task.setupConnection ?? null };
  }

  /** The name of the task's team, or null for a task under no team. */
  async function teamNameOf(task: TaskRow): Promise<string | null> {
    if (!task.businessFunctionId) return null;
    const [fn] = await deps.db.select({ name: businessFunctions.name }).from(businessFunctions).where(and(eq(businessFunctions.id, task.businessFunctionId), eq(businessFunctions.companyId, task.companyId)));
    return fn?.name ?? null;
  }

  /**
   * The connection the person said the team uses, checked against what the organization holds.
   *
   * An aggregator account must be active in the aggregator now. A browser login must be saved for the tool's
   * sign-in page. The answer names the account by its alias when it has one, because the agents give the alias.
   */
  async function checkedConnection(companyId: string, userId: string, input: ConnectTaskConnection, tool: string, scope: string | null): Promise<ConnectTaskConnection> {
    if (input.through === "browser") {
      const ways = await deps.waysToConnect.waysFor(companyId, input.identity, scope);
      if (!ways.ways.some((way) => way.kind === "connected" && way.through === "browser")) throw new ConflictError(`No saved login in the browser signs in to ${tool}`, { identity: input.identity });
      return { identity: input.identity, through: "browser", account: null };
    }
    if ((await signInToolsOfScope(deps.db, companyId, scope)).has(input.identity)) throw new ConflictError(`This team signs in to ${tool} with its own saved login`, { identity: input.identity, provider: input.through });
    if (!deps.connectorConnect) throw new ConflictError("The server cannot ask the aggregator", { provider: input.through });
    const result = await deps.connectorConnect.status(companyId, userId, input.identity, input.through);
    const provider = PROVIDER_NAMES[input.through];
    if (!input.account) {
      if (result.status !== "connected") throw new ConflictError(`${tool} is not connected in ${provider}`, { identity: input.identity, provider: input.through });
      return { identity: input.identity, through: input.through, account: null };
    }
    const held = result.accounts.find((account) => account.id === input.account || account.alias === input.account);
    if (!held || held.status !== "ACTIVE") throw new ConflictError(`${provider} holds no active ${tool} account "${input.account}"`, { identity: input.identity, provider: input.through, account: input.account });
    return { identity: input.identity, through: input.through, account: held.alias ?? held.id };
  }

  return {
    slotOf,
    view,

    /**
     * The person says which connection the team uses for its tool, on an open or a closed task.
     *
     * The task keeps the choice, so the panel shows it. The team's answers document gets one section that names
     * the account, because the agents read that document. The same choice a second time writes nothing.
     */
    async useConnection(companyId: string, taskId: string, input: ConnectTaskConnection, by: Actor): Promise<ConnectTaskView> {
      const { task, slot } = await slotOf(deps.db, companyId, taskId);
      if (!kindLists(slot, input.identity)) throw new ValidationError("Pick a tool that does this job", { field: "identity" });
      const tool = kindToolName(input.identity) ?? input.identity;
      const connection = await checkedConnection(companyId, by.id, input, tool, await browserScopeOfTask(deps.db, companyId, task.id));
      const before = task.setupConnection;
      if (before && before.identity === connection.identity && before.through === connection.through && before.account === connection.account) return view(companyId, taskId);
      await deps.db.transaction(async (tx) => {
        // The answers document takes the company lock, and the company row comes before the task row.
        await lockCompany(tx, companyId);
        await tx.update(tasks).set({ setupConnection: connection, updatedAt: new Date() }).where(and(eq(tasks.id, task.id), eq(tasks.companyId, companyId)));
        await deps.recordAnswerWithin(tx, companyId, { id: task.id, title: connectionHeading(tool), businessFunctionId: task.businessFunctionId }, connectionAnswer(tool, connection), by);
      });
      return view(companyId, taskId);
    },

    /**
     * A sign-in request for the browser way of a connect task, raised again.
     *
     * Setup raises the first one. A closed task has none left pending, so the browser way could not start. This
     * raises it the way setup does, for the sign-in page of the tool the person picked. A request that is still
     * pending for the task is the answer.
     */
    async signInRequest(companyId: string, taskId: string, input: ConnectTaskPick, by: Actor): Promise<AccessRequest> {
      const { task, slot } = await slotOf(deps.db, companyId, taskId);
      if (!kindLists(slot, input.identity)) throw new ValidationError("Pick a tool that does this job", { field: "identity" });
      const origin = SIGN_IN_ORIGINS.get(input.identity);
      if (!origin) throw new ValidationError("This tool has no sign-in page", { field: "identity" });
      const raise = deps.accessRequests;
      if (!raise) throw new ConflictError("The server cannot raise a sign-in request", { taskId });
      return deps.db.transaction(async (tx) => {
        const [pending] = await tx
          .select()
          .from(accessRequests)
          .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.taskId, task.id), eq(accessRequests.status, "pending")))
          .limit(1);
        if (pending) return toAccessRequest(pending);
        const raised = await raise.raiseWithin(tx, companyId, { account: slot.label, purpose: slot.purpose, origins: [origin] }, by, { taskId: task.id });
        if (!raised) throw new ConflictError(`Another sign-in for ${slot.label} waits on the boss`, { account: slot.label });
        return raised;
      });
    },

    /** The person picks one tool of the kind. The pick is no answer: it records nothing else. */
    async pick(companyId: string, taskId: string, input: ConnectTaskPick, _by: Actor): Promise<ConnectTaskView> {
      const { task, slot } = await slotOf(deps.db, companyId, taskId);
      if (!kindLists(slot, input.identity)) throw new ValidationError("Pick a tool that does this job", { field: "identity" });
      await deps.db.update(tasks).set({ setupToolIdentity: input.identity, updatedAt: new Date() }).where(and(eq(tasks.id, task.id), eq(tasks.companyId, companyId)));
      return view(companyId, taskId);
    },

    connected,
    readThroughWithin,
  };
}

export type ConnectTasksService = ReturnType<typeof createConnectTasksService>;
