import { eq } from "drizzle-orm";
import { agents, businessFunctions, taskInteractions, tasks } from "@hindsight-os/db";
import { STANDARD_GUARDRAILS, type ActKind } from "@hindsight-os/shared";
import { asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
  functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] })).id;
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

  it("under the guardrail the lead's cancel waits for a person, quotes the rule, and a yes cancels the task", async () => {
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
    expect(await requestsFor("cancel_task")).toHaveLength(1);

    expect((await ctx.request("POST", `${base()}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    expect(await taskRow(taskId)).toMatchObject({ status: "cancelled", resolution: "The page was merged into another one." });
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
    expect((await res.json()).error.message).toBe("Only the lead of the task's function cancels a task another agent or a person created. Ask the lead.");
    expect(await taskRow(taskId)).toMatchObject({ status: "todo" });
  });

  it("update_task sends a cancel of a task the agent did not create to cancel_task", async () => {
    const taskId = await aTaskBy(person());
    const res = await ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "cancelled", resolution: "Not needed." }, asAgent(lead.apiKey.token));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Cancel a task you did not create with cancel_task. The rules decide whether a person approves.");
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

  it("under the guardrail the change waits for a person, quotes the rule, and a yes changes testing", async () => {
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

  it("under the guardrail the retirement waits for a person, quotes the rule, and a yes retires the agent", async () => {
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
});
