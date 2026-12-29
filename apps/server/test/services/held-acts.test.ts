import { eq } from "drizzle-orm";
import { actSamples, agents, businessFunctions, newId, routines, rules, taskActivity, taskInteractions, tasks, teams } from "@hindsightai/db";
import { defaultTeamName, ORGANIZATION_GUARDRAILS, PACING_DEFAULTS, pacingOf, STANDARD_GUARDRAILS, WATCH_COMPETITORS, type ActKind } from "@hindsightai/shared";
import { rowLocked } from "../support/locks";
import { ONLY_THE_TEAM_LEAD_ADDS } from "../../src/services/held-acts";
import { asAgent, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** Part C5: acts that a lead asks for, each held by a guardrail the person can remove. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let teamId: string;
let lead: { id: string; apiKey: { token: string } };
let writer: { id: string; apiKey: { token: string } };

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [lead, writer] = [await hire("Editor"), await hire("Writer")];
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id, writer.id] });
  teamId = team.id;
  functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] })).id;
  await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id }).where(eq(businessFunctions.id, functionId));
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const guardrail = (act: ActKind) => {
  const standard = STANDARD_GUARDRAILS.find((g) => g.act === act)!;
  return ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: standard.text, act }, person());
};
const taskRow = async (id: string) => (await ctx.db.select().from(tasks).where(eq(tasks.id, id)))[0]!;
const requestsFor = async (kind: string) => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === kind);
const on = async (agent: { id: string; apiKey: { token: string } }, taskId: string | null = null) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);

/** A task of the function that `by` filed. */
const aTaskBy = async (by: { kind: "agent" | "user"; id: string }, assigneeId: string = writer.id) => {
  const made = (await createTask(ctx, companyId, { title: "Write the old page", businessFunctionId: functionId, assignee: { kind: "agent", id: assigneeId } })) as { id: string };
  await ctx.db.update(tasks).set({ createdByKind: by.kind, createdById: by.id }).where(eq(tasks.id, made.id));
  return made.id;
};

describe("cancel_task", () => {
  const cancel = async (agent: { id: string; apiKey: { token: string } }, taskId: string, reason = "The page was merged into another one.") =>
    ctx.request("POST", `/api/v1/agents/me/tasks/${taskId}/cancel`, { reason }, await on(agent));

  it("an agent cancels a task it created at once, and no rule asks", async () => {
    await guardrail("cancel_task");
    const taskId = await aTaskBy({ kind: "agent", id: writer.id });
    const res = await cancel(writer, taskId);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    expect(await taskRow(taskId)).toMatchObject({ status: "cancelled", resolution: "The page was merged into another one." });
    expect(await requestsFor("cancel_task")).toHaveLength(0);
  });

  it("the lead cancels a task another agent created at once when no rule holds the cancel", async () => {
    const taskId = await aTaskBy({ kind: "agent", id: writer.id });
    const res = await cancel(lead, taskId);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    expect(await taskRow(taskId)).toMatchObject({ status: "cancelled", resolution: "The page was merged into another one." });
  });

  it("holds concurrent submissions of the same cancel only once", async () => {
    await guardrail("cancel_task");
    const taskId = await aTaskBy(person());
    const responses = await Promise.all([cancel(lead, taskId), cancel(lead, taskId)]);
    for (const response of responses) expect(response.status, await response.clone().text()).toBe(202);
    expect(await requestsFor("cancel_task")).toHaveLength(1);
  });

  it("under the guardrail the lead's cancel waits for the boss, quotes the rule, and a yes cancels the task", async () => {
    const rule = await guardrail("cancel_task");
    const taskId = await aTaskBy(person());
    const res = await cancel(lead, taskId);
    expect(res.status, await res.clone().text()).toBe(202);
    const body = (await res.json()) as { held: boolean; message: string; request: { id: string } };
    expect(body.held).toBe(true);
    expect(body.message).toContain(`The rule says: ${rule.text}`);
    expect(await taskRow(taskId)).toMatchObject({ status: "todo" });
    const [request] = await requestsFor("cancel_task");
    expect(request).toMatchObject({ kind: "approve", status: "pending", payload: { ruleId: rule.id, effect: { kind: "cancel_task", taskId, agentId: lead.id } } });
    expect((request!.payload as { detail: string }).detail).toContain(`The rule says: ${rule.text}`);

    // A second ask finds the request that waits.
    expect((await cancel(lead, taskId)).status).toBe(202);
    expect(await requestsFor("cancel_task")).toEqual([request]);

    expect((await ctx.request("POST", `${base()}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    expect(await taskRow(taskId)).toMatchObject({ status: "cancelled", resolution: "The page was merged into another one." });
  });

  it("a yes counts one clean approval on the guardrail, and a no sets the count back to zero", async () => {
    const rule = await guardrail("cancel_task");
    const counts = async () => (await ctx.db.select().from(rules).where(eq(rules.id, rule.id)))[0]!;
    const first = await aTaskBy(person());
    expect((await cancel(lead, first)).status).toBe(202);
    const [asked] = await requestsFor("cancel_task");
    expect((await ctx.request("POST", `${base()}/interactions/${asked!.id}/accept`, {})).status).toBe(200);
    expect(await counts()).toMatchObject({ cleanInARow: 1, changesAsked: 0 });
    const second = await aTaskBy(person());
    expect((await cancel(lead, second)).status).toBe(202);
    const waiting = (await requestsFor("cancel_task")).find((row) => row.status === "pending")!;
    expect((await ctx.request("POST", `${base()}/interactions/${waiting.id}/reject`, { reason: "Keep it." })).status).toBe(200);
    expect(await counts()).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
  });

  it("a removed guardrail releases the cancel it held", async () => {
    const rule = await guardrail("cancel_task");
    const taskId = await aTaskBy(person());
    expect((await cancel(lead, taskId)).status).toBe(202);
    await ctx.services.rules.drop(companyId, rule.id, person());
    expect(await taskRow(taskId)).toMatchObject({ status: "cancelled" });
    expect((await requestsFor("cancel_task"))[0]).toMatchObject({ status: "accepted" });
  });

  it("refuses an agent that is not the lead and did not create the task", async () => {
    const taskId = await aTaskBy({ kind: "agent", id: lead.id });
    const res = await cancel(writer, taskId);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the lead of the task's function cancels a task another agent or the boss created. Ask the lead.");
    expect(await taskRow(taskId)).toMatchObject({ status: "todo" });
  });

  it("update_task sends a cancel of a task the agent did not create to cancel_task", async () => {
    const taskId = await aTaskBy(person());
    const res = await ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "cancelled", resolution: "Not needed." }, asAgent(lead.apiKey.token));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Cancel a task you did not create with cancel_task. The rules decide whether the boss approves.");
  });

  it("update_task cancels a task the agent created, with the reason in resolution", async () => {
    const taskId = await aTaskBy({ kind: "agent", id: writer.id });
    const res = await ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "cancelled", resolution: "Not needed." }, asAgent(writer.apiKey.token));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await taskRow(taskId)).toMatchObject({ status: "cancelled" });
  });
});

describe("change_testing", () => {
  const change = async (agent: { id: string; apiKey: { token: string } }, tests: boolean, reason = "The team wants to compare two openings.") =>
    ctx.request("POST", "/api/v1/agents/me/testing", { businessFunctionId: functionId, tests, reason }, await on(agent));
  const fnRow = async () => (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId)))[0]!;

  it("the lead turns testing on at once when no rule holds it, also after the plan is accepted and on a catalog function", async () => {
    await ctx.db.update(businessFunctions).set({ planAcceptedAt: new Date(), solutionKey: "publish-long-form-content", hasArms: false, testsAsked: true }).where(eq(businessFunctions.id, functionId));
    const res = await change(lead, true);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    expect(await fnRow()).toMatchObject({ hasArms: true, testsAsked: null });
  });

  it("under the guardrail the change waits for the boss, quotes the rule, and a yes changes testing", async () => {
    const rule = await guardrail("change_testing");
    const res = await change(lead, true);
    expect(res.status, await res.clone().text()).toBe(202);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain(`The rule says: ${rule.text}`);
    expect(await fnRow()).toMatchObject({ hasArms: false });
    const [request] = await requestsFor("change_testing");
    expect(request).toMatchObject({ status: "pending", payload: { ruleId: rule.id, effect: { kind: "change_testing", businessFunctionId: functionId, tests: true, agentId: lead.id } } });
    expect((await change(lead, true)).status).toBe(202);
    expect(await requestsFor("change_testing")).toHaveLength(1);
    expect((await ctx.request("POST", `${base()}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    expect(await fnRow()).toMatchObject({ hasArms: true, testsAsked: null });
  });

  it("a sample of one in three lets two changes through and holds the third, and a repeat ask keeps its place", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me about one change of testing in three.", act: "change_testing", setting: { sampleOneIn: 3 } }, person());
    expect((await change(lead, true)).status).toBe(200);
    expect((await change(lead, false)).status).toBe(200);
    expect((await change(lead, true)).status).toBe(202);
    expect((await change(lead, true)).status).toBe(202);
    const held = await requestsFor("change_testing");
    expect(held).toHaveLength(1);
    expect(held[0]!.payload).toMatchObject({ samplePlace: 3 });
    expect(await fnRow()).toMatchObject({ hasArms: false });
  });

  it("a hold with no sample writes no count of acts", async () => {
    await guardrail("change_testing");
    expect((await change(lead, true)).status).toBe(202);
    expect(await ctx.db.select().from(actSamples).where(eq(actSamples.companyId, companyId))).toEqual([]);
    expect((await requestsFor("change_testing"))[0]!.payload).not.toHaveProperty("samplePlace");
  });

  it("a looser sample releases a held change that the new sample does not pick, and counts nothing", async () => {
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me about one change of testing in three.", act: "change_testing", setting: { sampleOneIn: 3 } }, person());
    for (const tests of [true, false, true]) await change(lead, tests);
    expect(await fnRow()).toMatchObject({ hasArms: false });
    const looser = await ctx.services.rules.change(companyId, rule.id, { setting: { sampleOneIn: 2 } }, person());
    expect(await fnRow()).toMatchObject({ hasArms: true });
    expect((await requestsFor("change_testing"))[0]).toMatchObject({ status: "accepted" });
    expect((await ctx.db.select().from(rules).where(eq(rules.id, looser.id)))[0]).toMatchObject({ cleanInARow: 0, changesAsked: 0 });
  });

  it("a sample added later gives a held change with no place a place, and the sample decides it", async () => {
    const rule = await guardrail("change_testing");
    expect((await change(lead, true)).status).toBe(202);
    expect((await requestsFor("change_testing"))[0]!.payload).not.toHaveProperty("samplePlace");
    // The change takes place 1 of a sample of one in two, so the sample lets it go ahead.
    await ctx.services.rules.change(companyId, rule.id, { setting: { sampleOneIn: 2 } }, person());
    expect((await requestsFor("change_testing"))[0]).toMatchObject({ status: "accepted" });
    expect(await fnRow()).toMatchObject({ hasArms: true });
  });

  it("a held change with no place that the new sample picks keeps waiting at its new place", async () => {
    const rule = await guardrail("change_testing");
    // One change before took place 1, so the held change takes place 2.
    await ctx.db.insert(actSamples).values({ companyId, act: "change_testing", scope: functionId, seen: 1 });
    expect((await change(lead, true)).status).toBe(202);
    const sampled = await ctx.services.rules.change(companyId, rule.id, { setting: { sampleOneIn: 2 } }, person());
    const [held] = await requestsFor("change_testing");
    expect(held).toMatchObject({ status: "pending", payload: { samplePlace: 2 } });
    // A second change of the rule reads the same place, and takes no new one.
    await ctx.services.rules.change(companyId, sampled.id, { text: "Ask me about one change of testing in two." }, person());
    expect((await requestsFor("change_testing"))[0]).toMatchObject({ status: "pending", payload: { samplePlace: 2 } });
    expect((await ctx.db.select().from(actSamples).where(eq(actSamples.companyId, companyId)))[0]).toMatchObject({ seen: 2 });
  });

  it("a removed guardrail releases the change it held", async () => {
    const rule = await guardrail("change_testing");
    expect((await change(lead, true)).status).toBe(202);
    await ctx.services.rules.drop(companyId, rule.id, person());
    expect(await fnRow()).toMatchObject({ hasArms: true });
  });

  it("refuses an agent that is not the lead", async () => {
    const res = await change(writer, true);
    expect(res.status).toBe(403);
    expect(await fnRow()).toMatchObject({ hasArms: false });
  });
});

describe("change_pacing", () => {
  const change = async (agent: { id: string; apiKey: { token: string } }, body: Record<string, unknown>, reason = "The team plans three weeks ahead to fit the review.") =>
    ctx.request("PATCH", "/api/v1/agents/me/pacing", { businessFunctionId: functionId, ...body, reason }, await on(agent));
  const pacingRow = async () => (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId)))[0]!.pacing;
  const planAhead = async () => pacingOf(await pacingRow()).planAheadDays;

  it("under the guardrail the change waits for the boss, and a yes sets the value", async () => {
    const rule = await guardrail("change_pacing");
    const res = await change(lead, { planAheadDays: 21 });
    expect(res.status, await res.clone().text()).toBe(202);
    expect((await res.json()) as { message: string }).toMatchObject({ held: true, message: expect.stringContaining(`The rule says: ${rule.text}`) });
    expect(await planAhead()).toBe(PACING_DEFAULTS.planAheadDays);
    const [request] = await requestsFor("change_pacing");
    expect(request).toMatchObject({ status: "pending", payload: { ruleId: rule.id, effect: { kind: "change_pacing", businessFunctionId: functionId, change: { planAheadDays: 21 }, agentId: lead.id } } });
    expect((await ctx.request("POST", `${base()}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    expect(await planAhead()).toBe(21);
  });

  it("a second ask while one waits keeps both keys and the first reason, and the detail names each agent", async () => {
    await guardrail("change_pacing");
    expect((await change(lead, { planAheadDays: 21 }, "The review needs three weeks.")).status).toBe(202);
    expect((await change(writer, { reviewsPerWeek: 3 }, "The numbers move fast.")).status).toBe(202);
    const held = await requestsFor("change_pacing");
    expect(held).toHaveLength(1);
    const payload = held[0]!.payload as { detail: string; effect: unknown };
    expect(payload.effect).toMatchObject({
      change: { planAheadDays: 21, reviewsPerWeek: 3 },
      asks: [
        { agentId: lead.id, change: { planAheadDays: 21 }, reason: "The review needs three weeks." },
        { agentId: writer.id, change: { reviewsPerWeek: 3 }, reason: "The numbers move fast." },
      ],
    });
    expect(payload.detail).toContain("Editor asks to set Days the team plans ahead to 21. The reason: The review needs three weeks.");
    expect(payload.detail).toContain("Writer asks to set Times a week the lead reviews the strategy to 3. The reason: The numbers move fast.");
  });

  it("two asks at the same time give one request with both keys", async () => {
    await guardrail("change_pacing");
    const [a, b] = await Promise.all([change(lead, { planAheadDays: 21 }), change(writer, { reviewsPerWeek: 3 })]);
    expect([a.status, b.status]).toEqual([202, 202]);
    const held = await requestsFor("change_pacing");
    expect(held).toHaveLength(1);
    expect(held[0]!.payload).toMatchObject({ effect: { change: { planAheadDays: 21, reviewsPerWeek: 3 } } });
  });

  it("the yes keeps a value the boss set between the ask and the yes", async () => {
    await guardrail("change_pacing");
    expect((await change(lead, { planAheadDays: 21 })).status).toBe(202);
    expect((await ctx.request("PATCH", `${base()}/business-functions/${functionId}`, { pacing: { reviewsPerWeek: 3 } })).status).toBe(200);
    const [request] = await requestsFor("change_pacing");
    expect((await ctx.request("POST", `${base()}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    expect(await pacingRow()).toEqual({ reviewsPerWeek: 3, planAheadDays: 21 });
  });

  it("with the guardrail dropped the change happens at once, and other stored values stay", async () => {
    await ctx.db.update(businessFunctions).set({ pacing: { maxActiveGoals: 2 } }).where(eq(businessFunctions.id, functionId));
    const rule = await guardrail("change_pacing");
    await ctx.services.rules.drop(companyId, rule.id, person());
    const res = await change(lead, { planAheadDays: 21 });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    expect(await pacingRow()).toEqual({ maxActiveGoals: 2, planAheadDays: 21 });
  });

  it("a removed guardrail releases the change it held", async () => {
    const rule = await guardrail("change_pacing");
    expect((await change(lead, { planAheadDays: 21 })).status).toBe(202);
    await ctx.services.rules.drop(companyId, rule.id, person());
    expect(await planAhead()).toBe(21);
  });

  it("an agent of the team that is not the lead gets the same answer as the lead", async () => {
    await guardrail("change_pacing");
    expect((await change(writer, { planAheadDays: 21 })).status).toBe(202);
    expect(await requestsFor("change_pacing")).toHaveLength(1);
    const rule = (await ctx.db.select().from(rules).where(eq(rules.companyId, companyId))).find((r) => r.act === "change_pacing")!;
    await ctx.services.rules.drop(companyId, rule.id, person());
    const res = await change(writer, { reviewsPerWeek: 3 });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(pacingOf(await pacingRow())).toMatchObject({ planAheadDays: 21, reviewsPerWeek: 3 });
  });

  it("refuses an agent of another team, and a value out of range", async () => {
    const outsider = (await hireAgent(ctx, companyId, { name: "Scout", title: "Scout", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    expect((await change(outsider, { planAheadDays: 21 })).status).toBe(403);
    expect((await change(lead, { planAheadDays: 0 })).status).toBe(400);
    expect((await change(lead, { notASetting: 3 })).status).toBe(400);
    expect(await pacingRow()).toEqual({});
  });
});

describe("retire_agent", () => {
  const retire = async (agent: { id: string; apiKey: { token: string } }, targetId: string, reason = "The plan no longer needs a writer.") =>
    ctx.request("POST", `/api/v1/agents/me/agents/${targetId}/retire`, { reason }, await on(agent));
  const agentRow = async (id: string) => (await ctx.db.select().from(agents).where(eq(agents.id, id)))[0]!;
  const ofFunction = async (id: string) => ctx.db.update(agents).set({ businessFunctionId: functionId, teamId }).where(eq(agents.id, id));

  it("the lead retires an agent of its function at once when no rule holds the retirement", async () => {
    await ofFunction(writer.id);
    const res = await retire(lead, writer.id);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    expect(await agentRow(writer.id)).toMatchObject({ status: "retired" });
  });

  it("under the guardrail the retirement waits for the boss, quotes the rule, and a yes retires the agent", async () => {
    await ofFunction(writer.id);
    const rule = await guardrail("retire_agent");
    const res = await retire(lead, writer.id);
    expect(res.status, await res.clone().text()).toBe(202);
    expect(((await res.json()) as { message: string }).message).toContain(`The rule says: ${rule.text}`);
    expect(await agentRow(writer.id)).toMatchObject({ status: "active" });
    const [request] = await requestsFor("retire_agent");
    expect(request).toMatchObject({ status: "pending", payload: { ruleId: rule.id, effect: { kind: "retire_agent", retireAgentId: writer.id, agentId: lead.id } } });
    expect((await retire(lead, writer.id)).status).toBe(202);
    expect(await requestsFor("retire_agent")).toHaveLength(1);
    expect((await ctx.request("POST", `${base()}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    expect(await agentRow(writer.id)).toMatchObject({ status: "retired" });
  });

  it("a removed guardrail releases the retirement it held", async () => {
    await ofFunction(writer.id);
    const rule = await guardrail("retire_agent");
    expect((await retire(lead, writer.id)).status).toBe(202);
    await ctx.services.rules.drop(companyId, rule.id, person());
    expect(await agentRow(writer.id)).toMatchObject({ status: "retired" });
  });

  it("refuses an agent that is not the lead", async () => {
    await ofFunction(lead.id);
    const other = (await hireAgent(ctx, companyId, { name: "Researcher", title: "Researcher", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await ofFunction(other.id);
    const res = await retire(writer, other.id);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the lead of the agent's function retires it. Ask the lead.");
    expect(await agentRow(other.id)).toMatchObject({ status: "active" });
  });

  it("refuses to retire the lead of a team, even when its function names another lead", async () => {
    await ofFunction(writer.id);
    await ctx.db.update(teams).set({ leadAgentId: writer.id }).where(eq(teams.id, teamId));
    const res = await retire(lead, writer.id);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("This agent leads a team or a function. Name another lead first, then retire it.");
    expect(await agentRow(writer.id)).toMatchObject({ status: "active" });
  });

  it("asks the lead to finish or cancel protected work before retirement", async () => {
    await ofFunction(writer.id);
    const id = await aTaskBy(person(), writer.id);
    await ctx.db.update(taskActivity).set({ data: { directAssignment: true, assignmentMode: "delivery-v1" } })
      .where(eq(taskActivity.taskId, id));
    const response = await retire(lead, writer.id);
    expect(response.status).toBe(409);
    expect((await response.json()).error.message).toMatch(/finish or cancel.*Write the old page/i);
  });

  it("refuses at the ask while the agent holds open tasks or routines, and names them", async () => {
    await ofFunction(writer.id);
    await aTaskBy(person(), writer.id);
    await ctx.db.insert(routines).values({ id: newId(), companyId, name: "Weekly digest", taskTitle: "Digest {date}", agentId: writer.id });
    const res = await retire(lead, writer.id);
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe('Hand these on first: the task "Write the old page", the routine "Weekly digest".');
    expect(await agentRow(writer.id)).toMatchObject({ status: "active" });
  });

  it("refuses at the yes when the agent got a task after the ask", async () => {
    await ofFunction(writer.id);
    await guardrail("retire_agent");
    expect((await retire(lead, writer.id)).status).toBe(202);
    await aTaskBy(person(), writer.id);
    const [request] = await requestsFor("retire_agent");
    expect((await ctx.request("POST", `${base()}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    const [after] = await requestsFor("retire_agent");
    expect(after).toMatchObject({ status: "accepted", result: { effectState: "failed", effectError: 'Hand these on first: the task "Write the old page".' } });
    expect(await agentRow(writer.id)).toMatchObject({ status: "active" });
  });

  it("a rule change refuses a held retirement when the asker no longer leads the function", async () => {
    await ofFunction(writer.id);
    const rule = await guardrail("retire_agent");
    expect((await retire(lead, writer.id)).status).toBe(202);
    const other = (await hireAgent(ctx, companyId, { name: "Researcher", title: "Researcher", harness: { kind: "fake", config: {} } })) as { id: string };
    await ctx.db.update(businessFunctions).set({ leadAgentId: other.id }).where(eq(businessFunctions.id, functionId));
    await ctx.services.rules.drop(companyId, rule.id, person());
    const [after] = await requestsFor("retire_agent");
    expect(after).toMatchObject({ status: "rejected", result: { note: "The agent that asked no longer leads this agent's function, so the retirement was refused." } });
    expect(await agentRow(writer.id)).toMatchObject({ status: "active" });
  });
});

describe("create_function", () => {
  type Agent = { id: string; apiKey: { token: string } };
  const ask = async (agent: Agent, path: string, body: Record<string, unknown>) => ctx.request("POST", `/api/v1/agents/me/${path}`, body, await on(agent));
  const orgGuardrail = () => ctx.services.rules.create(companyId, { businessFunctionId: null, text: ORGANIZATION_GUARDRAILS[0]!.text, act: "create_function" }, person());
  /** The person removed the organization guardrail, so nothing holds a creation. */
  const noGuardrail = async () => ctx.services.rules.drop(companyId, (await orgGuardrail()).id, person());
  const teamBySlug = async (slug: string) => (await ctx.db.select().from(teams).where(eq(teams.companyId, companyId))).find((row) => row.slug === slug);
  const functionsOf = async () => ctx.db.select().from(businessFunctions).where(eq(businessFunctions.companyId, companyId));
  const orgRules = async () => (await ctx.db.select().from(rules).where(eq(rules.companyId, companyId))).filter((row) => row.act === "create_function" && row.businessFunctionId === null);
  const accept = async (id: string) => expect((await ctx.request("POST", `${base()}/interactions/${id}/accept`, {})).status).toBe(200);
  const install = (agent: Agent, over: Record<string, unknown> = {}) => ask(agent, "solutions/install", { solutionKey: "watch-competitors", name: "Battlecards", variables: {}, reason, ...over });
  const reason = "The plan needs research that no team does now.";

  it("an organization with functions and no organization guardrail gets it on the first ask, and it holds that ask", async () => {
    expect(await orgRules()).toHaveLength(0);
    const res = await ask(lead, "teams", { name: "Research", slug: "research", reason });
    expect(res.status, await res.clone().text()).toBe(202);
    const [written] = await orgRules();
    expect(written).toMatchObject({ text: ORGANIZATION_GUARDRAILS[0]!.text, source: "guardrail", status: "active", effect: "hold" });
    const [request] = await requestsFor("create_function");
    expect(request).toMatchObject({ payload: { ruleId: written!.id } });
    expect(await teamBySlug("research")).toBeUndefined();
  });

  it("the lead creates a team at once after the boss removed the guardrail", async () => {
    await noGuardrail();
    const res = await ask(lead, "teams", { name: "Research", slug: "research", reason });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    expect(await teamBySlug("research")).toMatchObject({ name: "Research", leadAgentId: null });
    expect((await orgRules()).filter((row) => row.status === "active" && row.retiredAt === null)).toHaveLength(0);
  });

  it("under the organization guardrail a new team waits for the boss, quotes the rule, and a yes creates it", async () => {
    const rule = await orgGuardrail();
    const res = await ask(lead, "teams", { name: "Research", slug: "research", reason });
    expect(res.status, await res.clone().text()).toBe(202);
    expect(((await res.json()) as { message: string }).message).toContain(`The rule says: ${rule.text}`);
    expect(await teamBySlug("research")).toBeUndefined();
    const [request] = await requestsFor("create_function");
    expect(request).toMatchObject({ status: "pending", payload: { ruleId: rule.id, effect: { kind: "create_function", agentId: lead.id, create: { what: "team", slug: "research" } } } });
    expect((await ask(lead, "teams", { name: "Research", slug: "research", reason })).status).toBe(202);
    expect(await requestsFor("create_function")).toHaveLength(1);
    await accept(request!.id);
    expect(await teamBySlug("research")).toMatchObject({ name: "Research" });
  });

  it("the lead creates a function in its team, and the function starts with the standard guardrails", async () => {
    await noGuardrail();
    const res = await ask(lead, "business-functions", { teamId, name: "Docs", slug: "docs", reason });
    expect(res.status, await res.clone().text()).toBe(200);
    const made = (await functionsOf()).find((row) => row.slug === "docs");
    expect(made).toMatchObject({ teamId, name: "Docs" });
    const guardrails = (await ctx.services.rules.list(companyId, made!.id)).filter((rule) => rule.source === "guardrail" && rule.businessFunctionId === made!.id);
    expect(guardrails.map((rule) => rule.act).sort()).toEqual(STANDARD_GUARDRAILS.map((g) => g.act).sort());
  });

  it("a removed guardrail releases the function it held, with its standard guardrails", async () => {
    const rule = await orgGuardrail();
    expect((await ask(lead, "business-functions", { teamId, name: "Docs", slug: "docs", reason })).status).toBe(202);
    expect((await functionsOf()).some((row) => row.slug === "docs")).toBe(false);
    await ctx.services.rules.drop(companyId, rule.id, person());
    const made = (await functionsOf()).find((row) => row.slug === "docs");
    expect(made).toBeDefined();
    expect((await ctx.services.rules.list(companyId, made!.id)).filter((r) => r.source === "guardrail" && r.businessFunctionId === made!.id)).toHaveLength(STANDARD_GUARDRAILS.length);
  });

  it("the lead installs a catalog entry at once when no rule holds it", async () => {
    await noGuardrail();
    const res = await install(lead);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await functionsOf()).find((row) => row.name === "Battlecards")).toMatchObject({ solutionKey: "watch-competitors" });
    expect((await orgRules()).filter((row) => row.status === "active" && row.retiredAt === null)).toHaveLength(0);
  });

  it("refuses an install of Build your own with no words of the boss before any rule holds it, and takes an entry with none", async () => {
    await orgGuardrail();
    const refused = await install(lead, { solutionKey: "start-from-nothing", name: "Mail room" });
    expect(refused.status, await refused.clone().text()).toBe(400);
    expect(await requestsFor("create_function")).toHaveLength(0);
    expect((await install(lead, { solutionKey: "start-from-nothing", name: "Mail room", want: "Sort the mail each morning." })).status).toBe(202);
    expect((await install(lead)).status).toBe(202);
  });

  it("a held install does not probe the harness, repeat asks write one request, and a yes probes before the deciding transaction", async () => {
    await orgGuardrail();
    const original = ctx.services.solutions.prepareInstall;
    const locked: boolean[] = [];
    let requestId: string | null = null;
    const spy = vi.spyOn(ctx.services.solutions, "prepareInstall").mockImplementation(async (...args) => {
      locked.push(requestId ? await rowLocked(ctx.db, requestId) : false);
      return original(...args);
    });
    try {
      expect((await install(lead)).status).toBe(202);
      expect((await install(lead, { name: "Battlecards for sales" })).status).toBe(202);
      expect(spy).not.toHaveBeenCalled();
      const held = await requestsFor("create_function");
      expect(held).toHaveLength(1);
      expect(held[0]).toMatchObject({ payload: { effect: { create: { what: "install", pick: { name: "Battlecards for sales" } } } } });
      requestId = held[0]!.id;
      await accept(requestId);
    } finally {
      spy.mockRestore();
    }
    expect(locked).toEqual([false]);
    const second = (await functionsOf()).find((row) => row.name === "Battlecards for sales");
    expect(second).toMatchObject({ solutionKey: "watch-competitors" });
    expect((await ctx.services.rules.list(companyId, second!.id)).filter((r) => r.source === "guardrail" && r.businessFunctionId === second!.id)).toHaveLength(STANDARD_GUARDRAILS.length);
    expect(await orgRules()).toHaveLength(1);
  });

  it("an install that the sample lets through takes one place, though it probes and tries again", async () => {
    const rule = await orgGuardrail();
    await ctx.services.rules.change(companyId, rule.id, { setting: { sampleOneIn: 3 } }, person());
    const res = await install(lead);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await functionsOf()).find((row) => row.name === "Battlecards")).toBeDefined();
    const counts = await ctx.db.select().from(actSamples).where(eq(actSamples.companyId, companyId));
    expect(counts.map((row) => [row.act, row.scope, row.seen])).toEqual([["create_function", "organization", 1]]);
  });

  it("with no creation rule, a hire rule holds the whole install as one request, and a yes hires the team", async () => {
    await noGuardrail();
    const hireRule = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent hires.", act: "hire_agent" }, person());
    const res = await install(lead);
    expect(res.status, await res.clone().text()).toBe(202);
    expect(((await res.json()) as { message: string }).message).toContain(`The rule says: ${hireRule.text}`);
    expect((await functionsOf()).some((row) => row.name === "Battlecards")).toBe(false);
    const [request] = await requestsFor("create_function");
    // The card names the kind of rule that holds the install from this act.
    expect(request).toMatchObject({ payload: { ruleId: hireRule.id, ruleAct: "hire_agent" } });
    const before = (await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).length;
    await accept(request!.id);
    const made = (await functionsOf()).find((row) => row.name === "Battlecards");
    expect(made).toBeDefined();
    const hired = (await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).filter((row) => row.businessFunctionId === made!.id);
    expect(hired.length).toBeGreaterThan(0);
    expect(hired.every((row) => row.status !== "pending_approval")).toBe(true);
    expect((await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).length).toBe(before + hired.length);
  });

  it("an install with no team names the default team, and a lead that leads no part of it is refused", async () => {
    await noGuardrail();
    await createTeam(ctx, companyId, { name: defaultTeamName(WATCH_COMPETITORS.identity.category), slug: "sales-team", agentIds: [] });
    const res = await install(lead);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe(ONLY_THE_TEAM_LEAD_ADDS);
    expect((await functionsOf()).some((row) => row.name === "Battlecards")).toBe(false);
  });

  it("an install never writes the organization guardrail again after the boss removed it", async () => {
    await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, person());
    const [written] = await orgRules();
    await ctx.services.rules.drop(companyId, written!.id, person());
    await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards two", variables: {} }, person());
    expect((await orgRules()).filter((row) => row.retiredAt === null && row.status === "active")).toHaveLength(0);
  });

  it("refuses an agent that leads no team and no function", async () => {
    const res = await ask(writer, "teams", { name: "Research", slug: "research", reason });
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the lead of a team or a function creates a team or a function. Ask your lead.");
    expect(await teamBySlug("research")).toBeUndefined();
  });

  it("refuses a function in a team the agent does not lead", async () => {
    const other = await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [] });
    const res = await ask(lead, "business-functions", { teamId: other.id, name: "Docs", slug: "docs", reason });
    expect(res.status).toBe(403);
    expect((await functionsOf()).some((row) => row.slug === "docs")).toBe(false);
  });
});

/** A yes whose effect changed while the person decided reads nothing under the locks of the deciding transaction. */
describe("a yes with no read before the deciding transaction", () => {
  it("refuses an install with 409, and does not read the harness", async () => {
    const install = { kind: "create_function" as const, agentId: lead.id, reason: "A second site.", target: "install:x:default", create: { what: "install" as const, solutionKey: "publish-long-form-content", pick: {} } };
    await expect(ctx.db.transaction((tx) => ctx.services.heldActs.applyHeldWithin(tx, companyId, install, person(), null))).rejects.toMatchObject({ status: 409, message: "The request changed. Open it again." });
  });
});
