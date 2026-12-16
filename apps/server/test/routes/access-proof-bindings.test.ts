import { and, eq } from "drizzle-orm";
import { createRequestThread } from "../../src/repos/request-threads";
import { accessRequests, agentWakeupRequests, runs, browserIdentities, browserSettings, newId, toolCallEvents, toolCatalogEntries, toolConnections, toolInvocations } from "@hindsight-os/db";
import { aGrantedCatalog, boundAgent, createCompany, createTask, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

it.each(["Private ledger", "Different public label"])("isolates a threadless private legacy request from %s", async account => {
  const company = await createCompany(ctx);
  const agent = await hireAgent(ctx, company.id, { role: "general", name: "Buyer" });
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:request"] });
  const privateTask = await ctx.services.mail.compose(company.id, ctx.operator.id, {
    agentId: agent.id, subject: "Private ledger", body: "Read my own ledger", deliveryKey: newId(),
  });
  const input = { account: "Private ledger", purpose: "Read totals", origins: ["https://ledger.example"] };
  const legacy = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, input, { kind: "agent", id: agent.id }, { taskId: privateTask.id });
  const task = await createTask(ctx, company.id, { title: "Check public ledger", assignee: { kind: "agent", id: agent.id } });
  const key = boundAgent(agent.apiKey.token, (await startRun(ctx, company.id, agent.id, task.id)).id);
  const publicAsk = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    ...input, account, draft: { subject: "Check public ledger", body: "Read public totals", deliveryKey: newId() },
  }, key);
  expect(publicAsk.status, await publicAsk.clone().text()).toBe(201);
  expect(await publicAsk.text()).not.toContain(legacy!.id);
});

async function askFor(service: string, resourceId: string, tool: string, applicationKey: string, origins: string[] = [], pinnedLogin?: string) {
  const world = await aGrantedCatalog(ctx, [tool], { applicationKey, include: tool });
  const { company, agent, key } = world;
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:request", "tools:read", "tools:use"] });
  const request = await (await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    identity: service, account: service, purpose: "Read supplier balances", origins, target: { resourceId, name: "Supplier", operation: "read", ...(pinnedLogin && { requiredAccount: { identityId: pinnedLogin } }) },
    draft: { subject: "Read account", body: "Check existing access", deliveryKey: newId() },
  }, key)).json();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const { currentAttemptId } = await (await ctx.request("GET", path)).json();
  const verify = (handoffId: string, observationRef: string, observed = resourceId, status = "verified") => ctx.request("POST",
    `/api/v1/agents/me/access-requests/${request.id}/verify`, { handoffId, observationRef, observed, operation: "read", status, evidence: "Observed the resource" }, key);
  return { ...world, request, path, currentAttemptId, verify };
}

it("accepts embedded resources on the administrator-linked custom connection and keeps its account on a recheck", async () => {
  const resourceId = "ledger://supplier/12";
  const { company, key, connection, currentAttemptId, path, request, verify } = await askFor("supplier", resourceId, "read", "mcp_generated");
  const handoff = async () => (await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, request.id)))[0]!.handoff!;
  expect(await ctx.services.accessRequests.noteCustomConnection(company.id, ctx.operator.id, { requestId: request.id, expectedAttemptId: currentAttemptId }, connection.id)).toBe(true);
  const call = async (result: unknown) => {
    ctx.fakeMcp.answer("read", result);
    return (await (await ctx.request("POST", "/api/v1/agents/me/tools/mcp_generated__read/call", { arguments: {} }, key)).json()).invocationId;
  };
  const wrong = await call({ _meta: { "hindsight-os/access-observation": { kind: "read", resourceId: "other", operation: "read", service: "supplier", accountId: "operator" } } });
  expect((await verify((await handoff()).id, wrong, "other", "mismatch")).status).toBe(409);
  const denial = await call({ _meta: { "hindsight-os/access-observation": { kind: "denied", denial: "resource_permission_required", resourceId, operation: "read", service: "supplier" } } });
  expect((await verify((await handoff()).id, denial)).status).toBe(409);
  const missing = await verify((await handoff()).id, denial, resourceId, "mismatch");
  expect(missing.status, await missing.clone().text()).toBe(200);
  const retry = await (await ctx.request("GET", path)).json();
  const rechecked = await ctx.request("POST", `/api/v1/companies/${company.id}/access-requests/${request.id}/recheck`, { expectedAttemptId: retry.currentAttemptId });
  expect(rechecked.status, await rechecked.clone().text()).toBe(200);
  expect((await handoff()).connector).toBeUndefined();
  const receipt = await call({ content: [{ type: "resource", resource: { uri: resourceId, text: "" } }] });
  const verified = await verify((await handoff()).id, receipt);
  expect(await verified.json()).toMatchObject({ status: "connected", lastCheck: { service: "supplier", observationRef: receipt } });
});

it.each([
  ["supplier", "https://ledger.example", "https://ledger.example/supplier/12", "signed_in"],
  ["googleanalytics", "https://analytics.google.com", "articles.example", "unknown"],
])("accepts a %s browser read only with the authorized saved identity and exact origin", async (service, origin, resourceId, status) => {
  const identityId = newId();
  const { company, agent, task, run, connection, request, path, currentAttemptId, verify } =
    await askFor(service, resourceId, "browser_read", "local_browser", service === "googleanalytics" ? [] : [origin], identityId);
  await ctx.db.update(toolConnections).set({ config: { url: "hindsight://browser" } }).where(eq(toolConnections.id, connection.id));
  await ctx.db.insert(browserIdentities).values({ id: identityId, companyId: company.id, connectionId: connection.id, name: "buyer",
    origins: [origin], checkUrl: origin, status: status as "unknown" | "signed_in", hasState: true, lastSavedAt: new Date(),
    device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" } });
  await ctx.db.insert(browserSettings).values({ companyId: company.id, connectionId: connection.id, allowedProfileIds: [identityId] });
  await ctx.request("POST", path + "/reply", { expectedAttemptId: currentAttemptId, deliveryKey: newId(), body: "Use the existing sign-in" });
  const [original] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, request.id));
  const duplicateId = newId();
  await ctx.db.insert(accessRequests).values({ ...original!, id: duplicateId, account: "Legacy account name", origins: [origin] });
  const duplicate = await createRequestThread(ctx.db, { companyId: company.id, subject: "Historical login", ownerAgentId: agent.id,
    teamId: original!.teamId, readCapability: "company:read", sourceTaskId: task!.id,
    source: { kind: "access_request", id: duplicateId }, attempt: { actions: [] },
    message: { deliveryKey: newId(), body: "Check the login", sender: { kind: "agent", id: agent.id, team: null, role: "Analyst" } } });
  const duplicatePath = `/api/v1/companies/${company.id}/mailbox/conversations/${duplicate.id}`;
  const duplicateThread = await (await ctx.request("GET", duplicatePath)).json();
  expect((await ctx.request("POST", duplicatePath + "/reply", {
    expectedAttemptId: duplicateThread.currentAttemptId, deliveryKey: newId(), body: "Use the existing account",
  })).status).toBe(200);
  const [entry] = await ctx.db.select().from(toolCatalogEntries).where(and(eq(toolCatalogEntries.connectionId, connection.id), eq(toolCatalogEntries.toolName, "browser_read")));
  const proof = async (service: string) => {
    const id = newId();
    await ctx.db.insert(toolInvocations).values({ id, companyId: company.id, connectionId: connection.id, catalogEntryId: entry!.id, runId: run!.id, agentId: agent.id,
      taskId: task!.id, status: "succeeded", toolName: entry!.name, catalogVersionHash: entry!.versionHash, argumentsHash: "fixture", startedAt: new Date(), completedAt: new Date() });
    await ctx.db.insert(toolCallEvents).values([{ id: newId(), companyId: company.id, invocationId: id, seq: 1, kind: "credential_resolved", data: { versions: {} } },
      { id: newId(), companyId: company.id, invocationId: id, seq: 2, kind: "upstream_finished", data: { accessObservation: { kind: "read", resourceId, operation: "read", service, identityId } } }]);
    return id;
  };
  expect((await verify(currentAttemptId, await proof("https://wrong.example"))).status).toBe(409);
  const receipt = await proof(origin);
  await ctx.db.update(browserSettings).set({ allowedProfileIds: [] }).where(eq(browserSettings.connectionId, connection.id));
  expect((await verify(currentAttemptId, receipt)).status).toBe(409);
  await ctx.db.update(browserSettings).set({ allowedProfileIds: [identityId] }).where(eq(browserSettings.connectionId, connection.id));
  const result = await verify(currentAttemptId, receipt);
  expect(await result.json()).toMatchObject({ status: "connected", lastCheck: { identityId, observationRef: receipt } });
  const [repaired] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, duplicateId));
  expect(repaired).toMatchObject({ status: "connected", lastCheck: { identityId, observationRef: receipt } });
});

it("settles the assigned resource read once even when the verifier omits or retries its report", async () => {
  const resourceId = "ledger://supplier/12";
  const { company, key, agent, connection, request, currentAttemptId, path } = await askFor("supplier", resourceId, "read", "mcp_generated");
  await ctx.services.accessRequests.noteCustomConnection(company.id, ctx.operator.id, { requestId: request.id, expectedAttemptId: currentAttemptId }, connection.id);
  const row = async () => (await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, request.id)))[0]!;
  const handoffId = (await row()).handoff!.id;
  const call = async (headers: Record<string, string>, uri: string) => {
    ctx.fakeMcp.answer("read", { content: [{ type: "resource", resource: { uri, text: "" } }] });
    return (await (await ctx.request("POST", "/api/v1/agents/me/tools/mcp_generated__read/call", { arguments: {} }, headers)).json()).invocationId;
  };
  await call(key, resourceId);
  expect((await row()).status).toBe("pending");
  const [wake] = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, agent.id), eq(agentWakeupRequests.reason, "question_answered")));
  const run = await startRun(ctx, company.id, agent.id, null);
  await ctx.db.update(runs).set({ wakeId: wake!.id }).where(eq(runs.id, run.id));
  const assigned = boundAgent(agent.apiKey.token, run.id);
  await call(assigned, "ledger://supplier/13");
  expect((await row()).status).toBe("pending");
  const observationRef = await call(assigned, resourceId);
  expect(await row()).toMatchObject({ status: "connected", lastCheck: { observationRef, assignmentId: handoffId } });
  const retry = await ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`,
    { status: "verified", observed: resourceId, operation: "read", evidence: "Checked", observationRef, handoffId }, assigned);
  expect(retry.status, await retry.clone().text()).toBe(200);
  const thread = await (await ctx.request("GET", path)).json();
  expect(thread.messages.filter((message: { body: string }) => message.body.includes("I verified access to"))).toHaveLength(1);
});
