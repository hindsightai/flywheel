import { requestedInteraction, seedApproval } from "../support/decisions";
import { publishSystemRequest } from "../../src/services/request-thread-notices";
import { eq } from "drizzle-orm";
import { agents, artifacts, newId, rules, taskInteractions } from "@hindsightai/db";
import { WATCH_COMPETITORS, ASK_AT_MOST_TWO, ASK_PROMPT_MAX, ASK_SHORT_PROMPT, ASK_WITH_OPTIONS, QuestionsPayload } from "@hindsightai/shared";
import { asAgent, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTask, createTeam, finishRun, hireAgent, startRun, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/**
 * A task the agent is already working on: assigned, the assignment wake admitted, and its first run finished — the
 * state an agent asks a question from. Without the tick the assignment wake is still pending and P2's wake service
 * folds the answer's wake into it, which stamps its own `coalesced` sentence on the task (the same reason Task 4's
 * approval tests run the tick before asking).
 */
async function scene(requireAcceptance = false) {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
  const task = (await createTask(ctx, company.id, { title: "Pick a name", requireAcceptance, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  return { companyId: company.id, agent, task };
}

describe("agent-authored request conversations", () => {
  it("delivers one approval when two runs draft the same decision, and keeps a different step separate", async () => {
    const { companyId, agent, task } = await scene();
    const runs = [await startRun(ctx, companyId, agent.id, task.id), await startRun(ctx, companyId, agent.id, task.id)];
    const ask = async (index: number, decisionKey: string, extra: Record<string, unknown> = {}) => {
      const title = ["Ready to approve?", "Review the floating farms story"][index]!;
      const sent = await ctx.request("POST", "/api/v1/agents/me/approvals", { decisionKey, title, taskIds: [task.id],
        draft: { subject: title, body: title, deliveryKey: newId() }, ...extra }, boundAgent(agent.apiKey.token, runs[index]!.id));
      expect(sent.status, await sent.clone().text()).toBe(201);
      return sent.json();
    };
    const [a, b] = await Promise.all([ask(0, "concept", { decisionScope: "direction" }), ask(1, "floating-farms", { decisionScope: "exact_material" })]);
    expect(a.id).toBe(b.id);
    expect([a.disposition, b.disposition]).toContain("already_pending");
    expect(a.requestThreadId).toBe(b.requestThreadId);
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${a.requestThreadId}`;
    const thread = await (await ctx.request("GET", path)).json();
    expect(thread).toMatchObject({ approvalAttemptId: a.requestAttemptId, needsAction: true });
    expect(thread.messages).toHaveLength(1);
    expect(thread.actions.filter((action: { key: string }) => action.key === "approve")).toHaveLength(1);
    const [source] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, a.id));
    await expect(ctx.db.insert(taskInteractions).values({ ...source!, id: newId() })).rejects.toMatchObject({
      cause: expect.objectContaining({ code: "23505", constraint_name: "task_interactions_idempotency_unique" }),
    });
    const paraphrase = await ctx.request("POST", "/api/v1/agents/me/approvals", {
      title: "Is the story ready?", independentPurpose: "another-phrasing", taskIds: [task.id],
      draft: { subject: "Ready?", body: "Review the same concept.", deliveryKey: newId() },
    }, boundAgent(agent.apiKey.token, runs[0]!.id));
    expect(paraphrase.status).toBe(409);
    const script = await ask(0, "script", { independentPurpose: "approve-final-script",
      subject: { kind: "document", title: "Final script", body: "Floating farms support a growing community." } });
    expect(script.requestThreadId).not.toBe(a.requestThreadId);
    const updated = await ask(1, "concept", { replacesAttemptId: thread.currentAttemptId,
      draft: { threadId: a.requestThreadId, subject: "Updated concept", body: "The ending has changed.", deliveryKey: newId() } });
    expect(updated.requestThreadId).toBe(a.requestThreadId);
    const revised = await (await ctx.request("GET", path)).json();
    expect(revised.currentAttemptId).not.toBe(thread.currentAttemptId);
    expect(revised.messages).toHaveLength(2);
    expect(revised.approvalAttemptId).toBe(updated.requestAttemptId);
    const act = (attemptId: string) => ctx.request("POST", path + "/act", { action: "approve", attemptId, deliveryKey: newId() });
    expect((await act(thread.currentAttemptId)).status).toBe(409);
    expect((await act(revised.currentAttemptId)).status).toBe(200);
    expect((await act(revised.currentAttemptId)).status).toBe(409);
    expect(await ask(0, "concept")).toMatchObject({ disposition: "already_closed", requestThreadId: a.requestThreadId });
    expect((await wakesFor(ctx, companyId, agent.id)).filter(wake => wake.reason === "question_answered")).toHaveLength(1);
  });

  it("shares a delegated task's decision between its creator and assignee, including after acceptance", async () => {
    const { companyId, agent: supervisor, task: parent } = await scene();
    const buyer = await hireAgent(ctx, companyId, { role: "engineer", name: "Buyer" }) as typeof supervisor;
    const supervisorRun = await startRun(ctx, companyId, supervisor.id, parent.id);
    const created = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Select a supplier", assigneeAgentId: buyer.id },
      boundAgent(supervisor.apiKey.token, supervisorRun.id));
    expect(created.status, await created.clone().text()).toBe(201);
    const child = await created.json();
    expect(child.defaultDecisionSlotId).toBe(child.id);
    const buyerRun = await startRun(ctx, companyId, buyer.id, child.id);
    const ask = async (agent: typeof buyer, run: string, subject: string, key: string) => {
      const sent = await ctx.request("POST", "/api/v1/agents/me/approvals", { taskIds: [child.id], decisionKey: key, title: subject,
        draft: { subject, body: subject, deliveryKey: newId() } }, boundAgent(agent.apiKey.token, run));
      expect(sent.status, await sent.clone().text()).toBe(201);
      return sent.json();
    };
    const first = await ask(supervisor, supervisorRun.id, "Approve the offer?", "supplier-quote");
    const duplicate = await ask(buyer, buyerRun.id, "May I proceed?", "offer");
    expect(duplicate).toMatchObject({ id: first.id, requestThreadId: first.requestThreadId, disposition: "already_pending" });
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${first.requestThreadId}`;
    expect(await (await ctx.request("GET", path)).json()).toMatchObject({ ownerAgentId: buyer.id,
      messages: [{ sender: { id: supervisor.id } }] });
    expect((await ctx.request("POST", path + "/act", { action: "approve", attemptId: first.requestAttemptId, deliveryKey: newId() })).status).toBe(200);
    expect(await ask(buyer, buyerRun.id, "Ready to sign?", "quote")).toMatchObject({ id: first.id, status: "accepted", disposition: "already_closed", receiptId: expect.any(String), requestAttemptId: first.requestAttemptId });
  });

  it("protects the default slot from an unrelated submitter and keeps it through reassignment", async () => {
    const { companyId, agent, task } = await scene();
    const next = await hireAgent(ctx, companyId, { role: "engineer", name: "Incoming assignee" }) as typeof agent;
    const ask = (sender: typeof next) => ctx.request("POST", "/api/v1/agents/me/approvals", {
      taskIds: [task.id], title: "Approve the quote?", draft: { subject: "Approve the quote?", body: "Terms are ready.", deliveryKey: newId() },
    }, asAgent(sender.apiKey.token));
    expect((await ask(next)).status).toBe(403);
    const first = await (await ask(agent)).json();
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: { kind: "agent", id: next.id } })).status).toBe(200);
    const reused = await ask(next);
    expect(reused.status, await reused.clone().text()).toBe(201);
    expect(await reused.json()).toMatchObject({ requestThreadId: first.requestThreadId, id: first.id, disposition: "already_pending" });
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/mailbox/conversations/${first.requestThreadId}`)).json();
    expect(thread.ownerAgentId).toBe(next.id);
  });

  it("adopts an unpublished legacy decision and returns its receipt to a late legacy caller", async () => {
    const { companyId, agent, task } = await scene();
    const send = (draft?: { subject: string; body: string; deliveryKey: string }) => ctx.request("POST", "/api/v1/agents/me/approvals", {
      title: "Use the approved terms", taskIds: [task.id], ...(draft && { draft }),
    }, asAgent(agent.apiKey.token));
    const first = await (await send()).json();
    expect(first).toMatchObject({ status: "pending", id: expect.any(String) });
    const published = await (await send({ subject: "Ready for your decision", body: "Approve delivery on Friday?", deliveryKey: newId() })).json();
    expect(published.id).toBe(first.id);
    expect(published.requestThreadId).toBeTruthy();
    expect(await (await send()).json()).toMatchObject({
      id: first.id, disposition: "already_pending", requestAttemptId: published.requestAttemptId,
    });
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${published.requestThreadId}/act`;
    expect((await ctx.request("POST", path, { action: "approve", attemptId: published.requestAttemptId, deliveryKey: newId() })).status).toBe(200);
    expect(await (await send()).json()).toMatchObject({
      id: first.id, status: "accepted", disposition: "already_closed", receiptId: expect.any(String), requestAttemptId: published.requestAttemptId,
    });
  });

  it("adopts an older unkeyed approval, replays its delivery, and returns the receipt after the verdict", async () => {
    const { companyId, agent, task } = await scene();
    const firstRun = await startRun(ctx, companyId, agent.id, task.id);
    const draft = { subject: "Pick a name", body: "Should we use Northstar?", deliveryKey: newId() };
    const input = { title: draft.subject, taskIds: [task.id] };
    const send = async (runId: string, message: typeof draft & { threadId?: string }, keyed: boolean) => {
      const sent = await ctx.request("POST", "/api/v1/agents/me/approvals", {
        ...input, ...(keyed ? { decisionKey: "name" } : {}), draft: message,
      }, boundAgent(agent.apiKey.token, runId));
      expect(sent.status, await sent.clone().text()).toBe(201);
      return sent.json();
    };
    const legacy = await send(firstRun.id, draft, false);
    const secondRun = await startRun(ctx, companyId, agent.id, task.id);
    expect(await send(secondRun.id, draft, false)).toMatchObject({ id: legacy.id, requestThreadId: legacy.requestThreadId });
    const adopted = await send(secondRun.id, { ...draft, deliveryKey: newId() }, true);
    expect(adopted).toMatchObject({ id: legacy.id, requestThreadId: legacy.requestThreadId,
      payload: { decisionKey: "name" }, disposition: "already_pending" });
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${legacy.requestThreadId}`;
    expect((await (await ctx.request("GET", path)).json()).messages).toHaveLength(1);
    const accepted = await ctx.request("POST", path + "/act", { action: "approve", attemptId: adopted.requestAttemptId, deliveryKey: newId() });
    expect(accepted.status).toBe(200);
    const followUpRun = await startRun(ctx, companyId, agent.id, task.id);
    const fresh = await send(followUpRun.id, { ...draft, threadId: legacy.requestThreadId, deliveryKey: newId() }, true);
    expect(fresh).toMatchObject({ requestThreadId: legacy.requestThreadId, status: "accepted", disposition: "already_closed" });
    expect(fresh.id).toBe(legacy.id);
  });

  it("keeps the owner's actual choice in a returned text-only approval and its receipt", async () => {
    const { companyId, agent, task } = await scene();
    const terms = "Use the two-vendor purchasing model for the pilot.";
    const ask = async (body: string, binding = {}) => {
      const response = await ctx.request("POST", "/api/v1/agents/me/approvals", { taskIds: [task.id], title: "Choose the purchasing model", decisionKey: "supplier-model",
        draft: { subject: "Choose the purchasing model", body, deliveryKey: newId(), ...binding } }, asAgent(agent.apiKey.token));
      expect(response.status, await response.clone().text()).toBe(201);
      return response.json();
    };
    const initial = await ask(terms);
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${initial.requestThreadId}`;
    const reply = await ctx.request("POST", path + "/reply", { deliveryKey: newId(), intent: "question", expectedAttemptId: initial.requestAttemptId, body: "Why two?" });
    const returned = await ask("Both vendors can meet the delivery date.", { threadId: initial.requestThreadId, expectedAttemptId: initial.requestAttemptId, expectedOwnerMessageId: (await reply.json()).messageId });
    expect(returned.payload.decisionTermsMessageId).toBeTruthy();
    expect(returned.id).not.toBe(initial.id);
    const withdraw = () => ctx.request("POST", `/api/v1/agents/me/interactions/${returned.id}/withdraw`, { message: "Ignore this decision." }, asAgent(agent.apiKey.token));
    const [row] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, returned.id));
    expect(row!.payload.returnedFromReviewHandoff).toMatchObject({ threadId: initial.requestThreadId, attemptId: initial.requestAttemptId });
    expect((await withdraw()).status).toBe(409);
    // Previously persisted returns have no explicit handoff reference.
    const { returnedFromReviewHandoff: _link, decisionTermsMessageId: _terms, ...olderPayload } = row!.payload;
    await ctx.db.update(taskInteractions).set({ payload: olderPayload }).where(eq(taskInteractions.id, returned.id));
    expect((await withdraw()).status).toBe(409);
    await ctx.db.update(taskInteractions).set({ payload: row!.payload }).where(eq(taskInteractions.id, returned.id));
    expect((await (await ctx.request("GET", path)).json()).currentAttemptId).toBe(returned.requestAttemptId);
    expect((await ctx.request("POST", path + "/act", { action: "approve", deliveryKey: newId(), attemptId: returned.requestAttemptId })).status).toBe(200);
    const detail = await (await ctx.request("GET", path)).json();
    expect(detail.messages.at(-1).receipt.baseline.approved).toBe(terms);
  });

  it.each(["catalog", "custom"])("keeps the original direction and refuses an explanatory replacement on a %s team", async kind => {
    const { companyId, agent, task } = await scene();
    const teamId = kind === "catalog" ? (await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key,
      { name: "Competitor research", variables: {}, answers: { "your-site": "https://example.com" }, harness: { kind: "fake", model: null } },
      { kind: "user", id: ctx.operator.id })).teamId : (await createTeam(ctx, companyId, { name: "Purchasing", slug: "purchasing" })).id;
    await ctx.db.update(agents).set({ teamId }).where(eq(agents.id, agent.id));
    const original = kind === "catalog" ? "Compare the two research approaches." : "Source the order from the regional supplier.";
    const owner = { kind: "agent" as const, id: agent.id, runId: (await startRun(ctx, companyId, agent.id, task.id)).id };
    const ask = (content: string, turn: Record<string, unknown> = {}, options: Record<string, unknown> = {}, documentId?: string, documentType = "direction") =>
      ctx.request("POST", "/api/v1/agents/me/approvals", {
        title: "Choose the direction", decisionKey: "direction-choice", taskIds: [task.id],
        subject: { kind: "document", documentType, title: "Direction", body: content, documentId },
        draft: { subject: "Choose the direction", body: "The team needs your decision.", ...turn, deliveryKey: newId() }, ...options,
      }, asAgent(agent.apiKey.token));
    const first = await (await ask(original)).json();
    const independent = await ask("Approve the final work.", {}, { independentPurpose: "approve-final-work", decisionKey: "final-work" });
    expect(independent.status).toBe(201);
    const independentThread = (await independent.json()).requestThreadId;
    const base = `/api/v1/companies/${companyId}/mailbox/conversations/`;
    const path = base + first.requestThreadId;
    const reply = await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: first.requestAttemptId, body: "Why this direction?" });
    expect(reply.status).toBe(200);
    const turn = { threadId: first.requestThreadId, expectedAttemptId: first.requestAttemptId, expectedOwnerMessageId: (await reply.json()).messageId };
    const note = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: task.id, key: "notes", title: "Context", body: "The supplier replied on Tuesday." }, owner);
    for (const documentType of ["note", "direction"]) {
      const response = await ask(note.currentRevision.body, { ...turn, revisionId: note.currentRevision.id }, { decisionScope: "direction" }, note.id, documentType);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: "inapplicable_review_return" } });
    }
    expect((await (await ctx.request("GET", path)).json()).currentAttemptId).toBeNull();
    expect((await (await ctx.request("GET", base + independentThread)).json()).needsAction).toBe(true);
    const canonical = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: task.id, key: "direction", title: "Direction", body: original }, owner);
    const correct = { ...turn, revisionId: canonical.currentRevision.id, document: { title: "Why this direction", body: "The team considered two alternatives." } };
    expect((await ask(original, correct, { decisionScope: "exact_material" }, canonical.id)).status).toBe(409);
    expect((await ask(original, correct, { decisionKey: "another-decision" }, canonical.id)).status).toBe(409);
    const restored = await ask(original, correct, {}, canonical.id);
    expect(restored.status, await restored.clone().text()).toBe(201);
    const pinned = await restored.json();
    expect(pinned).toMatchObject({ requestThreadId: first.requestThreadId, payload: { decisionScope: "direction" } });
    const clarification = await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: pinned.requestAttemptId, body: "Which evidence supports this choice?" });
    expect(clarification.status).toBe(200);
    const rewritten = await ctx.services.documents.revise(companyId, canonical.id, { baseRevisionId: canonical.currentRevision.id, body: "Use a different supplier." }, owner);
    const replaced = await ask(rewritten.currentRevision.body, { threadId: first.requestThreadId, expectedAttemptId: pinned.requestAttemptId,
      expectedOwnerMessageId: (await clarification.json()).messageId, revisionId: rewritten.currentRevision.id }, { decisionScope: "direction" }, canonical.id);
    expect(replaced.status).toBe(409);
    expect(await replaced.json()).toMatchObject({ error: { code: "inapplicable_review_return", details: { reason: "choice_changed" } } });
  });

  it("keeps an authored reply and a fresh decision on the same thread, and separates a second ask", async () => {
    const { companyId, agent, task } = await scene();
    const key = asAgent(agent.apiKey.token);
    const threadBase = `/api/v1/companies/${companyId}/mailbox/conversations`;
    const askPath = `/api/v1/agents/me/tasks/${task.id}/interactions`;
    const draft = { deliveryKey: newId(), subject: "Choose the channel name", document: { title: "Name shortlist", body: "# Candidates\n\nNorthstar and Lodestar." }, body: "I shortlisted **Northstar** and **Lodestar**." };
    const request = { kind: "questions", title: "Which channel name?", draft, payload: {
      questions: [{ id: "name", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Lodestar" }] }],
    } };
    const sent = await ctx.request("POST", askPath, request, key);
    expect(sent.status).toBe(201);
    const initial = await sent.json();
    expect(initial.requestThreadId).toEqual(expect.any(String));
    const path = `${threadBase}/${initial.requestThreadId}`;
    const first = await (await ctx.request("GET", path)).json();
    expect(first).toMatchObject({ subject: draft.subject, sourceTaskId: task.id, source: { kind: "interaction", id: initial.id },
      actions: [{ key: "respond" }], messages: [{ body: draft.body, sharedDocument: draft.document, sender: { kind: "agent", id: agent.id } }] });
    expect(await (await ctx.request("POST", askPath, request, key)).json()).toMatchObject({ requestThreadId: initial.requestThreadId, id: initial.id });
    expect((await ctx.request("POST", askPath, { ...request, title: "A different decision" }, key)).status).toBe(409);

    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: null });
    const boss = await ctx.request("POST", path + "/reply", { body: "Can we use Northstar for both channels?", expectedAttemptId: first.currentAttemptId, deliveryKey: newId() });
    expect(boss.status).toBe(200);
    expect((await wakesFor(ctx, companyId, agent.id)).find((wake) => wake.reason === "question_answered")).toMatchObject({ taskId: null,
      payload: { requestThreadReplies: [{ threadId: initial.requestThreadId, body: "Can we use Northstar for both channels?" }] } });

    const followUp = { subject: draft.subject, deliveryKey: newId(), document: { title: "Name checks", body: "Both channels are available." }, body: "Northstar is available for both." };
    const followUpPath = `/api/v1/agents/me/request-threads/${initial.requestThreadId}/messages`;
    const other = await hireAgent(ctx, companyId, { role: "engineer", name: "Other Writer" }) as { apiKey: { token: string } };
    expect((await ctx.request("POST", followUpPath, followUp, asAgent(other.apiKey.token))).status).toBe(404);
    expect((await ctx.request("POST", followUpPath, followUp, key)).status).toBe(201);
    expect((await (await ctx.request("GET", path)).json()).messages.at(-1).sharedDocument).toEqual(followUp.document);
    expect((await ctx.request("POST", followUpPath, { ...followUp, document: { ...followUp.document, body: "Changed." } }, key)).status).toBe(409);
    const revised = await ctx.request("POST", askPath, { ...request, draft: { ...draft, body: "Ready to choose?", deliveryKey: newId(), threadId: initial.requestThreadId } }, key);
    expect(await revised.json()).toMatchObject({ requestThreadId: initial.requestThreadId });
    const unrelated = await ctx.request("POST", askPath, { ...request, draft: { ...draft, subject: "Independent ask", deliveryKey: newId() } }, key);
    expect((await unrelated.json()).requestThreadId).not.toBe(initial.requestThreadId);
    expect((await (await ctx.request("GET", path)).json()).messages).toHaveLength(4);
  });

  it("keeps expired optional feedback out of the required count and removes its action", async () => {
    const { companyId, agent, task } = await scene();
    const response = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, {
      kind: "questions", title: "Optional feedback", draft: { deliveryKey: newId(), subject: "Optional feedback", body: "I can keep editing while you consider these names." },
      payload: { questions: [{ id: "name", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Lodestar" }] }],
        feedback: { currentCourse: "Keep editing", closesAt: "2020-01-01T00:00:00.000Z" } },
    }, asAgent(agent.apiKey.token));
    expect(response.status).toBe(201);
    const source = await response.json();
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${source.requestThreadId}`;
    const detail = await (await ctx.request("GET", path)).json();
    expect(detail).toMatchObject({ needsAction: false, currentAttemptId: null, approvalAttemptId: null, actions: [] });
    expect((await ctx.request("POST", path + "/reply", { body: "Thanks for the update.", expectedAttemptId: null, deliveryKey: newId() })).status).toBe(200);
  });

  it("routes a system notice reply to the responsible agent", async () => {
    const { companyId, agent } = await scene();
    const ruleId = newId();
    await ctx.db.insert(rules).values({
      id: ruleId, companyId, text: "Ask before publishing.", reason: "Publishing is public.", source: "proposed",
      status: "proposed", createdByKind: "agent", createdById: agent.id,
    });
    const thread = await ctx.db.transaction((tx) => publishSystemRequest(tx, companyId, {
      key: `rule:${ruleId}`, view: "required", since: new Date().toISOString(), access: null,
      source: { kind: "rule", rule: { id: ruleId, kind: "rule", text: "Ask before publishing.", reason: "Publishing is public.",
        agentId: agent.id, agentName: "Writer", businessFunctionId: null, teamSlug: null, cleanInARow: 0, offers: [], since: new Date().toISOString() } },
    }, newId()));
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${thread.id}`;
    const detail = await (await ctx.request("GET", path)).json();
    expect(detail).toMatchObject({ ownerAgentId: agent.id, messages: [{ sender: { kind: "system", role: "System" } }],
      actions: [{ mode: "source", key: "review_rule" }] });
    expect((await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: detail.currentAttemptId, body: "Where will this apply?" })).status).toBe(200);
    expect(await wakesFor(ctx, companyId, agent.id)).toContainEqual(expect.objectContaining({ reason: "question_answered", taskId: null }));
  });

  it("accepts a follow-up after the person resolves a rule through its source controls", async () => {
    const { companyId, agent } = await scene();
    const ruleId = newId();
    await ctx.db.insert(rules).values({
      id: ruleId, companyId, text: "Ask before publishing.", reason: "Publishing is public.", source: "proposed",
      status: "proposed", createdByKind: "agent", createdById: agent.id,
    });
    const base = `/api/v1/companies/${companyId}`;
    const list = await (await ctx.request("GET", base + "/mailbox/conversations")).json();
    const path = base + `/mailbox/conversations/${list.aliases[`rule:${ruleId}`]}`;
    expect((await ctx.request("POST", base + `/rules/${ruleId}/accept`, {})).status).toBe(200);
    const detail = await (await ctx.request("GET", path)).json();
    expect(detail).toMatchObject({ currentAttemptId: null, actions: [], messages: [{ attempt: { status: "cancelled", outcome: "closed" } }] });
    expect((await ctx.request("POST", path + "/reply", {
      deliveryKey: newId(), expectedAttemptId: null, body: "Please share the rule with the team.",
    })).status).toBe(200);
  });

  it("rejects a source task from another team", async () => {
    const company = await createCompany(ctx);
    const first = await createTeam(ctx, company.id, { name: "First", slug: "first" });
    const second = await createTeam(ctx, company.id, { name: "Second", slug: "second" });
    const fn = await createBusinessFunctionWithNoGuardrails(ctx, company.id, { teamId: second.id, name: "Editorial", slug: "editorial" });
    const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Writer", teamId: first.id });
    await ctx.db.update(agents).set({ teamId: first.id }).where(eq(agents.id, agent.id));
    for (const ownership of [{ businessFunctionId: fn.id }, { teamId: second.id }]) {
      const task = await createTask(ctx, company.id, { title: "A task on the second team", ...ownership });
      const sent = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`,
        { kind: "confirmation", title: "Confirm", payload: { prompt: "Confirm?" }, draft: { subject: "Confirm", body: "Please confirm.", deliveryKey: newId() } },
        asAgent(agent.apiKey.token));
      expect(sent.status).toBe(404);
    }
  });
});

describe("interactions", () => {
  it("asks one question that stops the task, blocks the task, answers it, and wakes the agent once", async () => {
    const { companyId, agent, task } = await scene();
    const asked = await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "questions", title: "Which name?", payload: { questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Lodestar" }] }], stopsTheTask: true } },
      asAgent(agent.apiKey.token),
    );
    expect(asked.status).toBe(201);
    const interaction = (await asked.json()) as { id: string; status: string; delivery: string };
    expect(interaction).toMatchObject({ status: "pending", delivery: "not_applicable" });

    const blocked = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(blocked.blockedReason).toMatchObject({ code: "question_pending", params: { title: "Which name?", agent: "Writer" } });

    const answered = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${interaction.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"] }] });
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({ status: "answered", delivery: "pending", result: { answers: [{ questionId: "q1", optionIds: ["a"] }] } });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    const wakes = await wakesFor(ctx, companyId, agent.id);
    expect(wakes.filter((w) => w.reason === "question_answered")).toHaveLength(1);
  });

  describe("a question that does not stop its task", () => {
    const NAME = { kind: "questions", title: "Which name?", payload: { questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Lodestar" }] }] } };
    const taskOf = async (companyId: string, taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()) as { status: string; blockedReason: { code: string } | null };

    it("keeps optional questions out of required work and wakes the agent if the owner answers", async () => {
      const { companyId, agent, task } = await scene();
      const before = await taskOf(companyId, task.id);
      const asked = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, NAME, asAgent(agent.apiKey.token));
      expect(asked.status).toBe(201);
      const interaction = (await asked.json()) as { id: string; payload: Record<string, unknown> };
      expect(interaction.payload).toMatchObject({ blocksTask: false });
      expect(interaction.payload).not.toHaveProperty("stopsTheTask");
      expect(await taskOf(companyId, task.id)).toMatchObject({ status: before.status, blockedReason: null });

      const waiting = await ctx.services.waiting.list(companyId, new Date());
      expect(waiting.groups.flatMap((group) => group.questions).map((question) => question.id)).not.toContain(interaction.id);
      const inbox = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json()) as { decisions: { kind: string; interaction?: { id: string } }[] };
      expect(inbox.decisions.filter((decision) => decision.kind === "question").map((decision) => decision.interaction?.id)).toEqual([interaction.id]);

      const answered = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${interaction.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["b"] }] });
      expect(await answered.json()).toMatchObject({ status: "answered", delivery: "pending" });
      const wakes = (await wakesFor(ctx, companyId, agent.id)).filter((wake) => wake.reason === "question_answered");
      expect(wakes).toMatchObject([{ taskId: task.id, payload: { interactionId: interaction.id } }]);
      expect((await taskOf(companyId, task.id)).blockedReason).toBeNull();
    });

    it("takes nothing off a task that the agent blocked for another reason, and still wakes the agent", async () => {
      const { companyId, agent, task } = await scene();
      const interaction = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, NAME, asAgent(agent.apiKey.token))).json()) as { id: string };
      const run = await startRun(ctx, companyId, agent.id, task.id);
      expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "The build machine is down." }, boundAgent(agent.apiKey.token, run.id))).status).toBe(200);
      await finishRun(ctx, run.id);
      expect(await taskOf(companyId, task.id)).toMatchObject({ status: "blocked", blockedReason: { code: "agent_blocked" } });

      await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${interaction.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"] }] });
      expect(await taskOf(companyId, task.id)).toMatchObject({ status: "blocked", blockedReason: { code: "agent_blocked" } });
      expect((await wakesFor(ctx, companyId, agent.id)).filter((wake) => wake.reason === "question_answered")).toHaveLength(1);
    });

    it("does not hide a question that stops the task, and that one still blocks", async () => {
      const { companyId, agent, task } = await scene();
      await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, NAME, asAgent(agent.apiKey.token));
      const stops = { ...NAME, title: "Which owner?", payload: { ...NAME.payload, stopsTheTask: true } };
      const second = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, stops, asAgent(agent.apiKey.token))).json()) as { id: string; payload: Record<string, unknown> };
      expect(second.payload).toMatchObject({ blocksTask: true });
      expect((await taskOf(companyId, task.id)).blockedReason).toMatchObject({ code: "question_pending", params: { title: "Which owner?" } });
      await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${second.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"] }] });
      expect((await taskOf(companyId, task.id)).blockedReason).toBeNull();
    });
  });

  it("refuses an ask with 3 questions or with a question that has 1 option, and says what to ask in its place", async () => {
    const { companyId, agent, task } = await scene();
    const question = (id: string, options = [{ id: "a", label: "Northstar" }, { id: "b", label: "Lodestar" }]) => ({ id, prompt: "Which name?", options });
    const ask = (questions: unknown[]) => ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "questions", title: "Which name?", payload: { questions } }, asAgent(agent.apiKey.token));
    const three = await ask([question("q1"), question("q2"), question("q3")]);
    expect(three.status).toBe(400);
    expect((await three.json()).error.details.fields).toEqual([{ path: "payload.questions", message: ASK_AT_MOST_TWO }]);
    const open = await ask([{ ...question("q1", [{ id: "a", label: "Northstar" }]), allowOther: true }]);
    expect(open.status).toBe(400);
    expect((await open.json()).error.details.fields).toEqual([{ path: "payload.questions.0.options", message: ASK_WITH_OPTIONS }]);
    // Issue #10: a prompt over 400 characters is refused with what to cut.
    const long = await ask([{ ...question("q1"), prompt: "x".repeat(ASK_PROMPT_MAX + 1) }]);
    expect(long.status).toBe(400);
    expect((await long.json()).error.details.fields).toEqual([{ path: "payload.questions.0.prompt", message: ASK_SHORT_PROMPT }]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/interactions`)).json()).items).toEqual([]);

    const two = await ask([question("q1"), question("q2")]);
    expect(two.status).toBe(201);
    expect(((await two.json()) as { payload: { questions: { allowOther: boolean }[] } }).payload.questions.map((q) => q.allowOther)).toEqual([true, true]);
  });

  it("still lists and takes the answer of a stored request with 4 questions and no options", async () => {
    const { companyId, agent, task } = await scene();
    const questions = ["q1", "q2", "q3", "q4"].map((id) => ({ id, prompt: `Question ${id}?`, selectionMode: "single", required: true, allowOther: true, options: [] }));
    const id = newId();
    await ctx.db.insert(taskInteractions).values({ id, companyId, taskId: task.id, kind: "questions", status: "pending", title: "Four things", payload: { questions }, requestedByAgentId: agent.id, sourceRunId: null, idempotencyKey: null, delivery: "not_applicable" });
    const listed = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/interactions`)).json()) as { items: { id: string; payload: unknown }[] };
    expect(QuestionsPayload.parse(listed.items[0]!.payload).questions).toHaveLength(4);
    const answered = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${id}/respond`, { answers: questions.map((q) => ({ questionId: q.id, otherText: "In my own words." })) });
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({ status: "answered", delivery: "pending" });
  });

  it("blocks with confirmation_pending for a confirmation and records accept and reject", async () => {
    const { companyId, agent, task } = await scene();
    const confirm = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Delete the old files?", payload: { prompt: "Delete the old files?", rejectRequiresReason: true } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason.code).toBe("confirmation_pending");
    const rejected = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${confirm.id}/reject`, { reason: "Keep them for now." });
    expect(await rejected.json()).toMatchObject({ status: "rejected", result: { reason: "Keep them for now." } });

    const second = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "checkbox_confirmation", title: "Which files?", payload: { prompt: "Which files?", options: [{ id: "a", label: "logs" }, { id: "b", label: "builds" }] } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${second.id}/accept`, { selectedOptionIds: ["a"] });
    expect(await accepted.json()).toMatchObject({ status: "accepted", result: { selectedOptionIds: ["a"] } });
  });

  it("records item verdicts and creates the suggested tasks the operator accepted", async () => {
    const { companyId, agent, task } = await scene();
    const verdicts = (await (await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "item_verdicts", title: "Review these three", payload: { prompt: "Review these three", items: [{ id: "i1", label: "One" }, { id: "i2", label: "Two" }] } },
      asAgent(agent.apiKey.token),
    )).json()) as { id: string };
    const decided = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${verdicts.id}/verdicts`, { verdicts: [{ id: "i1", verdict: "approve" }, { id: "i2", verdict: "reject", reason: "Out of scope." }] });
    expect(await decided.json()).toMatchObject({ status: "answered", result: { verdicts: [{ id: "i1", verdict: "approve" }, { id: "i2", verdict: "reject", reason: "Out of scope." }] } });

    const suggested = (await (await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "suggested_tasks", title: "Two follow-ups", payload: { tasks: [{ clientKey: "k1", title: "Write the changelog" }, { clientKey: "k2", title: "Email the customer" }] } },
      asAgent(agent.apiKey.token),
    )).json()) as { id: string };
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${suggested.id}/accept`, { selectedClientKeys: ["k1"] });
    expect(await accepted.json()).toMatchObject({ status: "accepted" });
    const children = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks?parentTaskId=${task.id}`)).json()).items as { title: string }[];
    expect(children.map((t) => t.title)).toEqual(["Write the changelog"]);
  });

  it("closes an approval and delivers the agent's withdrawal explanation in the same thread", async () => {
    const { companyId, agent, task } = await scene();
    const key = asAgent(agent.apiKey.token);
    const sent = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Review the ending", taskIds: [task.id],
      draft: { subject: "Review the ending", body: "Can we use this ending?", deliveryKey: newId() } }, key);
    const { id, requestThreadId } = await sent.json();
    const message = "Hi Boss, I checked the sources again. They don't support this ending, so I’m withdrawing it. I'll send a revised draft.";
    const withdraw = () => ctx.request("POST", `/api/v1/agents/me/interactions/${id}/withdraw`, { message }, key);
    expect((await withdraw()).status).toBe(200);
    const read = async () => (await ctx.request("GET", `/api/v1/companies/${companyId}/mailbox/conversations/${requestThreadId}`)).json();
    expect(await read()).toMatchObject({ needsAction: false, currentAttemptId: null, approvalAttemptId: null, actions: [],
      messages: [{ attempt: { status: "cancelled" } }, { body: message, sender: { kind: "agent", id: agent.id }, attempt: null }] });
    expect((await withdraw()).status).toBe(200);
    expect((await read()).messages).toHaveLength(2);
  });

  it("delivers the explanation for an older request that has no inbox thread yet", async () => {
    const { companyId, agent, task } = await scene();
    const key = asAgent(agent.apiKey.token);
    const response = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Review the first ending", taskIds: [task.id] }, key);
    const { id } = await response.json();
    const message = "Hi Boss, I checked the interviews and found a better source. I’m withdrawing this draft.";
    const withdrawn = await ctx.request("POST", `/api/v1/agents/me/interactions/${id}/withdraw`, { message }, key);
    expect(withdrawn.status).toBe(200);
    const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/mailbox/conversations`)).json();
    const threadId = list.aliases[`question:${id}`];
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/mailbox/conversations/${threadId}`)).json();
    expect(detail).toMatchObject({ currentAttemptId: null, needsAction: false, actions: [], messages: [{ body: message, sender: { id: agent.id } }] });
  });

  it("lets the asking agent withdraw its own question and nobody else, and offers no operator cancel", async () => {
    const { companyId, agent, task } = await scene();
    const other = (await hireAgent(ctx, companyId, { role: "designer", name: "Intern" })) as { apiKey: { token: string } };
    const asked = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/agents/me/interactions/${asked.id}/withdraw`, {}, asAgent(other.apiKey.token))).status).toBe(403);
    const withdrawn = await ctx.request("POST", `/api/v1/agents/me/interactions/${asked.id}/withdraw`, {}, asAgent(agent.apiKey.token));
    expect(await withdrawn.json()).toMatchObject({ status: "withdrawn" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    // There is no operator cancel and no dismiss: the only verbs are answer and withdraw.
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/cancel`, {})).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/dismiss`, {})).status).toBe(404);
  });

  it("puts the interaction in the thread and refuses an answer twice", async () => {
    const { companyId, agent, task } = await scene();
    const asked = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const thread = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json()).items as { type: string; interaction?: { id: string } }[];
    expect(thread.some((item) => item.type === "interaction" && item.interaction!.id === asked.id)).toBe(true);
    await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/accept`, {});
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/accept`, {})).status).toBe(409);
  });

  it("binds a run when the header is present and none when it is not", async () => {
    const { companyId, agent, task } = await scene();
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const bound = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Bound?", payload: { prompt: "Bound?" } }, boundAgent(agent.apiKey.token, run.id))).json()) as { sourceRunId: string | null };
    expect(bound.sourceRunId).toBe(run.id);
    const free = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Free?", payload: { prompt: "Free?" } }, asAgent(agent.apiKey.token))).json()) as { sourceRunId: string | null };
    expect(free.sourceRunId).toBeNull();
  });
});

/** Part 3, Task 3.14: the request to approve, with its three answers. */
describe("the approve request", () => {
  /** A request the server opens on the task, as a rule hold or an agent's own request does. */
  const openRequest = (companyId: string, taskId: string, agentId: string) =>
    ctx.db.transaction((tx) => seedApproval(ctx, tx, companyId, taskId, { title: "Post the launch note", detail: "It is ready." }, { kind: "agent", id: agentId }));
  const taskOf = async (companyId: string, taskId: string) => (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json();

  it("shows on the task as an approval, and the approve wakes the agent and clears the sentence", async () => {
    const { companyId, agent, task } = await scene();
    const request = await openRequest(companyId, task.id, agent.id);
    expect(request).toMatchObject({ kind: "approve", status: "pending", changesRequested: 0 });
    expect((await taskOf(companyId, task.id)).blockedReason).toMatchObject({ code: "approval_pending", params: { title: "Post the launch note", agent: "Writer" } });

    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, { note: "Go." });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ status: "accepted", delivery: "pending", result: { note: "Go.", effectState: "pending", effectError: null } });
    expect((await taskOf(companyId, task.id)).blockedReason).toBeNull();
    expect((await wakesFor(ctx, companyId, agent.id)).filter((w) => w.reason === "question_answered")).toHaveLength(1);
  });

  it("records a refusal with its reason and refuses a second answer", async () => {
    const { companyId, agent, task } = await scene();
    const request = await openRequest(companyId, task.id, agent.id);
    const refused = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/reject`, { reason: "Not this week." });
    expect(await refused.json()).toMatchObject({ status: "rejected", result: { note: "Not this week.", effectState: "failed" } });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, {})).status).toBe(409);
  });

  it("asks for a change: records the note, counts it, and wakes the agent with the note and the tool to call again", async () => {
    const { companyId, agent, task } = await scene();
    const request = await openRequest(companyId, task.id, agent.id);
    const sent = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/request-change`, { note: "Say the date." });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toMatchObject({ status: "change_requested", changesRequested: 1, result: { note: "Say the date." } });
    const wake = (await wakesFor(ctx, companyId, agent.id)).find((w) => w.reason === "commented");
    expect(wake?.payload).toMatchObject({ sentBack: { interactionId: request.id, taskId: task.id, note: "Say the date.", again: "request_approval" } });
    // The agent owes the next move, so the task no longer says it waits on the person.
    expect((await taskOf(companyId, task.id)).blockedReason).toBeNull();

    const reopened = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, null, { title: "Post the launch note" }).then(requestedInteraction);
    expect(reopened).toMatchObject({ status: "pending", result: null, changesRequested: 1 });
    expect(Date.parse(reopened.pendingSince)).toBeGreaterThanOrEqual(Date.parse(request.pendingSince));
  });

  it("keeps an unpublished decision immutable until the caller can address its attempt", async () => {
    const { companyId, agent, task } = await scene();
    const first = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, null, { title: "Concept check v8", detail: "The v8 script." }).then(requestedInteraction);
    const second = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, null, { title: "Concept check v9", detail: "The v9 script." }).then(requestedInteraction);
    expect(second).toMatchObject({ id: first.id, status: "pending", title: "Concept check v8", payload: { detail: "The v8 script." } });
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    expect(thread.items.filter((i: { type: string; interaction?: { kind: string } }) => i.interaction?.kind === "approve")).toHaveLength(1);
  });

  it("an ask from a run that started before the person sent the card back leaves the card with the agent", async () => {
    const { companyId, agent, task } = await scene();
    const early = await startRun(ctx, companyId, agent.id, task.id);
    const card = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, early.id, { title: "Concept check v8" }).then(requestedInteraction);
    await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${card.id}/request-change`, { note: "Use my outline from beat 4." });
    // The early run had not read the note. Its ask does not count as the change (MYORGA-646).
    const stale = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, early.id, { title: "Concept check v8, new picture plan" }).then(requestedInteraction);
    expect(stale).toMatchObject({ id: card.id, status: "change_requested", title: "Concept check v8" });
    const late = await startRun(ctx, companyId, agent.id, task.id, "commented");
    const fresh = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, late.id, { title: "Concept check v9" }).then(requestedInteraction);
    expect(fresh).toMatchObject({ id: card.id, status: "pending", title: "Concept check v9" });
  });

  it("refuses a change asked on a request that is not an approve request", async () => {
    const { companyId, agent, task } = await scene();
    const asked = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Delete the old files?", payload: { prompt: "Delete the old files?" } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/request-change`, { note: "Later." })).status).toBe(409);
  });

  it("an agent cannot post an approve request through the question door", async () => {
    const { agent, task } = await scene();
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "approve", title: "Approve me", payload: { title: "Approve me", effect: { kind: "complete_task", taskId: task.id } } }, asAgent(agent.apiKey.token));
    expect(res.status).toBe(400);
  });
});

/** Task 2.1: an agent shows the boss files on a request, and on each choice of a question. */
describe("files on a request", () => {
  /** A text artifact handed over on a task: the cheapest artifact, and its function is its task's. */
  const fileOn = async (companyId: string, taskId: string | null, title: string, producedByAgentId: string | null = null) => {
    const id = newId();
    await ctx.db.insert(artifacts).values({ id, companyId, kind: "text", title, body: title, taskId, producedByAgentId });
    return id;
  };

  async function twoFunctions() {
    const company = (await createCompany(ctx)) as { id: string };
    const one = (await createTeam(ctx, company.id, { name: "One", slug: "one" })) as { id: string };
    const two = (await createTeam(ctx, company.id, { name: "Two", slug: "two" })) as { id: string };
    const fn = await createBusinessFunctionWithNoGuardrails(ctx, company.id, { teamId: one.id, name: "Voices", slug: "voices" });
    const otherFn = await createBusinessFunctionWithNoGuardrails(ctx, company.id, { teamId: two.id, name: "Pictures", slug: "pictures" });
    const teamOfOne = one.id;
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Pick a voice", assignee: { kind: "agent", id: agent.id }, businessFunctionId: fn.id })) as { id: string };
    const elsewhere = (await createTask(ctx, company.id, { title: "Pick a picture", businessFunctionId: otherFn.id })) as { id: string };
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    return { companyId: company.id, agent, task, elsewhere, teamOfOne };
  }
  const question = (options: { id: string; label: string; artifactId?: string }[], attachments: unknown[] = []) => ({
    kind: "questions",
    title: "Which voice do you like?",
    payload: { questions: [{ id: "voice", prompt: "Which voice do you like?", options }], attachments },
  });

  it("keeps the attachments and the file of each choice through the ask, and shows them on the request read back", async () => {
    const { companyId, agent, task } = await twoFunctions();
    const [calm, bright, deep, cover] = [await fileOn(companyId, task.id, "Calm"), await fileOn(companyId, task.id, "Bright"), await fileOn(companyId, task.id, "Deep"), await fileOn(companyId, task.id, "Cover")];
    const options = [{ id: "calm", label: "Calm", artifactId: calm }, { id: "bright", label: "Bright", artifactId: bright }, { id: "deep", label: "Deep", artifactId: deep }];
    const asked = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, question(options, [{ artifactId: cover, caption: "The cover" }]), asAgent(agent.apiKey.token));
    expect(asked.status, await asked.clone().text()).toBe(201);
    const list = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/interactions`)).json()) as { items: { id: string; payload: unknown }[] };
    const read = QuestionsPayload.parse(list.items[0]!.payload);
    expect(read.attachments).toEqual([{ artifactId: cover, caption: "The cover" }]);
    expect(read.questions[0]!.options.map((option) => option.artifactId)).toEqual([calm, bright, deep]);
    expect(read.questions[0]).toMatchObject({ required: true, allowOther: true });

    const approval = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Use the calm voice", taskIds: [task.id], attachments: [{ artifactId: calm, caption: "The calm voice" }] }, asAgent(agent.apiKey.token));
    expect(approval.status, await approval.clone().text()).toBe(201);
    expect((await approval.json()).payload).toMatchObject({ attachments: [{ artifactId: calm, caption: "The calm voice" }] });
  });

  it("refuses a file of another organization, and names the id", async () => {
    const { agent, task } = await twoFunctions();
    const stranger = await createCompany(ctx, { name: "Stranger", slug: "stranger" });
    const theirTask = (await createTask(ctx, stranger.id, { title: "Their task" })) as { id: string };
    const theirs = await fileOn(stranger.id, theirTask.id, "Theirs");
    const options = [{ id: "a", label: "Mine" }, { id: "b", label: "Theirs", artifactId: theirs }];
    const asked = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, question(options), asAgent(agent.apiKey.token));
    expect(asked.status).toBe(400);
    expect((await asked.json()).error.message).toContain(`No file ${theirs} in this organization.`);
    const approval = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Use it", taskIds: [task.id], attachments: [{ artifactId: theirs }] }, asAgent(agent.apiKey.token));
    expect(approval.status).toBe(400);
    expect((await approval.json()).error.message).toContain(theirs);
  });

  it("refuses a file of another business function, and names the id", async () => {
    const { companyId, agent, task, elsewhere } = await twoFunctions();
    const mine = await fileOn(companyId, task.id, "Mine");
    const other = await fileOn(companyId, elsewhere.id, "Other");
    const asked = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, question([{ id: "a", label: "Mine", artifactId: mine }, { id: "b", label: "Plain" }], [{ artifactId: other }]), asAgent(agent.apiKey.token));
    expect(asked.status).toBe(400);
    expect((await asked.json()).error.message).toBe(`The file ${other} belongs to another business function than this task. Give a file that was handed over in this task's function.`);
  });

  it("finds the function of a file with no task through the team of the agent that made it", async () => {
    const { companyId, agent, task, teamOfOne } = await twoFunctions();
    const teammate = (await hireAgent(ctx, companyId, { role: "designer", name: "Teammate" })) as { id: string };
    const outsider = (await hireAgent(ctx, companyId, { role: "designer", name: "Outsider" })) as { id: string };
    await ctx.db.update(agents).set({ teamId: teamOfOne }).where(eq(agents.id, teammate.id));
    const ours = await fileOn(companyId, null, "Ours", teammate.id);
    const loose = await fileOn(companyId, null, "Loose", outsider.id);
    const ask = (artifactId: string) => ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, question([{ id: "a", label: "A", artifactId }, { id: "b", label: "B" }]), asAgent(agent.apiKey.token));
    const fine = await ask(ours);
    expect(fine.status, await fine.clone().text()).toBe(201);
    const refused = await ask(loose);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error.message).toContain(loose);
  });

  it("on a task under no function, takes a file of the same task or of the asking agent, and refuses any other", async () => {
    const { companyId, agent } = await twoFunctions();
    const bare = (await createTask(ctx, companyId, { title: "Pick a sound", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const otherBare = (await createTask(ctx, companyId, { title: "Another task" })) as { id: string };
    const sameTask = await fileOn(companyId, bare.id, "Same task");
    const mine = await fileOn(companyId, otherBare.id, "Mine", agent.id);
    const stranger = await fileOn(companyId, otherBare.id, "Someone else's");
    const ask = (artifactId: string) => ctx.request("POST", `/api/v1/agents/me/tasks/${bare.id}/interactions`, question([{ id: "a", label: "A", artifactId }, { id: "b", label: "B" }]), asAgent(agent.apiKey.token));
    expect((await ask(sameTask)).status).toBe(201);
    expect((await ask(mine)).status).toBe(201);
    const refused = await ask(stranger);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error.message).toContain(stranger);
  });

  it("refuses a question that is not required, and more than 6 files", async () => {
    const { companyId, agent, task } = await twoFunctions();
    const options = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
    const optional = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "questions", title: "Which?", payload: { questions: [{ id: "q", prompt: "Which?", required: false, options }] } }, asAgent(agent.apiKey.token));
    expect(optional.status).toBe(400);
    const file = await fileOn(companyId, task.id, "One");
    const seven = Array.from({ length: 7 }, () => ({ artifactId: file }));
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, question(options, seven), asAgent(agent.apiKey.token))).status).toBe(400);
    expect((await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Use it", taskIds: [task.id], attachments: seven }, asAgent(agent.apiKey.token))).status).toBe(400);
  });
});

describe("one material decision across permission and review", () => {
  it("refuses stale exact material instead of creating an unpinned permission", async () => {
    const { companyId, agent, task } = await scene(true);
    const auth = boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, task.id)).id);
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: task.id,
      title: "Supplier recommendation", key: "recommendation", body: "Order one pallet." }, { kind: "agent", id: agent.id, runId: (await startRun(ctx, companyId, agent.id, task.id)).id });
    const response = await ctx.request("POST", "/api/v1/agents/me/approvals", {
      taskIds: [task.id], title: "Approve the recommendation", decisionScope: "exact_material",
      subject: { kind: "document", documentId: doc.id, title: doc.title, body: "Order twelve pallets.", previousBody: null },
      draft: { subject: "Supplier decision", body: "Can we use this version?", deliveryKey: newId() },
    }, auth);
    expect(response.status).toBe(409);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toHaveLength(0);
  });

  it("keeps quality review inside an independent assignment", async () => {
    const { companyId, agent } = await scene();
    const task = await ctx.db.transaction(tx => ctx.services.tasks.createWithin(tx, companyId, {
      title: "Check the storage forecast", description: "", status: "todo", priority: 0, parentTaskId: null,
      dueDate: null, businessFunctionId: null, assignee: { kind: "agent", id: agent.id },
    }, { kind: "user", id: ctx.operator.id }, { directAssignment: true, assignmentMode: "delivery-v1" }));
    const review = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, null,
      { title: "Review forecast" }, { command: { kind: "review", summary: "Review forecast" } });
    expect(review).toEqual({ taskId: task.id, disposition: "internal_review" });
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toHaveLength(0);
  });

  describe.each([false, true])("requireAcceptance=%s", requireAcceptance => {
    it.each(["permission", "review", "concurrent"] as const)("resolves one policy, %s first", async order => {
      const { companyId, agent, task } = await scene(requireAcceptance);
      const auth = boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, task.id)).id);
      const doc = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: task.id,
        title: "Supplier recommendation", key: "recommendation", body: "Start with one pallet." }, { kind: "agent", id: agent.id, runId: (await startRun(ctx, companyId, agent.id, task.id)).id });
      const draft = () => ({ subject: "Supplier decision", body: "Can we use this version?", deliveryKey: newId() });
      let permissionAuth = auth;
      if (order === "concurrent") {
        const supervisor = await hireAgent(ctx, companyId, { role: "engineer", name: "Supervisor" }) as typeof agent;
        await ctx.db.update(agents).set({ reportsToAgentId: supervisor.id }).where(eq(agents.id, agent.id));
        const oversight = await createTask(ctx, companyId, { title: "Review supplier options", assignee: { kind: "agent", id: supervisor.id } });
        permissionAuth = boundAgent(supervisor.apiKey.token, (await startRun(ctx, companyId, supervisor.id, oversight.id)).id);
      }
      const permission = () => ctx.request("POST", "/api/v1/agents/me/approvals", {
        taskIds: [task.id], title: "Approve the recommendation", decisionScope: "exact_material",
        subject: { kind: "document", documentId: doc.id, title: doc.title, body: doc.currentRevision.body, previousBody: null },
        draft: draft(),
      }, permissionAuth);
      const review = () => ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/request-review`, {
        summary: "Review the recommendation", draft: { ...draft(), revisionId: doc.currentRevision.id },
      }, auth);
      const responses = order === "concurrent" ? await Promise.all([permission(), review()]) :
        order === "review" ? [await review(), await permission()] : [await permission(), await review()];
      for (const res of responses) expect(res.ok, await res.clone().text()).toBe(true);
      const rows = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id));
      if (!requireAcceptance) {
        expect(rows).toHaveLength(0);
        for (const response of responses) expect(await response.json()).toMatchObject({ disposition: "continue" });
        expect((await ctx.services.tasks.getPlain(companyId, task.id)).status).not.toBe("in_review");
        expect(await ctx.sql`select * from flywheel.request_thread_attempts`).toHaveLength(0);
        return;
      }
      expect(rows).toHaveLength(1);
      expect(rows[0]?.payload).toMatchObject({ effect: { kind: "complete_task", taskId: task.id }, reviewedDocument: { revisionId: doc.currentRevision.id } });
      expect((await ctx.services.tasks.getPlain(companyId, task.id)).status).toBe("in_review");
      expect(await ctx.sql`select * from flywheel.request_thread_attempts`).toHaveLength(1);
      expect(rows[0]?.idempotencyKey).toBeTruthy();
      const [one, two] = await Promise.all(responses.map(r => r.json()));
      expect(one.requestThreadId).toBeTruthy();
      expect(one.requestThreadId).toBe(two.requestThreadId);
    });
  });
});
