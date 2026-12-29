import { requestedInteraction, seedApproval } from "../support/decisions";
import { and, desc, eq, sql } from "drizzle-orm";
import { ConfirmationPayload } from "@hindsightai/shared";
import { agentWakeupRequests, newId, requestThreads, supervisorActions, requestThreadSources, taskActivity, taskInteractions, tasks, users } from "@hindsightai/db";
import { boundAgent, createCompany, createTask, hireAgent, startRun } from "../support/fixtures";
import { createMailboxService } from "../../src/services/mailbox";
import { retryBlockedReviewHandoff } from "../../src/services/review-handoff-recovery-budget";
import { recoverReviewHandoffs } from "../../src/services/recover-review-handoffs";
import { createRequestThreadReconciler } from "../../src/services/reconcile-request-threads";
import { silentLog, createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "request_thread_reconciliation" }); });
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

it("bootstraps independent pending decisions from tasks and interactions, skipping a closed approval", async () => {
  const company = await createCompany(ctx);
  const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Producer" });
  const task = await createTask(ctx, company.id, { title: "Pilot", assignee: { kind: "agent", id: agent.id } });
  const old = await ctx.services.interactions.requestFromAgent(company.id, agent.id, task.id, null, { title: "Closed approval" }).then(requestedInteraction);
  await ctx.db.update(taskInteractions).set({ status: "accepted", resolvedAt: new Date() }).where(eq(taskInteractions.id, old.id));
  const ask = (title: string) => ctx.services.interactions.ask(company.id, agent.id, task.id, null, {
    kind: "questions", title,
    payload: { questions: [{ id: "answer", prompt: title, options: [], required: true, allowOther: true, selectionMode: "single" }] },
  });
  const first = await ask("Which voice?");
  const second = await ask("Which audience?");
  const endpoint = `/api/v1/companies/${company.id}/mailbox/conversations`;
  const list = async () => {
    const result = await ctx.request("GET", endpoint);
    const json = await result.json();
    expect(result.status, JSON.stringify(json)).toBe(200);
    return json;
  };
  const { inbox, waiting, browsers, interactions, wakes } = ctx.services;
  const reconciler = createRequestThreadReconciler({
    db: ctx.db, mailbox: createMailboxService(ctx.db, inbox, waiting, browsers), interactions, wakes, log: silentLog,
  });
  await reconciler.reconcile({ companyId: company.id, userId: ctx.operator.id, role: "owner" }, 1);
  const interrupted = await ctx.db.select().from(requestThreadSources).where(eq(requestThreadSources.companyId, company.id));
  expect(interrupted.filter((row) => row.sourceKind === "interaction")).toHaveLength(1);
  const fallback = await (await ctx.request("GET", `/api/v1/companies/${company.id}/mailbox`)).json();
  expect(fallback.needsActionCount).toBe(2);
  const initial = await list();
  expect(initial.aliases).toEqual(expect.objectContaining({
    [`question:${first.id}`]: expect.any(String), [`question:${second.id}`]: expect.any(String),
  }));
  expect(initial.aliases[`question:${first.id}`]).not.toBe(initial.aliases[`question:${second.id}`]);
  expect(initial.aliases[`question:${old.id}`]).toBeUndefined();
  const path = `${endpoint}/${initial.aliases[`question:${first.id}`]}`;
  const source = await (await ctx.request("GET", path)).json();
  const recorded = ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: source.currentAttemptId, body: "Compare the lower voice." });
  const [result] = await Promise.all([recorded, list(), list()]);
  expect(result.status).toBe(200);
  expect(await (await ctx.request("GET", path)).json()).toMatchObject({ needsAction: false, currentAttemptId: null });
  const added = await ask("Which language?");
  const latest = await list();
  expect(latest.aliases[`question:${added.id}`]).toEqual(expect.any(String));
  const mappings = await ctx.db.select().from(requestThreadSources).where(eq(requestThreadSources.companyId, company.id));
  expect(mappings.filter((row) => row.sourceKind === "interaction")).toHaveLength(3);
});

it("queues one correction of a legacy block and keeps the Gopher access decision on the same thread", async () => {
  const company = await createCompany(ctx);
  const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Producer" });
  const task = await createTask(ctx, company.id, { title: "Check retention", assignee: { kind: "agent", id: agent.id } });
  const trust = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:request"] });
  expect(trust.status).toBe(200);
  const run = await startRun(ctx, company.id, agent.id, task.id);
  const key = boundAgent(agent.apiKey.token, run.id);
  const block = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, {
    reason: "I need the person to sign in to Gopher in Studio.",
    needsPerson: true,
  }, key);
  expect(block.status).toBe(200);
  const [source] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id));
  expect(source).toMatchObject({ status: "pending", payload: { fromBlock: true } });

  const mailbox = `/api/v1/companies/${company.id}/mailbox`;
  const endpoint = `${mailbox}/conversations`;
  const [first, second] = await Promise.all([ctx.request("GET", endpoint), ctx.request("GET", endpoint)]);
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  const threadId = (await first.json()).aliases[`question:${source!.id}`];
  expect((await second.json()).aliases[`question:${source!.id}`]).toEqual(threadId);
  const path = `${endpoint}/${threadId}`;
  const fallback = await (await ctx.request("GET", path)).json();
  expect(fallback).toMatchObject({ needsAction: true, currentAttemptId: expect.any(String), source: { kind: "interaction", id: source!.id } });
  const receipts = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, company.id), sql`${agentWakeupRequests.payload}->'legacyRequests'->0->>'interactionId' = ${source!.id}`));
  expect(receipts).toHaveLength(1);
  expect(receipts[0]?.payload).toMatchObject({ legacyRequests: [{ threadId, sourceTaskId: task.id, interactionId: source!.id }] });

  const access = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    account: "Gopher",
    purpose: "Review watch time on the pilot video.",
    origins: ["https://studio.youtube.com"],
    target: { resourceId: "@gopher", name: "Gopher" },
    draft: { threadId, subject: "Connect the Gopher channel", body: "Choose Gopher in Studio so I can review retention.", deliveryKey: crypto.randomUUID() },
  }, key);
  expect(access.status, await access.clone().text()).toBe(201);
  const request = await access.json();
  expect(request.requestThreadId).toBe(threadId);
  const updated = await (await ctx.request("GET", path)).json();
  expect(updated).toMatchObject({ sourceTaskId: task.id, source: { kind: "access_request", id: request.id }, needsAction: true });
  expect(updated.messages.map((message: { attempt: { status: string } }) => message.attempt.status)).toEqual(["cancelled", "open"]);
  const list = await (await ctx.request("GET", endpoint)).json();
  expect(list.aliases).toMatchObject({ [`question:${source!.id}`]: threadId, [`access_request:${request.id}`]: threadId });
  const count = await (await ctx.request("GET", mailbox)).json();
  expect(count.needsActionCount).toBe(1);
  const stopped = await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { status: "cancelled" });
  expect(stopped.status).toBe(200);
  expect(await (await ctx.request("GET", path)).json()).toMatchObject({ currentAttemptId: null, needsAction: false });
  expect((await (await ctx.request("GET", mailbox)).json()).needsActionCount).toBe(0);
});

it("delivers the lead’s setup message on the original decision, including after it was imported", async () => {
  const company = await createCompany(ctx);
  const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Producer" });
  const task = await createTask(ctx, company.id, { title: "Connect video hosting", assignee: { kind: "agent", id: agent.id } });
  const setup = await ctx.db.transaction(tx => ctx.services.interactions.raiseSetupWithin(tx, company.id, task.id, {
    kind: "confirmation", title: task.title, payload: ConfirmationPayload.parse({ prompt: "Connect a tool for video hosting." }),
  }));
  const endpoint = `/api/v1/companies/${company.id}/mailbox/conversations`;
  const list = async () => (await ctx.request("GET", endpoint)).json();
  const id = (await list()).aliases[`question:${setup.id}`];
  // An older install already has the thread but never asked its lead to author it.
  await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, company.id));
  await ctx.db.delete(requestThreadSources).where(and(eq(requestThreadSources.threadId, id), eq(requestThreadSources.sourceKind, "legacy_authoring")));
  await Promise.all([list(), list()]);
  const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, company.id), sql`${agentWakeupRequests.payload} ? 'legacyRequests'`));
  expect(wakes).toHaveLength(1);
  const detail = async () => (await ctx.request("GET", endpoint + "/" + id)).json();
  const original = await detail();
  expect((await ctx.request("PUT", endpoint + "/" + id + "/read", { messageId: original.messages[0].id })).status).toBe(204);
  expect((await detail()).unread).toBe(false);
  expect(wakes[0]).toMatchObject({ agentId: agent.id, payload: { legacyRequests: [{ authorAttemptId: original.currentAttemptId }] } });
  const draft = { subject: "Connect your YouTube channel", body: "Hi boss, please sign in with the Google account for your channel so we can upload your videos.", authorAttemptId: original.currentAttemptId, deliveryKey: newId() };
  const run = await startRun(ctx, company.id, agent.id, task.id);
  const key = boundAgent(agent.apiKey.token, run.id);
  const send = (body: typeof draft) => ctx.request("POST", `/api/v1/agents/me/request-threads/${id}/messages`, body, key);
  expect((await send(draft)).status).toBe(201);
  expect((await send(draft)).status).toBe(201);
  const authored = await detail();
  expect(authored.messages).toHaveLength(1);
  expect(authored).toMatchObject({ unread: true, subject: draft.subject, currentAttemptId: original.currentAttemptId, actions: original.actions,
    messages: [{ body: draft.body, sender: { kind: "agent", id: agent.id }, attempt: { id: original.currentAttemptId } }] });
  expect((await send({ ...draft, deliveryKey: newId() })).status).toBe(409);
});

it.each([false, true])("reconciles a setup pair with prior question conversion=%s and keeps private decisions with their recipient", async (convertFirst) => {
  const company = await createCompany(ctx);
  const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Producer" });
  const task = await createTask(ctx, company.id, { title: "Set up Studio", assignee: { kind: "agent", id: agent.id } });
  const actor = { companyId: company.id, userId: ctx.operator.id, role: "owner" as const };
  const setup = await ctx.db.transaction((tx) => ctx.services.interactions.raiseSetupWithin(tx, company.id, task.id, {
    kind: "confirmation", title: "Can we use Studio?", payload: ConfirmationPayload.parse({ prompt: "Install Studio?" }),
  }));
  const prior = convertFirst ? await ctx.services.mailboxConversations.list(actor) : null;
  const access = (await ctx.db.transaction((tx) => ctx.services.accessRequests.raiseWithin(tx, company.id,
    { account: "Studio", purpose: "Track retention", origins: ["https://studio.youtube.com"] }, null, { taskId: task.id })))!;
  const privateMail = await (await ctx.request("POST", `/api/v1/companies/${company.id}/mailbox/threads`, {
    agentId: agent.id, subject: "Private pilot", body: "Review my outline", deliveryKey: newId(),
  })).json();
  const privateAsk = await ctx.services.interactions.ask(company.id, agent.id, privateMail.id, null, {
    kind: "confirmation", title: "May I use your outline?", payload: ConfirmationPayload.parse({ prompt: "Use the outline?" }),
  });
  const guest = newId();
  await ctx.db.insert(users).values({ id: guest, slug: "second-reader", displayName: "Second reader", avatarSeed: "second-reader" });
  const conversations = ctx.services.mailboxConversations;
  const forUser = (userId: string) => conversations.list({ companyId: company.id, userId, role: "owner" });
  const list = await forUser(ctx.operator.id);
  const setupThread = list.aliases?.[`question:${setup.id}`];
  expect(setupThread).toEqual(expect.any(String));
  expect(list.aliases?.[`access_request:${access.id}`]).toBe(setupThread);
  expect(list.aliases?.[setup.id]).toBe(setupThread);
  if (convertFirst) {
    const old = prior!.aliases![`question:${setup.id}`]!;
    expect(old).not.toBe(setupThread);
    expect(list.items.find((item) => item.id === old)).toMatchObject({ needsAction: false });
  }
  expect(list.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: privateMail.id, kind: "private" })]));
  const privateId = list.aliases?.[`question:${privateAsk.id}`];
  expect(privateId).toEqual(expect.any(String));
  const visible = await forUser(guest);
  expect(visible.aliases?.[`question:${privateAsk.id}`]).toBeUndefined();
  expect(visible.items.map((item) => item.id)).not.toContain(privateMail.id);
  expect(await conversations.detail({ companyId: company.id, userId: guest, role: "owner" }, privateId!)).toBeNull();
});

it("opens one new turn if a task is assigned back to its previous recipient", async () => {
  const company = await createCompany(ctx);
  const firstUser = ctx.operator.id;
  const otherUser = newId();
  await ctx.db.insert(users).values({ id: otherUser, slug: "second-assignee", displayName: "Second assignee", avatarSeed: "second" });
  const task = await createTask(ctx, company.id, { title: "Check the address", assignee: { kind: "user", id: firstUser } });
  const actor = { companyId: company.id, userId: firstUser, role: "owner" as const };
  const list = () => ctx.services.mailboxConversations.list(actor);
  const original = await list();
  const threadId = original.aliases?.[`task:${task.id}`];
  expect(threadId).toEqual(expect.any(String));
  const detail = () => ctx.services.mailboxConversations.detail(actor, threadId!);
  const first = await detail();
  expect(first).toMatchObject({ currentAttemptId: expect.any(String), unread: true });
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${threadId}`;
  const messageId = first && first.kind === "request" && first.messages[0]?.id;
  expect((await ctx.request("PUT", path + "/read", { messageId })).status).toBe(204);
  const assign = (id: string) => ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { assignee: { kind: "user", id } });
  // A transaction can start earlier and take its turn on the task after the move to the other user.
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select now()`);
    expect((await assign(otherUser)).status).toBe(200);
    expect(await detail()).toMatchObject({ currentAttemptId: null, unread: false, inactiveTaskNotice: true });
    const other = await ctx.services.mailboxConversations.list({ ...actor, userId: otherUser });
    expect(other.aliases?.[`task:${task.id}`]).toEqual(expect.any(String));
    expect(other.aliases?.[`task:${task.id}`]).not.toBe(threadId);
    await ctx.services.tasks.patch(company.id, task.id, { assignee: { kind: "user", id: firstUser } },
      { kind: "user", id: firstUser }, { reviewRequest: true, transaction: tx });
  });
  const [lastAssignment] = await ctx.db.select({ data: taskActivity.data }).from(taskActivity)
    .where(and(eq(taskActivity.taskId, task.id), eq(taskActivity.kind, "assigned")))
    .orderBy(desc(taskActivity.createdAt), desc(taskActivity.id)).limit(1);
  expect(lastAssignment?.data).toMatchObject({ after: { kind: "user", id: firstUser } });
  await Promise.all([list(), list()]);
  const again = await detail();
  expect(again).toMatchObject({ currentAttemptId: expect.any(String), unread: true, needsAction: true });
  expect(again && again.kind === "request" && again.currentAttemptId).not.toBe(first && first.kind === "request" && first.currentAttemptId);
  expect(again?.messages).toHaveLength(2);
});

it("keeps a stalled agent with no outstanding question out of the boss's inbox", async () => {
  const company = await createCompany(ctx);
  const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Editor" });
  const task = await createTask(ctx, company.id, { title: "Choose the audience", assignee: { kind: "agent", id: agent.id } });
  await ctx.runtime.blockers.block(null, { companyId: company.id, taskId: task.id, cause: "awaiting_reply", params: { agent: "Editor" } });
  const actor = { companyId: company.id, userId: ctx.operator.id, role: "owner" as const };
  expect((await ctx.services.mailboxConversations.list(actor)).items).toHaveLength(0);
  expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/mailbox`)).json()).toMatchObject({ needsActionCount: 0 });
});

it("resumes a review handoff after an acknowledgment and task completion without publishing a decision", async () => {
  const company = await createCompany(ctx);
  const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Researcher" });
  const task = await createTask(ctx, company.id, { title: "Review the proposal", assignee: { kind: "agent", id: agent.id } });
  const revisionId = newId();
  const request = await ctx.db.transaction(async tx => {
    const legacy = await seedApproval(ctx, tx, company.id, task.id, {
      title: "Approve the proposal", decisionKey: "proposal", revisionId,
    }, { kind: "agent", id: agent.id });
    return ctx.services.interactions.publishExistingReviewWithin(tx, company.id, agent.id, legacy, {
      subject: "Review the proposal", body: "Is this acceptable?", deliveryKey: newId(),
    }, {});
  });
  const threadId = request.requestThreadId!;
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${threadId}`;
  const detail = async () => (await ctx.request("GET", path)).json();
  const attemptId = (await detail()).currentAttemptId;
  const reply = await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: attemptId, intent: "question", body: "Which assumptions?" });
  expect(reply.status).toBe(200);
  const { messageId } = await reply.json();
  const update = await ctx.request("POST", `/api/v1/agents/me/request-threads/${threadId}/messages`, {
    subject: "Review the proposal", body: "Done.", deliveryKey: newId(),
  }, { Authorization: `Bearer ${agent.apiKey.token}` });
  expect(update.status).toBe(201);
  await ctx.db.update(agentWakeupRequests).set({ status: "done", resolvedAt: new Date() }).where(eq(agentWakeupRequests.agentId, agent.id));
  await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.id, task.id));
  const later = new Date(Date.now() + 20 * 60_000);
  // Hold the first transaction after it inserts the recovery wake. A second worker sees
  // the handoff as eligible until commit, and must skip the claim that the first holds.
  let inserted!: () => void;
  let release!: () => void;
  const wakeInserted = new Promise<void>(resolve => { inserted = resolve; });
  const mayCommit = new Promise<void>(resolve => { release = resolve; });
  const firstWorker = recoverReviewHandoffs(ctx.db, {
    async enqueue(tx, input) {
      const result = await ctx.services.wakes.enqueue(tx, input);
      inserted();
      await mayCommit;
      return result;
    },
  }, later);
  try {
    await Promise.race([wakeInserted, firstWorker]);
    await recoverReviewHandoffs(ctx.db, ctx.services.wakes, later);
  } finally {
    release();
    await firstWorker;
  }
  const recoveryWakes = () => ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, agent.id),
    sql`(${agentWakeupRequests.idempotencyKey} like '%review-handoff:%' or ${agentWakeupRequests.idempotencyKey} like ${"%request-thread-reply:" + messageId + ":2"})`)).orderBy(agentWakeupRequests.createdAt, agentWakeupRequests.id);
  const recovered = await recoveryWakes();
  expect(recovered).toHaveLength(1);
  expect(recovered[0]).toMatchObject({ taskId: null, payload: { requestThreadReplies: [{ threadId, attemptId, messageId, revisionId, intent: "question" }] } });
  // A pending recovery stays booked no matter how long another poll waits.
  const nextPoll = new Date(later.getTime() + 30 * 60_000);
  await ctx.services.requestThreadMutations.retryDeliveries(nextPoll);
  expect(await recoveryWakes()).toHaveLength(1);
  // A completed recovery permits one later retry, keyed to the recovery it replaces.
  await ctx.db.update(agentWakeupRequests).set({ status: "done", resolvedAt: later }).where(eq(agentWakeupRequests.id, recovered[0]!.id));
  await Promise.all(Array.from({ length: 4 }, () => ctx.services.requestThreadMutations.retryDeliveries(nextPoll)));
  const retried = await recoveryWakes();
  expect(retried).toHaveLength(2);
  expect(retried[1]).toMatchObject({ status: "pending", idempotencyKey: expect.stringContaining(`review-handoff:${messageId}:${recovered[0]!.id}`) });
  expect(await detail()).toMatchObject({ currentAttemptId: null, needsAction: false });
  await ctx.db.update(agentWakeupRequests).set({ status: "done", resolvedAt: nextPoll }).where(eq(agentWakeupRequests.id, retried[1]!.id));
  // Old releases also retried refused deliveries through the command scheduler.
  await ctx.db.update(agentWakeupRequests).set({ idempotencyKey: `question_answered:${agent.id}:-:request-thread-reply:${messageId}:2` })
    .where(eq(agentWakeupRequests.id, retried[1]!.id));
  // Simulate an upgrade with historical deliveries but no persisted counter.
  await ctx.db.update(requestThreads).set({ handoff: sql`${requestThreads.handoff} - 'recovery'` }).where(eq(requestThreads.id, threadId));
  const exhaustedAt = new Date(nextPoll.getTime() + 20 * 60_000);
  await Promise.all([recoverReviewHandoffs(ctx.db, ctx.services.wakes, exhaustedAt), recoverReviewHandoffs(ctx.db, ctx.services.wakes, exhaustedAt)]);
  const check = async () => (await ctx.db.select().from(requestThreads).where(eq(requestThreads.id, threadId)))[0]!.handoff!.recovery!;
  const blocked = await check();
  expect(blocked).toMatchObject({ deliveries: 2, ownerMessageId: messageId, agentId: agent.id, blocked: { reason: "no_disposition" } });
  const receipt = await ctx.db.select().from(supervisorActions).where(eq(supervisorActions.cause, "review_handoff_exhausted"));
  expect(receipt).toHaveLength(1);
  expect(receipt[0]?.params.blockId).toBe(blocked.blocked!.id);
  expect(await recoveryWakes()).toHaveLength(2);
  expect(await detail()).toMatchObject({ currentAttemptId: null, needsAction: false });
  const token = { companyId: company.id, threadId, expectedAttemptId: attemptId, expectedOwnerMessageId: messageId, expectedBlockId: blocked.blocked!.id };
  expect(await retryBlockedReviewHandoff(ctx.db, token, true)).toBe(true);
  expect(await check()).toEqual(blocked);
  const resets = await Promise.all([retryBlockedReviewHandoff(ctx.db, token), retryBlockedReviewHandoff(ctx.db, token)]);
  expect(resets.sort()).toEqual([false, true]);
  await recoverReviewHandoffs(ctx.db, ctx.services.wakes, exhaustedAt);
  expect(await recoveryWakes()).toHaveLength(3);
  expect((await check()).deliveries).toBe(1);
  const withdrawn = await ctx.request("POST", `/api/v1/agents/me/request-threads/${threadId}/messages`, {
    subject: "Review the proposal", body: "This proposal was withdrawn.", deliveryKey: newId(),
    disposition: "withdrawn", expectedAttemptId: attemptId, expectedOwnerMessageId: messageId,
  }, { Authorization: `Bearer ${agent.apiKey.token}` });
  expect(withdrawn.status, await withdrawn.clone().text()).toBe(201);
  const closed = await detail();
  expect(closed.waitingReason).toBeFalsy();
  expect(closed.messages.at(-1)?.body).toBe("This proposal was withdrawn.");
});
