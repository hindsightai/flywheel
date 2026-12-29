import { seedApproval } from "../support/decisions";
import { appendRequestMessage, appendRequestAttempt, createRequestThread } from "../../src/repos/request-threads";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { agentWakeupRequests, newId, requestThreadAttempts, requestThreads, tasks, taskInteractions } from "@hindsightai/db";
import { createCompany, createTask, createTeam, hireAgent, startRun, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;
const enable = () => ctx.request("PATCH", "/api/v1/instance/settings/experimental", { enableAgentChat: true });

describe("a conversation with one agent", () => {
  /** A surface that is turned off should not exist, not refuse: 404, not 403. */
  it("does not exist until the instance turns it on", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string; slug: string };
    expect((await ctx.request("GET", `${base()}/chats`)).status).toBe(404);
    expect((await ctx.request("POST", `${base()}/chats/${agent.slug}`)).status).toBe(404);
    await enable();
    expect((await ctx.request("GET", `${base()}/chats`)).status).toBe(200);
  });

  it("is a task, so it has a thread, a status and an assignee from the start", async () => {
    await enable();
    const team = await createTeam(ctx, companyId);
    const agent = await hireAgent(ctx, companyId, { role: "engineer", name: "Nora", teamId: team.id });
    const chat = await (await ctx.request("POST", `${base()}/chats/${agent.slug}`)).json();
    expect(chat).toMatchObject({ identifier: "ACME-1", title: "Chat with Nora", status: "in_review", assignee: { kind: "agent", id: agent.id } });
    // The thread the conversation needs is the task's own, already there.
    expect((await ctx.request("GET", `${base()}/tasks/${chat.id}/thread`)).status).toBe(200);
    expect((await ctx.request("POST", `${base()}/tasks/${chat.id}/comments`, { body: "Hello" })).status).toBe(201);
  });

  it("binds the conversation before its first wake can reach the scheduler", async () => {
    await enable();
    const agent = await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" });
    const enqueue = ctx.services.wakes.enqueue;
    let bound: string | null | undefined;
    const spy = vi.spyOn(ctx.services.wakes, "enqueue").mockImplementation(async (tx, input) => {
      if (tx && input.taskId && input.reason === "assigned") {
        const [row] = await tx.select().from(tasks).where(eq(tasks.id, input.taskId));
        bound = row?.conversationAgentId;
      }
      return enqueue(tx, input);
    });
    try {
      expect((await ctx.request("POST", `${base()}/chats/${agent.slug}`)).status).toBe(200);
      expect(bound).toBe(agent.id);
    } finally {
      spy.mockRestore();
    }
  });

  /** A GET that created one would mean a link preview, a prefetch or a double render opened a conversation. */
  it("is never started by a read", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { slug: string };
    expect((await ctx.request("GET", `${base()}/chats/${agent.slug}`)).status).toBe(404);
    expect(await ctx.db.select().from(tasks)).toEqual([]);
  });

  /**
   * Two clicks arriving together would both pass a read-then-create, and the person's history would be
   * split across two threads with no way to tell which is which. The unique index is what stops it.
   */
  it("opens exactly one, however many times it is asked", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { slug: string };
    const [a, b, c] = await Promise.all([
      ctx.request("POST", `${base()}/chats/${agent.slug}`),
      ctx.request("POST", `${base()}/chats/${agent.slug}`),
      ctx.request("POST", `${base()}/chats/${agent.slug}`),
    ]);
    for (const res of [a, b, c]) expect(res.status).toBe(200);
    const ids = new Set(await Promise.all([a.json(), b.json(), c.json()].map(async (body) => (await body).id)));
    expect(ids.size).toBe(1);
    const conversations = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId));
    expect(conversations.filter((task) => task.conversationAgentId !== null)).toHaveLength(1);
    const starts = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId));
    expect(starts.filter(w => w.reason === "assigned").map(w => w.taskId)).toEqual([...ids]);
  });

  it("finds an agent by slug or by id, and refuses one that is neither", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string; slug: string };
    const bySlug = await (await ctx.request("POST", `${base()}/chats/${agent.slug}`)).json();
    const byId = await (await ctx.request("POST", `${base()}/chats/${agent.id}`)).json();
    expect(byId.id).toBe(bySlug.id);
    expect((await ctx.request("POST", `${base()}/chats/nobody`)).status).toBe(404);
  });

  it("lists only this person's conversations", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { slug: string };
    await ctx.request("POST", `${base()}/chats/${agent.slug}`);
    const listed = await (await ctx.request("GET", `${base()}/chats`)).json();
    expect(listed.items).toHaveLength(1);
    // Not paged, on purpose: a person has a handful of conversations.
    expect(listed).not.toHaveProperty("nextCursor");
  });

  it("starts with the move on the agent", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { slug: string };
    const chat = await (await ctx.request("POST", `${base()}/chats/${agent.slug}`)).json();
    const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, chat.id));
    expect(row?.conversationState).toBe("waiting");
  });
});

describe("the board-room conversation", () => {
  /** No code of its own, which is the point: it is a conversation with whoever runs the company. */
  it("is the same thing, with the CEO", async () => {
    await enable();
    const ceo = (await hireAgent(ctx, companyId, { role: "ceo", name: "Ada" })) as { id: string; slug: string };
    await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" });
    const board = await (await ctx.request("POST", `${base()}/board-chat`)).json();
    expect(board).toMatchObject({ title: "Chat with Ada", assignee: { kind: "agent", id: ceo.id } });
    // And it is the same conversation as asking for the CEO by name, not a second one.
    const direct = await (await ctx.request("POST", `${base()}/chats/${ceo.slug}`)).json();
    expect(direct.id).toBe(board.id);
  });

  it("says there is nobody to talk to rather than inventing one", async () => {
    await enable();
    await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" });
    expect((await ctx.request("POST", `${base()}/board-chat`)).status).toBe(404);
  });
});

describe("request thread decisions", () => {
  async function requestThread(discretionary = false) {
    const agent = await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Review", assignee: { kind: "agent", id: agent.id } });
    const source = await ctx.db.transaction((tx) => seedApproval(ctx, tx, companyId, task.id, {
      title: "Go?", ...(discretionary ? {} : { effect: { kind: "complete_task" as const, taskId: task.id } }),
    }, { kind: "agent", id: agent.id }));
    const thread = await createRequestThread(ctx.db, {
      companyId, subject: "Go?", ownerAgentId: agent.id, sourceTaskId: task.id,
      readCapability: "decisions:answer", source: { kind: "interaction", id: source.id },
      message: { deliveryKey: newId(), sender: { kind: "agent", id: agent.id, role: "Writer", team: null }, body: "Approve to continue" },
      attempt: { actions: [{ key: "accept", label: "Approve", capability: "decisions:answer" }] },
    });
    const path = `${base()}/mailbox/conversations/${thread.id}`;
    const detail = await (await ctx.request("GET", path)).json();
    return { path, token: agent.apiKey.token, threadId: thread.id, agentId: agent.id, taskId: task.id, sourceId: source.id, attemptId: detail.currentAttemptId as string };
  }

  it.each(["answered", "withdrawn"])("settles a discretionary handoff as %s once without granting approval", async disposition => {
    const { path, token, threadId, attemptId, sourceId, taskId } = await requestThread(true);
    const replacement = await requestThread();
    const reply = await (await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: attemptId,
      body: "The sourcing direction is decided. Send me the final order.", intent: "question" })).json();
    const legacy = await ctx.request("POST", `/api/v1/agents/me/interactions/${sourceId}/withdraw`,
      { message: "Close this" }, { authorization: "Bearer " + token });
    expect(legacy.status).toBe(409);
    expect(await legacy.text()).toContain("expectedOwnerMessageId");
    const input = { subject: "Sourcing direction", body: "The final order has its own review.", deliveryKey: newId(), disposition,
      expectedOwnerMessageId: reply.messageId, expectedAttemptId: attemptId, ...(disposition === "withdrawn" && { replacementThreadId: replacement.threadId }) };
    const respond = (payload: object, auth = token) => ctx.request("POST", "/api/v1/agents/me/request-threads/" + threadId + "/messages", payload, { authorization: "Bearer " + auth });
    expect((await respond(input, replacement.token)).status).toBe(404);
    expect((await respond({ ...input, expectedOwnerMessageId: newId() })).status).toBe(409);
    const responses = await Promise.all([respond(input), respond({ ...input, deliveryKey: newId() })]);
    for (const response of responses) expect(response.status, await response.clone().text()).toBe(201);
    expect(await responses[0]!.json()).toEqual(await responses[1]!.json());
    expect((await respond({ ...input, body: "A different answer." })).status).toBe(409);
    const detail = await (await ctx.request("GET", path)).json();
    expect(detail.messages).toHaveLength(3);
    expect(detail.currentAttemptId).toBeNull();
    if (disposition === "withdrawn") expect(detail.messages.at(-1).body).toContain(replacement.threadId);
    const requestAgain = (draft: Record<string, unknown>, extra: Record<string, unknown> = {}) => ctx.request("POST", "/api/v1/agents/me/approvals", {
      title: "Go?", taskIds: [taskId], draft: { deliveryKey: newId(), subject: "Go?", body: "Approve to continue", ...draft }, ...extra,
    }, { authorization: "Bearer " + token });
    const legacyReturn = await requestAgain({ threadId });
    expect(legacyReturn.status, await legacyReturn.clone().text()).toBe(201);
    expect(await legacyReturn.json()).toMatchObject({ id: sourceId, disposition: "already_closed" });
    expect((await (await ctx.request("GET", path)).json()).messages).toHaveLength(3);
    const independent = await requestAgain({}, { independentPurpose: "approve-new-order", decisionKey: "new-order" });
    expect(independent.status, await independent.clone().text()).toBe(201);
    expect((await independent.json()).requestThreadId).not.toBe(threadId);
    const [thread] = await ctx.db.select().from(requestThreads).where(eq(requestThreads.id, threadId));
    expect(thread!.handoff).toBeNull();
    expect((await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, sourceId)))[0]).toMatchObject({
      status: disposition, result: { handoffDisposition: { disposition, ownerMessageId: reply.messageId, attemptId } },
    });
    expect((await (await ctx.request("GET", replacement.path)).json()).currentAttemptId).toBe(replacement.attemptId);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, taskId)))[0]!.status).not.toBe("done");
  });

  it("retains the required task completion review when the agent tries to end the handoff", async () => {
    const { path, token, threadId, attemptId, sourceId } = await requestThread();
    const legacy = () => ctx.request("POST", `/api/v1/agents/me/interactions/${sourceId}/withdraw`,
      { message: "Ignore the last review" }, { authorization: "Bearer " + token });
    expect((await legacy()).status).toBe(409);
    const first = await (await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: attemptId,
      body: "What is this?", intent: "question" })).json();
    expect((await legacy()).status).toBe(409);
    const reply = await (await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: null,
      body: "Which revision?", intent: "question" })).json();
    expect(reply.messageId).not.toBe(first.messageId);
    expect((await legacy()).status).toBe(409);
    for (const disposition of ["answered", "withdrawn"]) {
      const res = await ctx.request("POST", "/api/v1/agents/me/request-threads/" + threadId + "/messages", {
        subject: "Review", body: "Revision two.", deliveryKey: newId(), disposition, expectedOwnerMessageId: reply.messageId, expectedAttemptId: attemptId,
      }, { authorization: "Bearer " + token });
      expect(res.status, await res.clone().text()).toBe(409);
    }
    expect((await (await ctx.request("GET", path)).json()).messages).toHaveLength(3);
    expect((await ctx.db.select().from(requestThreads).where(eq(requestThreads.id, threadId)))[0]!.handoff?.ownerMessageId).toBe(reply.messageId);
  });

  it.each(["respond", "dismiss", "comment", "window"])("keeps an existing nonblocking decision available after completion (%s)", async mode => {
    const agent = await hireAgent(ctx, companyId, { role: "engineer", name: "Lead" });
    const task = await createTask(ctx, companyId, { title: "Review the service schedule", assignee: { kind: "agent", id: agent.id } });
    const draft = { subject: "Which schedule?", body: "Which schedule should the team use?", deliveryKey: newId() };
    const ask = (deliveryKey: string) => ctx.services.interactions.ask(companyId, agent.id, task.id, null, {
      kind: "questions", title: draft.subject, payload: { blocksTask: false, ...(mode === "window" && { feedback: { currentCourse: "Preparing the schedule" } }), questions: [
        { id: "schedule", prompt: draft.body, selectionMode: "single", required: true, allowOther: true, options: [{ id: "early", label: "Early" }, { id: "late", label: "Late" }] },
      ] },
    }, { draft: { ...draft, deliveryKey } });
    const sent = await ask(draft.deliveryKey);
    const path = base() + "/mailbox/conversations/" + sent.requestThreadId;
    expect(await (await ctx.request("GET", path)).json()).toMatchObject({ hasOpenAttempt: true, unread: true });
    expect((await ctx.request("PATCH", base() + "/tasks/" + task.id, { status: "done", resolution: "Schedule delivered." })).status).toBe(200);
    const detail = await (await ctx.request("GET", path)).json();
    if (mode === "window") {
      expect(detail).toMatchObject({ hasOpenAttempt: false, unread: false, expiredFeedback: true });
      return;
    }
    expect(detail).toMatchObject({ hasOpenAttempt: true, unread: true, needsAction: false });
    const feedback = base() + "/mailbox/feedback";
    const item = async () => (await (await ctx.request("GET", feedback)).json()).items.find((r: { id: string }) => r.id === sent.id);
    expect(await item()).toMatchObject({ outcome: null });
    expect(await ask(draft.deliveryKey)).toMatchObject({ id: sent.id });
    await expect(ask(newId())).rejects.toThrow("This task has closed.");
    const answer = mode === "respond"
      ? await ctx.request("POST", path + "/act", { attemptId: detail.currentAttemptId, action: "respond", deliveryKey: newId(),
          input: { answers: [{ questionId: "schedule", optionIds: ["early"] }] } })
      : await ctx.request("POST", feedback + "/" + sent.id, { body: mode === "dismiss" ? null : "Use the early schedule." });
    expect(answer.ok, await answer.clone().text()).toBe(true);
    expect((await item()).outcome).toBe(mode === "dismiss" ? "dismissed" : "answered");
    expect((await (await ctx.request("GET", path)).json()).hasOpenAttempt).toBe(false);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]!.status).toBe("done");
    const late = (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id))).filter(w => w.status === "pending" && w.reason === "question_answered" && w.payload.answeredAfterDone);
    expect(late).toHaveLength(mode === "dismiss" ? 0 : 1);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toHaveLength(1);
  });

  it("rejects approval of an embedded document edited after the boss opened it", async () => {
    const { path, sourceId, attemptId } = await requestThread();
    const edit = (body: string) => ctx.db.update(taskInteractions).set({ payload: {
      title: "Review the pilot", subject: { kind: "document", title: "Support pilot", body },
    } }).where(eq(taskInteractions.id, sourceId));
    await edit("Two weeks.");
    const detail = async () => (await (await ctx.request("GET", path)).json()).messages[0].document;
    const before = await detail();
    expect(before).toMatchObject({ title: "Support pilot", body: "Two weeks.", decisionVersion: expect.any(String) });
    await edit("Four weeks.");
    const approve = (shownDocument: string) => ctx.request("POST", path + "/act", {
      attemptId, deliveryKey: newId(), action: "accept", input: { shownDocument },
    });
    expect((await approve(before.decisionVersion)).status).toBe(409);
    const after = await detail();
    expect(after.body).toBe("Four weeks.");
    expect((await approve(after.decisionVersion)).status).toBe(200);
  });

  it("reads the proposal revision named by a feedback request even after the document changes", async () => {
    const { path, taskId, sourceId } = await requestThread();
    const created = await ctx.request("POST", base() + "/documents", { ownerKind: "task", ownerId: taskId, title: "Support pilot", body: "Ask about this draft." });
    expect(created.status).toBe(201);
    const doc = await created.json();
    await ctx.db.update(taskInteractions).set({ kind: "questions", payload: {
      feedback: { currentCourse: "Planning the pilot", revision: { documentId: doc.id, revisionId: doc.currentRevisionId } },
    } }).where(eq(taskInteractions.id, sourceId));
    expect((await ctx.request("PUT", base() + "/documents/" + doc.id, { body: "A different draft.", summary: "Revised proposal" })).status).toBe(200);
    const thread = await (await ctx.request("GET", path)).json();
    expect(thread.messages[0].document).toEqual({ title: "Support pilot", body: "Ask about this draft.", previousBody: null });
  });

  it("retires the approval when an older composer asks the agent to cut a paragraph", async () => {
    const { path, sourceId, taskId, attemptId } = await requestThread();
    const reply = { deliveryKey: newId(), expectedAttemptId: attemptId, body: "Please cut the second paragraph.", keepApprovalOpen: true };
    const response = await ctx.request("POST", path + "/reply", reply);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ attemptId, status: "answered" });
    expect(await (await ctx.request("POST", path + "/reply", reply)).json()).toEqual(result);
    expect(await (await ctx.request("GET", path)).json()).toMatchObject({ currentAttemptId: null, actions: [] });
    expect((await ctx.request("POST", path + "/act", { attemptId, deliveryKey: newId(), action: "accept" })).status).toBe(409);
    expect((await ctx.request("POST", base() + "/interactions/" + sourceId + "/accept", {})).status).toBe(409);
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(task?.status).not.toBe("done");
  });

  it("requires the current attempt for a direct decision when the same source returns with a clarification", async () => {
    const { path, taskId, sourceId, attemptId, agentId } = await requestThread();
    const { id: threadId, actions } = await (await ctx.request("GET", path)).json();
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: taskId,
      key: "report", title: "Quarterly report", body: "Net income rose." }, { kind: "agent", id: agentId, runId: (await startRun(ctx, companyId, agentId, taskId)).id });
    const reviewedDocument = { documentId: doc.id, revisionId: doc.currentRevision.id, title: doc.title, revisionNumber: 1 };
    await ctx.db.update(taskInteractions).set({ payload: { title: doc.title, reviewedDocument, effect: { kind: "complete_task", taskId } } })
      .where(eq(taskInteractions.id, sourceId));
    await ctx.db.update(requestThreadAttempts).set({ reviewedDocument }).where(eq(requestThreadAttempts.id, attemptId));
    const asked = await ctx.request("POST", path + "/reply", {
      deliveryKey: newId(), expectedAttemptId: attemptId, intent: "question", body: "Does this cover the quarter?",
    });
    expect(asked.status).toBe(200);
    // Same-source reissues exist in upgraded conversations. Preserve the source and its material as an old tab saw them.
    const current = await ctx.db.transaction(async tx => {
      const message = await appendRequestMessage(tx, companyId, threadId, { deliveryKey: newId(), body: "Yes, all three months.",
        sender: { kind: "agent", id: agentId, role: "Analyst", team: null } });
      await tx.update(taskInteractions).set({ status: "pending" }).where(eq(taskInteractions.id, sourceId));
      await tx.update(requestThreads).set({ handoff: null }).where(eq(requestThreads.id, threadId));
      return appendRequestAttempt(tx, { threadId, messageId: message.id, actions, source: { kind: "interaction", id: sourceId } });
    });
    const listed = await (await ctx.request("GET", base() + "/tasks/" + taskId + "/interactions")).json();
    expect(listed.items).toContainEqual(expect.objectContaining({ id: sourceId,
      payload: expect.objectContaining({ requestAttemptId: current.id }) }));
    const direct = base() + "/interactions/" + sourceId;
    for (const shown of [{ shownAttemptId: attemptId }, {}]) {
      expect((await ctx.request("POST", direct + "/accept", { ...shown, shownRevision: reviewedDocument.revisionId })).status).toBe(409);
      expect((await ctx.request("POST", direct + "/reject", shown)).status).toBe(409);
      expect((await ctx.request("POST", direct + "/request-change", { ...shown, note: "Cut the second paragraph." })).status).toBe(409);
    }
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(task?.status).not.toBe("done");
    expect((await ctx.request("POST", direct + "/accept", { shownAttemptId: current.id, shownRevision: reviewedDocument.revisionId })).status).toBe(200);
  });

  it("delivers exact neutral feedback once against the displayed revision without approving or starting rework", async () => {
    const { path, sourceId, attemptId, agentId } = await requestThread();
    const shownRevisionId = newId();
    await ctx.db.update(taskInteractions).set({ payload: { title: "Review", revisionId: shownRevisionId } }).where(eq(taskInteractions.id, sourceId));
    const input = { body: "  Why this supplier? Correct the quoted quantity.  ", deliveryKey: newId(), intent: "feedback", expectedAttemptId: attemptId, shownRevisionId };
    expect((await ctx.request("POST", path + "/reply", { ...input, shownRevisionId: newId() })).status).toBe(409);
    const response = await ctx.request("POST", path + "/reply", input);
    expect(response.status, await response.clone().text()).toBe(200);
    const receipt = await response.json();
    expect(await (await ctx.request("POST", path + "/reply", input)).json()).toEqual(receipt);
    const view = await (await ctx.request("GET", path)).json();
    expect(view).toMatchObject({ supportsReviewFeedback: true, waitingReason: "feedback", currentAttemptId: null });
    expect(view.messages).toHaveLength(2);
    expect(view.messages[1]).toMatchObject({ id: receipt.messageId, body: input.body, receipt: { kind: "feedback", revisionId: shownRevisionId, attemptId } });
    const wakes = (await wakesFor(ctx, companyId, agentId)).filter(wake => wake.reason === "question_answered");
    expect(wakes).toHaveLength(1);
    expect(wakes[0]?.payload).toMatchObject({ requestThreadReplies: [{ messageId: receipt.messageId, revisionId: shownRevisionId, intent: "feedback", body: input.body }] });
    expect((await ctx.request("POST", path + "/act", { attemptId, action: "accept", deliveryKey: newId() })).status).toBe(409);
  });

  it("commits the agent answer and rework together and replays it by owner message after a restart", async () => {
    const { path, token, threadId, attemptId, sourceId, agentId } = await requestThread();
    const body = "Why that quantity? Please correct the quote.";
    const feedback = await (await ctx.request("POST", path + "/reply", { intent: "feedback", deliveryKey: newId(), expectedAttemptId: attemptId, body })).json();
    const respond = (key: string) => ctx.request("POST", "/api/v1/agents/me/request-threads/" + threadId + "/messages", {
      subject: "Go?", body: "The quantity came from the first estimate. I will correct it.", deliveryKey: key,
      expectedOwnerMessageId: feedback.messageId, expectedAttemptId: attemptId, beginRework: true,
    }, { Authorization: "Bearer " + token });
    const result = await respond(newId());
    expect(result.status, await result.clone().text()).toBe(201);
    const answer = await result.json();
    expect(await (await respond(newId())).json()).toEqual(answer);
    const detail = await (await ctx.request("GET", path)).json();
    expect(detail.waitingReason).toBe("request_changes");
    expect(detail.messages).toHaveLength(3);
    expect(detail.messages[1].id).toBe(feedback.messageId);
    const [source] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, sourceId));
    expect(source).toMatchObject({ status: "change_requested", changesRequested: 1, result: { note: body } });
    const wakes = await wakesFor(ctx, companyId, agentId);
    expect(wakes.filter(wake => wake.reason === "commented" && wake.payload?.sentBack)).toHaveLength(1);
    const ready = wakes.find(wake => wake.status === "pending" && wake.payload?.sentBack);
    expect(ready?.payload.requestThreadReplies).toMatchObject([{ messageId: feedback.messageId, intent: "request_changes" }]);
  });

  it("keeps later replies with the agent until revised work is submitted", async () => {
    const { path, sourceId, attemptId, agentId } = await requestThread();
    const send = (expectedAttemptId: string | null, intent: string, body: string, deliveryKey = newId()) =>
      ctx.request("POST", path + "/reply", { expectedAttemptId, intent, body, deliveryKey });
    const key = newId();
    const changes = await send(attemptId, "request_changes", "Remove the unsupported claim.", key);
    expect(changes.status, await changes.clone().text()).toBe(200);
    const receipt = await changes.json();
    expect(receipt).toMatchObject({ status: "superseded", attemptId });
    expect(await (await send(attemptId, "request_changes", "Remove the unsupported claim.", key)).json()).toEqual(receipt);
    const followup = await send(null, "reply", "The third paragraph contains the source.");
    expect(followup.status).toBe(200);
    const { messageId } = await followup.json();
    const [thread] = await ctx.db.select().from(requestThreads).where(eq(requestThreads.companyId, companyId));
    expect(thread).toMatchObject({ ownerAgentId: agentId, handoff: { intent: "request_changes", attemptId, ownerMessageId: messageId } });
    expect((await ctx.request("POST", base() + "/interactions/" + sourceId + "/accept", {})).status).toBe(409);
  });

  it("closes a free-text reply and retries with one durable wake and no acceptance", async () => {
    const { path, agentId, taskId, sourceId, attemptId } = await requestThread();
    const input = { deliveryKey: newId(), expectedAttemptId: attemptId, body: "looks good" };
    const sent = await ctx.request("POST", path + "/reply", input);
    expect(sent.status).toBe(200);
    expect(await (await ctx.request("POST", path + "/reply", input)).json()).toEqual(await sent.json());
    expect((await ctx.request("POST", path + "/reply", { ...input, body: "something else" })).status).toBe(409);
    expect((await ctx.request("POST", `${base()}/interactions/${sourceId}/accept`, {})).status).toBe(409);
    const detail = await (await ctx.request("GET", path)).json();
    expect(detail).toMatchObject({ actions: [], currentAttemptId: null });
    expect(detail.messages).toHaveLength(2);
    const messageUrl = base() + "/mailbox/messages/" + detail.messages[1].id;
    expect(await (await ctx.request("GET", messageUrl)).json()).toEqual({ threadId: detail.id, body: input.body });
    const otherCompany = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", messageUrl.replace(companyId, otherCompany.id))).status).toBe(404);
    expect(detail.messages[0].attempt.status).toBe("answered");
    const [source] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, sourceId));
    expect(source?.status).toBe("answered");
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(task?.status).not.toBe("done");
    expect((await wakesFor(ctx, companyId, agentId)).filter((wake) => wake.reason === "question_answered")).toHaveLength(1);
  });

  it("serializes a reply and an explicit approval and returns current state to the stale tab", async () => {
    const { path, attemptId } = await requestThread();
    const act = { deliveryKey: newId(), attemptId, action: "accept" };
    const reply = { deliveryKey: newId(), expectedAttemptId: attemptId, body: "Question before deciding" };
    const [acted, sent] = await Promise.all([
      ctx.request("POST", path + "/act", act),
      ctx.request("POST", path + "/reply", reply),
    ]);
    expect([acted.status, sent.status].sort()).toEqual([200, 409]);
    const stale = acted.status === 409 ? acted : sent;
    expect(await stale.json()).toMatchObject({ error: { details: { currentAttemptId: null, actions: [] } } });
    if (acted.status === 200) expect(await (await ctx.request("POST", path + "/act", act)).json()).toEqual(await acted.json());
    else expect(await (await ctx.request("POST", path + "/reply", reply)).json()).toEqual(await sent.json());
  });

  it("recovers a task wake refused after reassignment and delivers the reply to the thread owner", async () => {
    const { path, agentId, taskId, attemptId } = await requestThread();
    const body = "What changed?";
    const input = { deliveryKey: newId(), expectedAttemptId: attemptId, body };
    expect((await ctx.request("POST", path + "/reply", input)).status).toBe(200);
    const initial = (await wakesFor(ctx, companyId, agentId)).find((wake) => wake.reason === "question_answered")!;
    expect(initial.taskId).toBe(taskId);
    const other = await hireAgent(ctx, companyId, { role: "engineer", name: "Publisher" });
    await ctx.db.update(tasks).set({ assigneeId: other.id }).where(eq(tasks.id, taskId));
    await ctx.runtime.tick();
    const [receipt] = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.id, initial.id));
    const [refused] = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.id, receipt?.coalescedIntoId ?? initial.id));
    expect(refused).toMatchObject({ status: "refused", refusedCode: "task_reassigned" });
    await ctx.runtime.tick(new Date(Date.now() + 61_000));
    const wakes = (await wakesFor(ctx, companyId, agentId)).filter((wake) => wake.reason === "question_answered" && wake.taskId === null);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ taskId: null, payload: { requestThreadReplies: [{ sourceTaskId: taskId, body }] } });
  });

  it("keeps the words selected on the source question after its options change", async () => {
    const { path, sourceId } = await requestThread();
    const choice = "Take over the guides. Nobody else will write them.";
    const question = { id: "writers", prompt: "Who will write the guides?", options: [{ id: "take-over", label: choice }] };
    await ctx.db.update(taskInteractions).set({ kind: "questions", payload: { questions: [question] } }).where(eq(taskInteractions.id, sourceId));
    const answer = await ctx.request("POST", `${base()}/interactions/${sourceId}/respond`, { answers: [{ questionId: "writers", optionIds: ["take-over"] }] });
    expect(answer.status).toBe(200);
    await ctx.db.update(taskInteractions).set({ payload: { questions: [{ ...question, options: [] }] } }).where(eq(taskInteractions.id, sourceId));
    const detail = await (await ctx.request("GET", path)).json();
    expect(detail.messages.filter((m: {sender: {kind: string}}) => m.sender.kind === "user")).toMatchObject([{ body: choice }]);
  });

  it("reflects a legacy decision and refuses a draft composed on the closed action", async () => {
    const { path, sourceId, taskId, attemptId } = await requestThread();
    expect((await ctx.request("POST", `${base()}/interactions/${sourceId}/accept`, {})).status).toBe(200);
    const detail = await (await ctx.request("GET", path)).json();
    expect(detail.messages[0].attempt.status).toBe("accepted");
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(task?.status).toBe("done");
    const reply = { deliveryKey: newId(), expectedAttemptId: attemptId, body: "Draft kept by the operator" };
    expect((await ctx.request("POST", path + "/reply", reply)).status).toBe(409);
    expect((await ctx.request("POST", path + "/reply", { ...reply, expectedAttemptId: null })).status).toBe(200);
  });
});
