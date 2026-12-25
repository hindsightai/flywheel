import { requestedInteraction } from "../support/decisions";
import { accessRequests, agentWakeupRequests, chatEndpoints, chatExternalPrincipals, chatIdentityLinks, newId, requestThreadAttempts, slackInboxDeliveries, slackInboxMirrors, slackInboxPreferences, taskComments, users } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { appendRequestMessage, createRequestThread } from "../../src/repos/request-threads";
import { createSlackInboxWorker } from "../../src/services/slack-inbox-worker";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

async function setup() {
  const company = await createCompany(ctx) as { id: string; slug: string };
  const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" }) as { id: string };
  const response = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/slack/install`, {
    agentId: agent.id, clientId: "1234", clientSecret: "secret", signingSecret: "sign", allowDirectMessages: true,
  });
  const { authorizationUrl } = await response.json() as { authorizationUrl: string };
  await ctx.app.request(`/api/v1/chat/slack/callback?state=${new URL(authorizationUrl).searchParams.get("state")}&code=local`);
  const [endpoint] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
  const destination = { companyId: company.id, userId: ctx.operator.id, endpointId: endpoint!.id, workspaceId: "T_WORKSPACE",
    memberId: "U_INSTALLER", dmId: "D_INSTALLER", generation: newId(), enabledAt: new Date(), enabled: true };
  const enable = () => ctx.db.insert(slackInboxPreferences).values({ ...destination, enabledAt: new Date() });
  const sender = { kind: "agent" as const, id: agent.id, role: "Content lead", team: "Publishing" };
  const review = { workProductId: newId(), revisionId: newId(), revisionNumber: 2, mediaArtifactId: null, assetId: null,
    effectKind: "send_out" as const, previewUrl: null };
  const thread = (body: string, approval = false, recipientUserId: string | null = null) => createRequestThread(ctx.db, {
    companyId: company.id, ownerAgentId: agent.id, recipientUserId, teamId: null, sourceTaskId: null, subject: "Progress",
    readCapability: "company:read", source: { kind: "agent_message", id: newId() },
    message: { sender, body, deliveryKey: newId() },
    ...(approval && { attempt: { review, actions: [{ key: "approve", label: "Approve publication", capability: "decisions:answer" as const }] } }),
  });
  const follow = (id: string, body: string) => ctx.db.transaction(tx => appendRequestMessage(tx, company.id, id, { sender, body, deliveryKey: newId() }));
  const worker = (channels = ctx.services.channels) => createSlackInboxWorker({
    db: ctx.db, channels, tenancy: ctx.slots.TENANCY, publicUrl: "https://outside.example",
  });
  return { company, agent, enable, thread, follow, destination, review, worker };
}

it("alerts once per actionable decision and keeps cover corrections on the original attempt", async () => {
  const f = await setup();
  const task = await createTask(ctx, f.company.id, { title: "Select a supplier", assignee: { kind: "agent", id: f.agent.id } }) as { id: string };
  await f.enable();
  const ask = (subject: string, body: string, replacement?: { threadId: string; attemptId: string }) =>
    ctx.services.interactions.requestFromAgent(f.company.id, f.agent.id, task.id, null, { title: subject }, {
      draft: { deliveryKey: newId(), subject, body, threadId: replacement?.threadId }, replacesAttemptId: replacement?.attemptId,
    }).then(requestedInteraction);
  const first = await ask("Supplier quoet?", "Accept the supplier's quote for $120?");
  const target = { threadId: first.requestThreadId!, attemptId: first.requestAttemptId! };
  expect((await ask("Approve the quote?", "The supplier is ready.")).requestAttemptId).toBe(target.attemptId);
  expect((await ask("Supplier quote?", "Accept the supplier's quote for $120?", target)).requestAttemptId).toBe(target.attemptId);
  await f.worker().tick();
  expect(ctx.fakeSlack.posted).toHaveLength(1);
  expect(ctx.fakeSlack.posted[0]!.text).toContain("Supplier quote?");
  const changed = await ask("Revised quote", "The supplier now charges $150.", target);
  expect(changed.requestThreadId).toBe(target.threadId);
  expect(changed.requestAttemptId).not.toBe(target.attemptId);
  await f.worker().tick();
  expect(ctx.fakeSlack.posted).toHaveLength(2);
  expect(ctx.fakeSlack.posted[1]!.threadTs).toBeTruthy();
});

it("starts at opt-in, serializes concurrent deliveries, preserves distinct messages and updates the exact decision", async () => {
  const f = await setup();
  await f.thread("Historical");
  await f.enable();
  const request = await f.thread("Publish <@U123>?", true);
  await f.follow(request.id, "Second message");
  await Promise.all([f.worker().tick(), f.worker().tick()]);
  const [mirror] = await ctx.db.select().from(slackInboxMirrors);
  expect(ctx.fakeSlack.posted).toHaveLength(2);
  expect(ctx.fakeSlack.posted[0]).toMatchObject({ channel: "D_INSTALLER", threadTs: undefined });
  const [attempt] = await ctx.db.select().from(requestThreadAttempts);
  expect(ctx.fakeSlack.posted[0]!.text).toContain("Publish &lt;@U123&gt;?");
  expect(ctx.fakeSlack.posted[0]!.text).toContain(`attempt=${attempt!.id}&revision=${f.review.revisionId}`);
  expect(ctx.fakeSlack.posted[1]!.threadTs).toBe(mirror!.rootTs);
  await ctx.db.update(requestThreadAttempts).set({ status: "accepted", closedAt: new Date() }).where(eq(requestThreadAttempts.id, attempt!.id));
  await f.worker().tick();
  expect(ctx.fakeSlack.updates).toEqual([expect.objectContaining({ ts: mirror!.rootTs, text: expect.stringContaining("Decision accepted") })]);
});

it("recovers a remote acceptance after a timeout without posting a second root", async () => {
  const f = await setup();
  await f.enable();
  const thread = await f.thread("First");
  await f.follow(thread.id, "Follow up");
  const broken = { ...ctx.services.channels, postSlackInboxMessage: async (...args: Parameters<typeof ctx.services.channels.postSlackInboxMessage>) => {
    await ctx.services.channels.postSlackInboxMessage(...args);
    throw new Error("connection closed before receipt");
  } };
  await f.worker(broken).tick();
  expect(ctx.fakeSlack.posted).toHaveLength(1);
  await ctx.db.update(slackInboxDeliveries).set({ nextAt: new Date(0) }).where(eq(slackInboxDeliveries.state, "uncertain"));
  await f.worker().tick();
  expect(ctx.fakeSlack.posted).toHaveLength(2);
  expect(ctx.fakeSlack.posted[1]!.threadTs).toBeDefined();
});

it("excludes private, self-authored, closed-before-delivery and opted-out messages", async () => {
  const f = await setup();
  await f.enable();
  const [other] = await ctx.db.insert(users).values({ id: newId(), slug: "other", displayName: "Other", avatarSeed: "Other" }).returning();
  await f.thread("Other's private thread", false, other!.id);
  const own = await f.thread("Pending decision", true);
  await ctx.db.update(requestThreadAttempts).set({ status: "cancelled", closedAt: new Date() });
  await ctx.db.transaction(tx => appendRequestMessage(tx, f.company.id, own.id, {
    sender: { kind: "user", id: ctx.operator.id, role: "Owner", team: null }, body: "Mine", deliveryKey: newId(),
  }));
  await f.worker().tick();
  expect(ctx.fakeSlack.posted).toHaveLength(0);
  await f.thread("Another team notification");
  await ctx.db.update(slackInboxPreferences).set({ enabled: false });
  await f.worker().tick();
  expect(ctx.fakeSlack.posted).toHaveLength(0);
});

it("rechecks the verified identity and private mail visibility when the worker restarts", async () => {
  const f = await setup();
  await f.enable();
  const mail = await ctx.services.mail.compose(f.company.id, ctx.operator.id, { agentId: f.agent.id, subject: "Custom team", body: "Hello", deliveryKey: newId() });
  for (const [body, mailKind] of [["Public reply", "final"], ["Internal note", "internal"]] as const) {
    await ctx.db.insert(taskComments).values({ id: newId(), taskId: mail.id, companyId: f.company.id,
      authorKind: "agent", authorId: f.agent.id, mailKind, body });
  }
  await f.worker().tick();
  expect(ctx.fakeSlack.posted.map(x => x.text)).toEqual([expect.stringContaining("Public reply")]);
  await f.thread("New private information");
  await ctx.db.update(chatIdentityLinks).set({ status: "revoked" }).where(eq(chatIdentityLinks.userId, ctx.operator.id));
  await f.worker().tick();
  expect(ctx.fakeSlack.posted).toHaveLength(1);
  const [pref] = await ctx.db.select().from(slackInboxPreferences);
  expect(pref!.lastError).toBe("destination_unavailable");
});

it("edits the existing Slack prompt when the same decision receives its authored wording", async () => {
  const f = await setup();
  await f.enable();
  const thread = await f.thread("Waiting for your review", true);
  await f.worker().tick();
  const [open] = await ctx.db.select().from(requestThreadAttempts);
  await ctx.db.transaction(async tx => {
    const updated = await appendRequestMessage(tx, f.company.id, thread.id, { deliveryKey: newId(), body: "Please review the findings",
      sender: { kind: "agent", id: f.agent.id, role: "Content lead", team: null } });
    await tx.update(requestThreadAttempts).set({ messageId: updated.id }).where(eq(requestThreadAttempts.id, open!.id));
  });
  await f.worker().tick();
  expect(ctx.fakeSlack.posted).toHaveLength(1);
  expect(ctx.fakeSlack.updates).toEqual([expect.objectContaining({ text: expect.stringContaining("Please review the findings") })]);
});

it("delivers a newly assigned task without opening Inbox or waking an agent, and skips older assignments", async () => {
  const f = await setup();
  const task = (title: string) => createTask(ctx, f.company.id, { title, assignee: { kind: "user", id: ctx.operator.id }, status: "todo" });
  await task("Before Slack");
  await f.enable();
  await task("Review the budget");
  await ctx.db.insert(accessRequests).values({ id: newId(), companyId: f.company.id, account: "Custom archive",
    purpose: "Read the source material", origins: ["https://example.test"], requestedByKind: "agent", requestedById: f.agent.id });
  const wakes = await ctx.db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests);
  await ctx.services.slackInboxWorker.tick();
  expect(ctx.fakeSlack.posted.map(p => p.text)).toEqual(expect.arrayContaining([
    expect.stringContaining("Review the budget"), expect.stringContaining("Connect Custom archive"),
  ]));
  expect(ctx.fakeSlack.posted).toHaveLength(2);
  expect(await ctx.db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests)).toEqual(wakes);
  await ctx.request("GET", `/api/v1/companies/${f.company.id}/mailbox/conversations`);
  await ctx.services.slackInboxWorker.tick();
  expect(ctx.fakeSlack.posted).toHaveLength(2);
});

it("delivers shared and personal messages to the right DMs and isolates another organization", async () => {
  const f = await setup();
  await f.enable();
  const [person] = await ctx.db.insert(users).values({ id: newId(), slug: "member", displayName: "Member", avatarSeed: "member" }).returning();
  const [principal] = await ctx.db.insert(chatExternalPrincipals).values({ id: newId(), companyId: f.company.id, provider: "slack", providerAccountId: "T_WORKSPACE", externalId: "U_SECOND" }).returning();
  await ctx.db.insert(chatIdentityLinks).values({ id: newId(), companyId: f.company.id, userId: person!.id, endpointId: f.destination.endpointId,
    principalId: principal!.id, status: "linked", confirmedAt: new Date() });
  await ctx.db.insert(slackInboxPreferences).values({ ...f.destination, generation: newId(), userId: person!.id, memberId: "U_SECOND", dmId: "D_SECOND" });
  const another = await createCompany(ctx, { name: "Other", slug: "other" });
  await createRequestThread(ctx.db, { companyId: another.id, subject: "Other organization", source: { kind: "notice", id: newId() },
    message: { body: "Other organization's budget", sender: { kind: "system", id: null, role: "System", team: null }, deliveryKey: newId() },
    readCapability: "company:read" });
  await f.thread("Shared message");
  await f.thread("For the second member", false, person!.id);
  await f.worker().tick();
  expect(ctx.fakeSlack.posted).toHaveLength(3);
  expect(ctx.fakeSlack.posted.filter(p => p.channel === "D_INSTALLER").map(p => p.text)).toEqual([expect.stringContaining("Shared message")]);
  expect(ctx.fakeSlack.posted.filter(p => p.channel === "D_SECOND").map(p => p.text)).toEqual([expect.stringContaining("Shared message"), expect.stringContaining("For the second member")]);
});
