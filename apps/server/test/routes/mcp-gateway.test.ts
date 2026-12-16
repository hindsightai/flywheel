import { eq } from "drizzle-orm";
import { toolMcpGatewayTokens } from "@hindsightai/db";
import { hashGatewayToken } from "../../src/auth/gateway-tokens";
import { createToolGatewaysService } from "../../src/services/tool-gateways";
import { aGateway, aGrantedCatalog, aPolicy, bind, rpc, rpcResult } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import type { Logger } from "../../src/log";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const invocations = async (companyId: string) =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-invocations`)).json()) as { items: Array<Record<string, unknown>> }).items;

const auditTrail = async (companyId: string) =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-audit?limit=500`)).json()) as { items: Array<Record<string, unknown>> }).items;

const toolNames = (result: Record<string, unknown>): string[] => (result.tools as Array<{ name: string }>).map((t) => t.name);

describe("a gateway goes through the same decision the agent path uses", () => {
  it("offers exactly what its agent's profile reaches, and the list is built from the decision a call is decided by", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);
    const result = await rpcResult(await rpc(ctx, gw, "tools/list"));
    expect(toolNames(result)).toEqual(["notion__search_pages"]);
  });

  it("calls a tool the agent may call, reaches upstream with the server-side credential, and answers MCP content", async () => {
    const { company, agent, connection } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "two pages" }] });
    const gw = await aGateway(ctx, company.id, agent.id);

    const result = await rpcResult(await rpc(ctx, gw, "tools/call", { name: "notion__search_pages", arguments: { q: "roadmap" } }));
    expect(result).toMatchObject({ content: [{ type: "text", text: "two pages" }] });
    // The credential was resolved here and handed to the connector; the assistant never saw it or named it.
    expect(ctx.fakeMcp.calls.at(-1)).toMatchObject({ name: "search_pages", args: { q: "roadmap" }, credentials: { "headers.Authorization": "notion-secret-value" } });
    expect(JSON.stringify(result)).not.toContain("notion-secret-value");
  });

  it("a tool the policy would refuse is neither listed nor callable, and the refusal is recorded", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { defaultAction: "allow", withRun: false });
    await aPolicy(ctx, company.id, { name: "No writes", policyType: "block", selector: { riskLevel: "write" } });
    const gw = await aGateway(ctx, company.id, agent.id);

    // Not offered: `listForAgent` filters the catalog through the decision, so the gateway cannot advertise it.
    expect(toolNames(await rpcResult(await rpc(ctx, gw, "tools/list")))).toEqual(["notion__search_pages"]);

    // And not callable either, which is the half that matters: an assistant that guessed the name still gets no.
    const refused = await rpcResult(await rpc(ctx, gw, "tools/call", { name: "notion__create_page", arguments: { title: "x" } }));
    expect(refused).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringContaining("not allowed") }] });
    expect(ctx.fakeMcp.calls).toHaveLength(0);

    const recorded = await invocations(company.id);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ toolName: "notion__create_page", status: "denied", decision: "deny", reason: "policy_block", agentId: agent.id });
  });

  it("a gateway onto an agent no profile reaches offers nothing and calls nothing, denied with no_profile and not special-cased", async () => {
    // `otherAgent` is hired by the same fixture and deliberately left outside every profile binding, so the
    // decision runs all the way to its last line. A gateway that worked here would be a way around the rulebook.
    const { company, otherAgent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, otherAgent.id, { name: "Unbound" });

    expect(toolNames(await rpcResult(await rpc(ctx, gw, "tools/list")))).toEqual([]);
    const refused = await rpcResult(await rpc(ctx, gw, "tools/call", { name: "notion__search_pages", arguments: {} }));
    expect(refused).toMatchObject({ isError: true });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect((await invocations(company.id))[0]).toMatchObject({ decision: "deny", reason: "no_profile" });
  });

  it("a reviewed agent's fence holds through the gateway: the refusal names the fence, not a rule", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", defaultAction: "allow", withRun: false });
    const patched = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      extraClaims: ["tools:read", "tools:use"],
      boundary: { allowedToolClasses: ["git.read"], projectIds: [], taskIds: [], allowedSecretBindings: [] },
    });
    expect(patched.status).toBe(200);
    const gw = await aGateway(ctx, company.id, agent.id);

    expect(toolNames(await rpcResult(await rpc(ctx, gw, "tools/list")))).toEqual([]);
    const refused = await rpcResult(await rpc(ctx, gw, "tools/call", { name: "notion__search_pages", arguments: {} }));
    expect(refused).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringContaining("being reviewed") }] });
    expect((await invocations(company.id))[0]).toMatchObject({ decision: "deny", reason: "tool_class_not_allowed" });
  });

  it("spends the agent's own rate-limit window, so handing out a token does not buy a second allowance", async () => {
    const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    await aPolicy(ctx, company.id, { name: "One a day", policyType: "rate_limit", selector: { toolName: "search_pages" }, config: { limit: 1, windowKind: "day", scope: "agent" } });
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "ok" }] });
    const gw = await aGateway(ctx, company.id, agent.id);

    // The agent spends its one call from inside a run; the gateway then finds the window already empty.
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json()).toMatchObject({ status: "ok" });
    const second = await rpcResult(await rpc(ctx, gw, "tools/call", { name: "notion__search_pages", arguments: {} }));
    expect(second).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringContaining("used up your allowance") }] });
    expect((await invocations(company.id)).filter((i) => i.status === "rate_limited")).toHaveLength(1);
  });
});

describe("a gateway's calls land in the audit trail with the shape an agent's call has", () => {
  it("records the same event types, the same actor and the same tool as the agent path does", async () => {
    const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "ok" }] });
    const gw = await aGateway(ctx, company.id, agent.id);

    await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    const viaAgent = (await invocations(company.id))[0]!.id as string;
    await rpcResult(await rpc(ctx, gw, "tools/call", { name: "notion__search_pages", arguments: {} }));
    const viaGateway = (await invocations(company.id)).find((i) => i.id !== viaAgent)!.id as string;

    const trail = await auditTrail(company.id);
    const shapeOf = (invocationId: string) =>
      trail
        .filter((e) => e.invocationId === invocationId)
        .map((e) => ({ type: e.type, outcome: e.outcome, actor: e.actor, toolName: e.toolName }))
        .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

    expect(shapeOf(viaGateway)).toEqual(shapeOf(viaAgent));
    expect(shapeOf(viaGateway).map((e) => e.type)).toEqual(["call_completed", "call_started", "policy_decision"]);
    // The actor is the agent the gateway speaks as — there is no gateway actor, because a gateway is a door.
    expect(new Set(shapeOf(viaGateway).map((e) => e.actor))).toEqual(new Set([`agent:${agent.id}`]));
  });

  it("the invocation reads back with no run beside it, which is exactly what happened", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "ok" }] });
    const gw = await aGateway(ctx, company.id, agent.id);
    await rpcResult(await rpc(ctx, gw, "tools/call", { name: "notion__search_pages", arguments: { q: "private-question" } }));

    const [only] = await invocations(company.id);
    expect(only).toMatchObject({ status: "succeeded", decision: "allow", agentId: agent.id, runId: null, taskId: null, argumentsSummary: { keys: ["q"] } });
    // The arguments themselves are stored as their shape, through the gateway as through any other door.
    expect(JSON.stringify(only)).not.toContain("private-question");
  });
});

describe("a gateway token is a credential", () => {
  it("is hashed at rest, shown once, and never returned by a listing", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);

    const [row] = await ctx.db.select().from(toolMcpGatewayTokens).where(eq(toolMcpGatewayTokens.id, gw.tokenId));
    expect(row!.keyHash).toBe(hashGatewayToken(gw.token));
    // Nothing on the row is the plaintext, including the prefix, which is a prefix and not the whole.
    expect(JSON.stringify(row)).not.toContain(gw.token);

    const listed = await ctx.request("GET", `/api/v1/companies/${company.id}/tool-gateways/${gw.gateway.id}/tokens`);
    const body = await listed.text();
    expect(listed.status).toBe(200);
    expect(JSON.parse(body)).toMatchObject({ items: [{ id: gw.tokenId, keyPrefix: row!.keyPrefix, revokedAt: null }] });
    expect(Object.keys(JSON.parse(body).items[0])).not.toContain("token");

    // Neither the token nor its hash reaches the token listing, the gateway listing, the sessions, or the audit
    // trail. The hash is in that set deliberately: it is still the answer to "was this the token" for anybody
    // holding a guess, so a page that showed it would be a page that verified guesses.
    for (const path of [`tool-gateways/${gw.gateway.id}/tokens`, `tool-gateways`, `tool-gateways/${gw.gateway.id}/sessions`, `tool-audit?limit=500`]) {
      const text = await (await ctx.request("GET", `/api/v1/companies/${company.id}/${path}`)).text();
      expect(text).not.toContain(gw.token);
      expect(text).not.toContain(row!.keyHash);
    }
  });

  it("is never written to the log: what is logged is the token's id and its prefix", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const created = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-gateways`, { name: "Logged", agentId: agent.id });
    const gateway = (await created.json()) as { id: string };

    // The real service over the real database, with a logger that keeps everything it is told. Nothing else can
    // answer "did the plaintext reach the log", because the app's own logger deliberately discards it.
    const lines: string[] = [];
    const record = (...args: unknown[]) => void lines.push(JSON.stringify(args));
    const recording: Logger = { debug: record, info: record, warn: record, error: record };
    const service = createToolGatewaysService({ db: ctx.db, log: recording, publicUrl: "http://flywheel.test", toolInvocations: ctx.services.toolInvocations });

    const issued = await service.issueToken(company.id, gateway.id, { name: "desktop" });
    expect(issued.token).toMatch(/^flywheel_gw_[0-9a-f]{48}$/);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain(issued.token);
    expect(lines.join("\n")).toContain(issued.keyPrefix);
  });
});

describe("a gateway that should not open does not open", () => {
  it("answers 401 to a revoked token and calls nothing", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);
    expect((await rpc(ctx, gw, "tools/list")).status).toBe(200); // it worked a moment ago

    const revoked = await ctx.request("DELETE", `/api/v1/companies/${company.id}/tool-gateways/${gw.gateway.id}/tokens/${gw.tokenId}`);
    expect(revoked.status).toBe(204);

    const res = await rpc(ctx, gw, "tools/call", { name: "notion__search_pages", arguments: {} });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect(await invocations(company.id)).toHaveLength(0);
    expect((await auditTrail(company.id)).find((e) => e.type === "gateway_auth_failed")).toMatchObject({ reasonCode: "gateway_token_revoked", outcome: "denied" });
  });

  it("answers 401 to an expired token and calls nothing", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id, { expiresInDays: 1 });
    // Backdated rather than waited on: the expiry is a timestamp the door compares, so moving the timestamp is
    // the same test as moving the clock and takes no seconds.
    await ctx.db.update(toolMcpGatewayTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(toolMcpGatewayTokens.id, gw.tokenId));

    const res = await rpc(ctx, gw, "tools/call", { name: "notion__search_pages", arguments: {} });
    expect(res.status).toBe(401);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect(await invocations(company.id)).toHaveLength(0);
    expect((await auditTrail(company.id)).find((e) => e.type === "gateway_auth_failed")).toMatchObject({ reasonCode: "gateway_token_expired" });
  });

  it("answers 401 once the gateway itself is turned off, with every token it has unchanged", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);
    const off = await ctx.request("PATCH", `/api/v1/companies/${company.id}/tool-gateways/${gw.gateway.id}`, { status: "disabled" });
    expect(off.status).toBe(200);

    const res = await rpc(ctx, gw, "tools/list");
    expect(res.status).toBe(401);
    expect(await invocations(company.id)).toHaveLength(0);
    expect((await auditTrail(company.id)).find((e) => e.type === "gateway_auth_failed")).toMatchObject({ reasonCode: "gateway_disabled" });
  });

  it("refuses no token, an unknown token, and another gateway's token with the same sentence", async () => {
    const { company, agent, otherAgent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);
    const other = await aGateway(ctx, company.id, otherAgent.id, { name: "Someone else" });

    const none = await ctx.request("POST", gw.path, { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    const bogus = await rpc(ctx, { ...gw, headers: { authorization: "Bearer flywheel_gw_deadbeef" } }, "tools/list");
    const wrongDoor = await rpc(ctx, { ...gw, headers: other.headers }, "tools/list");

    for (const res of [none, bogus, wrongDoor]) {
      expect(res.status).toBe(401);
      // One sentence for all three: an assistant that could tell them apart could test guesses.
      expect(await res.json()).toMatchObject({ error: { code: "unauthorized", message: "This gateway did not accept that token" } });
    }
    expect(await invocations(company.id)).toHaveLength(0);
  });

  it("an unknown public id is refused and writes no audit row, because there is no company to write it under", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);
    const res = await rpc(ctx, { ...gw, path: "/mcp/gateways/gw_0000000000000000000000000000ffff" }, "tools/list");
    expect(res.status).toBe(401);
    expect((await auditTrail(company.id)).filter((e) => e.type === "gateway_auth_failed")).toHaveLength(0);
  });

  it("deleting the gateway takes its tokens with it", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/tool-gateways/${gw.gateway.id}`)).status).toBe(204);
    expect(await ctx.db.select().from(toolMcpGatewayTokens).where(eq(toolMcpGatewayTokens.id, gw.tokenId))).toHaveLength(0);
    expect((await rpc(ctx, gw, "tools/list")).status).toBe(401);
  });
});

describe("the protocol door", () => {
  it("says hello, hands back a session the operator can see, and keeps the client's name as the untrusted text it is", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);

    const res = await rpc(ctx, gw, "initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "Claude Desktop", version: "1.2.3" } });
    expect(res.status).toBe(200);
    const sessionId = res.headers.get("mcp-session-id");
    expect(sessionId).toMatch(/^flywheel_gs_[0-9a-f]{48}$/);
    expect(await rpcResult(res)).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });

    const sessions = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-gateways/${gw.gateway.id}/sessions`)).json()) as {
      items: Array<{ clientName: string; tokenId: string; lastUsedAt: string | null }>;
    };
    expect(sessions.items).toHaveLength(1);
    expect(sessions.items[0]).toMatchObject({ clientName: "Claude Desktop", tokenId: gw.tokenId, lastUsedAt: null });

    // A later request on the session stamps it, so "who is still connected" is answerable.
    await rpc(ctx, gw, "tools/list", {}, { "mcp-session-id": sessionId! });
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-gateways/${gw.gateway.id}/sessions`)).json()) as { items: Array<{ lastUsedAt: string | null }> };
    expect(after.items[0]!.lastUsedAt).not.toBeNull();

    // The session id is stored as a hash, like the token: it rides in a header on every request.
    expect(JSON.stringify(sessions)).not.toContain(sessionId);
  });

  it("answers a notification with 202, a ping with an empty result, and an unknown method with -32601", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);
    expect((await rpc(ctx, gw, "notifications/initialized")).status).toBe(202);
    expect(await rpcResult(await rpc(ctx, gw, "ping"))).toEqual({});
    const unknown = await rpc(ctx, gw, "resources/list");
    expect(unknown.status).toBe(200);
    expect(await unknown.json()).toMatchObject({ jsonrpc: "2.0", id: 1, error: { code: -32601 } });
  });

  it("answers a GET with 405 and the method that works, because a pasted URL is a GET", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);
    const res = await ctx.request("GET", gw.path);
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("gives the operator the URL to paste, built from the instance's public URL", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const gw = await aGateway(ctx, company.id, agent.id);
    const listed = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-gateways`)).json()) as { items: Array<{ url: string; agentName: string; tokenCount: number }> };
    expect(listed.items[0]).toMatchObject({ url: `http://flywheel.test${gw.path}`, agentName: agent.name, tokenCount: 1 });
  });

  it("refuses a second gateway of the same name, and an agent that is not in this company", async () => {
    const { company, agent } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    await aGateway(ctx, company.id, agent.id, { name: "Taken" });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-gateways`, { name: "Taken", agentId: agent.id })).status).toBe(409);
    const elsewhere = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-gateways`, { name: "Nobody", agentId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50" });
    expect(elsewhere.status).toBe(404);
  });

  it("is closed to an agent key: a gateway is the operator's to open", async () => {
    const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    const res = await ctx.request("GET", `/api/v1/companies/${company.id}/tool-gateways`, undefined, key);
    expect(res.status).toBe(403);
    expect(await ctx.request("POST", `/api/v1/companies/${company.id}/tool-gateways`, { name: "Mine", agentId: agent.id }, key).then((r) => r.status)).toBe(403);
  });
});
