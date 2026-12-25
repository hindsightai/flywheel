import { ownershipLockKey } from "../runtime/run-leases";
import type { Context, MiddlewareHandler } from "hono";
import { and, eq, sql } from "drizzle-orm";
import { runs, type Database } from "@hindsightai/db";
import { Id, type Actor, type User } from "@hindsightai/shared";
import type { AppEnv } from "../env";
import { ForbiddenError, UnauthorizedError } from "../errors";
import { findLiveKeyByHash, touchAgentApiKey } from "../repos/agent-api-keys";
import type { CurrentUserResolver } from "./current-user";
import { hashAgentKey, parseBearer } from "./agent-keys";

export const RUN_ID_HEADER = "x-flywheel-run-id";

/** Who is calling: the operator (local mode, no credentials) or an agent (bearer key, optionally bound to a run). */
export type Principal =
  | { kind: "user"; user: User }
  | { kind: "agent"; agentId: string; companyId: string; keyId: string; perRunKey?: boolean; claims: string[]; runId: string | null; taskId: string | null };

export type PrincipalResolver = (c: Context<AppEnv>) => Promise<Principal>;

/**
 * Resolves the principal once per request and caches it on the context. A bearer that does not match a live
 * key is 401 (never silently the operator). With a key, an `x-flywheel-run-id` header must name a running run of
 * that agent, or the request is 403 `run_not_active`.
 * A per-run key (`purpose: "run"`, minted by the executor) is only ever valid inside its run, so it must carry the
 * header: without one it is 403 too, which keeps a leaked run key from acting as a standing credential.
 */
export function createPrincipalResolver(db: Database, currentUser: CurrentUserResolver, distributed = false): PrincipalResolver {
  return async (c) => {
    const cached = c.get("principal");
    if (cached) return cached;
    // An in-process dispatch that has already established who it is acting as: the inbound public MCP door, which
    // calls this app's own `/api/v1` as the person whose consent it is carrying. Read before the Authorization
    // header and instead of it, because such a dispatch never forwards one — the credential the outside client
    // presented was verified at the door and is not a credential on this surface. Nothing over the wire can set
    // this: `Bindings` is built by the server adapter from the connection, not from the request (see `env.ts`).
    const acting = c.env?.actingPrincipal;
    if (acting) {
      c.set("principal", acting);
      return acting;
    }
    const token = parseBearer(c.req.header("authorization"));
    let principal: Principal;
    if (token === null) {
      principal = { kind: "user", user: await currentUser(c) };
    } else {
      const found = await findLiveKeyByHash(db, hashAgentKey(token));
      if (!found || found.agent.status === "retired") throw new UnauthorizedError("Invalid or revoked agent key");
      // A hire the operator has not approved yet holds a key but may not act with it: approval is what starts it.
      if (found.agent.status === "pending_approval") throw new UnauthorizedError("This agent is waiting for the boss's approval");
      await touchAgentApiKey(db, found.key.id);
      const runHeader = c.req.header(RUN_ID_HEADER) ?? null;
      let taskId: string | null = null;
      if (found.key.purpose === "run" && !runHeader) throw new ForbiddenError("A per-run key must name its run (x-flywheel-run-id)", { code: "run_not_active", runId: null });
      if (runHeader) {
        // A malformed id is answered here, not by Postgres (whose uuid error would be a 500).
        if (!Id.safeParse(runHeader).success) throw new ForbiddenError("The run named by x-flywheel-run-id is not running for this agent", { code: "run_not_active", runId: runHeader });
        const [run] = await db
          .select({ id: runs.id, status: runs.status, taskId: runs.taskId, cancelRequestedAt: runs.cancelRequestedAt })
          .from(runs)
          .where(and(eq(runs.id, runHeader), eq(runs.agentId, found.agent.id), eq(runs.companyId, found.agent.companyId)))
          .limit(1);
        if (!run || run.cancelRequestedAt || run.status !== "running") throw new ForbiddenError("The run named by x-flywheel-run-id is not running for this agent", { code: "run_not_active", runId: runHeader });
        if (distributed && found.key.purpose === "run") {
          const leases = await db.execute(sql`select 1 from flywheel.run_worker_leases
            where run_id = ${runHeader} and agent_key_id = ${found.key.id} and expires_at > clock_timestamp()`);
          if (!leases.length) throw new ForbiddenError("The worker no longer owns this run", { code: "run_not_active", runId: runHeader });
        }
        taskId = run.taskId;
      }
      principal = { kind: "agent", agentId: found.agent.id, companyId: found.agent.companyId, keyId: found.key.id, ...(distributed && found.key.purpose === "run" ? { perRunKey: true } : {}), claims: found.key.claims, runId: runHeader, taskId };
    }
    c.set("principal", principal);
    return principal;
  };
}

/** The actor every write is attributed to, plus the run it happens in when an agent is bound to one (threaded into activity rows, document revisions, and created tasks). */
export type RequestActor = Actor & { runId?: string | undefined };
export type CurrentActorResolver = (c: Context<AppEnv>) => Promise<RequestActor>;

export function createActorResolver(principal: PrincipalResolver): CurrentActorResolver {
  return async (c) => {
    const p = await principal(c);
    return p.kind === "user" ? { kind: "user", id: p.user.id } : { kind: "agent", id: p.agentId, ...(p.runId ? { runId: p.runId } : {}) };
  };
}

/** Company routes: an agent may only act inside its own company. The operator (local mode) may act in any. */
export function companyGuard(principal: PrincipalResolver): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const companyId = c.req.param("companyId");
    if (companyId) {
      const p = await principal(c);
      if (p.kind === "agent" && p.companyId !== companyId) throw new ForbiddenError("This key belongs to an agent in another organization");
    }
    await next();
  };
}

export type AgentPrincipal = Extract<Principal, { kind: "agent" }>;

/** Agent-only routes. Named for P3, which adds `requireUserPrincipal` and per-route claim checks beside it. */
export async function requireAgentPrincipal(principal: PrincipalResolver, c: Context<AppEnv>): Promise<Extract<Principal, { kind: "agent" }>> {
  const p = await principal(c);
  if (p.kind !== "agent") throw new UnauthorizedError("This route is for agents; send an agent key");
  return p;
}

/** The operator's own views (inbox, overview): an agent key is refused with 401. */
export async function requireUser(principal: PrincipalResolver, c: Context<AppEnv>): Promise<User> {
  const p = await principal(c);
  if (p.kind !== "user") throw new UnauthorizedError("This route is for the boss; an agent key cannot read it");
  return p.user;
}

/** The action routes an agent calls from inside a run: the run id header must be present (and, by then, already verified as running). */
export function requireRun(p: AgentPrincipal): AgentPrincipal & { runId: string } {
  if (!p.runId) throw new UnauthorizedError("This action needs the run id header (x-flywheel-run-id)");
  return p as AgentPrincipal & { runId: string };
}

// A claim is never checked here: `trust.requireClaims` is the single enforcement point, because the key's claims are
// only a cap on the agent's own (`permissions`), and this resolver has no reason to read an agent row.


/** Keep already-authorized writes and expiry recovery in a defined order. API boot gives this
 * guard its own small pool, so requests waiting for admission cannot exhaust the service pool. */
export function fenceAgentWrites(guardDb: Database, principalOf: PrincipalResolver): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!c.req.header(RUN_ID_HEADER) || ["GET", "HEAD", "OPTIONS"].includes(c.req.method)) return next();
    const principal = await principalOf(c);
    if (principal.kind !== "agent" || !principal.perRunKey || !principal.runId) return next();
    const runId = principal.runId;
    await guardDb.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${ownershipLockKey(runId)})`);
      const authorized = await tx.execute(sql`select 1 from flywheel.run_worker_leases l
        join flywheel.runs r on r.id = l.run_id where l.run_id = ${runId}
        and l.agent_key_id = ${principal.keyId} and r.status = 'running' and l.expires_at > clock_timestamp()`);
      if (!authorized.length) throw new ForbiddenError("The worker no longer owns this run", { code: "run_not_active", runId });
      await next();
    });
  };
}
