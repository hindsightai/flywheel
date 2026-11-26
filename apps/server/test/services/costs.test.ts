import { createCompany, createProject, createTask, finishRun, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("costs", () => {
  it("books one priced event per finished run and puts the amount on the run row", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, task.id);
    await finishRun(ctx, run.id); // 1M input tokens of Opus 5 = 500 cents
    const events = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/cost-events`)).json()).items as { costCents: number; status: string; provider: string; runId: string }[];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ costCents: 500, status: "estimated", provider: "anthropic", runId: run.id });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/runs/${run.id}`)).json()).billedCents).toBe(500);
  });

  it("prefers the adapter's reported cost, marks an unknown model unpriced, and never books a run twice", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const reported = await startRun(ctx, company.id, agent.id, null);
    await finishRun(ctx, reported.id, { costCents: 42 });
    const unknown = await startRun(ctx, company.id, agent.id, null);
    await finishRun(ctx, unknown.id, { usage: { provider: "openai", model: "gpt-6-sol", inputTokens: 1000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 10 } });
    const events = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/cost-events`)).json()).items as { costCents: number; status: string }[];
    expect(events.map((e) => ({ costCents: e.costCents, status: e.status }))).toEqual(expect.arrayContaining([{ costCents: 42, status: "reported" }, { costCents: 0, status: "unpriced" }]));
    // The `run:` key is unique per company, so a replayed finish books nothing new.
    await ctx.runtime.runs.appendEvent(reported.id, "usage", { provider: "anthropic", model: "claude-opus-5", inputTokens: 1 });
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/cost-events`)).json()).items as unknown[]).length).toBe(2);
  });

  /**
   * The finisher copies the usage field by field, so it drops a field the adapters set unless it names that field.
   * This is the only place the billing can disappear, and a lost billing books a price for a run nobody pays for.
   */
  it("books a finished subscription run as included at zero", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, null);
    await finishRun(ctx, run.id, {
      costCents: 243,
      usage: { provider: "anthropic", model: "claude-opus-5", inputTokens: 1000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 500, billing: "subscription" },
    });

    const events = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/cost-events`)).json()).items as { costCents: number; status: string }[];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ costCents: 0, status: "included" });
    const summary = await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/summary`)).json();
    expect(summary).toMatchObject({ costCents: 0, eventCount: 1 });
    // `unpriced` means nothing could price it, which under `block` stops the work. `included` must never be
    // mistaken for it: a company on a subscription cannot be stopped for want of a price.
    expect(summary).toMatchObject({ includedEventCount: 1, unpricedEventCount: 0 });
  });

  it("still books an API-key run at the price the adapter reported", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, null);
    await finishRun(ctx, run.id, {
      costCents: 243,
      usage: { provider: "anthropic", model: "claude-opus-5", inputTokens: 1000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 500, billing: "api" },
    });
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/summary`)).json()).toMatchObject({ costCents: 243 });
  });

  it("keeps a usage receipt per usage event, numbered from one", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, null);
    await ctx.runtime.runs.appendEvent(run.id, "usage", { provider: "anthropic", model: "claude-opus-5", inputTokens: 10, outputTokens: 2 });
    await ctx.runtime.runs.appendEvent(run.id, "usage", { provider: "anthropic", model: "claude-opus-5", inputTokens: 20, outputTokens: 4 });
    const receipts = await ctx.db.execute<{ sequence: number; complete: boolean }>("select sequence, complete from hindsight_os.run_usage_receipts order by sequence");
    expect(receipts.map((r) => r.sequence)).toEqual([1, 2]);
  });

  it("summarises and breaks down by agent, model, provider, project, and user", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const one = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const two = (await hireAgent(ctx, company.id, { role: "designer", name: "Intern" })) as { id: string };
    const project = (await createProject(ctx, company.id, { key: "SITE", name: "Site" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", projectId: project.id, assignee: { kind: "agent", id: one.id } })) as { id: string };
    await finishRun(ctx, (await startRun(ctx, company.id, one.id, task.id)).id);
    await finishRun(ctx, (await startRun(ctx, company.id, two.id, null)).id, { usage: { provider: "anthropic", model: "claude-haiku-4-5", inputTokens: 1_000_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 } });

    const summary = await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/summary`)).json();
    expect(summary).toMatchObject({ costCents: 600, eventCount: 2, estimatedEventCount: 2, unpricedEventCount: 0, runCount: 2 });

    const byAgent = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=agent`)).json()).rows as { label: string; costCents: number }[];
    expect(byAgent).toEqual([{ label: "Writer", key: one.id, costCents: 500, eventCount: 1, unpricedEventCount: 0, includedEventCount: 0, inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0, runCount: 1 }, expect.objectContaining({ label: "Intern", costCents: 100 })]);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=model`)).json()).rows as { label: string }[]).map((r) => r.label)).toEqual(["claude-opus-5", "claude-haiku-4-5"]);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=provider`)).json()).rows as { label: string }[]).map((r) => r.label)).toEqual(["anthropic"]);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=project`)).json()).rows as { label: string; costCents: number }[])).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Site", costCents: 500 })]),
    );
    // Both runs are on agent-assigned tasks woken by nobody, so the by-person breakdown is one unattributed row:
    // the server sends `key: null` and an empty label, and the web names it from `en.json`.
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=user`)).json()).rows as { key: string | null; label: string }[])).toEqual([
      expect.objectContaining({ key: null, label: "", costCents: 600 }),
    ]);
    const taskCost = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}/cost`)).json();
    expect(taskCost).toMatchObject({ taskId: task.id, costCents: 500, runCount: 1 });
  });

  it("attributes a manual cost event to the operator who posted it, and refuses a reserved idempotency key", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const ok = await ctx.request("POST", `/api/v1/companies/${company.id}/cost-events`, { agentId: agent.id, provider: "anthropic", model: "claude-opus-5", inputTokens: 1_000_000, idempotencyKey: "manual-1" });
    expect(ok.status).toBe(201);
    expect((await ok.json()).costCents).toBe(500);
    // The by-person breakdown has a named row, not an unattributed one (inventory A2's by-user column).
    const byUser = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=user`)).json()).rows as { key: string | null; label: string; costCents: number }[];
    expect(byUser).toEqual([{ key: ctx.operator.id, label: ctx.operator.displayName, costCents: 500, eventCount: 1, unpricedEventCount: 0, includedEventCount: 0, inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0, runCount: 0 }]);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/cost-events`, { agentId: agent.id, provider: "anthropic", model: "claude-opus-5", idempotencyKey: "manual-1" })).status).toBe(409);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/cost-events`, { provider: "anthropic", model: "claude-opus-5", idempotencyKey: "run:abc" })).status).toBe(400);
  });
});
