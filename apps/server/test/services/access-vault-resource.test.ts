import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readAgentVaultResource } from "../../src/services/access-vault-resource";
import { newId } from "@hindsightai/db";
import { boundAgent, createCompany, createTask, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let agentId: string;
let token: string;
let runId: string;
let taskId: string;
let origin: string;
let previousOrigins: string | undefined;
let server: ReturnType<typeof createServer>;
let duringRead: (() => Promise<void>) | undefined;
const requests: string[] = [];
beforeAll(async () => {
  server = createServer(async (req, res) => {
    requests.push(req.url!);
    if (req.headers.authorization !== "Bearer first-version") { res.writeHead(401); return res.end(); }
    if (req.url === "/redirect") {
      res.writeHead(307, { location: "http://localhost:" + new URL(origin).port + "/wrong-host" });
      return res.end();
    }
    await duringRead?.();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ bank: { id: "research-bank" }, account: "supplier", items: [], privateNote: "fixture-private-body" }));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  previousOrigins = process.env.FLYWHEEL_VAULT_READ_INTERNAL_ORIGINS;
  process.env.FLYWHEEL_VAULT_READ_INTERNAL_ORIGINS = origin;
  ctx = await createTestContext({}, { databaseSuffix: "vaultresource" });
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const agent = await hireAgent(ctx, companyId, { role: "general", name: "Research operator" }) as { id: string; apiKey: { token: string } };
  agentId = agent.id;
  token = agent.apiKey.token;
  await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agentId}/trust`, { extraClaims: ["tools:request"] });
  taskId = (await createTask(ctx, companyId, { title: "Check bank read", assignee: { kind: "agent", id: agentId } })).id;
  runId = (await startRun(ctx, companyId, agentId, taskId)).id;
  await ctx.services.secrets.put(companyId, "RESEARCH_BANK", "first-version");
  await ctx.services.secrets.put(companyId, "RESEARCH_BANK", "second-version");
}, 120_000);
afterAll(async () => {
  if (previousOrigins === undefined) delete process.env.FLYWHEEL_VAULT_READ_INTERNAL_ORIGINS;
  else process.env.FLYWHEEL_VAULT_READ_INTERNAL_ORIGINS = previousOrigins;
  server?.closeAllConnections();
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  await ctx?.close();
});
it("records an operator-approved read declaration on the owning agent's pinned binding", async () => {
  const resourceRead = { serviceRef: "research", resourceId: "research-bank", url: origin + "/banks/research-bank", resourceIdField: "bank.id", accountId: "supplier", accountIdField: "account", auth: "bearer" };
  const response = await ctx.request("POST", `/api/v1/companies/${companyId}/secret-bindings`, { key: "RESEARCH_BANK", targetType: "agent", targetId: agentId, configPath: "research.bank", versionSelector: 1, resourceRead });
  expect(response.status, await response.clone().text()).toBe(201);
  const binding = await response.json();
  expect(binding.resourceRead).toEqual(resourceRead);
  const bindingId = binding.id;
  const key = boundAgent(token, runId);
  const ask = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    identity: "research", account: "Research bank", purpose: "Inspect supplier research", target: { name: "Research bank", resourceId: "research-bank", operation: "read", requiredAccount: { accountId: "supplier" } },
    draft: { subject: "Request research access", body: "Inspect the named bank.", deliveryKey: newId() },
  }, key);
  expect(ask.status, await ask.clone().text()).toBe(201);
  const request = await ask.json();
  const visible = await ctx.request("GET", "/api/v1/agents/me/access-requests", undefined, key);
  expect((await visible.json()).items).toEqual(expect.arrayContaining([expect.objectContaining({ id: request.id, vaultBindings: [{ bindingId, accountId: "supplier" }] })]));
  const thread = `/api/v1/companies/${companyId}/mailbox/conversations/${request.requestThreadId}`;
  const { currentAttemptId } = await (await ctx.request("GET", thread)).json();
  expect((await ctx.request("POST", thread + "/reply", { deliveryKey: newId(), expectedAttemptId: currentAttemptId, body: "You should have access now." })).status).toBe(200);
  const verify = () => ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, {
    handoffId: currentAttemptId, source: "vault", bindingId, status: "verified", operation: "read", observed: "research-bank", evidence: "Check the declared bank",
  }, key);
  const checked = await verify();
  expect(checked.status, await checked.clone().text()).toBe(200);
  expect(await checked.clone().json()).toMatchObject({ status: "connected", connectionId: null, lastCheck: { service: "research", accountId: "supplier", observationRef: expect.any(String) } });
  expect(await checked.text()).not.toMatch(/fixture-private-body|first-version|second-version/);
  expect((await verify()).status).toBe(200);
  expect(requests).toEqual(["/banks/research-bank"]);
});


it("rejects a different account or agent, refuses redirects and rechecks a binding revoked during the GET", async () => {
  const createBinding = async (path: string, accountId: string) => {
    const response = await ctx.request("POST", `/api/v1/companies/${companyId}/secret-bindings`, { key: "RESEARCH_BANK", targetType: "agent", targetId: agentId, configPath: newId(), versionSelector: 1,
      resourceRead: { serviceRef: "research", resourceId: "research-bank", url: origin + path, resourceIdField: "bank.id", accountId, accountIdField: "account", auth: "bearer" } });
    expect(response.status, await response.clone().text()).toBe(201);
    return (await response.json()).id as string;
  };
  const read = (bindingId: string, asAgent = agentId, required = "supplier") => ctx.db.transaction(tx => readAgentVaultResource(tx, ctx.services, {
    companyId, agentId: asAgent, taskId, runId, teamId: null, resourceId: "research-bank", service: "research", bindingId, requiredAccount: { accountId: required },
  }));
  const otherAccount = await createBinding("/bank", "other");
  const callsBefore = requests.length;
  await expect(read(otherAccount)).rejects.toThrow("does not authorize");
  await expect(read(otherAccount, newId(), "other")).rejects.toThrow("no current vault binding");
  expect(requests).toHaveLength(callsBefore);
  await expect(read(otherAccount, agentId, "other")).rejects.toThrow("different resource or account");
  const redirect = await createBinding("/redirect", "supplier");
  await expect(read(redirect)).rejects.toThrow("could not reach");
  expect(requests).not.toContain("/wrong-host");
  const revoked = await createBinding("/revoked", "supplier");
  duringRead = async () => { await ctx.services.secrets.unbind(companyId, { id: revoked }); };
  try { await expect(read(revoked)).rejects.toThrow("no current vault binding"); } finally { duringRead = undefined; }
});
