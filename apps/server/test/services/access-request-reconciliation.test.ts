import { accessRequests, agents, agentWakeupRequests, companies, newId, requestThreadAttempts, requestThreadCommands, requestThreadMessages, runs } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { appendRequestAttempt, appendRequestMessage, createRequestThread } from "../../src/repos/request-threads";
import { aGrantedCatalog, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

it("resumes answered Analytics, bank and purchasing requests separately without adding prompts or repeating checks", async () => {
  const company = await createCompany(ctx);
  const team = await createTeam(ctx, company.id, { name: "Publishing", slug: "publishing" });
  const purchasing = await createTeam(ctx, company.id, { name: "Custom purchasing", slug: "purchasing" });
  const ids: string[] = [];
  const threadIds: string[] = [];
  for (const [i, account] of ["Article analytics", "Analytics property", "Coding memory", "Research bank", "Supplier ledger"].entries()) {
    const teamId = i === 4 ? purchasing.id : team.id;
    const agent = await hireAgent(ctx, company.id, { name: "Analyst " + i, role: "general" });
    await ctx.db.update(agents).set({ teamId }).where(eq(agents.id, agent.id));
    const id = newId();
    ids.push(id);
    await ctx.db.insert(accessRequests).values({ id, account, companyId: company.id, teamId, purpose: "Read the requested data",
      requestedByKind: "agent", requestedById: agent.id, ...(i === 4 && { identity: "ledger", target: { name: account, resourceId: "supplier-42", operation: "read" } }) });
    const thread = await createRequestThread(ctx.db, { companyId: company.id, ownerAgentId: agent.id, teamId, recipientUserId: ctx.operator.id,
      subject: account, readCapability: "tools:configure", source: { kind: "access_request", id }, attempt: { actions: [] },
      message: { deliveryKey: newId(), body: "Please check access.", sender: { kind: "agent", id: agent.id, team: null, role: "Analyst" } } });
    threadIds.push(thread.id);
    const [attempt] = await ctx.db.select().from(requestThreadAttempts).where(eq(requestThreadAttempts.threadId, thread.id));
    const messageId = newId(), deliveryKey = newId(), body = i < 2 ? "Analytics already works." : "Use the existing account.";
    await ctx.db.insert(requestThreadMessages).values({ companyId: company.id, id: messageId, deliveryKey, threadId: thread.id, body,
      sender: { kind: "user", id: ctx.operator.id, team: null, role: "Owner" } });
    await ctx.db.update(requestThreadAttempts).set({ status: "answered", outcome: "reply_received" }).where(eq(requestThreadAttempts.id, attempt!.id));
    await ctx.db.insert(requestThreadCommands).values({ companyId: company.id, threadId: thread.id, actorUserId: ctx.operator.id, deliveryKey,
      input: { kind: "reply", deliveryKey, expectedAttemptId: attempt!.id, body }, result: { status: "answered", attemptId: attempt!.id, messageId } });
  }
  const snapshot = () => Promise.all([ctx.db.select().from(requestThreadMessages).orderBy(requestThreadMessages.id), ctx.db.select().from(agentWakeupRequests).orderBy(agentWakeupRequests.id),
    ctx.db.select().from(requestThreadCommands).orderBy(requestThreadCommands.deliveryKey), ctx.db.select().from(companies).orderBy(companies.id)]);
  const before = await snapshot();
  const repair = ctx.services.requestThreadMutations.reconcileAccessRequests;
  const preview = await repair(company.id, { dryRun: true });
  expect(preview.items.map(item => item.action)).toEqual(["classify", "classify", "classify", "classify", "verify"]);
  expect(await snapshot()).toEqual(before);
  const first = await repair(company.id, { limit: 2 });
  expect(first.items.map(item => item.id)).toEqual(ids.slice(0, 2));
  const rest = await repair(company.id, {});
  expect(rest.items.map(item => item.id)).toEqual(ids.slice(2));
  const after = await snapshot();
  expect(after[0]).toEqual(before[0]);
  const assignments = after[1].filter(wake => Array.isArray(wake.payload.requestThreadReplies));
  expect(assignments.map(wake => wake.payload.requestThreadReplies)).toEqual(threadIds.map((threadId, i) =>
    [expect.objectContaining({ threadId, accessRequestId: ids[i] })]));
  expect((await repair(company.id, { cursor: null })).items.map(item => item.action)).toEqual(Array(5).fill("none"));
  expect((await snapshot())[1]).toEqual(after[1]);
  const assignment = assignments[0]!;
  const reply = (assignment.payload.requestThreadReplies as Array<{ attemptId: string }>)[0]!;
  const ownerRun = await startRun(ctx, company.id, assignment.agentId, null);
  await ctx.db.update(runs).set({ wakeId: assignment.id }).where(eq(runs.id, ownerRun.id));
  const details = { attemptId: reply.attemptId, identity: "analytics", target: { resourceId: "properties/42", name: "Articles", operation: "read" } };
  const classify = (id: string, input = details) => ctx.services.accessRequests.classify(company.id, id, assignment.agentId, ownerRun.id, input);
  const operationDescription = "Read weekly visits to the publication.";
  await ctx.db.update(accessRequests).set({ target: { ...details.target, operation: operationDescription } }).where(eq(accessRequests.id, ids[0]!));
  await expect(classify(ids[2]!)).rejects.toThrow();
  await expect(classify(ids[0]!, { ...details, attemptId: newId() })).rejects.toThrow();
  expect(await classify(ids[0]!)).toMatchObject({ status: "pending", identity: details.identity, target: { ...details.target, operationDescription } });
  await expect(classify(ids[0]!, { ...details, target: { ...details.target, operation: "write" } })).rejects.toThrow();
  await expect(classify(ids[0]!, { ...details, target: { ...details.target, resourceId: "bank-42" } })).rejects.toThrow();
  expect(await classify(ids[0]!)).toMatchObject({ target: details.target });
  await expect(ctx.services.accessRequests.classify(company.id, ids[0]!, assignment.agentId, ownerRun.id,
    { ...details, target: { ...details.target, scope: "account" } })).rejects.toThrow();
  await expect(ctx.services.accessRequests.classify(company.id, ids[0]!, assignment.agentId, ownerRun.id,
    { ...details, target: { ...details.target, requiredAccount: { connectionId: newId() } } })).rejects.toThrow();
});

it("shares an authorized ledger receipt with an answered exact duplicate, preserving the bank and private requests", async () => {
  const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages" });
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
    extraClaims: ["tools:read", "tools:use", "tools:request"],
  });
  const target = { resourceId: "ledger-23", name: "Supplier ledger", operation: "read" };
  const response = await ctx.request("POST", "/api/v1/agents/me/access-requests", { account: "Purchasing ledger",
      identity: "notion", purpose: "Read supplier balances", target,
      draft: { subject: "Read ledger", body: "Please connect the supplier ledger.", deliveryKey: newId() } }, key);
  expect(response.status).toBe(201);
  const primary = await response.json();
  const threadPath = (id: string) => `/api/v1/companies/${company.id}/mailbox/conversations/${id}`;
  const base = await (await ctx.request("GET", threadPath(primary.requestThreadId))).json();
  const reply = async (threadId: string, attemptId: string) => {
    expect((await ctx.request("POST", threadPath(threadId) + "/reply", {
      deliveryKey: newId(), expectedAttemptId: attemptId, body: "Use the existing connection.",
    })).status).toBe(200);
  };
  await reply(primary.requestThreadId, base.currentAttemptId);
  const [row] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, primary.id));
  const other = [];
  for (const [i, resource] of ["ledger-23", "bank-17", "ledger-23", "ledger-23", "ledger-23", "ledger-23"].entries()) {
    const id = newId();
    await ctx.db.insert(accessRequests).values({ ...row!, account: "Historical request " + i, id, target: { ...target, resourceId: resource,
      ...(i === 3 && { requiredAccount: { connectionId: newId() } }), ...(i === 4 && { scope: "account" as const }) } });
    const thread = await createRequestThread(ctx.db, { companyId: company.id, subject: "Access for " + resource, ownerAgentId: agent.id,
      teamId: base.teamId, recipientUserId: i === 2 ? ctx.operator.id : null, readCapability: "company:read",
      source: { kind: "access_request", id }, attempt: { actions: [] },
      message: { deliveryKey: newId(), body: "Please check access.", sender: { kind: "agent", id: agent.id, team: null, role: "Analyst" } } });
    const [attempt] = await ctx.db.select().from(requestThreadAttempts).where(eq(requestThreadAttempts.threadId, thread.id));
    await reply(thread.id, attempt!.id);
    if (i === 5) await ctx.db.update(accessRequests).set({ lastCheck: { status: "mismatch", checkedAt: new Date().toISOString(),
      observed: "other", connectionId: newId(), evidence: "A previous account could not reach the resource" } }).where(eq(accessRequests.id, id));
    other.push({ id, threadId: thread.id });
  }
  ctx.fakeMcp.answer("search_pages", { structuredContent: { rows: [] }, _meta: { "hindsight-os/access-observation": {
    kind: "read", service: "notion", operation: "read", resourceId: target.resourceId,
  } } });
  const call = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: { resourceId: target.resourceId } }, key);
  const { invocationId } = await call.json();
  const result = await ctx.request("POST", `/api/v1/agents/me/access-requests/${primary.id}/verify`, {
    handoffId: base.currentAttemptId, observationRef: invocationId, status: "verified", observed: target.resourceId, operation: "read", evidence: "Read the ledger",
  }, key);
  expect(await result.json()).toMatchObject({ status: "connected" });
  for (const [i, { id, threadId }] of other.entries()) {
    const [current] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, id));
    if (i === 0 || i === 5) {
      expect(current).toMatchObject({ status: "connected", lastCheck: { observationRef: invocationId } });
      expect((await ctx.db.select().from(requestThreadMessages).where(eq(requestThreadMessages.threadId, threadId))).length).toBe(2);
      const list = await (await ctx.request("GET", `/api/v1/companies/${company.id}/mailbox/conversations`)).json();
      expect(list.aliases[threadId]).toBe(primary.requestThreadId);
      expect(list.items.some((item: { id: string }) => item.id === threadId)).toBe(false);
    } else expect(current?.status).toBe("pending");
  }
});

it("keeps exhausted checks with the team and repairs a historical retry without asking again", async () => {
  const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages" });
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:request"] });
  const res = await ctx.request("POST", "/api/v1/agents/me/access-requests", { account: "Supplier ledger",
    identity: "notion", purpose: "Read the supplier ledger", draft: { subject: "Supplier ledger", body: "Check access", deliveryKey: newId() } }, key);
  expect(res.status).toBe(201);
  const item = await res.json(), path = `/api/v1/companies/${company.id}/mailbox/conversations/${item.requestThreadId}`;
  const original = await (await ctx.request("GET", path)).json();
  const deliveryKey = newId();
  expect((await ctx.request("POST", path + "/reply", { body: "Use the existing account", expectedAttemptId: original.currentAttemptId, deliveryKey })).status).toBe(200);
  const [command] = await ctx.db.select().from(requestThreadCommands).where(eq(requestThreadCommands.deliveryKey, deliveryKey));
  await ctx.db.update(agentWakeupRequests).set({ status: "refused" }).where(eq(agentWakeupRequests.id, command!.wakeId!));
  await ctx.db.update(requestThreadCommands).set({ wakeAttempts: 5, nextWakeAt: new Date(0) }).where(eq(requestThreadCommands.deliveryKey, deliveryKey));
  await ctx.services.requestThreadMutations.retryDeliveries(new Date());
  const retry = await (await ctx.request("GET", path)).json();
  expect(retry).toMatchObject({ actions: [], currentAttemptId: null });
  expect(retry.messages).toHaveLength(2);
  const view = await ctx.services.accessRequests.view(company.id, ctx.operator.id);
  expect(view.items.find(row => row.id === item.id)).toMatchObject({ verificationBlocked: true, replyReceived: true });
  const before = await ctx.db.select().from(agentWakeupRequests);
  await ctx.services.requestThreadMutations.retryDeliveries(new Date());
  expect(await ctx.db.select().from(agentWakeupRequests)).toEqual(before);

  await ctx.db.update(accessRequests).set({ verificationBlock: null }).where(eq(accessRequests.id, item.id));
  const legacy = await ctx.db.transaction(tx => appendRequestMessage(tx, company.id, item.requestThreadId, {
    deliveryKey: newId(), body: "Retry the access check", sender: { kind: "system", id: null, team: null, role: "System" },
  }));
  const attempt = await ctx.db.transaction(tx => appendRequestAttempt(tx, { threadId: item.requestThreadId, messageId: legacy.id,
    source: { kind: "access_request", id: item.id }, actions: [{ key: "retry_access_check", label: "Retry", capability: "decisions:answer", mode: "source" }] }));
  await ctx.db.update(requestThreadAttempts).set({ outcome: "retry_required" }).where(eq(requestThreadAttempts.id, attempt.id));
  const repair = (dryRun: boolean) => ctx.services.requestThreadMutations.reconcileAccessRequests(company.id, { dryRun });
  expect((await repair(true)).items).toMatchObject([{ action: "repair_retry" }]);
  expect((await (await ctx.request("GET", path)).json()).currentAttemptId).toBe(attempt.id);
  expect((await repair(false)).items).toMatchObject([{ action: "repair_retry" }]);
  const repaired = await (await ctx.request("GET", path)).json();
  expect(repaired).toMatchObject({ actions: [], currentAttemptId: null });
  expect(repaired.messages).toHaveLength(3);
  const wakes = await ctx.db.select().from(agentWakeupRequests);
  expect(wakes.length).toBeGreaterThan(before.length);
  expect((await repair(false)).items).toMatchObject([{ action: "none" }]);
  expect(await ctx.db.select().from(agentWakeupRequests)).toEqual(wakes);
  const respond = () => ctx.request("POST", `/api/v1/agents/me/request-threads/${item.requestThreadId}/messages`, {
    body: "I have the ledger totals.", subject: "Ledger reading", deliveryKey: newId(),
  }, key);
  expect((await respond()).status).toBe(201);
  expect((await respond()).status).toBe(409);
  // Old mismatch reports could ask again from an unbound agent observation.
  await ctx.db.update(accessRequests).set({ lastCheck: { status: "mismatch", observed: "demo-bank", checkedAt: new Date().toISOString(),
    connectionId: null, evidence: "Only the demo bank was seen" } }).where(eq(accessRequests.id, item.id));
  await ctx.db.transaction(async tx => {
    const message = await appendRequestMessage(tx, company.id, item.requestThreadId, { deliveryKey: original.currentAttemptId,
      body: "Connect the bank", sender: { kind: "agent", id: agent.id, team: null, role: "Lead" } });
    await appendRequestAttempt(tx, { threadId: item.requestThreadId, messageId: message.id, source: { kind: "access_request", id: item.id },
      actions: [{ key: "connect", label: "Connect", capability: "tools:configure", mode: "source" }] });
  });
  expect((await repair(false)).items).toMatchObject([{ action: "repair_retry" }]);
  expect((await (await ctx.request("GET", path)).json()).currentAttemptId).toBeNull();
  expect((await repair(false)).items).toMatchObject([{ action: "none" }]);
});

it("recovers an agent-initiated verification and limits retries across worker restarts", async () => {
  const { company, agent, key, task } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages" });
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:request"] });
  const res = await ctx.request("POST", "/api/v1/agents/me/access-requests", { account: "Supplier ledger",
    identity: "notion", purpose: "Read the supplier ledger", target: { resourceId: "ledger-42", name: "Ledger", operation: "read" },
    draft: { subject: "Supplier ledger", body: "Check access", deliveryKey: newId() } }, key);
  const { id, requestThreadId } = await res.json();
  await ctx.services.accessRequests.dispatchCheck(company.id, id, { agentId: agent.id, taskId: task!.id });
  const wakes = async () => (await ctx.db.select().from(agentWakeupRequests)).filter(w => Array.isArray(w.payload.accessVerifications));
  let history = await wakes();
  const later = new Date(Date.now() + 600_000);
  for (let i = 1; i <= 5; i++) {
    expect(history).toHaveLength(i);
    const current = history.find(w => w.status === "pending")!;
    await ctx.db.update(agentWakeupRequests).set({ status: "refused" }).where(eq(agentWakeupRequests.id, current.id));
    await ctx.services.requestThreadMutations.retryDeliveries(later);
    history = await wakes();
  }
  expect(history).toHaveLength(5);
  const thread = await (await ctx.request("GET", `/api/v1/companies/${company.id}/mailbox/conversations/${requestThreadId}`)).json();
  expect(thread.actions).toEqual([]);
  expect((await ctx.services.accessRequests.view(company.id, ctx.operator.id)).items.find(row => row.id === id)).toMatchObject({ verificationBlocked: true });
  await ctx.services.requestThreadMutations.retryDeliveries(later);
  expect(await wakes()).toEqual(history);
  const reconcileBlocked = () => ctx.services.requestThreadMutations.reconcileAccessRequests(company.id, { blockedOnly: true, cursor: null });
  expect((await reconcileBlocked()).items).toMatchObject([{ action: "none" }]);
  vi.stubEnv("HOS_VERSION", "release-with-new-proof");
  try {
    expect((await reconcileBlocked()).items).toMatchObject([{ action: "verify" }]);
    expect((await reconcileBlocked()).items).toEqual([]);
    expect(await wakes()).toHaveLength(6);
    const resumed = (await wakes()).find(wake => wake.status === "pending")!;
    await ctx.db.update(agentWakeupRequests).set({ status: "refused" }).where(eq(agentWakeupRequests.id, resumed.id));
    await ctx.services.requestThreadMutations.retryDeliveries(later);
    expect(await wakes()).toHaveLength(7);
  } finally {
    vi.unstubAllEnvs();
  }
});
