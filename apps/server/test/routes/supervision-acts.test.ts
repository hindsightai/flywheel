import { asAgent, boundAgent, createCompany, createTask, createTeam, finishRun, hireAgent, startRun, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * P7 W2: what the supervisor may do, within the operator's limits and never against the operator's own choice.
 * Every act goes through an existing service call with the supervisor as actor and leaves a row in the log.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

type Hired = { id: string; name: string; apiKey: { token: string } };
async function company() {
  const c = (await createCompany(ctx)) as { id: string };
  const supervisor = (await hireAgent(ctx, c.id, { role: "supervisor" })) as Hired;
  const writer = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as Hired;
  const editor = (await hireAgent(ctx, c.id, { role: "engineer", name: "Editor" })) as Hired;
  return { companyId: c.id, supervisor, writer, editor, key: asAgent(supervisor.apiKey.token) };
}
const base = "/api/v1/agents/me/supervision";
const agentOf = async (companyId: string, id: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${id}`)).json()) as { status: string; pauseReason: string | null; lastError: string | null };
const blocked = async (companyId: string, taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()).blockedReason;
const log = async (key: Record<string, string>) => ((await (await ctx.request("GET", `${base}/log`, undefined, key)).json()).items as Array<{ action: string; agentId: string; params: Record<string, unknown>; code: string }>);

describe("the operator's limits", () => {
  it("default to P3's behaviour plus the reversible acts, round-trip, and need company:configure", async () => {
    const { companyId } = await company();
    const defaults = await (await ctx.request("GET", `/api/v1/companies/${companyId}/supervisor-limits`)).json();
    expect(defaults).toEqual({ mayReassign: true, mayWakeWithInstructions: true, mayPauseAgents: true, mayCancelRuns: true, mayForceRelease: true, maxBudgetRaisePercent: 0, maxRunsPerHour: 4, pageAfterMinutes: 30 });
    const saved = await ctx.request("PUT", `/api/v1/companies/${companyId}/supervisor-limits`, { ...defaults, maxBudgetRaisePercent: 10, mayPauseAgents: false });
    expect(saved.status).toBe(200);
    expect(await (await ctx.request("GET", `/api/v1/companies/${companyId}/supervisor-limits`)).json()).toMatchObject({ maxBudgetRaisePercent: 10, mayPauseAgents: false });
  });
});

describe("the acts", () => {
  it("wake_agent: a supervision wake carrying the instructions, once per agent and task per hour, refused by the limit, the claim, or a paused agent", async () => {
    const { companyId, supervisor, writer, key } = await company();
    const task = (await createTask(ctx, companyId, { title: "Renew", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const res = await ctx.request("POST", `${base}/wake`, { agentId: writer.id, taskId: task.id, instructions: "Read the brief again; the task is about the registrar, not the DNS." }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const { action } = await res.json();
    expect(action).toMatchObject({ action: "woke_with_instructions", agentId: writer.id, taskId: task.id, params: { agent: "Writer" } });
    const wakes = await wakesFor(ctx, companyId, writer.id);
    const supervision = wakes.find((w) => w.reason === "supervision")!;
    expect(supervision).toBeTruthy();
    expect(supervision.payload).toMatchObject({ supervisorInstructions: expect.stringContaining("registrar"), supervisorAgentId: supervisor.id });
    // Once an hour.
    const again = await ctx.request("POST", `${base}/wake`, { agentId: writer.id, taskId: task.id, instructions: "Again." }, key);
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("supervisor_wake_bound");
    // A paused agent cannot be woken: the sentence says to resume it first.
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${writer.id}/pause`, {});
    const refused = await ctx.request("POST", `${base}/wake`, { agentId: writer.id, instructions: "Now." }, key);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.message).toContain("Resume it or clear its error first");
    // The limit, and the claim.
    await ctx.request("PUT", `/api/v1/companies/${companyId}/supervisor-limits`, { mayWakeWithInstructions: false });
    const limited = await ctx.request("POST", `${base}/wake`, { agentId: writer.id, instructions: "Now." }, key);
    expect(limited.status).toBe(403);
    expect(await limited.json()).toMatchObject({ error: { code: "supervisor_limit", message: expect.stringContaining("has not allowed the supervisor to wake an agent with instructions") } });
    const noClaim = await ctx.request("POST", `${base}/wake`, { agentId: supervisor.id, instructions: "x" }, asAgent(writer.apiKey.token));
    expect(noClaim.status).toBe(403);
    expect((await noClaim.json()).error).toMatchObject({ code: "missing_claim", details: { claim: "supervision:act" } });
  });

  it("pause and resume: the supervisor's pause has its own reason and is the only one it can lift; the operator's stands", async () => {
    const { companyId, supervisor, writer, key } = await company();
    const paused = await ctx.request("POST", `${base}/agents/${writer.id}/pause`, { reason: "Deleting files it was not asked to." }, key);
    expect(paused.status, await paused.clone().text()).toBe(200);
    expect(await agentOf(companyId, writer.id)).toMatchObject({ status: "paused", pauseReason: "supervisor" });
    const resumed = await ctx.request("POST", `${base}/agents/${writer.id}/resume`, {}, key);
    expect(resumed.status).toBe(200);
    expect(await agentOf(companyId, writer.id)).toMatchObject({ status: "active", pauseReason: null });
    // The operator's pause: out of reach, with the sentence.
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${writer.id}/pause`, {});
    const held = await ctx.request("POST", `${base}/agents/${writer.id}/resume`, {}, key);
    expect(held.status).toBe(409);
    expect(await held.json()).toMatchObject({ error: { code: "operator_decided", message: expect.stringContaining("paused by the operator") } });
    expect(await agentOf(companyId, writer.id)).toMatchObject({ status: "paused", pauseReason: "manual" });
    // It does not pause itself, and the limit holds.
    expect((await ctx.request("POST", `${base}/agents/${supervisor.id}/pause`, { reason: "x" }, key)).status).toBe(409);
    await ctx.request("PUT", `/api/v1/companies/${companyId}/supervisor-limits`, { mayPauseAgents: false });
    expect((await ctx.request("POST", `${base}/agents/${writer.id}/resume`, {}, key)).status).toBe(403);
    expect((await log(key)).map((a) => a.action)).toEqual(["resumed", "paused"]);
  });

  it("cancel and retry: a cancel is the supervisor's, a retry happens once, and a run the operator cancelled stays cancelled", async () => {
    const { companyId, writer, key } = await company();
    const task = (await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const run = await startRun(ctx, companyId, writer.id, task.id);
    const cancelled = await ctx.request("POST", `${base}/runs/${run.id}/cancel`, { reason: "Looping on the same page." }, key);
    expect(cancelled.status, await cancelled.clone().text()).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}`)).json()).status).toMatch(/cancelled|running/);
    // A failed run is retried once by the supervisor.
    const failed = await startRun(ctx, companyId, writer.id, task.id);
    await finishRun(ctx, failed.id, { status: "failed", outcome: "failed" });
    const retried = await ctx.request("POST", `${base}/runs/${failed.id}/retry`, {}, key);
    expect(retried.status, await retried.clone().text()).toBe(200);
    expect((await retried.json()).action).toMatchObject({ action: "retried_run", runId: failed.id });
    const twice = await ctx.request("POST", `${base}/runs/${failed.id}/retry`, {}, key);
    expect(twice.status).toBe(409);
    expect((await twice.json()).error.code).toBe("supervisor_retry_bound");
    // One the operator cancelled is theirs.
    // Queued, so the operator's cancel finalizes it at once with their name on it.
    const theirs = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: task.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${theirs.id}/cancel`, { reason: "No." });
    const kept = await ctx.request("POST", `${base}/runs/${theirs.id}/retry`, {}, key);
    expect(kept.status).toBe(409);
    expect((await kept.json()).error.code).toBe("operator_decided");
  });

  it("reassign and force-release: through the agent API, within the limit, and never over a hand reassignment of the last seven days", async () => {
    const { companyId, supervisor, writer, editor, key } = await company();
    const task = (await createTask(ctx, companyId, { title: "Trailer", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const run = await startRun(ctx, companyId, supervisor.id, null);
    const bound = boundAgent(supervisor.apiKey.token, run.id);
    const moved = await ctx.request("POST", `${base}/tasks/${task.id}/reassign`, { agentId: editor.id, reason: "Editor owns the trailer." }, bound);
    expect(moved.status, await moved.clone().text()).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).assignee).toEqual({ kind: "agent", id: editor.id });
    // The operator moves it back by hand: for a week it is theirs.
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: { kind: "agent", id: writer.id } });
    const refused = await ctx.request("POST", `${base}/tasks/${task.id}/reassign`, { agentId: editor.id, reason: "Still." }, bound);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatchObject({ code: "operator_decided" });
    // Without the run header the agent API's reassign has nobody to act as.
    expect((await ctx.request("POST", `${base}/tasks/${task.id}/reassign`, { agentId: editor.id, reason: "x" }, key)).status).toBe(401);
    // Force-release.
    const released = await ctx.request("POST", `${base}/tasks/${task.id}/force-release`, {}, key);
    expect(released.status, await released.clone().text()).toBe(200);
    expect((await released.json()).action).toMatchObject({ action: "force_released", taskId: task.id });
    await ctx.request("PUT", `/api/v1/companies/${companyId}/supervisor-limits`, { mayReassign: false, mayForceRelease: false });
    expect((await ctx.request("POST", `${base}/tasks/${task.id}/force-release`, {}, key)).status).toBe(403);
  });

  it("raise_budget: the new ceiling is the policy times the percent, within the operator's limit, once per window", async () => {
    const { companyId, writer, key } = await company();
    await ctx.request("PUT", `/api/v1/companies/${companyId}/budgets`, { scopeKind: "agent", scopeId: writer.id, amountCents: 600, warnPercent: 50 });
    await finishRun(ctx, (await startRun(ctx, companyId, writer.id, null)).id);
    await finishRun(ctx, (await startRun(ctx, companyId, writer.id, null)).id);
    const overview = await (await ctx.request("GET", `/api/v1/companies/${companyId}/budgets`)).json();
    const hard = overview.incidents.find((i: { thresholdKind: string }) => i.thresholdKind === "hard");
    expect(hard).toBeTruthy();
    expect(await agentOf(companyId, writer.id)).toMatchObject({ status: "paused", pauseReason: "budget" });
    // Percent 0: may not.
    const forbidden = await ctx.request("POST", `${base}/budget-incidents/${hard.id}/raise`, { percent: 10 }, key);
    expect(forbidden.status).toBe(403);
    await ctx.request("PUT", `/api/v1/companies/${companyId}/supervisor-limits`, { maxBudgetRaisePercent: 20 });
    const tooMuch = await ctx.request("POST", `${base}/budget-incidents/${hard.id}/raise`, { percent: 25 }, key);
    expect(tooMuch.status).toBe(403);
    expect((await tooMuch.json()).error.message).toContain("at most 20%");
    const raised = await ctx.request("POST", `${base}/budget-incidents/${hard.id}/raise`, { percent: 10 }, key);
    expect(raised.status, await raised.clone().text()).toBe(200);
    expect((await raised.json()).action).toMatchObject({ action: "raised_budget", params: { amountCents: 660, previousAmountCents: 600, percent: 10 } });
    // By scope, not by position: the company's own month policy is on this list too.
    const after = await (await ctx.request("GET", `/api/v1/companies/${companyId}/budgets`)).json();
    expect((after.policies as { scopeId: string; amountCents: number }[]).find((policy) => policy.scopeId === writer.id)?.amountCents).toBe(660);
    /**
     * Two runs spent 1000 cents and the raise reaches 660. The agent is still over its limit, so it stays
     * stopped. The resume used to run whatever the new number was. The agent then read active while admission
     * refused every one of its wakes.
     */
    expect(await agentOf(companyId, writer.id)).toMatchObject({ status: "paused", pauseReason: "budget" });
    expect(await ctx.services.budgets.checkAdmission(ctx.db, { companyId, agentId: writer.id, projectId: null })).toMatchObject({ code: "budget_hard_stop" });
    // The budget's resume must not touch a supervisor pause either way; and a second raise in the window is refused.
    await finishRun(ctx, (await startRun(ctx, companyId, writer.id, null)).id);
    const again = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/budgets`)).json()).incidents.find((i: { thresholdKind: string; status: string }) => i.thresholdKind === "hard" && i.status === "open");
    expect(again).toBeTruthy();
    const second = await ctx.request("POST", `${base}/budget-incidents/${again.id}/raise`, { percent: 10 }, key);
    expect(second.status).toBe(409);
    expect((await second.json()).error.code).toBe("supervisor_raise_bound");
  });

  it("a finding becomes the task's sentence in the supervisor's words, clears when an act resolved it, and is listed for the operator", async () => {
    const { companyId, supervisor, writer, key } = await company();
    const task = (await createTask(ctx, companyId, { title: "Newsletter", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const run = await startRun(ctx, companyId, supervisor.id, null);
    const bound = boundAgent(supervisor.apiKey.token, run.id);
    const wrong = await ctx.request("POST", `${base}/findings`, { taskId: task.id, summary: "Writer answered last week's brief, not this one.", severity: "wrong" }, bound);
    expect(wrong.status, await wrong.clone().text()).toBe(201);
    const finding = await wrong.json();
    expect(finding).toMatchObject({ taskId: task.id, subjectAgentId: writer.id, supervisorAgentId: supervisor.id, runId: run.id, severity: "wrong", resolution: null });
    expect(await blocked(companyId, task.id)).toMatchObject({ code: "supervisor_finding", params: { agent: "Supervisor", summary: "Writer answered last week's brief, not this one" } });
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
    expect(inbox.items.find((i: { task: { id: string } }) => i.task.id === task.id)?.task.blockedReason.code).toBe("supervisor_finding");
    // The supervisor fixes it (a wake with instructions) and records that the finding is resolved by that act.
    const woke = await (await ctx.request("POST", `${base}/wake`, { agentId: writer.id, taskId: task.id, instructions: "This week's brief is in the task description." }, bound)).json();
    const fixed = await ctx.request("POST", `${base}/findings`, { taskId: task.id, summary: "Pointed Writer at this week's brief.", severity: "info", resolution: "woke with instructions", resolvedByActionId: woke.action.id }, bound);
    expect(fixed.status).toBe(201);
    expect(await blocked(companyId, task.id)).toBeNull();
    // The finding stood on the task until the fix; whatever the runtime wrote in between (the wake coalesced into a pending one), the last word is the supervisor's clear.
    const history = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/blockers`)).json()).items as Array<{ cause: string; resolvedBy: string | null; resolvedAt: string | null }>;
    expect(history.some((b) => b.cause === "supervisor_finding")).toBe(true);
    expect(history.every((b) => b.resolvedAt !== null)).toBe(true);
    expect(history.some((b) => b.resolvedBy === "supervisor")).toBe(true);
    expect((await fixed.json()).resolvedByActionId).toBe(woke.action.id);
    // The operator's list, and the supervisor's own log with both findings and the act.
    const listed = await (await ctx.request("GET", `/api/v1/companies/${companyId}/supervisor-findings`)).json();
    expect(listed.items.map((f: { summary: string }) => f.summary)).toEqual(["Pointed Writer at this week's brief.", "Writer answered last week's brief, not this one."]);
    expect((await log(key)).map((a) => a.action)).toEqual(["finding", "woke_with_instructions", "finding"]);
    // Too long is refused with a sentence, not stored.
    expect((await ctx.request("POST", `${base}/findings`, { taskId: task.id, summary: "x".repeat(501) }, bound)).status).toBe(400);
  });
});

describe("memory", () => {
  it("a finding is retained for the supervisor and the agent it is about, and the next supervision recalls it", async () => {
    const { companyId, supervisor, writer } = await company();
    // Part A: the finding goes into the bank of the team, and the supervisor reads the bank of its own team.
    await createTeam(ctx, companyId, { name: "Video", slug: "video", agentIds: [supervisor.id, writer.id] });
    const task = (await createTask(ctx, companyId, { title: "Trailer", assignee: { kind: "agent", id: writer.id } })) as { id: string; identifier: string };
    const run = await startRun(ctx, companyId, supervisor.id, null);
    const recorded = await ctx.request("POST", `${base}/findings`, { taskId: task.id, summary: "Writer kept re-rendering the same cut.", severity: "stuck", cause: "stranded", resolution: "woke with instructions" }, boundAgent(supervisor.apiKey.token, run.id));
    expect(recorded.status, await recorded.clone().text()).toBe(201);
    const bank = ctx.hindsight.retained("hos-acme-video");
    const item = bank.find((i) => i.tags.includes("kind:supervisor"));
    expect(item).toBeTruthy();
    expect(item!.content).toContain("Writer kept re-rendering the same cut.");
    expect(item!.content).toContain(`task=${task.identifier} | agent=writer | cause=stranded | severity=stuck | resolution=woke with instructions`);
    expect(item!.tags).toEqual(expect.arrayContaining(["agent:writer", "agent:supervisor", `task:${task.identifier}`]));
    // Part 5: one finding is one document, with the finding's id.
    expect(item!.documentId).toBe(`finding:${(await recorded.json()).id}`);
    const recalled = await ctx.services.memory.recallForSupervision({ company: (await ctx.db.query.companies.findFirst({ where: (t, { eq }) => eq(t.id, companyId) }))!, supervisor: (await ctx.db.query.agents.findFirst({ where: (t, { eq }) => eq(t.id, supervisor.id) }))!, stalls: [{ taskIdentifier: task.identifier, cause: "stranded" }] });
    expect(recalled.some((t) => t.includes("Writer kept re-rendering"))).toBe(true);
  });
});
/**
 * A teammate stopped by its own spending limit is the Chief of Staff's to fix. The only way to lift one was a
 * percentage against an open incident, bounded by a supervisor limit that defaults to zero and allowed once per
 * window, so an agent-level budget that stopped the work could be lifted by nobody but the Boss however many
 * thousands the company had left.
 */
describe("raising one agent's budget", () => {
  it("gives the agent what the company budget has room for, and refuses more", async () => {
    const c = (await createCompany(ctx, { name: "Headroom", slug: "headroom" })) as { id: string };
    const supervisorAgent = (await hireAgent(ctx, c.id, { role: "supervisor", name: "Nia Brand", trustPreset: "supervisor" })) as { id: string; apiKey: { token: string } };
    const hire = (await hireAgent(ctx, c.id, { role: "researcher", name: "Dendrology Lead", reportsToAgentId: supervisorAgent.id })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${c.id}/budgets`, { scopeKind: "company", scopeId: c.id, amountCents: 250_000 });
    await ctx.request("PUT", `/api/v1/companies/${c.id}/budgets`, { scopeKind: "agent", scopeId: hire.id, amountCents: 500 });

    const raised = await ctx.request("POST", `/api/v1/agents/me/supervision/agents/${hire.id}/budget`, { amountCents: 100_000, reason: "It stopped mid-draft and the company has money." }, asAgent(supervisorAgent.apiKey.token));
    expect(raised.status).toBe(200);
    const policies = (await (await ctx.request("GET", `/api/v1/companies/${c.id}/budgets`)).json()).policies as { scopeKind: string; scopeId: string; amountCents: number }[];
    expect(policies.find((p) => p.scopeKind === "agent" && p.scopeId === hire.id)?.amountCents).toBe(100_000);

    const tooMuch = await ctx.request("POST", `/api/v1/agents/me/supervision/agents/${hire.id}/budget`, { amountCents: 300_000, reason: "More than the company has." }, asAgent(supervisorAgent.apiKey.token));
    expect(tooMuch.status).toBe(400);
  });
});


