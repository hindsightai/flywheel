import type { MiddlewareHandler } from "hono";
import { agentActionAudit, newId, type Database } from "@hindsight-os/db";
import type { AppEnv } from "../env";
import type { Logger } from "../log";
import type { PrincipalResolver } from "./current-actor";
import { parseBearer } from "./agent-keys";
import { isSelfAuthenticatingPath } from "./agent-surface";
import { shapeOf } from "@hindsight-os/shared";

/** A task named in the path: `/agents/me/tasks/<id>/block` or `/companies/<id>/tasks/<id>/comments`. */
const TASK_IN_PATH = /\/tasks\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

/**
 * Records what every agent did, from one place.
 *
 * Mounted on all of `/api/v1`, ahead of the agent surface guard, so it records the writes an agent makes to the
 * organization's routes and the writes the guard refuses. It is not called at each of the thirty sites that enforce a claim. Two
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
    // No bearer is the operator, and a channel's inbound door is nobody's API. Neither is an agent.
    if (isSelfAuthenticatingPath(c.req.path) || parseBearer(c.req.header("authorization")) === null) return next();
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
        // The task the action names. Else the task of the run.
        taskId: TASK_IN_PATH.exec(c.req.path)?.[1] ?? who.taskId,
      });
    } catch (cause) {
      log.warn("agent action audit row was not written", { path: c.req.path, reason: cause instanceof Error ? cause.message : "unknown" });
    }
  };
}

/** The shape lives in `@hindsight-os/shared`, so the web reads the same shape as a sentence. */
export { shapeOf };

/**
 * The error code the refusal carried, so a reader sees `missing_claim` rather than `403`.
 *
 * Hono may wrap the outgoing stream again when it adds headers. On Node 22, cloning a response to inspect
 * its JSON can leave that stream subject to cancellation when the original response is garbage-collected.
 * Read a refusal once and give the caller its original bytes, including when the JSON is malformed.
 */
async function codeOf(c: { res: Response }): Promise<string> {
  try {
    const response = c.res;
    if (!response.body) return `status_${response.status}`;
    const bytes = await response.arrayBuffer();
    c.res = new Response(bytes, response);
    const body = JSON.parse(new TextDecoder().decode(bytes)) as { error?: { code?: unknown } };
    return typeof body.error?.code === "string" ? body.error.code : `status_${c.res.status}`;
  } catch {
    return `status_${c.res.status}`;
  }
}
