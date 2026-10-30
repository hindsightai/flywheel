import type { MiddlewareHandler } from "hono";
import { agentActionAudit, newId, type Database } from "@hindsight-os/db";
import type { AppEnv } from "../env";
import type { Logger } from "../log";
import type { PrincipalResolver } from "./current-actor";
import { CASE_IDENTIFIER } from "../routes/params";

/**
 * Records what every agent did, from one place.
 *
 * Mounted on the agent surface rather than called at each of the thirty sites that enforce a claim. Two
 * reasons, and the second is the one that matters: a middleware cannot be forgotten by the next route
 * somebody adds, and it sees the *outcome* — a claim check only knows about its own refusal, not about the
 * 404 or the 409 the action got afterwards.
 *
 * Reads are not recorded. `GET /agents/me/tasks` is an agent looking at its own inbox, and a row per poll
 * would bury the actions in a log of nothing happening — which is how an audit trail becomes unreadable
 * and then unread.
 */
export function agentActionAuditor(db: Database, principal: PrincipalResolver, log: Logger): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
    let who;
    try {
      who = await principal(c);
    } catch {
      // Not authenticated at all. The 401 is the audit trail for that, and there is no agent to attribute to.
      return next();
    }
    if (who.kind !== "agent") return next();
    await next();
    /**
     * Written after the response, and never allowed to change it.
     *
     * An audit row that failed to insert must not turn a successful action into a 500 — the work happened,
     * and losing the record of it is the lesser harm. It is logged instead, where a sweep can find it.
     */
    try {
      const status = c.res.status;
      await db.insert(agentActionAudit).values({
        id: newId(),
        companyId: who.companyId,
        agentId: who.agentId,
        action: `${method} ${shapeOf(c.req.path)}`,
        status,
        result: status >= 200 && status < 300 ? "allowed" : await codeOf(c),
        runId: who.runId,
        taskId: who.taskId,
      });
    } catch (cause) {
      log.warn("agent action audit row was not written", { path: c.req.path, reason: cause instanceof Error ? cause.message : "unknown" });
    }
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The route, not the instance: `/agents/me/tasks/019a…/block` becomes `/agents/me/tasks/{id}/block`.
 *
 * Stored as a shape so the table can be grouped and counted. The ids are already in `taskId` and `runId`
 * where they matter, and an action string carrying one would make every row unique and the column useless
 * for the question an auditor actually asks: what has this agent been doing?
 */
export function shapeOf(path: string): string {
  return path
    .replace(/^\/api\/v1/, "")
    .split("/")
    // A work item named by its identifier (`cases/CASE-7`) is an instance as well.
    .map((segment, i, all) => (UUID.test(segment) || (all[i - 1] === "cases" && CASE_IDENTIFIER.test(segment)) ? "{id}" : segment))
    .join("/");
}

/**
 * The error code the refusal carried, so a reader sees `missing_claim` rather than `403`.
 *
 * The body is read from a clone: reading the real one would consume the stream the client is waiting for.
 * Anything unreadable falls back to the status, because an audit row with a slightly vaguer reason is worth
 * more than no audit row.
 */
async function codeOf(c: { res: Response }): Promise<string> {
  try {
    const body = (await c.res.clone().json()) as { error?: { code?: unknown } };
    return typeof body.error?.code === "string" ? body.error.code : `status_${c.res.status}`;
  } catch {
    return `status_${c.res.status}`;
  }
}
