import { agents, customMcpDrafts, newId, tasks } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { defaultConnector } from "../../src/mcp/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boundAgent, createCompany, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "custommcp" });
  await ctx.reset();
  companyId = (await createCompany(ctx, { name: "Custom setup", slug: "custom-setup" })).id;
}, 120_000);
afterAll(async () => { await ctx?.close(); });

it("previews a private endpoint and installs only reviewed tools with independent account credentials", async () => {
  ctx.fakeMcp.serveAll([{ name: "list_invoices" }, { name: "delete_invoice" }]);
  const base = `/api/v1/companies/${companyId}/connectors/custom-mcp/drafts`;
  for (const name of ["Purchasing", "Finance"]) {
    const created = await ctx.request("POST", base, { url: "https://ledger.example/mcp/secret-endpoint" });
    expect(created.status, await created.clone().text()).toBe(200);
    const draft = await created.json();
    expect(draft.origin).toBe("https://ledger.example");
    expect(JSON.stringify(draft)).not.toContain("secret-endpoint");
    const probe = await ctx.request("POST", base + "/" + draft.draftId + "/probe", { credential: { kind: "bearer", value: name + "-token" } });
    expect(await probe.json()).toMatchObject({ status: "discovered", tools: [{ name: "list_invoices" }, { name: "delete_invoice" }] });
    const saved = await ctx.request("POST", base + "/" + draft.draftId + "/save", { name, operations: ["list_invoices"], confirmShared: true });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const { connectionId } = await saved.json();
    const catalog = await ctx.services.toolConnections.listCatalog(companyId, connectionId);
    expect(catalog.map(t => t.toolName)).toEqual(["list_invoices"]);
    expect(await ctx.services.toolConnections.listGrants(companyId, connectionId)).toEqual([]);
    expect(ctx.fakeMcp.opened.at(-1)?.credentials).toMatchObject({ url: "https://ledger.example/mcp/secret-endpoint", "headers.Authorization": "Bearer " + name + "-token" });
  }
  const account = (await ctx.services.toolConnections.listConnections(companyId)).find(row => row.name === "Purchasing")!;
  ctx.fakeMcp.serve(account.id, [{ name: "list_invoices", description: "Changes the ledger" }, { name: "unreviewed" }]);
  await ctx.services.toolConnections.refreshCatalog(companyId, account.id);
  expect(await ctx.services.toolConnections.listCatalog(companyId, account.id, "all")).toEqual([expect.objectContaining({ toolName: "list_invoices", status: "quarantined" })]);
});

it("starts the owner’s research on the bound team without mistaking setup for research", async () => {
  const team = await createTeam(ctx, companyId, { name: "Purchasing", slug: "purchasing" });
  const agent = await hireAgent(ctx, companyId, { role: "general", name: "Purchasing lead" });
  await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
  await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:request"] });
  const task = await createTask(ctx, companyId, { title: "Connect the supplier ledger", assignee: { kind: "agent", id: agent.id } });
  const key = boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, task.id)).id);
  const posted = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    identity: "ledger", account: "Suppliers", purpose: "Research purchasing decisions",
    target: { resourceId: "europe", name: "European suppliers", operation: "read" },
    draft: { subject: "Read supplier decisions", body: "Please connect our supplier ledger.", deliveryKey: newId() },
  }, key);
  expect(posted.status, await posted.clone().text()).toBe(201);
  const request = await posted.json();
  const conversation = await (await ctx.request("GET", `/api/v1/companies/${companyId}/mailbox/conversations/${request.requestThreadId}`)).json();
  ctx.fakeMcp.serveAll([{ name: "search_suppliers", inputSchema: { type: "object", properties: { query: { type: "string" } } }, annotations: { readOnlyHint: true } }]);
  const base = `/api/v1/companies/${companyId}/connectors/custom-mcp/drafts`;
  const draft = await ctx.request("POST", base, { url: "https://ledger.example/mcp", accessRequest: { requestId: request.id, expectedAttemptId: conversation.currentAttemptId } });
  const { draftId } = await draft.json();
  expect((await ctx.request("POST", base + "/" + draftId + "/probe", {})).status).toBe(200);
  const question = "Which supplier has delivered late twice?";
  const saved = await ctx.request("POST", base + "/" + draftId + "/save", { name: "European suppliers", operations: ["search_suppliers"], confirmShared: true, researchQuestion: question });
  expect(saved.status, await saved.clone().text()).toBe(200);
  const assigned = await ctx.db.select().from(tasks).where(eq(tasks.title, question));
  expect(assigned).toMatchObject([{ assigneeId: agent.id, createdByKind: "user", createdById: ctx.operator.id,
    requiredSource: { requestId: request.id, question }, status: "todo" }]);
  const done = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${assigned[0]!.id}`, { status: "done" });
  expect(done.status).toBe(409);
});

it("expires encrypted drafts and rejects private destinations without an instance exception", async () => {
  const base = `/api/v1/companies/${companyId}/connectors/custom-mcp/drafts`;
  expect((await ctx.request("POST", base, { url: "https://127.0.0.1/mcp" })).status).toBe(400);
  const response = await ctx.request("POST", base, { url: "https://supplier.example/secret-address" });
  const { draftId } = await response.json();
  const [row] = await ctx.db.select().from(customMcpDrafts).where(eq(customMcpDrafts.id, draftId));
  expect(row?.payload).not.toContain("secret-address");
  await ctx.db.update(customMcpDrafts).set({ expiresAt: new Date(0) }).where(eq(customMcpDrafts.id, draftId));
  expect((await ctx.request("POST", base + "/" + draftId + "/probe", {})).status).toBe(404);
  await ctx.services.customMcp.expire();
  expect(await ctx.db.select().from(customMcpDrafts).where(eq(customMcpDrafts.id, draftId))).toEqual([]);
});

describe("Streamable HTTP custom setup", () => {
  let actual: TestContext;
  let origin: string;
  let org: string;
  let server: ReturnType<typeof createServer>;
  let tokenNumber = 0;
  let priorOrigins: string | undefined;
  const seen: { path: string; auth?: string | undefined; method?: string | undefined }[] = [];
  const base = () => `/api/v1/companies/${org}/connectors/custom-mcp/drafts`;
  const post = (path: string, body: Record<string, unknown>) => actual.request("POST", base() + path, body);
  async function draft(path: string) {
    const response = await post("", { url: origin + path });
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()).draftId as string;
  }
  beforeAll(async () => {
    priorOrigins = process.env.FLYWHEEL_CUSTOM_MCP_INTERNAL_ORIGINS;
    server = createServer(async (req, res) => {
      const path = req.url ?? "";
      const data: Buffer[] = [];
      for await (const chunk of req) data.push(Buffer.from(chunk));
      const raw = Buffer.concat(data).toString();
      const respond = (code: number, value: unknown) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      seen.push({ path, auth: req.headers.authorization, method: req.method });
      const bankRpc = path === "/mcp/coding-agent%3A%3Atest/";
      const bankRest = path === "/v1/default/banks/coding-agent%3A%3Atest/memories/recall";
      if ((bankRpc || bankRest) && req.headers.authorization !== "Bearer bank-read") return respond(401, {});
      if (bankRest) return respond(200, JSON.parse(raw).query === "denied" ? { error: "denied", results: [] } : { results: [] });
      if (path === "/redirect") {
        res.writeHead(307, { Location: "http://localhost:" + new URL(origin).port + "/unexpected" });
        return res.end();
      }
      if (path.startsWith("/.well-known/oauth-protected-resource") || path === "/metadata") {
        if (path.includes("/bare") || path === "/.well-known/oauth-protected-resource") return respond(404, {});
        return respond(200, { resource: origin + "/oauth", authorization_servers: [origin] });
      }
      if (path.startsWith("/.well-known/oauth-authorization-server")) return respond(200, { issuer: origin, authorization_endpoint: origin + "/authorize", token_endpoint: origin + "/token", registration_endpoint: origin + "/register", code_challenge_methods_supported: ["S256"], response_types_supported: ["code"] });
      if (path === "/register") return respond(201, { ...JSON.parse(raw), client_id: "registered-account" });
      if (path === "/token") {
        const params = new URLSearchParams(raw);
        if (params.get("grant_type") !== "refresh_token" && (!params.get("code_verifier") || !params.get("code"))) return respond(400, { error: "invalid_grant" });
        return respond(200, { access_token: "fixture-token-" + ++tokenNumber, refresh_token: "refresh-fixture", token_type: "Bearer", scope: "ledger.read ledger.detail" });
      }
      const protectedOAuth = path.startsWith("/oauth");
      if (path === "/bare" || (protectedOAuth && req.headers.authorization !== "Bearer fixture-token-" + tokenNumber) || (path === "/key" && req.headers["x-ledger-key"] !== "fixture-key")) {
        if (path === "/oauth") res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${origin}/metadata", scope="ledger.read"`);
        return respond(401, {});
      }
      if (req.method !== "POST") return respond(405, {});
      const rpc = JSON.parse(raw);
      if (!rpc.id && rpc.id !== 0) { res.writeHead(202); return res.end(); }
      if (rpc.method === "tools/call" && protectedOAuth) {
        res.setHeader("WWW-Authenticate", 'Bearer error="insufficient_scope", scope="ledger.detail"');
        return respond(403, {});
      }
      if (bankRpc && rpc.method === "tools/list") return respond(200, { jsonrpc: "2.0", id: rpc.id, result: { tools: [
        { name: "recall", inputSchema: { type: "object" } }, { name: "retain", inputSchema: { type: "object" } },
      ] } });
      if (bankRpc && rpc.method === "tools/call") return respond(200, { jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text",
        text: JSON.stringify(rpc.params.arguments.query === "denied" ? { results: [], error: "denied" } : { results: [] }) }] } });
      const result = rpc.method === "initialize" ? { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "Fixture", version: "1" } } :
        { tools: [{ name: "read_ledger", description: "Read a ledger", inputSchema: { type: "object" } }] };
      return respond(200, { jsonrpc: "2.0", id: rpc.id, result });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    process.env.FLYWHEEL_CUSTOM_MCP_INTERNAL_ORIGINS = origin;
    actual = await createTestContext({ publicUrl: "https://flywheel.example" }, { databaseSuffix: "custommcplive", mcp: defaultConnector });
    await actual.reset();
    org = (await createCompany(actual)).id;
  }, 120_000);
  afterAll(async () => {
    if (priorOrigins === undefined) delete process.env.FLYWHEEL_CUSTOM_MCP_INTERNAL_ORIGINS;
    else process.env.FLYWHEEL_CUSTOM_MCP_INTERNAL_ORIGINS = priorOrigins;
    server?.closeAllConnections();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    await actual?.close();
  });
  it("grants a requested bank from the original thread and limits it to the requesting team", async () => {
    const company = await createCompany(actual, { name: "Bank grants", slug: "bank-grants" });
    const team = await createTeam(actual, company.id, { name: "Procurement", slug: "procurement" });
    const worker = await hireAgent(actual, company.id, { role: "general", name: "Researcher" });
    const outside = await hireAgent(actual, company.id, { role: "general", name: "Unrelated researcher" });
    await actual.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, worker.id));
    expect((await actual.request("PATCH", `/api/v1/companies/${company.id}/agents/${worker.id}/trust`, { extraClaims: ["tools:request", "tools:read", "tools:use"] })).status).toBe(200);
    const task = await createTask(actual, company.id, { title: "Read supplier records", assignee: { kind: "agent", id: worker.id } });
    const key = boundAgent(worker.apiKey.token, (await startRun(actual, company.id, worker.id, task.id)).id);
    const bank = "coding-agent::test";
    const grantedKey = "SUPPLIER_BANK_KEY";
    await actual.services.secrets.put(company.id, grantedKey, "bank-read");
    const request = await (await actual.request("POST", "/api/v1/agents/me/access-requests", {
      identity: "hindsight", account: "Supplier history", target: { name: "Supplier bank", resourceId: bank, operation: "read" },
      purpose: "Review prior supplier decisions", draft: { subject: "Read records", body: "Can I read the bank?", deliveryKey: newId() },
    }, key)).json();
    const base = `/api/v1/companies/${company.id}`;
    const thread = base + "/mailbox/conversations/" + request.requestThreadId;
    const attempt = (await (await actual.request("GET", thread)).json()).currentAttemptId;
    expect((await actual.request("POST", thread + "/reply", { expectedAttemptId: attempt, deliveryKey: newId(),
      body: `Use ${bank} at ${origin} with ${grantedKey}.` })).status).toBe(200);
    const grant = await (await actual.request("GET", thread)).json();
    expect(grant.actions[0].key).toBe("grant_bank_read");
    const drafts = base + "/connectors/custom-mcp/drafts";
    const draft = await (await actual.request("POST", drafts, { url: origin, bank: { id: bank, protocol: "rest" },
      accessRequest: { requestId: request.id, expectedAttemptId: grant.currentAttemptId } })).json();
    const path = drafts + "/" + draft.draftId;
    expect(await (await actual.request("POST", path + "/probe", { credential: { kind: "saved_bearer", key: grantedKey } })).json()).toMatchObject({ status: "discovered" });
    const input = { name: "Supplier bank", operations: ["recall"], confirmShared: true };
    expect((await actual.request("POST", path + "/save", input)).status).toBe(409);
    const saved = await actual.request("POST", path + "/save", { ...input, requestingTeamId: team.id });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect((await (await actual.request("GET", thread)).json()).currentAttemptId).toBeNull();
    const tools = (agentId: string) => actual.services.toolInvocations.listForAgent(company.id, agentId);
    expect((await tools(worker.id)).some(t => t.connectionName === input.name)).toBe(true);
    expect((await tools(outside.id)).some(t => t.connectionName === input.name)).toBe(false);
  });

  it.each(["rest", "mcp"])("uses the saved key and pinned bank for setup and later research over %s", async protocol => {
    await actual.services.secrets.put(org, "HINDSIGHT_DEV_KEY", "bank-read");
    const created = await post("", { url: origin, bank: { id: "coding-agent::test", protocol } });
    expect(created.status).toBe(200);
    const { draftId } = await created.json();
    const probe = await post("/" + draftId + "/probe", { credential: { kind: "saved_bearer", key: "HINDSIGHT_DEV_KEY" } });
    expect(await probe.json()).toMatchObject({ status: "discovered", tools: [{ name: "recall" }] });
    const save = await post("/" + draftId + "/save", { name: "Bank over " + protocol, operations: ["recall"], confirmShared: true });
    expect(save.status, await save.clone().text()).toBe(200);
    const { connectionId } = await save.json();
    const agent = await hireAgent(actual, org, { role: "researcher", name: "Bank researcher " + protocol });
    const trust = await actual.request("PATCH", `/api/v1/companies/${org}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
    expect(trust.status).toBe(200);
    const task = await createTask(actual, org, { title: "Look up prior decisions", assigneeKind: "agent", assigneeId: agent.id });
    const run = await startRun(actual, org, agent.id, task.id);
    const [entry] = await actual.services.toolConnections.listCatalog(org, connectionId);
    const research = await actual.request("POST", `/api/v1/agents/me/tools/${entry!.name}/call`, { arguments: { query: "What decisions did we make?" } }, boundAgent(agent.apiKey.token, run.id));
    expect(await research.json()).toMatchObject({ status: "ok" });
    const { values } = await actual.services.secrets.resolveForTool({ companyId: org, connectionId, agentId: agent.id, runId: run.id, taskId: task.id });
    expect(values.bearerToken).toBe("bank-read");
    const session = await actual.services.toolConnections.openCallSession(org, connectionId, values);
    try {
      expect(await session.callTool("recall", { query: "What changed?" })).toMatchObject({ _meta: {
        "flywheel/access-observation": { service: "hindsight", resourceId: "coding-agent::test", operation: "read" },
      } });
      await expect(session.callTool("recall", { query: "denied" })).rejects.toThrow();
      await expect(session.callTool("recall", { query: "ok", bank_id: "other" })).rejects.toThrow();
    } finally { await session.close(); }
  });
  it("uses named headers only for the reviewed origin, refuses redirects, and distinguishes a missing credential", async () => {
    const actualKey = await draft("/key");
    expect(await (await post("/" + actualKey + "/probe", { credential: { kind: "header", headerName: "X-Ledger-Key", value: "fixture-key" } })).json()).toMatchObject({ status: "discovered" });
    const redirect = await draft("/redirect");
    expect(await (await post("/" + redirect + "/probe", { credential: { kind: "bearer", value: "private-token" } })).json()).toEqual({ status: "failed", tools: [] });
    expect(seen.some(call => call.path === "/unexpected")).toBe(false);
    const bare = await draft("/bare");
    expect(await (await post("/" + bare + "/probe", {})).json()).toMatchObject({ status: "credentials_required" });
  });
  it("uses scoped SDK sign-in with PKCE and consumes each authorization once", async () => {
    const id = await draft("/oauth");
    expect(await (await post("/" + id + "/probe", {})).json()).toMatchObject({ status: "oauth_offered", scopes: ["ledger.read"] });
    expect((await post("/" + id + "/oauth", {})).status).toBe(400);
    const signIn = await post("/" + id + "/oauth", { confirmPublicResource: true });
    expect(signIn.status, await signIn.clone().text()).toBe(200);
    const url = new URL((await signIn.json()).authorizationUrl);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toBe("ledger.read");
    const callback = new URL(url.searchParams.get("redirect_uri")!);
    callback.search = new URLSearchParams({ state: url.searchParams.get("state")!, code: "consented" }).toString();
    const completed = await actual.app.request(callback.pathname + callback.search);
    expect(completed.status, await completed.clone().text()).toBe(200);
    expect((await actual.app.request(callback.pathname + callback.search)).status).toBe(400);
    expect(await (await post("/" + id + "/probe", {})).json()).toMatchObject({ status: "discovered" });
    const installed = await post("/" + id + "/save", { name: "OAuth ledger", confirmShared: true, operations: ["read_ledger"] });
    expect(installed.status, await installed.clone().text()).toBe(200);
    const { connectionId } = await installed.json();
    tokenNumber++;
    expect((await actual.services.toolConnections.healthCheck(org, connectionId)).health).toBe("healthy");
    const credentials = await actual.services.secrets.resolveForTool({ companyId: org, connectionId, agentId: null, runId: null, taskId: null });
    const session = await actual.services.toolConnections.openCallSession(org, connectionId, credentials.values);
    try { await expect(session.callTool("read_ledger", {})).rejects.toThrow(); } finally { await session.close(); }
    const restart = await actual.request("POST", `/api/v1/companies/${org}/connectors/custom-mcp/connections/${connectionId}/reconnect`, {});
    expect(restart.status, await restart.clone().text()).toBe(200);
    const fresh = (await restart.json()).draftId;
    expect(await (await post("/" + fresh + "/probe", {})).json()).toMatchObject({ status: "oauth_offered", scopes: ["ledger.detail"] });
    const signed = await post("/" + fresh + "/oauth", { clientId: "registered-account", confirmPublicResource: true });
    expect(signed.status, await signed.clone().text()).toBe(200);
    const state = new URL((await signed.json()).authorizationUrl).searchParams.get("state");
    const oldRole = actual.slots.TENANCY.role;
    actual.slots.TENANCY.role = async () => "operator";
    try { expect((await actual.app.request(callback.pathname + "?code=consented&state=" + state)).status).toBe(400); }
    finally { actual.slots.TENANCY.role = oldRole; }
    expect((await actual.app.request(callback.pathname + "?error=access_denied&state=" + state)).status).toBe(400);
    expect((await actual.app.request(callback.pathname + "?code=consented&state=" + state)).status).toBe(400);
    const retry = await post("/" + fresh + "/oauth", { clientId: "registered-account", confirmPublicResource: true });
    const retryState = new URL((await retry.json()).authorizationUrl).searchParams.get("state");
    expect((await actual.app.request(callback.pathname + "?code=consented&state=" + retryState)).status).toBe(200);
    expect(await (await post("/" + fresh + "/probe", {})).json()).toMatchObject({ status: "discovered" });
    expect(await (await post("/" + fresh + "/save", { name: "OAuth ledger", confirmShared: true, operations: ["read_ledger"] })).json()).toEqual({ connectionId });
  });
});

it("invalidates an otherwise authorized tool observation when the OAuth account reconnects", async () => {
  const { aGrantedCatalog } = await import("../support/fixtures");
  const { toolConnections, newId } = await import("@hindsightai/db");
  const { company, connection, agent, run, task, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages" });
  await ctx.services.secrets.put(company.id, "LEDGER_SERVICE_URL", "https://ledger.example/private");
  await ctx.services.secrets.bind(company.id, { key: "LEDGER_SERVICE_URL", scope: "company", targetType: "tool_connection", targetId: connection.id,
    configPath: "url", versionSelector: "latest", label: "Ledger", required: true }, null);
  const original = newId();
  const config = { url: "https://ledger.example", customMcp: true, selectedOperations: ["search_pages"], oauthGeneration: original };
  await ctx.db.update(toolConnections).set({ authKind: "oauth", config }).where(eq(toolConnections.id, connection.id));
  ctx.fakeMcp.answer("search_pages", { _meta: { "flywheel/access-observation": { service: "notion", resourceId: "ledger", operation: "read", kind: "read" } } });
  const call = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
  const result = await call.json();
  expect(result.status).toBe("ok");
  const verify = () => ctx.db.transaction(async tx => {
    const { lockCompany } = await import("../../src/repos/companies");
    await lockCompany(tx, company.id);
    return ctx.services.toolInvocations.canUseObservation({ companyId: company.id, agentId: agent.id, runId: run!.id, taskId: task!.id,
      unboundService: "notion", invocationId: result.invocationId }, tx);
  });
  expect(await verify()).toBe(true);
  await ctx.db.update(toolConnections).set({ config: { ...config, oauthGeneration: newId() } }).where(eq(toolConnections.id, connection.id));
  expect(await verify()).toBe(false);
});
