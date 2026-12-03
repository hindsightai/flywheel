import { and, count, eq, inArray, isNull, ne, notInArray, or } from "drizzle-orm";
import {
  accessRequests,
  agents,
  businessFunctions,
  connectorScopeTeams,
  connectorScopes,
  documents,
  experiments,
  goals,
  hypotheses,
  measures,
  pipelines,
  routines,
  runs,
  rules,
  tasks,
  teams,
  workProducts,
  type Database,
  type Executor,
} from "@hindsight-os/db";
import type { Actor, RemovalPreview } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { decideAccessRequest } from "../repos/access-requests";
import { findCompanyById, lockCompany } from "../repos/companies";
import { pipelineIdsOfFunction } from "../repos/function-of-task";
import { deleteDocumentsByOwner } from "../repos/documents";
import type { OrganizationBanks } from "../slots/banks";
import { toolsOfConnection } from "./connection-reach";
import { createTeamBanks } from "./team-banks";

/**
 * The delete of a business function, and of a team.
 *
 * The order is fixed. First the work stops: the agents pause, their runs are asked to stop, the routines go off.
 * Then the rows go, in one transaction. A team also loses its bank between the two steps. A bank failure stops the
 * delete of the team there. The team stays, stopped, and a second delete finishes the job.
 */
export interface FunctionRemovalDeps {
  db: Database;
  log: Logger;
  banks: OrganizationBanks;
  agents: {
    pauseWithin(tx: Executor, companyId: string, id: string, reason: "manual"): Promise<unknown>;
    retireWithin(tx: Executor, companyId: string, id: string): Promise<unknown>;
  };
  runs: { cancelActiveForAgent(companyId: string, agentId: string, reason: string): Promise<number> };
  tasks: { cancelWithin(tx: Executor, companyId: string, taskId: string, by: Actor): Promise<boolean> };
  /**
   * Forgets the saved logins, the browser profile and the cookie jars of a function that signs in apart. The browser
   * service is built after this one, so the app sets it later. A test may leave it out.
   */
  browsers?: { forgetFunction(companyId: string, functionId: string): Promise<void> };
  /** How long the delete waits for a running run to end before it deletes the rows. Tests set it short. */
  runsEndWithinMs?: number;
}

type FunctionRow = typeof businessFunctions.$inferSelect;
type TeamRow = typeof teams.$inferSelect;

const CLOSED = ["done", "cancelled"] as const;
const RUN_CANCEL_REASON = "The function was deleted";

export function createFunctionRemovalService(deps: FunctionRemovalDeps) {
  const { db, log } = deps;
  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });

  /** After the rows go: the browsers of each function that signed in apart. A failure is logged, and the delete stands. */
  async function forgetBrowsersOf(companyId: string, fns: readonly FunctionRow[]): Promise<void> {
    for (const fn of fns) {
      if (!fn.signsInApart) continue;
      await deps.browsers?.forgetFunction(companyId, fn.id).catch((err: unknown) => {
        log.warn("the browsers of a deleted function could not be forgotten", { companyId, businessFunctionId: fn.id, message: err instanceof Error ? err.message : String(err) });
      });
    }
  }

  async function requireCompany(executor: Executor, companyId: string) {
    const company = await findCompanyById(executor, companyId);
    if (!company) throw new NotFoundError("Organization not found", { companyId });
    return company;
  }

  async function requireFunction(executor: Executor, companyId: string, functionId: string): Promise<FunctionRow> {
    const [row] = await executor.select().from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId))).limit(1);
    if (!row) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: functionId });
    return row;
  }

  async function requireTeam(executor: Executor, companyId: string, teamId: string): Promise<TeamRow> {
    const [row] = await executor.select().from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, teamId))).limit(1);
    if (!row) throw new NotFoundError("Team not found", { companyId, teamId });
    return row;
  }

  async function functionsOf(executor: Executor, companyId: string, teamId: string): Promise<FunctionRow[]> {
    return executor.select().from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId)));
  }

  /** The team's own agents that are not retired: its lead, and each agent of the team with no function or a function of the team. */
  async function teamAgentIdsOf(executor: Executor, companyId: string, team: TeamRow, functionIds: string[]): Promise<string[]> {
    const ofTeam = and(eq(agents.teamId, team.id), functionIds.length > 0 ? or(isNull(agents.businessFunctionId), inArray(agents.businessFunctionId, functionIds)) : isNull(agents.businessFunctionId));
    const rows = await executor
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), notInArray(agents.status, ["retired"]), team.leadAgentId ? or(ofTeam, eq(agents.id, team.leadAgentId)) : ofTeam));
    return rows.map((row) => row.id);
  }

  /** The scope rows of the tools that only this team can use. After the delete, the whole organization can use them. */
  async function soleScopesOf(executor: Executor, companyId: string, teamId: string): Promise<{ connectionId: string; identity: string }[]> {
    const mine = await executor
      .select({ connectionId: connectorScopeTeams.connectionId, identity: connectorScopeTeams.identity })
      .from(connectorScopeTeams)
      .where(and(eq(connectorScopeTeams.companyId, companyId), eq(connectorScopeTeams.teamId, teamId)));
    const sole: { connectionId: string; identity: string }[] = [];
    for (const row of mine) {
      const [other] = await executor
        .select({ teamId: connectorScopeTeams.teamId })
        .from(connectorScopeTeams)
        .where(and(eq(connectorScopeTeams.connectionId, row.connectionId), eq(connectorScopeTeams.identity, row.identity), ne(connectorScopeTeams.teamId, teamId)))
        .limit(1);
      if (!other) sole.push(row);
    }
    return sole;
  }

  /** The agents of the function that are not retired: its lead, and every agent with its id. */
  async function agentIdsOf(executor: Executor, companyId: string, fn: FunctionRow): Promise<string[]> {
    const rows = await executor
      .select({ id: agents.id })
      .from(agents)
      .where(
        and(
          eq(agents.companyId, companyId),
          notInArray(agents.status, ["retired"]),
          fn.leadAgentId ? or(eq(agents.businessFunctionId, fn.id), eq(agents.id, fn.leadAgentId)) : eq(agents.businessFunctionId, fn.id),
        ),
      );
    return rows.map((row) => row.id);
  }

  /** The open tasks of the function, and the open tasks its agents hold. Nobody works on either after the delete. */
  async function openTaskIdsOf(executor: Executor, companyId: string, functionIds: string[], agentIds: string[]): Promise<string[]> {
    if (functionIds.length === 0 && agentIds.length === 0) return [];
    const owner = [
      ...(functionIds.length > 0 ? [inArray(tasks.businessFunctionId, functionIds)] : []),
      ...(agentIds.length > 0 ? [and(eq(tasks.assigneeKind, "agent"), inArray(tasks.assigneeId, agentIds))] : []),
    ];
    const rows = await executor
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), isNull(tasks.conversationAgentId),notInArray(tasks.status, [...CLOSED]), or(...owner)));
    return rows.map((row) => row.id);
  }

  /**
   * Step 1, on the caller's transaction: pause every agent of the function and turn off its routines.
   *
   * The function goes to `paused`. A function in `setting_up` starts when its last setup task closes, and the
   * delete cancels that task. A start inside the delete would fire routines and wake agents. Returns the agents
   * paused, so the caller can stop their runs after the commit.
   */
  async function stopFunctionWithin(tx: Executor, companyId: string, fn: FunctionRow): Promise<string[]> {
    const agentIds = await agentIdsOf(tx, companyId, fn);
    for (const id of agentIds) await deps.agents.pauseWithin(tx, companyId, id, "manual");
    await tx.update(routines).set({ enabled: false, updatedAt: new Date() }).where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, fn.id)));
    await tx.update(businessFunctions).set({ status: "paused", updatedAt: new Date() }).where(eq(businessFunctions.id, fn.id));
    return agentIds;
  }

  /**
   * Stop the runs, and wait until none of them runs.
   *
   * A cancel only asks a running run to stop. Until it ends, it can still write rows of the function.
   * So the delete waits for the end before it deletes the rows. A run that has not ended in time stops the delete.
   * The function stays stopped, and a second delete tries again.
   */
  async function cancelRuns(companyId: string, agentIds: string[]): Promise<void> {
    for (const id of agentIds) await deps.runs.cancelActiveForAgent(companyId, id, RUN_CANCEL_REASON);
    if (agentIds.length === 0) return;
    const until = Date.now() + (deps.runsEndWithinMs ?? 30_000);
    for (;;) {
      const [live] = await db
        .select({ n: count() })
        .from(runs)
        .where(and(eq(runs.companyId, companyId), inArray(runs.agentId, agentIds), eq(runs.status, "running")));
      if ((live?.n ?? 0) === 0) return;
      if (Date.now() >= until) throw new ConflictError("A run of this work is still stopping. Delete again in a minute.", { running: live?.n ?? 0 });
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  /** Step 1 for one function: its own transaction, then the runs. After it, no run of the function starts. */
  async function stopFunction(companyId: string, functionId: string): Promise<FunctionRow> {
    let fn: FunctionRow | null = null;
    const agentIds = await db.transaction(async (tx) => {
      await lockCompany(tx, companyId);
      fn = await requireFunction(tx, companyId, functionId);
      return stopFunctionWithin(tx, companyId, fn);
    });
    await cancelRuns(companyId, agentIds);
    return fn!;
  }

  /**
   * Step 2, on the caller's transaction: delete the function's rows.
   *
   * The open tasks close through the task service, so their requests and blockers close the usual way. A pending
   * sign-in request on such a task is declined. The agents retire after their tasks close. The function's work
   * products go, and their history with them. The cascades remove the measures, KPIs, facts, rules, deliverable
   * types and the promise. Closed tasks stay, with no function and no work product.
   */
  async function removeFunctionWithin(tx: Executor, companyId: string, fn: FunctionRow, by: Actor): Promise<void> {
    const agentIds = await agentIdsOf(tx, companyId, fn);
    await closeWorkWithin(tx, companyId, [fn.id], agentIds, by);
    await tx.delete(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.businessFunctionId, fn.id)));
    await tx.delete(routines).where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, fn.id)));
    for (const pipelineId of await pipelineIdsOfFunction(tx, companyId, fn)) {
      await deleteDocumentsByOwner(tx, companyId, "pipeline", pipelineId);
      await tx.delete(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId)));
    }
    // The function's tests, goals and hypotheses go first, each in its own statement. An agent hired for one of them
    // points at it and at the function. One delete of the function cleared both links on the same row, and Postgres
    // refused that row: the Video Production team on the VM could not be deleted.
    await tx.delete(experiments).where(and(eq(experiments.companyId, companyId), eq(experiments.businessFunctionId, fn.id)));
    await tx.delete(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id)));
    await tx.delete(hypotheses).where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.businessFunctionId, fn.id)));
    await tx.delete(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, fn.id)));
  }

  /** Cancels the open tasks, declines their pending sign-in requests, retires the agents, and clears a team lead that retired. */
  async function closeWorkWithin(tx: Executor, companyId: string, functionIds: string[], agentIds: string[], by: Actor): Promise<void> {
    const open = await openTaskIdsOf(tx, companyId, functionIds, agentIds);
    for (const taskId of open) await deps.tasks.cancelWithin(tx, companyId, taskId, by);
    if (open.length > 0) {
      const pending = await tx
        .select({ id: accessRequests.id })
        .from(accessRequests)
        .where(and(eq(accessRequests.companyId, companyId), inArray(accessRequests.taskId, open), eq(accessRequests.status, "pending")));
      for (const request of pending) await decideAccessRequest(tx, request.id, "declined", by, null);
    }
    for (const id of agentIds) await deps.agents.retireWithin(tx, companyId, id);
    if (agentIds.length > 0) {
      // A retired agent leaves its team, so the team page does not list it as stopped.
      await tx.update(agents).set({ teamId: null }).where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds)));
      await tx.update(teams).set({ leadAgentId: null, updatedAt: new Date() }).where(and(eq(teams.companyId, companyId), inArray(teams.leadAgentId, agentIds)));
    }
  }

  /** The counts for one function, with no writes. */
  async function countFunction(companyId: string, fn: FunctionRow): Promise<Omit<RemovalPreview, "name" | "toolsToOrganization"> & { agentIds: string[] }> {
    const agentIds = await agentIdsOf(db, companyId, fn);
    const open = await openTaskIdsOf(db, companyId, [fn.id], agentIds);
    const [closed] = await db.select({ n: count() }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), inArray(tasks.status, [...CLOSED])));
    const [routineCount] = await db.select({ n: count() }).from(routines).where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, fn.id)));
    const [measureCount] = await db.select({ n: count() }).from(measures).where(eq(measures.businessFunctionId, fn.id));
    const [ruleCount] = await db.select({ n: count() }).from(rules).where(eq(rules.businessFunctionId, fn.id));
    const pipelineIds = await pipelineIdsOfFunction(db, companyId, fn);
    const [documentCount] =
      pipelineIds.length > 0
        ? await db.select({ n: count() }).from(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), inArray(documents.ownerId, pipelineIds)))
        : [{ n: 0 }];
    return {
      agentIds,
      agents: agentIds.length,
      openTasks: open.length,
      closedTasks: closed?.n ?? 0,
      routines: routineCount?.n ?? 0,
      measures: measureCount?.n ?? 0,
      rules: ruleCount?.n ?? 0,
      documents: documentCount?.n ?? 0,
    };
  }

  /** The sum of the function counts, with the team's own agents and their open tasks counted once. */
  async function countTeam(companyId: string, team: TeamRow): Promise<RemovalPreview> {
    const fns = await functionsOf(db, companyId, team.id);
    const agentIds = new Set(await teamAgentIdsOf(db, companyId, team, fns.map((fn) => fn.id)));
    const total: RemovalPreview = { name: team.name, agents: 0, openTasks: 0, closedTasks: 0, routines: 0, measures: 0, rules: 0, documents: 0, toolsToOrganization: [] };
    for (const fn of fns) {
      const counts = await countFunction(companyId, fn);
      for (const id of counts.agentIds) agentIds.add(id);
      total.closedTasks += counts.closedTasks;
      total.routines += counts.routines;
      total.measures += counts.measures;
      total.rules += counts.rules;
      total.documents += counts.documents;
    }
    total.agents = agentIds.size;
    total.openTasks = (await openTaskIdsOf(db, companyId, fns.map((fn) => fn.id), [...agentIds])).length;
    const names = new Set<string>();
    for (const scope of await soleScopesOf(db, companyId, team.id)) {
      const tools = await toolsOfConnection(db, companyId, scope.connectionId);
      names.add(tools?.find((tool) => tool.identity === scope.identity)?.name ?? scope.identity);
    }
    total.toolsToOrganization = [...names].sort();
    return total;
  }

  return {
    stopFunction,
    removeFunctionWithin,

    /** What a delete of the function removes. It reads and writes nothing. */
    async preview(companyId: string, functionId: string): Promise<RemovalPreview> {
      await requireCompany(db, companyId);
      const fn = await requireFunction(db, companyId, functionId);
      const { agentIds: _agentIds, ...counts } = await countFunction(companyId, fn);
      return { name: fn.name, ...counts, toolsToOrganization: [] };
    },

    /** Stop the work, then delete the rows. */
    async removeFunction(companyId: string, functionId: string, by: Actor): Promise<void> {
      await requireCompany(db, companyId);
      await stopFunction(companyId, functionId);
      const fn = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const row = await requireFunction(tx, companyId, functionId);
        await removeFunctionWithin(tx, companyId, row, by);
        return row;
      });
      await forgetBrowsersOf(companyId, [fn]);
      log.info("business function deleted", { companyId, businessFunctionId: functionId });
    },

    /** What a delete of the team removes. It reads and writes nothing. */
    async previewTeam(companyId: string, teamId: string): Promise<RemovalPreview> {
      await requireCompany(db, companyId);
      return countTeam(companyId, await requireTeam(db, companyId, teamId));
    },

    /**
     * Stop every function and the team's own agents, delete the team's bank, then delete every row in one
     * transaction: each function, then the team's agents, then the tool scopes, then the team.
     *
     * A bank failure stops the delete before a row goes. The team stays, with all its work stopped.
     */
    async removeTeam(companyId: string, teamId: string, by: Actor): Promise<void> {
      await requireCompany(db, companyId);
      const { fns, agentIds } = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const team = await requireTeam(tx, companyId, teamId);
        const fns = await functionsOf(tx, companyId, teamId);
        const stopped = new Set<string>();
        for (const fn of fns) for (const id of await stopFunctionWithin(tx, companyId, fn)) stopped.add(id);
        for (const id of await teamAgentIdsOf(tx, companyId, team, fns.map((fn) => fn.id))) {
          if (stopped.has(id)) continue;
          await deps.agents.pauseWithin(tx, companyId, id, "manual");
          stopped.add(id);
        }
        return { fns, agentIds: [...stopped] };
      });
      await cancelRuns(companyId, agentIds);
      // The team's bank goes before the rows.
      const company = await requireCompany(db, companyId);
      const bankId = await teamBanks.remove(company, await requireTeam(db, companyId, teamId));
      const removed = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const team = await requireTeam(tx, companyId, teamId);
        const current = await functionsOf(tx, companyId, teamId);
        const teamAgents = await teamAgentIdsOf(tx, companyId, team, current.map((fn) => fn.id));
        for (const fn of current) await removeFunctionWithin(tx, companyId, fn, by);
        await closeWorkWithin(tx, companyId, [], teamAgents, by);
        for (const scope of await soleScopesOf(tx, companyId, teamId)) {
          await tx
            .update(connectorScopes)
            .set({ scope: "organization", updatedAt: new Date() })
            .where(and(eq(connectorScopes.companyId, companyId), eq(connectorScopes.connectionId, scope.connectionId), eq(connectorScopes.identity, scope.identity)));
        }
        await tx.delete(connectorScopeTeams).where(and(eq(connectorScopeTeams.companyId, companyId), eq(connectorScopeTeams.teamId, teamId)));
        await tx.delete(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, teamId)));
        return current;
      });
      await forgetBrowsersOf(companyId, removed);
      log.info("team deleted", { companyId, teamId, functions: fns.length, bankId });
    },
  };
}

export type FunctionRemovalService = ReturnType<typeof createFunctionRemovalService>;
