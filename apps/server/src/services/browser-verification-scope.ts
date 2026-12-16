import { and, eq } from "drizzle-orm";
import { accessRequests, browserIdentities, browserSessions, browserSettings, type Database } from "@hindsight-os/db";
import { ConflictError } from "../errors";
import { requestContextForSource, getOpenRequestAttempt } from "../repos/request-threads";
import { browserScopeOfCaller, browserScopeOfTask, loginInScope } from "../repos/browser-scope";
import { findTask } from "../repos/tasks";
import { assignedAccessChecks } from "./settle-assigned-access-read";
import { browserCheckOrigins } from "./saved-login-answers";
import type { SlotCaller } from "./tool-runtime";

const readTools = new Set(["browser_start", "browser_status", "browser_navigate", "browser_scroll", "browser_read", "browser_screenshot", "browser_end"]);

/** A detached verifier can inspect a fresh, run-owned tab using its assigned service and saved login. */
export async function browserVerificationScope(db: Database, companyId: string, connectionId: string, caller: SlotCaller,
  name: string, args: Record<string, unknown>) {
  const denied = () => new ConflictError("This browser check needs a current resource assignment and its saved login.");
  if (!caller.agentId || !caller.runId || !readTools.has(name)) throw denied();
  const { agentId, runId } = caller;
  const sessionId = typeof args.sessionId === "string" ? args.sessionId : undefined;
  const [session] = sessionId ? await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId),
    eq(browserSessions.id, sessionId), eq(browserSessions.connectionId, connectionId), eq(browserSessions.agentId, agentId),
    eq(browserSessions.verificationRunId, runId))) : [];
  if (name !== "browser_start" && !session) throw denied();
  // Cleanup remains available immediately after the read settles the request.
  if (name === "browser_end" && session) return { taskId: session.taskId, identityId: session.identityId, origins: [] as string[] };
  const scope = await browserScopeOfCaller(db, companyId, caller);
  const checks = await assignedAccessChecks(db, { companyId, agentId, runId });
  for (const [id, check] of checks) {
    const [row] = await db.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.id, id)));
    if (row?.status !== "pending" || row.target?.operation !== "read" || row.teamId !== scope) continue;
    const context = await requestContextForSource(db, companyId, { kind: "access_request", id });
    if (!context?.sourceTaskId || context.ownerAgentId !== agentId || context.threadId !== check.threadId ||
      context.attemptStatus !== "answered" || (row.handoff ? !row.handoff.ready || row.handoff.id !== check.handoffId ||
        row.handoff.attemptId !== context.attemptId : context.attemptId !== check.handoffId) || await getOpenRequestAttempt(db, check.threadId)) continue;
    const task = await findTask(db, companyId, context.sourceTaskId);
    if (!task || task.status === "cancelled" || scope !== await browserScopeOfTask(db, companyId, task.id) || (session && session.taskId !== task.id)) continue;
    const required = row.target.requiredAccount;
    if ((required?.connectionId && required.connectionId !== connectionId) || (row.handoff && row.handoff.connectionId !== connectionId) || required?.accountId) continue;
    const identityId = required?.identityId ?? row.handoff?.identityId;
    if (!identityId || (session && session.identityId !== identityId) ||
      (args.identityId && args.identityId !== identityId) || (args.profileId && args.profileId !== identityId)) continue;
    const [saved] = await db.select({ login: browserIdentities, allowed: browserSettings.allowedProfileIds }).from(browserIdentities)
      .innerJoin(browserSettings, eq(browserSettings.connectionId, browserIdentities.connectionId))
      .where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.connectionId, connectionId), eq(browserIdentities.id, identityId)));
    if (!saved?.allowed.includes(identityId) || !loginInScope(saved.login, scope)) continue;
    const heldOrigins = saved.login.origins.map(origin => URL.parse(origin)?.origin);
    const origins = browserCheckOrigins(row).map(s => URL.parse(s)?.origin).filter((s): s is string => !!s && heldOrigins.includes(s));
    if (!origins.length || (typeof args.url === "string" && !origins.includes(URL.parse(args.url)?.origin ?? ""))) continue;
    return { taskId: task.id, identityId, origins };
  }
  throw denied();
}
