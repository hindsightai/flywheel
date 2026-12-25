import { requestedInteraction } from "../support/decisions";
import { eq } from "drizzle-orm";
import { accessRequests } from "@hindsightai/db";
import { asAgent, createCompany, createTask, finishRun, hireAgent, startRun } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { HOLDING_JOB, holdTheStart, withEntry } from "../support/held-start";
import { setupRequestsOf } from "../support/setup-requests";

let ctx: TestContext;

/** Task 3.18: an agent asks the person to approve on a task. The request is an `approve` request. */
const askToApprove = async (companyId: string, agentId: string, taskId?: string) => {
  const on = taskId ?? ((await createTask(ctx, companyId, { title: "Spend", assignee: { kind: "agent", id: agentId } })) as { id: string }).id;
  return ctx.services.interactions.requestFromAgent(companyId, agentId, on, null, { title: "Spend $200" }).then(requestedInteraction);
};

beforeAll(async () => {
  // Legacy fixture for kickoff steps and setup requests created on install.
  ctx = await createLegacyWorkflowContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("the decisions inbox", () => {
  it("lists one row per request to approve, pending interaction, quarantined artifact, and budget incident, oldest first", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string; identifier: string };
    // One request at a time on a task, so the request to approve waits on a task of its own.
    await askToApprove(company.id, agent.id);
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token));
    // Under review, so its next comment is quarantined and asks its own one question. The boundary has to name the task
    // it may still speak on: an empty boundary is a fence, and the comment would be refused before it could be stamped.
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], taskIds: [task.id] } });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Findings" }, asAgent(agent.apiKey.token));
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 100 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    const kinds = (inbox.decisions as { kind: string }[]).map((d) => d.kind);
    // Four kinds, one list: the order is the order they arrived in, not a ranking by kind.
    expect(kinds).toEqual(["question", "question", "promotion", "budget_incident"]);
    // Oldest first, and every row carries a code and params, never a sentence the server wrote.
    const since = (inbox.decisions as { since: string }[]).map((d) => Date.parse(d.since));
    expect(since).toEqual([...since].sort((a, b) => a - b));
    // The person answers a request to approve on its task.
    expect(inbox.decisions[0]).toMatchObject({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200" }, actions: ["answer"] });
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
    const approval = await askToApprove(company.id, agent.id);
    /**
     * Three days and an hour, not three days exactly.
     *
     * The age is a floor, the timestamp is written by Postgres and the floor is computed against the
     * application's clock — so at exactly three days any drift between the container and the host rounds it
     * to two. Testing a floor at its own boundary tests the clocks, not the code: this failed once under
     * load for exactly that reason.
     */
    await ctx.db.execute(`update flywheel.task_interactions set created_at = now() - interval '3 days 1 hour' where id = '${approval.id}'`);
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
    await askToApprove(company.id, agent.id, theirs.id);

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    // The operator's own task is still theirs to see; the approval-blocked one is in the decision above.
    expect(inbox.items.map((item: { reason: string }) => item.reason)).toEqual(["assigned_to_you"]);
    expect(inbox.unreadCount).toBe(1);
    expect(inbox.decisions).toHaveLength(1);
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
    await askToApprove(company.id, agent.id, theirs.id);
    // Pausing the agent puts its own sentence on the task, which no decision says anything about.
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/pause`);

    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { items: { reason: string; task: { blockedReason: { code: string } | null } }[]; decisions: unknown[] };
    expect(inbox.decisions).toHaveLength(1);
    expect(inbox.items.map((i) => i.task.blockedReason?.code)).toEqual(["agent_paused"]);
  });

  it("drops a decision as soon as it is answered", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const approval = await askToApprove(company.id, agent.id);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${approval.id}/accept`, {})).status).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()).decisions as unknown[]).toHaveLength(0);
  });

  /**
   * P10b D7: the account ask, which is neither an approval nor a credential.
   *
   * `connect` and `decline`, not `approve`: the operator goes and connects the account on the Connectors page,
   * and the row is the thing that tells them to. The sentence names the asker and the account and nothing else.
   */
  it("lists an agent's account ask with connect and decline, and drops it once it is answered", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "general", name: "Ada Vance" })) as { id: string; name: string; apiKey: { token: string } };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:request"] });
    const asked = await ctx.request("POST", "/api/v1/agents/me/access-requests", { account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio" }, asAgent(agent.apiKey.token));
    expect(asked.status).toBe(201);
    const request = (await asked.json()) as { id: string };

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    const row = (inbox.decisions as Record<string, unknown>[]).find((d) => d.kind === "access_request");
    expect(row).toMatchObject({ sentence: "access_request", params: { requester: agent.name, account: "YouTube Studio" }, actions: ["connect", "decline"] });

    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/access-requests/${request.id}/decide`, { status: "declined" })).status).toBe(200);
    const after = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    expect((after.decisions as { kind: string }[]).filter((d) => d.kind === "access_request")).toEqual([]);
  });

  /** Task 3.16: a held hire waits on an `approve` request. The inbox lists the request once. Task 3.18 shapes its row. */
  it("lists a held hire once, as its request", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.rules.create(company.id, { businessFunctionId: null, text: "Ask me before any agent hires.", act: "hire_agent" }, { kind: "user", id: ctx.operator.id });
    const ceo = (await hireAgent(ctx, company.id, { role: "ceo" })) as { apiKey: { token: string } };
    await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern" }, asAgent(ceo.apiKey.token));
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    expect(inbox.decisions).toHaveLength(1);
    expect(inbox.decisions[0]).toMatchObject({ kind: "question", params: { title: expect.stringMatching(/ wants to hire Intern as /u) } });
  });
});

/**
 * Part 1, Task 5: a recommended connection is not something the person owes.
 *
 * The Search Console connect task carries an optional setup request and a sign-in. Neither is a decision, and the
 * task is not an item. The blocking request of a job, in a copy of the entry with a job that blocks, is still a decision.
 */
describe("an optional setup request in the inbox", () => {
  it("leaves out the optional connect request, its sign-in and its task, and keeps the blocking request", () => withEntry(holdTheStart("automate-seo-strategy"), async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const made = await ctx.services.solutions.instantiate(company.id, "automate-seo-strategy", { name: "", variables: {} }, { kind: "user", id: ctx.operator.id });
    const owed = await setupRequestsOf(ctx, company.id, made.businessFunctionId);
    const connect = owed.find(({ task }) => task.setupSlotKey === "search-console")!;
    // The connect task makes a sign-in too.
    const signIns = await ctx.db.select().from(accessRequests).where(eq(accessRequests.taskId, connect.task.id));
    expect(signIns).toHaveLength(1);

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    const decisions = inbox.decisions as { kind: string; interaction?: { title: string }; request?: { taskId: string | null } }[];
    expect(decisions.filter((d) => d.kind === "question").map((d) => d.interaction?.title).sort()).toEqual([HOLDING_JOB.title]);
    expect(decisions.filter((d) => d.kind === "access_request" && d.request?.taskId === connect.task.id)).toEqual([]);
    const items = inbox.items as { task: { id: string } }[];
    expect(items.map((item) => item.task.id)).not.toContain(connect.task.id);
  }));
});
