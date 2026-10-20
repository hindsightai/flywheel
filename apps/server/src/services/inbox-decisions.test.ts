import { asAgent, createCompany, createTask, finishRun, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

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
    expect(inbox.decisions[0]).toMatchObject({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200" }, actions: ["approve", "decline"] });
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
    await ctx.db.execute(`update hindsight_os.approvals set created_at = now() - interval '3 days' where id = '${approval.id}'`);
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    expect(inbox.decisions[0].params.days).toBe(3);
  });

  it("keeps P0's unread state and P2's four task groups beside the decisions, and counts both in the overview", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const mine = (await createTask(ctx, company.id, { title: "Mine", assignee: { kind: "user", id: ctx.operator.id } })) as { id: string };
    const theirs = (await createTask(ctx, company.id, { title: "Theirs", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200", taskIds: [theirs.id] }, asAgent(agent.apiKey.token));

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    expect(inbox.items.map((item: { reason: string }) => item.reason)).toEqual(["needs_you", "assigned_to_you"]);
    expect(inbox.unreadCount).toBe(2);
    expect(inbox.decisions).toHaveLength(1);
    const overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/overview`)).json();
    expect(overview.awaitingYou).toBe(3);
    void mine;
  });

  it("drops a decision as soon as it is answered", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200" }, asAgent(agent.apiKey.token))).json()) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${company.id}/approvals/${approval.id}/approve`, {});
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()).decisions as unknown[]).toHaveLength(0);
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
