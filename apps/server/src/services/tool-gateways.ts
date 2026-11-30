import { newId, type Database } from "@hindsight-os/db";
import type {
  AgentTool,
  AgentToolResult,
  ToolMcpGateway,
  ToolMcpGatewayCreate,
  ToolMcpGatewayPatch,
  ToolMcpGatewaySession,
  ToolMcpGatewayToken,
  ToolMcpGatewayTokenCreate,
  ToolMcpGatewayTokenIssued,
} from "@hindsight-os/shared";
import { generateGatewayPublicId, generateGatewaySessionId, generateGatewayToken, hashGatewayToken } from "../auth/gateway-tokens";
import { ConflictError, NotFoundError, UnauthorizedError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { insertAuditEvent } from "../repos/tool-audit-events";
import * as gateways from "../repos/tool-mcp-gateways";
import type { ToolInvocationsService } from "./tool-invocations";

/**
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * How a gateway maps onto the decision, and why it is this way
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
 *
 * A gateway is a **second door onto an existing subject**, never a subject of its own. The subject is an agent,
 * named by `tool_mcp_gateways.agent_id`, and every question about a call through the gateway is asked of that
 * agent. There is no gateway-shaped permission anywhere in this file, no gateway branch inside
 * `decideToolAccess`, and no selector field a rule could name a gateway with.
 *
 * That is forced, not chosen. Read what `decideToolAccess` (`packages/shared/src/domain/tool-policy.ts`) is handed:
 * an entry, an **agent**, the policies, the profiles, and the counters. Every one of those but the entry is reached
 * from an agent id and from nothing else —
 *   - `toolProfiles.effectiveProfiles(companyId, agentId)` resolves the bindings (agent, company, the agent's
 *     projects) that decide which profiles apply at all;
 *   - `trust.get(companyId, agentId)` gives the preset and the low-trust boundary, which is the fence that comes
 *     before every allow;
 *   - `matchesSelector` reads `selector.agentId`, so "this rule is about that caller" is spelled with an agent;
 *   - `rateLimitCounter` keys the default window on the agent, so an allowance is an agent's allowance.
 *
 * So the three candidate mappings resolve like this:
 *
 *   - **A grant** is wrong. A grant (`connection_grants`) says which *connection* an agent may reach, one
 *     connection at a time. It is an input the catalog read is narrowed by, not a subject; the decision never asks
 *     a grant a question directly, and a gateway that was "a grant" would have no preset, no boundary and no
 *     profile bindings — three holes exactly where the fences are.
 *   - **A principal of its own** is worse, and it is the failure mode this whole feature has. A new principal kind
 *     needs its own answer to "which profiles apply", its own answer to "what is its trust preset", and its own
 *     answer to "whose rate-limit window does it spend". Three new answers to three questions that already have
 *     one each: that *is* the second rulebook, written in the shape of an enum rather than an `if`.
 *   - **An agent-like subject** — a gateway that *speaks as* a named agent — needs no new answer to anything. The
 *     list comes from `toolInvocations.listForAgent`, the call from `toolInvocations.invoke`, both unchanged and
 *     both reached with the gateway's agent id. The invocation row, the call events and the audit rows come out
 *     with the same actor and the same shape they have when that agent calls the tool from inside a run.
 *
 * The consequences the operator sees, and which are the point:
 *
 *   - **Narrowing a gateway is narrowing its agent.** There is no gateway profile to edit. Bind a profile to the
 *     agent, or write a policy whose selector names it — the surfaces that already exist, with the pages,
 *     the audit and the "what would happen" test that already exist. If you want a gateway narrower than any
 *     agent you have, make an agent for it; an agent is the cheap thing in this system.
 *   - **A company with no profile denies everything, through a gateway too.** `decideToolAccess` ends at
 *     `no_profile`, `toolProfiles.ensureDefault` seeds one on the first connection, and nothing here touches
 *     either. A gateway that special-cased its way around an empty rulebook would be a way around the rulebook.
 *   - **A gateway's calls spend the agent's allowance.** Same counters, same windows. Handing a token to Claude
 *     Desktop does not buy a second quota.
 *
 * What the gateway *does* own is the door: who may knock (a hashed token with an expiry and a revocation), who is
 * currently connected (a session), and the record of a knock that was refused. None of that is an access decision.
 */

/** Who is calling, once a token has been verified. Everything about access on it is the agent id. */
export interface GatewayCaller {
  companyId: string;
  gatewayId: string;
  gatewayName: string;
  gatewayPublicId: string;
  tokenId: string;
  /** The subject. `listForAgent` and `invoke` take exactly this and know nothing about gateways. */
  agentId: string;
}

export interface ToolGatewaysDeps {
  db: Database;
  log: Logger;
  /** Where the URL an operator pastes into their assistant is rooted. */
  publicUrl: string;
  /** The one list and the one call. There is no gateway-only path to either. */
  toolInvocations: Pick<ToolInvocationsService, "listForAgent" | "invoke">;
}

/** Long enough that a desktop assistant left open overnight still works; short enough that a leak expires. */
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/** The path the protocol door is mounted at, in one place, so the service and the route cannot disagree. */
export const gatewayPath = (publicId: string): string => `/mcp/gateways/${publicId}`;

export function createToolGatewaysService(deps: ToolGatewaysDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  const gatewayUrl = (publicId: string): string => `${deps.publicUrl.replace(/\/+$/, "")}${gatewayPath(publicId)}`;

  const gatewayView = (v: gateways.ToolMcpGatewayView): ToolMcpGateway => ({
    id: v.row.id,
    companyId: v.row.companyId,
    publicId: v.row.publicId,
    name: v.row.name,
    description: v.row.description,
    status: v.row.status as ToolMcpGateway["status"],
    agentId: v.row.agentId,
    agentName: v.agentName,
    url: gatewayUrl(v.row.publicId),
    tokenCount: v.tokenCount,
    sessionCount: v.sessionCount,
    createdAt: v.row.createdAt.toISOString(),
    updatedAt: v.row.updatedAt.toISOString(),
  });

  /** Everything about a token except the one thing that opens it. There is no code path that adds the plaintext. */
  const tokenView = (row: gateways.ToolMcpGatewayTokenRow): ToolMcpGatewayToken => ({
    id: row.id,
    gatewayId: row.gatewayId,
    name: row.name,
    keyPrefix: row.keyPrefix,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  });

  const sessionView = (row: gateways.ToolMcpGatewaySessionRow): ToolMcpGatewaySession => ({
    id: row.id,
    gatewayId: row.gatewayId,
    tokenId: row.tokenId,
    clientName: row.clientName,
    protocolVersion: row.protocolVersion,
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  });

  const audit = (row: Parameters<typeof insertAuditEvent>[1]) => insertAuditEvent(db, row);

  /**
   * A refusal at the door, written down under the gateway's own company. Only the token's *prefix* is recorded —
   * never the token, never a hash of it: the trail has to be readable by anyone who may read the audit page, and a
   * hash in it is still the answer to "was this the token" for anybody holding a guess.
   *
   * An unknown public id writes nothing at all, because there is no company to write it under. That is the honest
   * answer rather than a `company_id` invented for the row: a knock at a door that does not exist is not an event
   * in anyone's company.
   */
  async function refuse(
    gateway: gateways.ToolMcpGatewayRow | null,
    reasonCode: "gateway_unknown" | "gateway_disabled" | "gateway_token_invalid" | "gateway_token_revoked" | "gateway_token_expired",
    details: Record<string, unknown> = {},
  ): Promise<UnauthorizedError> {
    if (gateway) {
      await audit({
        id: newId(),
        companyId: gateway.companyId,
        type: "gateway_auth_failed",
        outcome: "denied",
        reasonCode,
        details: { gatewayId: gateway.id, gatewayPublicId: gateway.publicId, ...details },
      });
    }
    // One sentence for every refusal. Which one it was is in the trail the operator reads, not in the answer the
    // caller gets: an outside client that could tell "no such token" from "that token is revoked" has been handed
    // a way to test guesses. Returned rather than thrown so the caller writes `throw await refuse(...)` and the
    // compiler narrows the row it has just refused on — `await` of a `never` does not end control flow for TS.
    return new UnauthorizedError("This gateway did not accept that token");
  }

  const service = {
    // ---- The operator's side: the door, its keys, and who is at it ----

    async list(companyId: string): Promise<ToolMcpGateway[]> {
      await requireCompany(companyId);
      return (await gateways.listGateways(db, companyId)).map(gatewayView);
    },

    async get(companyId: string, id: string): Promise<ToolMcpGateway> {
      const found = await gateways.findGateway(db, companyId, id);
      if (!found) throw new NotFoundError("No such gateway", { gatewayId: id });
      return gatewayView(found);
    },

    /**
     * A gateway and the agent it speaks as, named at creation and never changed afterwards. The agent must exist
     * in this company, because "which subject is this door onto" is the only access question a gateway answers and
     * an unanswerable one would make a door onto nothing.
     */
    async create(companyId: string, input: ToolMcpGatewayCreate): Promise<ToolMcpGateway> {
      await requireCompany(companyId);
      const agent = await findAgent(db, companyId, input.agentId);
      if (!agent) throw new NotFoundError("Agent not found", { agentId: input.agentId });
      if (await gateways.findGatewayByName(db, companyId, input.name)) {
        throw new ConflictError("This organization already has a gateway with that name", { name: input.name });
      }
      const row = await gateways.insertGateway(db, {
        id: newId(),
        companyId,
        publicId: generateGatewayPublicId(),
        name: input.name,
        description: input.description,
        status: "active",
        agentId: input.agentId,
      });
      await audit({ id: newId(), companyId, type: "gateway_changed", outcome: "success", reasonCode: "gateway_created", details: { gatewayId: row.id, agentId: row.agentId } });
      deps.log.info("mcp gateway created", { companyId, gatewayId: row.id, agentId: row.agentId });
      return service.get(companyId, row.id);
    },

    async patch(companyId: string, id: string, patch: ToolMcpGatewayPatch): Promise<ToolMcpGateway> {
      const current = await gateways.findGateway(db, companyId, id);
      if (!current) throw new NotFoundError("No such gateway", { gatewayId: id });
      if (patch.name !== undefined && patch.name !== current.row.name) {
        if (await gateways.findGatewayByName(db, companyId, patch.name)) throw new ConflictError("This organization already has a gateway with that name", { name: patch.name });
      }
      const next: Partial<gateways.NewToolMcpGatewayRow> = {};
      if (patch.name !== undefined) next.name = patch.name;
      if (patch.description !== undefined) next.description = patch.description;
      if (patch.status !== undefined) next.status = patch.status;
      const row = await gateways.updateGateway(db, companyId, id, next);
      if (!row) throw new NotFoundError("No such gateway", { gatewayId: id });
      if (patch.status !== undefined && patch.status !== current.row.status) {
        await audit({ id: newId(), companyId, type: "gateway_changed", outcome: "success", reasonCode: `gateway_${patch.status}`, details: { gatewayId: id } });
        deps.log.info("mcp gateway status changed", { companyId, gatewayId: id, status: patch.status });
      }
      return service.get(companyId, id);
    },

    /**
     * The door and everything behind it. Tokens and sessions cascade, so deleting a gateway is the one action that
     * cannot leave a usable credential behind — which is why it exists beside `status: "disabled"` rather than
     * instead of it. Disabling keeps the record; deleting is for a door that should never have been opened.
     */
    async remove(companyId: string, id: string): Promise<void> {
      if (!(await gateways.deleteGateway(db, companyId, id))) throw new NotFoundError("No such gateway", { gatewayId: id });
      await audit({ id: newId(), companyId, type: "gateway_changed", outcome: "success", reasonCode: "gateway_deleted", details: { gatewayId: id } });
      deps.log.info("mcp gateway deleted", { companyId, gatewayId: id });
    },

    async listTokens(companyId: string, gatewayId: string): Promise<ToolMcpGatewayToken[]> {
      await service.get(companyId, gatewayId);
      return (await gateways.listTokens(db, companyId, gatewayId)).map(tokenView);
    },

    /**
     * The plaintext is generated here, answered once, and never stored — only its sha256 and its prefix are. This
     * is the single place in the gateway code where a token exists in the clear, and it does not reach the log:
     * what is logged is the token's id and its prefix.
     */
    async issueToken(companyId: string, gatewayId: string, input: ToolMcpGatewayTokenCreate): Promise<ToolMcpGatewayTokenIssued> {
      await service.get(companyId, gatewayId);
      const generated = generateGatewayToken();
      const row = await gateways.insertToken(db, {
        id: newId(),
        companyId,
        gatewayId,
        name: input.name,
        keyPrefix: generated.keyPrefix,
        keyHash: generated.keyHash,
        ...(input.expiresInDays === undefined ? {} : { expiresAt: new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000) }),
      });
      await audit({ id: newId(), companyId, type: "gateway_changed", outcome: "success", reasonCode: "gateway_token_issued", details: { gatewayId, tokenId: row.id, keyPrefix: row.keyPrefix } });
      deps.log.info("mcp gateway token issued", { companyId, gatewayId, tokenId: row.id, keyPrefix: row.keyPrefix });
      return { ...tokenView(row), token: generated.token };
    },

    async revokeToken(companyId: string, gatewayId: string, tokenId: string): Promise<void> {
      await service.get(companyId, gatewayId);
      if (!(await gateways.revokeToken(db, companyId, gatewayId, tokenId))) {
        throw new NotFoundError("No such token on this gateway, or it is already revoked", { tokenId });
      }
      await audit({ id: newId(), companyId, type: "gateway_changed", outcome: "success", reasonCode: "gateway_token_revoked", details: { gatewayId, tokenId } });
      deps.log.info("mcp gateway token revoked", { companyId, gatewayId, tokenId });
    },

    async listSessions(companyId: string, gatewayId: string): Promise<ToolMcpGatewaySession[]> {
      await service.get(companyId, gatewayId);
      return (await gateways.listSessions(db, companyId, gatewayId)).map(sessionView);
    },

    // ---- The protocol door ----

    /**
     * Who is knocking. Four refusals, one sentence: no such gateway, the gateway is off, no such token, the token
     * is revoked or past its expiry. Nothing upstream is opened and no invocation row is written by any of them —
     * a request that failed here never reached the decision, which is the only honest thing for it to mean.
     *
     * A live token's `lastUsedAt` is stamped, because "this credential is still in use" is the question an
     * operator asks before revoking one.
     */
    async authenticate(publicId: string, bearer: string | null, now: Date = new Date()): Promise<GatewayCaller> {
      const gateway = await gateways.findGatewayByPublicId(db, publicId);
      if (!gateway) throw await refuse(null, "gateway_unknown");
      if (!bearer) throw await refuse(gateway, "gateway_token_invalid");
      const found = await gateways.findTokenByHash(db, hashGatewayToken(bearer));
      // A token of *another* gateway is not a token of this one. Checked after the lookup rather than in it so the
      // refusal can be recorded under the gateway that was knocked at, which is the one whose operator cares.
      if (!found || found.token.gatewayId !== gateway.id) throw await refuse(gateway, "gateway_token_invalid");
      const seen = { tokenId: found.token.id, keyPrefix: found.token.keyPrefix };
      // The gateway's own state is checked after the token, so a real credential arriving at a door that has been
      // turned off is recorded as that, and not as somebody guessing.
      if (gateway.status !== "active") throw await refuse(gateway, "gateway_disabled", seen);
      if (found.token.revokedAt) throw await refuse(gateway, "gateway_token_revoked", seen);
      if (found.token.expiresAt && found.token.expiresAt.getTime() <= now.getTime()) throw await refuse(gateway, "gateway_token_expired", seen);
      await gateways.touchToken(db, found.token.id, now);
      return {
        companyId: gateway.companyId,
        gatewayId: gateway.id,
        gatewayName: gateway.name,
        gatewayPublicId: gateway.publicId,
        tokenId: found.token.id,
        agentId: gateway.agentId,
      };
    },

    /**
     * A client has said hello. The session id is answered in the `Mcp-Session-Id` header and stored as a hash, and
     * the client's own name for itself is stored verbatim as the untrusted text it is: it is displayed on the
     * operator's page and nothing is ever matched on it.
     */
    async openSession(caller: GatewayCaller, client: { name: string; protocolVersion: string }, now: Date = new Date()): Promise<{ sessionId: string }> {
      const { sessionId, sessionHash } = generateGatewaySessionId();
      const row = await gateways.insertSession(db, {
        id: newId(),
        companyId: caller.companyId,
        gatewayId: caller.gatewayId,
        tokenId: caller.tokenId,
        clientName: client.name.slice(0, 200),
        protocolVersion: client.protocolVersion.slice(0, 40),
        sessionHash,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
      });
      await audit({
        id: newId(),
        companyId: caller.companyId,
        type: "gateway_session_opened",
        outcome: "success",
        actorKind: "agent",
        actorId: caller.agentId,
        reasonCode: "gateway_session_opened",
        details: { gatewayId: caller.gatewayId, tokenId: caller.tokenId, sessionId: row.id, clientName: row.clientName },
      });
      deps.log.info("mcp gateway session opened", { companyId: caller.companyId, gatewayId: caller.gatewayId, sessionId: row.id });
      return { sessionId };
    },

    /**
     * Keep a known session's clock ticking. A session id that is unknown, revoked or expired is simply not stamped:
     * the bearer token is what authorizes the request, so an assistant that lost its session id is not locked out,
     * and a session that was cut off stops showing as live.
     */
    async touchSession(caller: GatewayCaller, sessionId: string | null, now: Date = new Date()): Promise<void> {
      if (!sessionId) return;
      const row = await gateways.findSessionByHash(db, caller.gatewayId, hashGatewayToken(sessionId));
      if (!row || row.revokedAt || row.expiresAt.getTime() <= now.getTime()) return;
      await gateways.touchSession(db, row.id, now);
    },

    /**
     * What this gateway may offer, which is what its agent may call — `listForAgent`, unchanged. The list is built
     * from the decision a call is decided by, so a tool that would be refused is never offered through the gateway
     * either, and there is no second filter here to drift from the first one.
     */
    async listTools(caller: GatewayCaller): Promise<AgentTool[]> {
      return deps.toolInvocations.listForAgent(caller.companyId, caller.agentId);
    },

    /**
     * One call, through `invoke` — the same six steps, the same decision, the same audit rows, the same refusals.
     *
     * `runId` is null and that is the one real difference between this and an agent's own call: an outside
     * assistant is not inside a run. The invocation row's `run_id` and `task_id` are nullable for exactly this,
     * and nothing downstream needs a run — `secrets.resolveForTool` takes `runId: null` already, and the thread
     * entry a write leaves is conditional on a task. So a gateway call reads back in `/tool-invocations` and
     * `/tool-audit` with the agent as its actor and no run beside it, which is precisely what happened.
     */
    async callTool(caller: GatewayCaller, name: string, args: Record<string, unknown>): Promise<AgentToolResult> {
      return deps.toolInvocations.invoke({
        companyId: caller.companyId,
        agentId: caller.agentId,
        runId: null,
        taskId: null,
        name,
        arguments: args,
      });
    },
  };

  return service;
}

export type ToolGatewaysService = ReturnType<typeof createToolGatewaysService>;
