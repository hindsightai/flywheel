import { functionDefinition } from "../repos/function-definition";
import catalogue from "@hindsightai/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq, ne, sql } from "drizzle-orm";
import { agents, browserSettings, businessFunctions, routineRuns, routines, tasks, type Executor } from "@hindsightai/db";
import { findKind } from "@hindsightai/shared";
import { functionIdOfAgent, functionIdOfTask } from "./function-of-task";

/** Null denotes an organization-level browser. Every function uses the profile of its owning team. */
export async function browserScopeOfFunction(db: Executor, companyId: string, functionId: string | null): Promise<string | null> {
  if (!functionId) return null;
  const [fn] = await db
    .select({ teamId: businessFunctions.teamId })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)))
    .limit(1);
  return fn?.teamId ?? null;
}

/** True when the install of this entry is a later one: the organization holds a function of the same entry. */
export async function entryInstalledBefore(db: Executor, companyId: string, solutionKey: string, exceptId?: string): Promise<boolean> {
  if (!solutionKey) return false;
  const [earlier] = await db
    .select({ id: businessFunctions.id })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.solutionKey, solutionKey), ...(exceptId ? [ne(businessFunctions.id, exceptId)] : [])))
    .limit(1);
  return Boolean(earlier);
}

/** A task uses its function’s team, its explicitly assigned team, or its agent’s team, in that order. */
export async function browserScopeOfTask(db: Executor, companyId: string, taskId: string | null): Promise<string | null> {
  if (!taskId) return null;
  const [row] = await db.select({ teamId: sql<string | null>`coalesce(${businessFunctions.teamId}, ${tasks.teamId}, ${agents.teamId})` }).from(tasks)
    .leftJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
    .leftJoin(routines, eq(routines.id, routineRuns.routineId))
    .leftJoin(businessFunctions, and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, sql`coalesce(${tasks.businessFunctionId}, ${routines.businessFunctionId})`)))
    .leftJoin(agents, and(eq(agents.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agents.id)))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
  return row?.teamId ?? null;
}

/** The scope of the function an agent works for. */
export async function browserScopeOfAgent(db: Executor, companyId: string, agentId: string): Promise<string | null> {
  const [agent] = await db.select({ teamId: agents.teamId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
  return agent?.teamId ?? browserScopeOfFunction(db, companyId, await functionIdOfAgent(db, companyId, agentId));
}

/**
 * The scope of a call: the function of its task, or the function of its agent when the task has none. This is the
 * agent's scope that `list_connections` reads, so the two never disagree.
 */
export async function browserScopeOfCaller(db: Executor, companyId: string, caller: { taskId?: string | null | undefined; agentId?: string | null | undefined }): Promise<string | null> {
  return (await browserScopeOfTask(db, companyId, caller.taskId ?? null)) ?? (caller.agentId ? await browserScopeOfAgent(db, companyId, caller.agentId) : null);
}

export function loginInScope(login: { teamId: string | null; profileQuarantined?: boolean }, scope: string | null): boolean {
  return !login.profileQuarantined && login.teamId === scope;
}

const SIGN_IN_TOOLS = new Set((catalogue as { connectors: { identity: string; signInUrl?: string | null }[] }).connectors.filter((entry) => entry.signInUrl).map((entry) => entry.identity));

/**
 * The tools a function's entry connects through a sign-in: each tool with a sign-in page, of each kind the entry's
 * connections name.
 *
 * An aggregator account (Composio, Arcade) is the organization's, and none is bound to one function yet. So a function
 * that signs in apart does not see an aggregator connection of these tools. Its own sign-in connects them.
 */
export async function signInToolsOfScope(db: Executor, companyId: string, scope: string | null): Promise<ReadonlySet<string>> {
  if (!scope) return new Set();
  const functions = await db.select({ id: businessFunctions.id, solutionKey: businessFunctions.solutionKey }).from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, scope), eq(businessFunctions.signsInApart, true)));
  const definitions = await Promise.all(functions.map(fn => functionDefinition(db, fn.id, fn.solutionKey)));
  const connections = definitions.flatMap(solution => solution?.startingWork.connections ?? []);
  return new Set(connections.flatMap((slot) => (findKind(slot.kind)?.tools ?? []).map((tool) => tool.identity)).filter((identity) => SIGN_IN_TOOLS.has(identity)));
}

/** An upgrade keeps the old directory and vault key together. A new team starts with its own pair. */
export async function resolveBrowserProfile(db: Executor, companyId: string, connectionId: string, identity: { id: string; hasProxy: boolean } | null, teamId: string | null) {
  if (identity?.hasProxy) return { profileId: `identity-${identity.id}`, jarScope: `proxy-${identity.id}`, jarConnectionId: connectionId };
  const owner = teamId ?? "organization";
  const [settings] = await db.select({ mappings: browserSettings.profileMappings, connectionId: browserSettings.connectionId }).from(browserSettings)
    .where(and(eq(browserSettings.companyId, companyId), teamId ? sql`${browserSettings.profileMappings} ? ${teamId}` : eq(browserSettings.connectionId, connectionId))).limit(1);
  const adopted = settings?.mappings[owner];
  return adopted ? { ...adopted, jarConnectionId: settings.connectionId } : { profileId: teamId ? `team-${teamId}` : `connection-${connectionId}`, jarScope: teamId, jarConnectionId: teamId ?? connectionId };
}

/** Hosted provider profiles still use the provider's connection-wide allowlist and legacy opt-out. */
export async function hostedProfileScope(db: Executor, companyId: string, caller: { taskId?: string | null | undefined; agentId?: string | null | undefined }) {
  const fn = (caller.taskId ? await functionIdOfTask(db, companyId, caller.taskId) : null)
    ?? (caller.agentId ? await functionIdOfAgent(db, companyId, caller.agentId) : null);
  if (!fn) return null;
  const [row] = await db.select({ apart: businessFunctions.signsInApart }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, fn)));
  return row?.apart ? fn : null;
}
