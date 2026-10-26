import { aChiefCompany, asAgent, createCompany, createTask, finishRun, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/**
 * Plan 1.1: the Chief asks with `ask_user_questions` when she knows the choices, so the Boss clicks instead of
 * retyping. Her conversation is a task like any other, and the inbox has to say so, or its Answer button takes him
 * out of the one view he reads her in.
 */
describe("a question on the Chief's conversation", () => {
  it("is marked for her page; a question on any other task is not", async () => {
    const { company, token, conversationTaskId } = await aChiefCompany(ctx);
    const task = (await createTask(ctx, company.id, { title: "Work" })) as { id: string };
    const ask = (taskId: string, title: string) =>
      ctx.request(
        "POST",
        `/api/v1/agents/me/tasks/${taskId}/interactions`,
        { kind: "questions", title, payload: { questions: [{ id: "q1", prompt: title, selectionMode: "single", allowOther: false, options: [{ id: "a", label: "Northstar" }] }] } },
        asAgent(token),
      );
    expect((await ask(conversationTaskId, "Which name?")).status).toBe(201);
    expect((await ask(task.id, "Which font?")).status).toBe(201);

    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string; params: { title?: string }; atChief?: boolean }> };
    const questions = inbox.decisions.filter((d) => d.kind === "question");
    expect(questions.find((d) => d.params.title === "Which name?")?.atChief).toBe(true);
    expect(questions.find((d) => d.params.title === "Which font?")?.atChief).toBe(false);
  });
});

describe("the decisions inbox", () => {
  it("lists one row per open approval, pending interaction, quarantined artifact, and budget incident, oldest first", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string; identifier: string };
    await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200", taskIds: [task.id] }, asAgent(agent.apiKey.token));
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token));
    // Under review, so its next comment is quarantined and asks its own one question. The boundary has to name the task
    // it may still speak on: an empty boundary is a fence, and the comment would be refused before it could be stamped.
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [task.id] } });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Findings" }, asAgent(agent.apiKey.token));
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 100 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    const kinds = (inbox.decisions as { kind: string }[]).map((d) => d.kind);
    // Four kinds, one list: the order is the order they arrived in, not a ranking by kind.
    expect(kinds).toEqual(["approval", "question", "promotion", "budget_incident"]);
    // Oldest first, and every row carries a code and params, never a sentence the server wrote.
    const since = (inbox.decisions as { since: string }[]).map((d) => Date.parse(d.since));
    expect(since).toEqual([...since].sort((a, b) => a - b));
    expect(inbox.decisions[0]).toMatchObject({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200" }, actions: ["approve", "decline", "request_revision"] });
    expect(inbox.decisions[1]).toMatchObject({ sentence: "confirmation", params: { agent: "Writer", title: "Go?", identifier: task.identifier }, actions: ["answer"] });
    expect(inbox.decisions[2]).toMatchObject({ sentence: "promotion", params: { agent: "Writer", title: "Findings" }, actions: ["publish", "keep_hidden"] });
    expect(inbox.decisions[3]).toMatchObject({ sentence: "budget_incident", actions: ["keep_paused", "raise_budget"] });
    for (const decision of inbox.decisions as Record<string, unknown>[]) {
      expect(Object.values(decision).every((value) => typeof value !== "string" || !String(value).includes(" is "))).toBe(true);
    }
  });

  it("marks a row older than a day with its age in days", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200" }, asAgent(agent.apiKey.token))).json()) as { id: string };
    /**
     * Three days and an hour, not three days exactly.
     *
     * The age is a floor, the timestamp is written by Postgres and the floor is computed against the
     * application's clock — so at exactly three days any drift between the container and the host rounds it
     * to two. Testing a floor at its own boundary tests the clocks, not the code: this failed once under
     * load for exactly that reason.
     */
    await ctx.db.execute(`update hindsight_os.approvals set created_at = now() - interval '3 days 1 hour' where id = '${approval.id}'`);
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    expect(inbox.decisions[0].params.days).toBe(3);
  });

  /**
   * This used to assert the task and its decision both appeared, and that the overview counted both. An operator
   * looking at that screen saw one thing listed twice, with a badge of two: the decision saying an answer is wanted
   * and carrying the button, and the task underneath saying the same sentence with nothing to press. The decision is
   * the one that can be acted on, so it is the one that stays.
   */
  it("lists a task whose decision is already above it once, and counts it once", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const mine = (await createTask(ctx, company.id, { title: "Mine", assignee: { kind: "user", id: ctx.operator.id } })) as { id: string };
    const theirs = (await createTask(ctx, company.id, { title: "Theirs", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200", taskIds: [theirs.id] }, asAgent(agent.apiKey.token));

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    // The operator's own task is still theirs to see; the approval-blocked one is in the decision above.
    expect(inbox.items.map((item: { reason: string }) => item.reason)).toEqual(["assigned_to_you"]);
    expect(inbox.unreadCount).toBe(1);
    expect(inbox.decisions).toHaveLength(1);
    const overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/overview`)).json();
    expect(overview.awaitingYou).toBe(2);
    void mine;
  });

  /**
   * The limit of that, and the reason it matches on the code rather than only the task: a task can be in a decision
   * and stalled for something else at the same time. Two real things, both the operator's, both on the screen.
   */
  it("still lists a task that is in a decision and also stalled for an unrelated reason", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const theirs = (await createTask(ctx, company.id, { title: "Theirs", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200", taskIds: [theirs.id] }, asAgent(agent.apiKey.token));
    // Pausing the agent puts its own sentence on the task, which no decision says anything about.
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/pause`);

    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { items: { reason: string; task: { blockedReason: { code: string } | null } }[]; decisions: unknown[] };
    expect(inbox.decisions).toHaveLength(1);
    expect(inbox.items.map((i) => i.task.blockedReason?.code)).toEqual(["agent_paused"]);
  });

  it("drops a decision as soon as it is answered", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200" }, asAgent(agent.apiKey.token))).json()) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${company.id}/approvals/${approval.id}/approve`, {});
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()).decisions as unknown[]).toHaveLength(0);
  });

  /**
   * P10b D7: the account ask, which is neither an approval nor a credential.
   *
   * `connect` and `decline`, not `approve`: the operator goes and connects the account on the Connectors page,
   * and the row is the thing that tells them to. The sentence names the asker and the account and nothing else.
   */
  it("lists an agent's account ask with connect and decline, and drops it once it is answered", async () => {
    const { company, chief, token } = await aChiefCompany(ctx);
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${chief.id}/trust`, { extraClaims: ["tools:request"] });
    const asked = await ctx.request("POST", "/api/v1/agents/me/access-requests", { account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio" }, asAgent(token));
    expect(asked.status).toBe(201);
    const request = (await asked.json()) as { id: string };

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    const row = (inbox.decisions as Record<string, unknown>[]).find((d) => d.kind === "access_request");
    expect(row).toMatchObject({ sentence: "access_request", params: { requester: chief.name, account: "YouTube Studio" }, actions: ["connect", "decline"] });

    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/access-requests/${request.id}/decide`, { status: "declined" })).status).toBe(200);
    const after = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    expect((after.decisions as { kind: string }[]).filter((d) => d.kind === "access_request")).toEqual([]);
  });

  it("uses the hire sentence for a hire approval and offers approve and decline", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const ceo = (await hireAgent(ctx, company.id, { role: "ceo" })) as { apiKey: { token: string } };
    await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern" }, asAgent(ceo.apiKey.token));
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    // Exactly one row: the hire is an approval, and P1's own hires group is gone, so it is never asked about twice.
    expect(inbox.decisions).toHaveLength(1);
    expect(inbox.decisions[0]).toMatchObject({ kind: "approval", sentence: "hire_approval", params: { requester: "CEO", name: "Intern" }, actions: ["approve", "decline"] });
    const overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/overview`)).json();
    expect(overview.awaitingYou).toBe(1);
  });
});
