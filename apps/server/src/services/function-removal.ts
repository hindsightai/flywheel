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
import { HindsightError } from "@hindsight-os/hindsight-client";
import type { Actor, RemovalPreview } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { decideAccessRequest } from "../repos/access-requests";
import { findCompanyById, lockCompany } from "../repos/companies";
import { deleteDocumentsByOwner } from "../repos/documents";
import { deleteLinks } from "../repos/hindsight-links";
import type { OrganizationBanks } from "../slots/banks";
import { toolsOfConnection } from "./connection-reach";
import { createTeamBanks } from "./team-banks";

/**
 * The delete of a business function, and of a team.
 *
 * The order is fixed. First the work stops: the agents pause, their runs are asked to stop, the routines go off.
 * Then the function's memory goes from the bank. Then the rows go, in one transaction. A bank failure stops the
 * delete after the first step. The function stays, stopped, and a second delete finishes the job.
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
  /** Closes the functions' pull requests on GitHub, because the rows go with the work products. Late-bound in `app.ts`. */
  pullRequests?: { closeForFunctions(companyId: string, functionIds: string[]): Promise<void> };
  /** How long the delete waits for a running run to end before it deletes memory. Tests set it short. */
  runsEndWithinMs?: number;
}

type FunctionRow = typeof businessFunctions.$inferSelect;
type TeamRow = typeof teams.$inferSelect;

const CLOSED = ["done", "cancelled"] as const;
const RUN_CANCEL_REASON = "The function was deleted";

export function createFunctionRemovalService(deps: FunctionRemovalDeps) {
  const { db, log } = deps;
  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });

  async function requireCompany(executor: Executor, companyId: string) {
    const company = await findCompanyById(executor, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    return company;
  }

  async function requireFunction(executor: Executor, companyId: string, functionId: string): Promise<FunctionRow> {
    const [row] = await executor.select().from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId))).limit(1);
    if (!row) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: functionId });
    return row;
  }

  const tagOf = (fn: FunctionRow) => `fn:${fn.slug}`;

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
      .where(and(eq(tasks.companyId, companyId), notInArray(tasks.status, [...CLOSED]), or(...owner)));
    return rows.map((row) => row.id);
  }

  /** The function's pipeline: the one it points at, and any that points at it. A type's own stages point at it too. */
  async function pipelineIdsOf(executor: Executor, companyId: string, fn: FunctionRow): Promise<string[]> {
    const rows = await executor
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(and(eq(pipelines.companyId, companyId), fn.pipelineId ? or(eq(pipelines.businessFunctionId, fn.id), eq(pipelines.id, fn.pipelineId)) : eq(pipelines.businessFunctionId, fn.id)));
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
   * A cancel only asks a running run to stop. Until it ends, it can still write memory under the function's tag.
   * So the delete waits for the end before it deletes memory. A run that has not ended in time stops the delete.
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
   * Step 2: delete every document and every mental model tagged `fn:<slug>` in the bank of the function's team.
   *
   * A Hindsight failure throws, and the delete stops here. A bank that does not exist holds nothing to delete.
   * Hindsight lists a model with no tags under any tag filter, so each model is checked for the tag itself.
   */
  async function forgetFunction(companyId: string, fn: FunctionRow): Promise<number> {
    const company = await requireCompany(db, companyId);
    const target = await teamBanks.existing(company, fn.teamId);
    if (!target) return 0;
    const { hindsight, bankId } = target;
    const tag = tagOf(fn);
    let ids: string[];
    try {
      ids = await hindsight.listDocumentIds(bankId, [tag]);
    } catch (err) {
      if (err instanceof HindsightError && err.status === 404) return 0;
      throw err;
    }
    for (const id of ids) await hindsight.deleteDocument(bankId, id);
    for (const model of await hindsight.listMentalModels(bankId, { tags: [tag] })) {
      if (!model.tags.includes(tag)) continue;
      try {
        await hindsight.deleteMentalModel(bankId, model.id);
      } catch (err) {
        if (!(err instanceof HindsightError && err.status === 404)) throw err;
      }
    }
    log.info("function memory deleted", { companyId, businessFunctionId: fn.id, documents: ids.length });
    return ids.length;
  }

  /**
   * Step 3, on the caller's transaction: delete the function's rows.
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
    for (const pipelineId of await pipelineIdsOf(tx, companyId, fn)) {
      const documentIds = await deleteDocumentsByOwner(tx, companyId, "pipeline", pipelineId);
      await deleteLinks(tx, companyId, "document", documentIds);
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
  async function countFunction(companyId: string, fn: FunctionRow): Promise<Omit<RemovalPreview, "name" | "memoryDocuments" | "toolsToOrganization"> & { agentIds: string[] }> {
    const agentIds = await agentIdsOf(db, companyId, fn);
    const open = await openTaskIdsOf(db, companyId, [fn.id], agentIds);
    const [closed] = await db.select({ n: count() }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), inArray(tasks.status, [...CLOSED])));
    const [routineCount] = await db.select({ n: count() }).from(routines).where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, fn.id)));
    const [measureCount] = await db.select({ n: count() }).from(measures).where(eq(measures.businessFunctionId, fn.id));
    const [ruleCount] = await db.select({ n: count() }).from(rules).where(eq(rules.businessFunctionId, fn.id));
    const pipelineIds = await pipelineIdsOf(db, companyId, fn);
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

  /** How many documents in the team's bank carry the function's tag. A bank that does not exist holds none. */
  async function countMemory(companyId: string, fn: FunctionRow): Promise<number> {
    const company = await requireCompany(db, companyId);
    const target = await teamBanks.existing(company, fn.teamId);
    if (!target) return 0;
    const { hindsight, bankId } = target;
    try {
      return await hindsight.countDocuments(bankId, [tagOf(fn)]);
    } catch (err) {
      if (err instanceof HindsightError && err.status === 404) return 0;
      throw err;
    }
  }

  /** The sum of the function counts, with the team's own agents and their open tasks counted once. */
  async function countTeam(companyId: string, team: TeamRow): Promise<RemovalPreview> {
    const fns = await functionsOf(db, companyId, team.id);
    const agentIds = new Set(await teamAgentIdsOf(db, companyId, team, fns.map((fn) => fn.id)));
    const total: RemovalPreview = { name: team.name, agents: 0, openTasks: 0, closedTasks: 0, routines: 0, measures: 0, rules: 0, documents: 0, memoryDocuments: 0, toolsToOrganization: [] };
    for (const fn of fns) {
      const counts = await countFunction(companyId, fn);
      for (const id of counts.agentIds) agentIds.add(id);
      total.closedTasks += counts.closedTasks;
      total.routines += counts.routines;
      total.measures += counts.measures;
      total.rules += counts.rules;
      total.documents += counts.documents;
      total.memoryDocuments += await countMemory(companyId, fn);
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
    forgetFunction,
    removeFunctionWithin,

    /** What a delete of the function removes. It reads and writes nothing. */
    async preview(companyId: string, functionId: string): Promise<RemovalPreview> {
      await requireCompany(db, companyId);
      const fn = await requireFunction(db, companyId, functionId);
      const { agentIds: _agentIds, ...counts } = await countFunction(companyId, fn);
      return { name: fn.name, ...counts, memoryDocuments: await countMemory(companyId, fn), toolsToOrganization: [] };
    },

    /** Stop the work, delete the memory, then delete the rows. A second call after a bank failure finishes the job. */
    async removeFunction(companyId: string, functionId: string, by: Actor): Promise<void> {
      await requireCompany(db, companyId);
      const fn = await stopFunction(companyId, functionId);
      await forgetFunction(companyId, fn);
      await deps.pullRequests?.closeForFunctions(companyId, [functionId]);
      await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        await removeFunctionWithin(tx, companyId, await requireFunction(tx, companyId, functionId), by);
      });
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
      // Part A: the team's bank holds every memory of its functions, so the whole bank goes.
      const company = await requireCompany(db, companyId);
      const bankId = await teamBanks.remove(company, await requireTeam(db, companyId, teamId));
      await deps.pullRequests?.closeForFunctions(companyId, fns.map((fn) => fn.id));
      await db.transaction(async (tx) => {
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
      });
      log.info("team deleted", { companyId, teamId, functions: fns.length, bankId });
    },
  };
}

export type FunctionRemovalService = ReturnType<typeof createFunctionRemovalService>;
