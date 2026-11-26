import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, budgetIncidents, costEvents } from "@hindsight-os/db";
import type { RunUsage } from "@hindsight-os/shared";
import { createCompany, createProject, createTask, finishRun, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/** One policy of the overview, by scope. Every company is created with a month policy, so `policies[0]` is that one. */
interface OverviewPolicy {
  scopeId: string;
  amountCents: number;
  heldCents: number;
  observedCents: number;
  isActive: boolean;
  pausedForBudget: boolean;
  state: string;
}
function policyOf(overview: { policies: OverviewPolicy[] }, scopeId: string): OverviewPolicy {
  const found = overview.policies.find((policy) => policy.scopeId === scopeId);
  if (!found) throw new Error(`policyOf: the overview has no policy for scope ${scopeId}`);
  return found;
}

describe("budgets", () => {
  it("upserts one policy per scope and window, and deactivates it at zero", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const created = await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 1000 });
    expect(created.status).toBe(200);
    expect(await created.json()).toMatchObject({ scopeKind: "agent", scopeName: "Writer", windowKind: "month", amountCents: 1000, warnPercent: 80, hardStopEnabled: true, state: "ok", observedCents: 0, heldCents: 0, pausedForBudget: false });
    const again = await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 2000 });
    expect((await again.json()).amountCents).toBe(2000);
    const upserted = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect((upserted.policies as OverviewPolicy[]).filter((policy) => policy.scopeId === agent.id)).toHaveLength(1);
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 0 });
    expect(policyOf(await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json(), agent.id).isActive).toBe(false);
    expect((await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 1000, warnPercent: 100 })).status).toBe(400);
  });

  /**
   * The sentence the product shows says "work resumes when you raise the limit". It has to be true.
   *
   * Raising the limit used to write the number and stop there: the agent stayed paused for a budget it was no
   * longer over, and the next re-evaluation needed a booked cost that a paused agent could never produce. The Boss
   * raised his company's budget to $2,500 and watched the team stay stopped.
   */
  it("starts the work again when the limit is raised past what is spent", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "paused", pauseReason: "budget" });

    const raised = await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 250_000 });
    expect(await raised.json()).toMatchObject({ state: "ok", pausedForBudget: false });
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "active", pauseReason: null });
  });

  it("leaves the agent stopped when the new limit is still under what is spent", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 450 });
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "paused", pauseReason: "budget" });
  });

  /**
   * One raise brings back every scope the company's numbers now allow.
   *
   * One run stops two scopes, because every covering policy is evaluated. Lifting both pauses took one raise per
   * scope. Nothing reported which scope was still stopped. The operator meets this when the spend is restated to
   * zero: the pauses then stay until each scope is raised by hand.
   */
  it("resumes every scope the company's numbers now allow, from one raise", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "company", scopeId: company.id, amountCents: 400 });
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id); // books 500 cents
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}`)).json()).pauseReason).toBe("budget");
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("paused");

    // The restatement itself, which has no route: the two runs above were paid for by a subscription.
    await ctx.db.update(costEvents).set({ status: "included", costCents: "0" }).where(eq(costEvents.companyId, company.id));
    // What the product does with the same run, so the line above states what pricing really books.
    const onSubscription: RunUsage = { provider: "anthropic", model: "claude-opus-5", inputTokens: 1_000_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, billing: "subscription" };
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id, { usage: onSubscription });
    const restated = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect((restated.policies as { observedCents: number }[]).map((p) => p.observedCents)).toEqual([0, 0]);

    // One raise, of one policy.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 500 });
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "active", pauseReason: null });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}`)).json()).pauseReason).toBeNull();
  });

  /**
   * A resume must leave work stopped when another cap still forbids it.
   *
   * `reconsider` decides from one policy row, and one raise reconsiders every policy of the company. An agent
   * with a day cap in hard stop and a raised month cap would read active. Admission would then refuse every one
   * of its wakes.
   */
  it("refuses to resume a scope that another one of its caps still stops", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, windowKind: "day", amountCents: 400 });
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, windowKind: "month", amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id); // books 500 cents
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).pauseReason).toBe("budget");

    // The month cap goes up. The day cap still stops this agent, so the pause stays.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, windowKind: "month", amountCents: 250_000 });
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "paused", pauseReason: "budget" });
    expect(await ctx.services.budgets.checkAdmission(ctx.db, { companyId: company.id, agentId: agent.id, projectId: null })).toMatchObject({ code: "budget_hard_stop" });
  });

  /**
   * The inbox's answer is the operator's main door. It has to hold the same line as the budget route.
   *
   * `resolveIncident` used to resume the scope itself, with no second look at the scope's other caps. The agent
   * read active while admission refused every one of its wakes.
   */
  it("answers one incident with a raise and leaves work stopped under another cap", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, windowKind: "day", amountCents: 400 });
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, windowKind: "month", amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id); // books 500 cents
    const incidents = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { id: string; thresholdKind: string; windowKind: string }[];
    const month = incidents.find((i) => i.thresholdKind === "hard" && i.windowKind === "month")!;

    // The operator answers the month question. The day cap still stops this agent.
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${month.id}/resolve`, { action: "raise_budget_and_resume", amountCents: 250_000 })).status).toBe(200);
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "paused", pauseReason: "budget" });
    expect(await ctx.services.budgets.checkAdmission(ctx.db, { companyId: company.id, agentId: agent.id, projectId: null })).toMatchObject({ code: "budget_hard_stop" });
  });

  /**
   * An answered question stays answered. Nothing the operator does elsewhere asks it again.
   *
   * Reconsidering every policy opened an incident for every one of them that read hard stop.
   * `budget_incidents_open_unique` is partial on `status = 'open'`. So it stops a second open row and lets a
   * new one through after the operator answered the first. Editing the company budget then put the agent's
   * answered question back in the inbox.
   */
  it("does not ask an answered budget question again when another policy is edited", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id); // books 500 cents
    const hard = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { id: string; thresholdKind: string }[]).find((i) => i.thresholdKind === "hard")!;
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${hard.id}/resolve`, { action: "keep_paused" })).status).toBe(200);

    // The operator now sets the company budget. The agent's question was answered and must stay answered.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "company", scopeId: company.id, amountCents: 100_000 });
    const open = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { scopeId: string; thresholdKind: string }[]).filter(
      (i) => i.scopeId === agent.id && i.thresholdKind === "hard",
    );
    expect(open).toHaveLength(0);
  });

  /**
   * A resume has to reach every place the stop was written, or the work comes back in parts.
   *
   * Four places say the budget stopped this work. The pause, the parked wakes, the open incident, and the
   * task's own sentence. `resumeScope` lifted the first two. `provider` read the open incident and restated
   * `budget_hard_stop` on every covering task, so the task still named the budget.
   */
  it("resolves the open incident and clears the task's sentence when the limit is raised", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, task.id)).id); // books 500 cents
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason.code).toBe("budget_hard_stop");

    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 250_000 });
    const overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect((overview.incidents as { thresholdKind: string }[]).filter((i) => i.thresholdKind === "hard")).toHaveLength(0);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
  });

  /**
   * The raise has to start the work again when the stop never wrote the pause.
   *
   * Admission decides from the live policy and the ledger, and it writes no pause. It refuses the wake, parks it
   * until the window rolls, and writes the task's sentence. `evaluate` is the one writer of the pause, and it runs
   * after a run finishes. A cap that refuses every wake lets no run start, so no run finishes and the pause is
   * never written. A resume that waits for that pause lifts nothing. A live company sat over a $25 cap with four
   * tasks blocked and four wakes parked to November 1, and the raise to $100 started nothing.
   */
  it("releases the parked wakes and clears the sentence when the cap never paused the scope", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    // A cap the booked spend stays under, so the finish evaluates to ok and pauses nothing.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 1000, reservationCents: 600 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id); // books 500 cents
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "active", pauseReason: null });

    // A queued run holds its reservation: 500 spent plus 600 held reaches the limit, so admission reads hard stop.
    const queued = await ctx.runtime.runs.create(null, { companyId: company.id, agentId: agent.id, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.budgets.hold(ctx.db, queued.id, { companyId: company.id, agentId: agent.id, projectId: null });
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual", taskId: task.id });
    await ctx.runtime.tick();

    // The state the operator measured: nothing paused, the wake parked, the task carrying the budget sentence.
    const parked = async () =>
      (await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, company.id), eq(agentWakeupRequests.status, "pending")))).filter((w) => w.refusedCode === "budget_hard_stop");
    expect((await parked()).length).toBeGreaterThan(0);
    for (const wake of await parked()) expect(wake.notBefore && wake.notBefore.getTime()).toBeGreaterThan(Date.now());
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason.code).toBe("budget_hard_stop");
    expect(policyOf(await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json(), agent.id).pausedForBudget).toBe(false);

    // The operator raises the cap through the Budgets tab.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 250_000, reservationCents: 600 });
    for (const wake of await parked()) expect(wake.notBefore).toBeNull();
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    expect(await ctx.services.budgets.checkAdmission(ctx.db, { companyId: company.id, agentId: agent.id, projectId: null })).toBeNull();
  });

  /**
   * The inbox's raise answers the same state, through the same door.
   *
   * `resolveIncident` routes through `reconsiderEveryPolicy`, so it waited for the same pause. The operator
   * resumes the agent by hand while the spend is still over the cap. Admission then refuses and parks every wake
   * from the live policy, and the answer in the inbox lifted none of it.
   */
  it("answers the incident with a raise and releases the wakes a lifted pause left parked", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, task.id)).id); // books 500 cents

    // The operator resumes the agent by hand. The spend is still over the cap, so admission refuses and parks.
    await ctx.runtime.agents.resume(company.id, agent.id, { onlyPauseReason: "budget" });
    await ctx.runtime.tick();
    const parked = async () =>
      (await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, company.id), eq(agentWakeupRequests.status, "pending")))).filter((w) => w.refusedCode === "budget_hard_stop");
    expect((await parked()).length).toBeGreaterThan(0);
    for (const wake of await parked()) expect(wake.notBefore && wake.notBefore.getTime()).toBeGreaterThan(Date.now());
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "active", pauseReason: null });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason.code).toBe("budget_hard_stop");

    const hard = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { id: string; thresholdKind: string }[]).find((i) => i.thresholdKind === "hard")!;
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${hard.id}/resolve`, { action: "raise_budget_and_resume", amountCents: 250_000 })).status).toBe(200);
    for (const wake of await parked()) expect(wake.notBefore).toBeNull();
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
  });

  /**
   * A cap the operator set to watch must never keep work stopped.
   *
   * The resume skips a policy that does not stop at its own limit, because admission skips it too. Without the
   * skip, a watch-only cap over its amount holds the pause. The scope's own raise cannot lift it.
   */
  it("resumes past a sibling cap that watches rather than stops", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, windowKind: "month", amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, task.id)).id); // books 500 cents
    // A day cap the operator set to watch, already over its amount. It stops nothing, here or at admission.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, windowKind: "day", amountCents: 100, hardStopEnabled: false });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("paused");

    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, windowKind: "month", amountCents: 250_000 });
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "active", pauseReason: null });
    const overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect((overview.incidents as { thresholdKind: string }[]).filter((i) => i.thresholdKind === "hard")).toHaveLength(0);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
  });

  /**
   * A company cap belongs to the company.
   *
   * Two company rows with different `scopeId` both stop the company. Admission and the pause lookup read the
   * company by `companyId` alone. Each resume guard reads the other row as another scope, so the winner
   * depends on the write order.
   */
  it("refuses a company budget whose scope is not the company", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    expect((await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "company", scopeId: agent.id, amountCents: 400 })).status).toBe(400);
    expect((await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "company", scopeId: company.id, amountCents: 400 })).status).toBe(200);
  });

  it("warns at the warn percent and hard-stops at the limit, pausing the agent for budget", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 600, warnPercent: 50 });
    // One run of 500 cents: over 50% of 600, under the limit.
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    let overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect(policyOf(overview, agent.id)).toMatchObject({ state: "warning", observedCents: 500 });
    expect(overview.incidents).toHaveLength(1);
    expect(overview.incidents[0]).toMatchObject({ thresholdKind: "warn", status: "open" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("active");

    // A second run crosses it: the agent is paused for budget and a hard incident is open.
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect(policyOf(overview, agent.id)).toMatchObject({ state: "hard_stop", pausedForBudget: true });
    expect(overview.incidents.filter((i: { thresholdKind: string }) => i.thresholdKind === "hard")).toHaveLength(1);
    expect(overview.pausedAgentCount).toBe(1);
    const paused = await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json();
    expect(paused).toMatchObject({ status: "paused", pauseReason: "budget" });
  });

  /**
   * A warning must not outlive the number that raised it.
   *
   * `resumeScope` closes hard incidents only, which is right: a warning stops nothing, so it blocks no resume.
   * Nothing closed a warning when the spend fell back under the warn point. The Boss restated 103 events to a
   * subscription price of zero, and two companies kept a warning about money they had not spent.
   */
  it("withdraws an open warning when the spend no longer passes the warn percent", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 600, warnPercent: 50 });
    // One run of 500 cents: over 50% of 600, under the limit.
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    const warned = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect(warned.incidents).toHaveLength(1);
    expect(warned.incidents[0]).toMatchObject({ thresholdKind: "warn", status: "open" });

    // The limit goes up, so 500 cents is under the warn point of 2,500. The warning has no subject left.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 5000, warnPercent: 50 });
    const after = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect(policyOf(after, agent.id)).toMatchObject({ state: "ok", observedCents: 500 });
    expect(after.incidents).toEqual([]);
    // The operator decided nothing, so the row carries no resolution.
    const rows = await ctx.db.select().from(budgetIncidents).where(eq(budgetIncidents.companyId, company.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ thresholdKind: "warn", status: "dismissed", resolution: null });
  });

  /** Each answer belongs to one kind of incident: a warning has no pause to keep, and a hard stop is not waved away. */
  it("refuses the paused answer on a warning and the dismissal on a hard stop", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 600, warnPercent: 50 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    const warn = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { id: string; thresholdKind: string }[]).find((i) => i.thresholdKind === "warn")!;
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${warn.id}/resolve`, { action: "keep_paused" })).status).toBe(400);

    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    const hard = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { id: string; thresholdKind: string }[]).find((i) => i.thresholdKind === "hard")!;
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${hard.id}/resolve`, { action: "dismiss_warning" })).status).toBe(400);
    // The warning itself is dismissed, and the agent stays paused for the hard stop.
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${warn.id}/resolve`, { action: "dismiss_warning" })).status).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("paused");
  });

  /**
   * A budget stops spending over its limit. It does not stop work because a number is missing.
   *
   * Codex reports no cost and OpenAI has no rate card, so every one of its runs is booked unpriced however
   * little it has used. Under the old default that refused the agent's next run while the budget was barely
   * touched, and the sentence the operator read was about pricing.
   */
  it("runs on through unpriced usage by default, and holds it only when the operator asks for that", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "NFT Creative" })) as { id: string };
    const saved = await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 50_000 });
    expect(await saved.json()).toMatchObject({ unpricedUsagePolicy: "allow" });
    // A Codex-shaped finish: a provider with no rate card, no model, and no cost of its own.
    const codex = { provider: "openai", model: null, inputTokens: 12_000, outputTokens: 800, cachedInputTokens: 0, cacheWriteTokens: 0 };
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id, { usage: codex, costCents: null });
    const admit = () => ctx.services.budgets.checkAdmission(ctx.db, { companyId: company.id, agentId: agent.id, projectId: null });
    expect(await admit()).toBeNull();

    // The operator asks for it: then, and only then, the unpriced run holds the next one.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 50_000, unpricedUsagePolicy: "block" });
    expect(await admit()).toMatchObject({ code: "budget_unpriced", params: { scope: "NFT Creative" } });
  });

  /** A policy the operator set to watch rather than stop must not stop anything, whatever the pricing says. */
  it("stops nothing when its hard stop is off, including for unpriced usage", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "NFT Creative" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 100, hardStopEnabled: false, unpricedUsagePolicy: "block" });
    const codex = { provider: "openai", model: null, inputTokens: 12_000, outputTokens: 800, cachedInputTokens: 0, cacheWriteTokens: 0 };
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id, { usage: codex, costCents: null });
    expect(await ctx.services.budgets.checkAdmission(ctx.db, { companyId: company.id, agentId: agent.id, projectId: null })).toBeNull();
  });

  it("keeps the agent paused, or raises the budget and resumes it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    const hard = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { id: string; thresholdKind: string; suggestedAmountCents: number }[]).find((i) => i.thresholdKind === "hard")!;
    // observed 500 + 25% = 625 → the next whole dollar, 700.
    expect(hard.suggestedAmountCents).toBe(700);

    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${hard.id}/resolve`, { action: "keep_paused" })).status).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("paused");
    // The one question is asked once: the answer cannot be given twice.
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${hard.id}/resolve`, { action: "keep_paused" })).status).toBe(409);

    // Raising it resumes the agent and closes the incident.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    const second = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { id: string; thresholdKind: string; status: string }[]).find((i) => i.thresholdKind === "hard" && i.status === "open")!;
    const resolved = await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${second.id}/resolve`, { action: "raise_budget_and_resume", amountCents: 5000 });
    expect(await resolved.json()).toMatchObject({ status: "resolved", resolution: "raise_budget_and_resume" });
    const resumed = await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json();
    expect(resumed).toMatchObject({ status: "active", pauseReason: null });
    expect(policyOf(await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json(), agent.id).amountCents).toBe(5000);
    /**
     * A budget refusal parks its wake until the window rolls, so fifty of them cannot sit due at the head of the
     * claim and starve every other company. A raise is the other way out of it, and it takes effect now.
     */
    const parked = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, company.id), eq(agentWakeupRequests.status, "pending")));
    for (const wake of parked.filter((w) => w.refusedCode?.startsWith("budget_"))) expect(wake.notBefore).toBeNull();
  });

  it("scopes the incidents to the scope asked for, and keeps every one of them when nothing is asked", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const writer = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const guard = (await hireAgent(ctx, company.id, { role: "engineer", name: "Guard" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: writer.id, amountCents: 100 });
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: guard.id, amountCents: 100 });
    await finishRun(ctx, (await startRun(ctx, company.id, writer.id, null)).id);
    await finishRun(ctx, (await startRun(ctx, company.id, guard.id, null)).id);

    // The inbox asks for the whole company and gets both.
    const all = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect((all.incidents as { scopeId: string }[]).map((i) => i.scopeId).sort()).toEqual([writer.id, guard.id].sort());

    // The agent page asks about one agent and must never be handed the other agent's hard stop.
    const scoped = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets?scopeKind=agent&scopeId=${writer.id}`)).json();
    expect(scoped.policies).toHaveLength(1);
    expect((scoped.incidents as { scopeId: string }[]).map((i) => i.scopeId)).toEqual([writer.id]);
  });

  it("a manual pause survives a budget resume, and the pause route is the only way to pause", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/pause`, {});
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).pauseReason).toBe("manual");
    // P2 refuses `PATCH { status: "paused" }` with 400; the route is the only door.
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}`, { status: "paused" })).status).toBe(400);
    // A budget resume never lifts a manual pause.
    await ctx.runtime.agents.resume(company.id, agent.id, { onlyPauseReason: "budget" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("paused");
    // A hard stop on an agent the operator already paused still records why it is stopped, so the sentence is the budget's.
    await ctx.runtime.agents.pause(company.id, agent.id, "budget");
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json())).toMatchObject({ status: "paused", pauseReason: "budget" });
  });

  it("holds a reservation at admission, refuses the wake when the hold would exceed the budget, and releases it when the run ends", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 1000, reservationCents: 400 });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    // The run has finished in the fake, so the hold is settled and the ledger carries the actual.
    const settled = policyOf(overview, agent.id);
    expect(settled.heldCents).toBe(0);
    expect(settled.observedCents).toBeGreaterThan(0);

    // With almost no budget left, the next wake is refused before a run exists.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: Math.ceil(settled.observedCents) + 10, reservationCents: 400 });
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual", taskId: task.id });
    await ctx.runtime.tick();
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason.code).toBe("budget_would_exceed");

    /**
     * The refused wake is kept so a raise can still start it, and parked so it cannot sit due at the head of
     * the claim for ever: fifty of those starved every other company on the instance.
     */
    const pending = async () =>
      (await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, company.id), eq(agentWakeupRequests.status, "pending")))).filter((w) => w.refusedCode?.startsWith("budget_"));
    const parked = await pending();
    expect(parked.length).toBeGreaterThan(0);
    for (const wake of parked) expect(wake.notBefore && wake.notBefore.getTime()).toBeGreaterThan(Date.now());

  });

  it("settles the hold of a run the hard stop itself cancelled, and does not pause or open an incident a second time", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 450, reservationCents: 100 });
    // A second run of this agent, queued with its reservation held, is what the pause will cancel.
    const queued = await ctx.runtime.runs.create(null, { companyId: company.id, agentId: agent.id, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.budgets.hold(ctx.db, queued.id, { companyId: company.id, agentId: agent.id, projectId: null });
    expect(policyOf(await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json(), agent.id).heldCents).toBe(100);

    // The first run's 500 cents crosses the limit: the agent is paused, which cancels the queued run — and a cancel is
    // itself a finish, so both hooks run a second time. The hold is settled by that pass and nothing is paused twice.
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    const overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect(policyOf(overview, agent.id)).toMatchObject({ state: "hard_stop", pausedForBudget: true, heldCents: 0 });
    expect(overview.incidents.filter((i: { thresholdKind: string }) => i.thresholdKind === "hard")).toHaveLength(1);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/runs/${queued.id}`)).json()).status).toBe("cancelled");
  });

  it("pauses the project and the company when their own budget is spent", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const project = (await createProject(ctx, company.id, { key: "SITE", name: "Site" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const elsewhere = (await createTask(ctx, company.id, { title: "Other work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "project", scopeId: project.id, amountCents: 100 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, task.id)).id);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/projects/${project.id}`)).json()).pauseReason).toBe("budget");
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).pausedProjectCount).toBe(1);
    // A project's incident covers that project's tasks and nothing else: the task in no project is untouched.
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${elsewhere.id}`)).json()).blockedReason).toBeNull();

    // The company's own budget pauses the company, and a project's incident never answers for a task outside it.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "company", scopeId: company.id, amountCents: 100 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, elsewhere.id)).id);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}`)).json()).pauseReason).toBe("budget");
  });
});
