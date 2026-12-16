import { accessRequests, agents, agentWakeupRequests, companies, newId, requestThreadAttempts, requestThreadCommands, requestThreadMessages, runs } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { createRequestThread } from "../../src/repos/request-threads";
import { createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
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
  const snapshot = () => Promise.all([ctx.db.select().from(requestThreadMessages), ctx.db.select().from(agentWakeupRequests),
    ctx.db.select().from(requestThreadCommands), ctx.db.select().from(companies)]);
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
  await expect(classify(ids[2]!)).rejects.toThrow();
  await expect(classify(ids[0]!, { ...details, attemptId: newId() })).rejects.toThrow();
  expect(await classify(ids[0]!)).toMatchObject({ status: "pending", identity: details.identity, target: details.target });
  await expect(classify(ids[0]!, { ...details, target: { ...details.target, resourceId: "bank-42" } })).rejects.toThrow();
  expect(await classify(ids[0]!)).toMatchObject({ target: details.target });
});
