import { and, eq, lt, ne, or } from "drizzle-orm";
import { businessFunctions, type Executor } from "@hindsight-os/db";
import { functionIdOfAgent, functionIdOfTask } from "./function-of-task";

/**
 * Which saved logins, browser profile and cookie jar a function uses. Null is the shared ones of the connection.
 * A function id is that function's own.
 *
 * A function has its own when it is a later install of a catalog entry: it has a folder of its own (its `work_dir`
 * is not "."), and an earlier function of the same entry exists in the organization. On 2026-12-02 one organization
 * ran two YouTube channels from one entry, and the second channel's browser opened signed in to the first channel's
 * Google account. The first function of each entry, and each function made by hand, keep the shared ones.
 */
export async function browserScopeOfFunction(db: Executor, companyId: string, functionId: string | null): Promise<string | null> {
  if (!functionId) return null;
  const [fn] = await db
    .select({ solutionKey: businessFunctions.solutionKey, workDir: businessFunctions.workDir, createdAt: businessFunctions.createdAt })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)))
    .limit(1);
  if (!fn || !fn.solutionKey || fn.workDir === ".") return null;
  const [earlier] = await db
    .select({ id: businessFunctions.id })
    .from(businessFunctions)
    .where(
      and(
        eq(businessFunctions.companyId, companyId),
        eq(businessFunctions.solutionKey, fn.solutionKey),
        ne(businessFunctions.id, functionId),
        or(lt(businessFunctions.createdAt, fn.createdAt), and(eq(businessFunctions.createdAt, fn.createdAt), lt(businessFunctions.id, functionId))),
      ),
    )
    .limit(1);
  return earlier ? functionId : null;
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
 * True when a run in this scope may use this saved login. A function with its own logins uses only those. A function
 * of the shared scope uses the shared logins.
 */
export function loginInScope(login: { businessFunctionId: string | null }, scope: string | null): boolean {
  return login.businessFunctionId === scope;
}
