import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq, ne } from "drizzle-orm";
import { businessFunctions, type Executor } from "@hindsight-os/db";
import { findKind, findSolution } from "@hindsight-os/shared";
import { functionIdOfAgent, functionIdOfTask } from "./function-of-task";

/**
 * Which saved logins, browser profile and cookie jar a function uses. Null is the shared ones of the connection.
 * A function id is that function's own.
 *
 * A function has its own when its `signs_in_apart` is true. The install writes it: true for a later install of a
 * catalog entry, when an earlier function of the same entry is in the organization. On 2026-12-02 one organization
 * ran two YouTube channels from one entry, and the second channel's browser opened signed in to the first channel's
 * Google account. The value is stored, so deleting the first function leaves the second on its own logins.
 */
export async function browserScopeOfFunction(db: Executor, companyId: string, functionId: string | null): Promise<string | null> {
  if (!functionId) return null;
  const [fn] = await db
    .select({ signsInApart: businessFunctions.signsInApart })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)))
    .limit(1);
  return fn?.signsInApart ? functionId : null;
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

/** The scope of the function a task works for. A task of no function uses the shared ones. */
export async function browserScopeOfTask(db: Executor, companyId: string, taskId: string | null): Promise<string | null> {
  return taskId ? browserScopeOfFunction(db, companyId, await functionIdOfTask(db, companyId, taskId)) : null;
}

/** The scope of the function an agent works for. */
export async function browserScopeOfAgent(db: Executor, companyId: string, agentId: string): Promise<string | null> {
  return browserScopeOfFunction(db, companyId, await functionIdOfAgent(db, companyId, agentId));
}

/**
 * The scope of a call: the function of its task, or the function of its agent when the task has none. This is the
 * agent's scope that `list_connections` reads, so the two never disagree.
 */
export async function browserScopeOfCaller(db: Executor, companyId: string, caller: { taskId?: string | null | undefined; agentId?: string | null | undefined }): Promise<string | null> {
  const ofTask = caller.taskId ? await functionIdOfTask(db, companyId, caller.taskId) : null;
  const functionId = ofTask ?? (caller.agentId ? await functionIdOfAgent(db, companyId, caller.agentId) : null);
  return browserScopeOfFunction(db, companyId, functionId);
}

/**
 * True when a run in this scope may use this saved login. A function with its own logins uses only those. A function
 * of the shared scope uses the shared logins.
 */
export function loginInScope(login: { businessFunctionId: string | null }, scope: string | null): boolean {
  return login.businessFunctionId === scope;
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
  const [fn] = await db
    .select({ solutionKey: businessFunctions.solutionKey })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, scope)))
    .limit(1);
  const connections = fn?.solutionKey ? (findSolution(fn.solutionKey)?.startingWork.connections ?? []) : [];
  return new Set(connections.flatMap((slot) => (findKind(slot.kind)?.tools ?? []).map((tool) => tool.identity)).filter((identity) => SIGN_IN_TOOLS.has(identity)));
}
