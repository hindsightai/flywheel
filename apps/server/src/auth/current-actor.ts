import type { Context, MiddlewareHandler } from "hono";
import { and, eq } from "drizzle-orm";
import { runs, type Database } from "@hindsight-os/db";
import { Id, type Actor, type User } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import { ForbiddenError, UnauthorizedError } from "../errors";
import { findLiveKeyByHash, touchAgentApiKey } from "../repos/agent-api-keys";
import type { CurrentUserResolver } from "./current-user";
import { hashAgentKey, parseBearer } from "./agent-keys";

export const RUN_ID_HEADER = "x-hos-run-id";

/** Who is calling: the operator (local mode, no credentials) or an agent (bearer key, optionally bound to a run). */
export type Principal =
  | { kind: "user"; user: User }
  | { kind: "agent"; agentId: string; companyId: string; keyId: string; claims: string[]; runId: string | null; taskId: string | null };

export type PrincipalResolver = (c: Context<AppEnv>) => Promise<Principal>;

/**
 * Resolves the principal once per request and caches it on the context. A bearer that does not match a live
 * key is 401 (never silently the operator). With a key, an `x-hos-run-id` header must name a running run of
 * that agent, or the request is 403 `run_not_active` — Paperclip's run binding (`agent-run-authentication.ts`).
 * A per-run key (`purpose: "run"`, minted by the executor) is only ever valid inside its run, so it must carry the
 * header: without one it is 403 too, which keeps a leaked run key from acting as a standing credential.
 */
export function createPrincipalResolver(db: Database, currentUser: CurrentUserResolver): PrincipalResolver {
  return async (c) => {
    const cached = c.get("principal");
    if (cached) return cached;
    const token = parseBearer(c.req.header("authorization"));
    let principal: Principal;
    if (token === null) {
      principal = { kind: "user", user: await currentUser(c) };
    } else {
      const found = await findLiveKeyByHash(db, hashAgentKey(token));
      if (!found || found.agent.status === "retired") throw new UnauthorizedError("Invalid or revoked agent key");
      // A hire the operator has not approved yet holds a key but may not act with it: approval is what starts it.
      if (found.agent.status === "pending_approval") throw new UnauthorizedError("This agent is waiting for the operator's approval");
      await touchAgentApiKey(db, found.key.id);
      const runHeader = c.req.header(RUN_ID_HEADER) ?? null;
      let taskId: string | null = null;
      if (found.key.purpose === "run" && !runHeader) throw new ForbiddenError("A per-run key must name its run (x-hos-run-id)", { code: "run_not_active", runId: null });
      if (runHeader) {
        // A malformed id is answered here, not by Postgres (whose uuid error would be a 500).
        if (!Id.safeParse(runHeader).success) throw new ForbiddenError("The run named by x-hos-run-id is not running for this agent", { code: "run_not_active", runId: runHeader });
        const [run] = await db
          .select({ id: runs.id, status: runs.status, taskId: runs.taskId })
          .from(runs)
          .where(and(eq(runs.id, runHeader), eq(runs.agentId, found.agent.id), eq(runs.companyId, found.agent.companyId)))
          .limit(1);
        if (!run || run.status !== "running") throw new ForbiddenError("The run named by x-hos-run-id is not running for this agent", { code: "run_not_active", runId: runHeader });
        taskId = run.taskId;
      }
      principal = { kind: "agent", agentId: found.agent.id, companyId: found.agent.companyId, keyId: found.key.id, claims: found.key.claims, runId: runHeader, taskId };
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
      if (p.kind === "agent" && p.companyId !== companyId) throw new ForbiddenError("This key belongs to an agent in another company");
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
  if (p.kind !== "user") throw new UnauthorizedError("This route is for the operator; an agent key cannot read it");
  return p.user;
}

/** The action routes an agent calls from inside a run: the run id header must be present (and, by then, already verified as running). */
export function requireRun(p: AgentPrincipal): AgentPrincipal & { runId: string } {
  if (!p.runId) throw new UnauthorizedError("This action needs the run id header (x-hos-run-id)");
  return p as AgentPrincipal & { runId: string };
}

export function requireClaim(p: Extract<Principal, { kind: "agent" }>, claim: string): void {
  if (!p.claims.includes(claim) && !p.claims.includes("*")) throw new ForbiddenError(`This key lacks the ${claim} claim`, { code: "missing_claim", claim });
}
