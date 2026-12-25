import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agents, agentWakeupRequests, newId, runs, taskComments, requestThreadAttempts, requestThreadMessages, requestThreads, users } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { asAgent, boundAgent, createCompany, createTask, createTeam, hireAgent, startRun, finishRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { appendRequestMessage, createRequestThread, createRequestThreadReads } from "../../src/repos/request-threads";
import { projectMailbox } from "../../src/services/mailbox";
import type { Inbox, WaitingQueue } from "@hindsightai/shared";

it("counts distinct decisions, merges a setup sign-in, and separates warnings", () => {
  const question = (id: string, setup: boolean) => ({ kind: "question", task: { id: "task" }, interaction: { id, payload: { setup } }, since: "2026-12-01" });
  const decisions = [question("one", true), question("two", false), { kind: "access_request", request: { id: "login", taskId: "task" } }, { kind: "budget_incident", since: "2026-12-01", incident: { id: "budget", thresholdKind: "warn" } }];
  const inbox = { decisions, items: [], unreadCount: 0 } as unknown as Inbox;
  const result = projectMailbox(inbox, {groups: [], changeRequestedTaskIds: []} satisfies WaitingQueue);
  expect(result.needsActionCount).toBe(2);
  expect(result.rows.find(row => row.key === "question:one")?.access?.id).toBe("login");
  expect(result.rows.find(row => row.key === "budget_incident:budget")?.view).toBe("updates");
});

describe("request conversations", () => {
  let ctx: TestContext;
  beforeAll(async () => { ctx = await createTestContext({}, { runtime: "manual" }); });
  afterAll(() => ctx?.close());
  beforeEach(() => ctx.reset());

  it("keeps fallback work until the same agent has returned that precise revision", async () => {
    const company = await createCompany(ctx);
    const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Inspector" });
    await ctx.db.update(agents).set({ title: "Inspector" }).where(eq(agents.id, agent.id));
    const task = await createTask(ctx, company.id, { requireAcceptance: true, title: "Safety checklist", assignee: { kind: "agent", id: agent.id } });
    const team = await createTeam(ctx, company.id, { name: "Inspections", slug: "inspections" });
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
    const run = await startRun(ctx, company.id, agent.id, task.id);
    const auth = boundAgent(agent.apiKey.token, run.id);
    const review = async (body: string, binding = {}) => {
      const response = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/request-review`, {
        summary: "Inspect the checklist.", draft: { deliveryKey: newId(), subject: "Inspection", body, ...binding },
      }, auth);
      expect(response.status, await response.clone().text()).toBe(200);
      return (await response.json()).requestThreadId as string;
    };
    const firstDoc = await ctx.services.documents.create(company.id, { ownerKind: "task", ownerId: task.id, key: "annual", title: "Annual checklist", body: "First list" }, {kind:"user",id:ctx.operator.id});
    const threadId = await review("Ready for inspection.", {revisionId:firstDoc.currentRevisionId});
    const base = `/api/v1/companies/${company.id}/mailbox`;
    const path = `${base}/conversations/${threadId}`;
    const read = async () => {
      const detail = await (await ctx.request("GET", path)).json();
      expect((await ctx.request("PUT", path + "/read", { messageId: detail.messages.at(-1).id })).status).toBe(204);
      return detail;
    };
    const initial = await read();
    const answer = await ctx.request("POST", path + "/reply", { expectedAttemptId: initial.currentAttemptId, deliveryKey: newId(), shownRevisionId: firstDoc.currentRevisionId,
      body: "Please include the annual checklist.", intent: "feedback" });
    expect(answer.status).toBe(200);
    const messageId = (await answer.json()).messageId;
    const started = await ctx.request("POST", `/api/v1/agents/me/request-threads/${threadId}/messages`, {
      subject: "Inspection", body: "I will include it.", deliveryKey: newId(), beginRework: true,
      expectedOwnerMessageId: messageId, expectedAttemptId: initial.currentAttemptId,
    }, auth);
    expect(started.status, await started.clone().text()).toBe(201);
    const { reviewAlreadyReturned } = await import("../../src/repos/wakes");
    const wake = (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId,task.id)))
      .find(w => w.reason === "commented" && w.payload.sentBack)!;
    expect(wake).toBeDefined();
    expect(await reviewAlreadyReturned(ctx.db, wake)).toBe(false);
    const doc = await ctx.services.documents.revise(company.id, firstDoc.id, { body:"Updated list" }, {kind:"user",id:ctx.operator.id});
    expect(await review("The annual checklist applies.", { revisionId: doc.currentRevisionId, threadId, expectedAttemptId: initial.currentAttemptId, expectedOwnerMessageId: messageId })).toBe(threadId);
    expect(await reviewAlreadyReturned(ctx.db, wake)).toBe(true);
    expect(await reviewAlreadyReturned(ctx.db, { ...wake, coalescedCount: 1 })).toBe(false);
    expect(await reviewAlreadyReturned(ctx.db, { ...wake, payload: { ...wake.payload, requestThreadReplies: [{ ...(wake.payload.requestThreadReplies as object[])[0], messageId: newId() }] } })).toBe(false);
  });

  it("projects the responsible turn and counts the same request once across read and delivery transitions", async () => {
    const company = await createCompany(ctx);
    const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Inspector" });
    await ctx.db.update(agents).set({ title: "Inspector" }).where(eq(agents.id, agent.id));
    const task = await createTask(ctx, company.id, { requireAcceptance: true, title: "Safety checklist", assignee: { kind: "agent", id: agent.id } });
    const team = await createTeam(ctx, company.id, { name: "Inspections", slug: "inspections" });
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
    const run = await startRun(ctx, company.id, agent.id, task.id);
    const auth = boundAgent(agent.apiKey.token, run.id);
    const review = async (body: string, binding = {}) => {
      const response = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/request-review`, {
        summary: "Inspect the checklist.", draft: { deliveryKey: newId(), subject: "Inspection", body, ...binding },
      }, auth);
      expect(response.status, await response.clone().text()).toBe(200);
      return (await response.json()).requestThreadId as string;
    };
    const threadId = await review("Ready for inspection.");
    const base = `/api/v1/companies/${company.id}/mailbox`;
    const path = `${base}/conversations/${threadId}`;
    const read = async () => {
      const detail = await (await ctx.request("GET", path)).json();
      expect((await ctx.request("PUT", path + "/read", { messageId: detail.messages.at(-1).id })).status).toBe(204);
      return detail;
    };
    async function expectTurn(unread: boolean, needsAction: boolean, waitingReason?: string) {
      const list = await (await ctx.request("GET", base + "/conversations")).json();
      expect(list.items).toMatchObject([{ id: threadId, unread, needsAction, waitingReason: waitingReason ?? null, ownerRole: "Inspector" }]);
      const mailbox = await (await ctx.request("GET", base)).json();
      expect(mailbox).toMatchObject({ needsActionCount: Number(needsAction) });
    }
    const initial = await read();
    await expectTurn(false, true);
    const answer = await ctx.request("POST", path + "/reply", { expectedAttemptId: initial.currentAttemptId, deliveryKey: newId(),
      body: "Which checklist applies?", intent: "question" });
    expect(answer.status).toBe(200);
    await expectTurn(false, false, "question");
    expect((await ctx.request("POST", `/api/v1/agents/me/request-threads/${threadId}/messages`, { subject: "Inspection", body: "Checking.", deliveryKey: newId() }, auth)).status).toBe(201);
    await expectTurn(true, false, "question");
    expect(await review("The annual checklist applies.", { threadId, expectedAttemptId: initial.currentAttemptId, expectedOwnerMessageId: (await answer.json()).messageId })).toBe(threadId);
    await expectTurn(true, true);
    await read();
    await expectTurn(false, true);
  });

  it("deduplicates source retries, advances read cursors, and scopes detail and attachments", async () => {
    const company = await createCompany(ctx);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Editor" });
    const task = await createTask(ctx, company.id, { title: "Review the cut", assignee: { kind: "agent", id: agent.id } });
    const askPath = `/api/v1/agents/me/tasks/${task.id}/interactions`;
    const ask = async (title: string): Promise<string> => {
      const response = await ctx.request("POST", askPath, {
        kind: "confirmation", title, payload: { prompt: title },
      }, asAgent(agent.apiKey.token));
      expect(response.status).toBe(201);
      return (await response.json()).id;
    };
    const firstSourceId = await ask("Review the cut");
    const secondSourceId = await ask("Review the music");
    const sender = { kind: "agent", id: agent.id, role: "Editor", team: null } as const;
    const message = { sender, body: "Please review the cut.", deliveryKey: newId() };
    const input = {
      companyId: company.id, ownerAgentId: agent.id, recipientUserId: null, teamId: null,
      sourceTaskId: task.id, subject: "Review the cut", readCapability: "decisions:answer",
      source: { kind: "question", id: firstSourceId }, message,
      attempt: { actions: [{ key: "accept", label: "Approve the cut", capability: "approvals:decide" }] },
    } satisfies Parameters<typeof createRequestThread>[1];
    const [first, retry] = await Promise.all([createRequestThread(ctx.db, input), createRequestThread(ctx.db, input)]);
    const second = await createRequestThread(ctx.db, {
      ...input, subject: "Review the music", source: { kind: "question", id: secondSourceId },
      message: { ...message, deliveryKey: newId() },
    });
    expect(retry.id).toBe(first.id);
    expect(second.id).not.toBe(first.id);

    const base = `/api/v1/companies/${company.id}/mailbox/conversations`;
    const detailPath = `${base}/${first.id}`;
    const list = await (await ctx.request("GET", base)).json();
    expect(list.items).toHaveLength(2);
    expect(list.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: first.id, kind: "request", unread: true }),
      expect.objectContaining({ id: second.id, kind: "request", unread: true }),
    ]));
    const { messages, currentAttemptId } = await (await ctx.request("GET", detailPath)).json();
    expect(currentAttemptId).toBeTruthy();
    expect(messages).toHaveLength(1);
    const read = { messageId: messages[0].id };
    expect((await ctx.request("PUT", `${detailPath}/read`, read)).status).toBe(204);

    const readers = createRequestThreadReads(ctx.db);
    expect(await readers.detail({ companyId: company.id, userId: ctx.operator.id, role: "owner" }, first.id)).toMatchObject({ unread: false });
    expect(await readers.detail({ companyId: company.id, userId: newId(), role: "owner" }, first.id)).toMatchObject({ unread: true });
    const form = new FormData();
    form.set("file", new File(["Cut"], "cut.txt", { type: "text/plain" }));
    const uploaded = await ctx.app.request(`/api/v1/companies/${company.id}/assets`, { method: "POST", body: form });
    expect(uploaded.status).toBe(201);
    const assetId = (await uploaded.json()).id;
    form.set("file", new File(["Notes"], "notes.txt", { type: "text/plain" }));
    const reused = await ctx.app.request(`/api/v1/companies/${company.id}/assets`, { method: "POST", body: form });
    expect(reused.status).toBe(201);
    const reusedId = (await reused.json()).id;
    const attached = await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/attachments`, { assetId: reusedId });
    expect(attached.status).toBe(201);
    const followUpInput = { ...message, body: "The cut includes a new opening.", deliveryKey: newId(), attachments: [assetId, reusedId] };
    const followUp = await ctx.db.transaction((tx) => appendRequestMessage(tx, company.id, first.id, followUpInput));
    const repeated = await ctx.db.transaction((tx) => appendRequestMessage(tx, company.id, first.id, followUpInput));
    expect(repeated.id).toBe(followUp.id);
    await expect(ctx.db.transaction((tx) => appendRequestMessage(tx, company.id, second.id, followUpInput))).rejects.toMatchObject({ status: 409 });
    await ctx.db.update(requestThreadMessages).set({ createdAt: followUp.createdAt }).where(eq(requestThreadMessages.id, messages[0].id));
    expect(await readers.detail({ companyId: company.id, userId: ctx.operator.id, role: "owner" }, first.id)).toMatchObject({ unread: true });
    expect((await ctx.request("PUT", `${detailPath}/read`, { messageId: followUp.id })).status).toBe(204);
    expect((await ctx.request("PUT", `${detailPath}/read`, read)).status).toBe(204);
    expect(await readers.detail({ companyId: company.id, userId: ctx.operator.id, role: "owner" }, first.id)).toMatchObject({ unread: false });

    const updated = await (await ctx.request("GET", detailPath)).json();
    expect(updated.messages.map((message: { id: string }) => message.id)).toEqual([messages[0].id, followUp.id]);
    await expect(ctx.db.insert(requestThreadAttempts).values({
      id: newId(), threadId: first.id, messageId: followUp.id, actions: input.attempt.actions,
    })).rejects.toMatchObject({ cause: { code: "23505", constraint_name: "request_attempt_open_uq" } });
    const attachment = updated.messages[1].attachments.find(({ filename }: { filename: string }) => filename === "cut.txt");
    const attachmentId = attachment.id;
    expect((await ctx.request("GET", `${detailPath}/attachments/${attachmentId}`)).status).toBe(200);
    const wrongPath = `/api/v1/companies/${other.id}/mailbox/conversations/${first.id}`;
    expect((await ctx.request("GET", wrongPath)).status).toBe(404);
    expect((await ctx.request("GET", `${wrongPath}/attachments/${attachmentId}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base}/${second.id}/attachments/${attachmentId}`)).status).toBe(404);
    expect((await ctx.request("PUT", `${base}/${second.id}/read`, read)).status).toBe(404);

    const contentPath = `/api/v1/assets/${assetId}/content`;
    const scopedContent = attachment.contentUrl;
    const content = await ctx.request("GET", scopedContent);
    expect(content.headers.get("cache-control")).toBe("private, no-store");
    expect(await content.text()).toBe("Cut");
    expect((await ctx.request("GET", `${wrongPath}/attachments/${attachmentId}/content`)).status).toBe(404);
    expect((await ctx.request("GET", contentPath)).status).toBe(404);
    await expect(ctx.services.attachments.content(assetId)).rejects.toMatchObject({ status: 404 });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/attachments`, { assetId })).status).toBe(404);
    expect((await ctx.request("PUT", `${detailPath}/read`)).status).toBe(400);

    const tenancy = vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("viewer");
    try {
      expect((await ctx.request("GET", detailPath)).status).toBe(404);
      expect((await ctx.request("GET", scopedContent)).status).toBe(404);
      expect((await ctx.request("PUT", `${detailPath}/read`, read)).status).toBe(404);
    } finally {
      tenancy.mockRestore();
    }
    await ctx.db.delete(requestThreads).where(eq(requestThreads.id, first.id));
    expect((await ctx.request("GET", contentPath)).status).toBe(404);
    expect(await (await ctx.request("GET", `/api/v1/assets/${reusedId}/content`)).text()).toBe("Notes");
  });

  it("delivers only addressed private answers and retries the same delivery once", async () => {
    const company = await createCompany(ctx);
    const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Editor" });
    const team = await createTeam(ctx, company.id);
    await ctx.db.update(agents).set({ teamId: team.id, harness: { kind: "claude_local", config: {} } }).where(eq(agents.id, agent.id));
    const deliveryKey = newId();
    const base = `/api/v1/companies/${company.id}/mailbox`;
    const opened = await ctx.request("POST", base + "/threads", { agentId: agent.id, subject: "Schedule", body: "Did the date change?", deliveryKey });
    expect(opened.status, await opened.clone().text()).toBe(200);
    const thread = await opened.json();
    const [turn] = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, thread.id));
    expect(turn?.mailKind).toBe("question");
    const run = await startRun(ctx, company.id, agent.id, thread.id);
    const author = { kind: "agent" as const, id: agent.id, runId: run.id };
    await ctx.services.tasks.addComment(company.id, thread.id, { body: "Internal check." }, author);
    const reply = { body: "It moved to Friday.", privateReply: { document: { title: "Schedule", body: "Friday at noon." }, intent: "final" as const, turnId: turn!.id, deliveryKey: newId() } };
    await ctx.services.tasks.addComment(company.id, thread.id, reply, author);
    await ctx.services.tasks.addComment(company.id, thread.id, reply, author);
    await expect(ctx.services.tasks.addComment(company.id, thread.id, { ...reply, privateReply: { ...reply.privateReply, deliveryKey: newId() } }, author)).rejects.toMatchObject({ status: 409 });
    const detail = await (await ctx.request("GET", base + "/conversations/" + thread.id)).json();
    expect(detail.messages[1].sharedDocument).toEqual(reply.privateReply.document);
    await expect(ctx.services.tasks.addComment(company.id, thread.id, { ...reply, privateReply: { ...reply.privateReply, document: { title: "Schedule", body: "Moved again." } } }, author)).rejects.toMatchObject({ status: 409 });
    expect(detail.messages.map((m: { body: string }) => m.body)).toEqual(["Did the date change?", "It moved to Friday."]);
  });

  it.each([false, true])("honors the private sender’s approval choice (required %s)", async requireAcceptance => {
    const company = await createCompany(ctx);
    const team = await createTeam(ctx, company.id);
    const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Inspector" });
    await ctx.db.update(agents).set({ teamId: team.id, harness: { kind: "codex_local", config: {} } }).where(eq(agents.id, agent.id));
    const turnId = newId();
    const base = `/api/v1/companies/${company.id}/mailbox`;
    const compose = { agentId: agent.id, subject: "Inspection", body: "Send the checklist for review.", deliveryKey: turnId,
      ...(requireAcceptance && { requireAcceptance }) };
    const opened = await ctx.request("POST", base + "/threads", compose);
    expect(opened.status).toBe(200);
    expect((await ctx.request("POST", base + "/threads", compose)).status).toBe(200);
    expect((await ctx.request("POST", base + "/threads", { ...compose, requireAcceptance: !requireAcceptance })).status).toBe(409);
    const thread = await opened.json();
    const run = await startRun(ctx, company.id, agent.id, thread.id);
    const auth = boundAgent(agent.apiKey.token, run.id);
    if (requireAcceptance) {
      const premature = await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${thread.id}/comments`, {
        body: "All done.", privateReply: { turnId, deliveryKey: newId(), intent: "final" },
      }, auth);
      expect(premature.status).toBe(409);
    }
    const review = await ctx.request("POST", `/api/v1/agents/me/tasks/${thread.id}/request-review`, {
      summary: "Checklist ready.", draft: { subject: "Review checklist", body: "Please check the inspection steps.", deliveryKey: newId() },
    }, auth);
    expect(review.status, await review.clone().text()).toBe(200);
    if (!requireAcceptance) {
      const result = await review.json();
      expect(result.disposition).toBe("continue");
      expect(result.requestThreadId).toBeUndefined();
      return;
    }
    const request = await (await ctx.request("GET", base + "/conversations/" + (await review.json()).requestThreadId)).json();
    expect(request.messages.map((message: { body: string }) => message.body)).toEqual(["Please check the inspection steps."]);
    const second = await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${thread.id}/comments`, {
      body: "I sent the checklist.", privateReply: { turnId, deliveryKey: newId(), intent: "final" },
    }, auth);
    expect(second.status).toBe(409);
    const home = await (await ctx.request("GET", base + "/conversations/" + thread.id)).json();
    expect(home.messages.map((message: { body: string }) => message.body)).toEqual(["Send the checklist for review."]);
    const list = await (await ctx.request("GET", base + "/conversations")).json();
    expect(list.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: thread.id,
      decisions: expect.arrayContaining([expect.objectContaining({ id: request.id, hasOpenAttempt: true })]),
    })]));
    await finishRun(ctx, run.id);
    await ctx.services.mail.recoverReplies(new Date(Date.now() + 600_000));
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, thread.id));
    expect(wakes.some(wake => wake.payload.privateReplyRecovery === turnId)).toBe(false);
    const nextId = newId();
    await ctx.request("POST", base + "/threads/" + thread.id, { body: "When is the next inspection?", deliveryKey: nextId });
    const nextRun = await startRun(ctx, company.id, agent.id, thread.id);
    const next = await ctx.services.tasks.addComment(company.id, thread.id, {
      body: "Friday.", privateReply: { turnId: nextId, intent: "final", deliveryKey: newId() },
    }, { kind: "agent", id: agent.id, runId: nextRun.id });
    expect(next.body).toBe("Friday.");
  });

  it("keeps a later unanswered question separate when the review answers the original request", async () => {
    const company = await createCompany(ctx);
    const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Inspector" });
    const team = await createTeam(ctx, company.id);
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
    const base = `/api/v1/companies/${company.id}/mailbox/threads`;
    const first = newId();
    const later = newId();
    const opened = await ctx.request("POST", base, { agentId: agent.id, subject: "Inspection", body: "Review the checklist.", deliveryKey: first, requireAcceptance: true });
    const thread = await opened.json();
    await ctx.db.update(agents).set({ harness: { kind: "codex_local", config: {} } }).where(eq(agents.id, agent.id));
    expect((await ctx.request("POST", base + "/" + thread.id, { body: "When is it due?", deliveryKey: later })).ok).toBe(true);
    const run = await startRun(ctx, company.id, agent.id, thread.id);
    const review = await ctx.request("POST", `/api/v1/agents/me/tasks/${thread.id}/request-review`, {
      summary: "Checklist ready.", draft: { subject: "Review", body: "Check the steps.", deliveryKey: newId() },
    }, boundAgent(agent.apiKey.token, run.id));
    expect(review.status, await review.clone().text()).toBe(200);
    const turns = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, thread.id));
    expect(turns.find(row => row.id === first)?.mailKind).toBe("reviewed_question");
    expect(turns.find(row => row.id === later)?.mailKind).toBe("question");
  });

  it("recovers a missing private answer using the work result and stops after three delivery attempts", async () => {
    const company = await createCompany(ctx);
    const team = await createTeam(ctx, company.id);
    const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Coordinator" });
    await ctx.db.update(agents).set({ teamId: team.id, harness: { kind: "claude_local", config: {} } }).where(eq(agents.id, agent.id));
    const turnId = newId();
    const opened = await ctx.request("POST", `/api/v1/companies/${company.id}/mailbox/threads`, {
      agentId: agent.id, subject: "Move the meeting", body: "Please move it to Friday.", deliveryKey: turnId,
    });
    expect(opened.status).toBe(200);
    const thread = await opened.json();
    const [wake] = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, thread.id));
    const run = await startRun(ctx, company.id, agent.id, thread.id);
    await finishRun(ctx, run.id);
    await ctx.db.update(runs).set({ wakeId: wake!.id, summary: "The calendar confirms Friday at 11." }).where(eq(runs.id, run.id));
    const time = Date.now();
    for (let i = 1; i <= 5; i++) {
      await ctx.db.update(agentWakeupRequests).set({ status: "done" }).where(eq(agentWakeupRequests.taskId, thread.id));
      await ctx.services.mail.recoverReplies(new Date(time + i * 360_000));
    }
    const recovery = (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, thread.id)))
      .filter(w => w.payload.privateReplyRecovery === turnId);
    expect(recovery).toHaveLength(3);
    expect(recovery[0]?.payload.savedReplyResult).toBe("The calendar confirms Friday at 11.");
    const messages = await ctx.services.mail.messages(company.id, ctx.operator.id, thread.id);
    expect(messages.filter(m => m.author?.kind === "system")).toHaveLength(1);
  });

  it("uses the source task team and keeps a private source with its original recipient", async () => {
    const company = await createCompany(ctx);
    const team = await createTeam(ctx, company.id);
    const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Editor" });
    const guestAgent = await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" });
    const otherTeam = await createTeam(ctx, company.id, { name: "News", slug: "news" });
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
    await ctx.db.update(agents).set({ teamId: otherTeam.id }).where(eq(agents.id, guestAgent.id));

    const response = await ctx.request("POST", `/api/v1/companies/${company.id}/mailbox/threads`, {
      agentId: agent.id, subject: "Private cut", body: "I have a question", deliveryKey: newId(),
    });
    expect(response.status).toBe(200);
    const privateThread = await response.json();
    const input = {
      companyId: company.id, ownerAgentId: agent.id, sourceTaskId: privateThread.id,
      subject: "Private review", readCapability: "company:read", source: { kind: "question", id: newId() },
      message: { sender: { kind: "agent", id: agent.id, role: "Editor", team: "Media Network" }, body: "Review the draft", deliveryKey: newId() },
      attempt: { actions: [{ key: "allow", label: "Allow", capability: "tools:configure" }] },
    } satisfies Parameters<typeof createRequestThread>[1];

    await expect(createRequestThread(ctx.db, input)).rejects.toMatchObject({ status: 404 });
    const recipientUserId = ctx.operator.id;
    await expect(createRequestThread(ctx.db, { ...input, recipientUserId, ownerAgentId: guestAgent.id })).rejects.toMatchObject({ status: 404 });
    const request = await createRequestThread(ctx.db, { ...input, recipientUserId });
    const otherUserId = newId();
    await ctx.db.insert(users).values({ id: otherUserId, slug: "guest", displayName: "Guest", avatarSeed: "guest" });
    const reader = { companyId: company.id, userId: otherUserId, role: "owner" as const };
    expect(await ctx.services.mailboxConversations.list(reader)).toEqual({ items: [] });
    expect(await ctx.services.mailboxConversations.detail(reader, privateThread.id)).toBeNull();
    expect(await ctx.services.mailboxConversations.detail(reader, request.id)).toBeNull();

    const owner = { ...reader, userId: recipientUserId };
    const original = await ctx.services.requestThreadReads.detail(owner, request.id);
    const messageId = original!.messages[0]!.id;
    expect(await ctx.services.requestThreadReads.message(owner, messageId)).toEqual({ threadId: request.id, body: input.message.body });
    await expect(ctx.services.requestThreadReads.message(reader, messageId)).rejects.toMatchObject({ status: 404 });
    const list = await ctx.services.mailboxConversations.list(owner);
    expect(list.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "private", id: privateThread.id, decisions: [expect.objectContaining({ id: request.id, teamSlug: team.slug, needsAction: true })] }),
    ]));
    expect(list.items.some(item => item.id === request.id)).toBe(false);
    expect(list.aliases?.[request.id]).toBe(privateThread.id);
    expect(await ctx.services.mailboxConversations.detail({ ...owner, role: "operator" }, request.id)).toMatchObject({
      actions: [], needsAction: false, sourceTaskId: privateThread.id,
    });
  });
});
