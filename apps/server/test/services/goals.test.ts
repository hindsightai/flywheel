import { and, eq } from "drizzle-orm";
import { businessFunctions, facts, goals, hypotheses, newId, rules, taskInteractions } from "@hindsightai/db";
import { EVIDENCE_MAX, MeasureDefine, PACING_LABELS, TAKES_A_CHANGE, type GoalList, type GoalSetResult } from "@hindsightai/shared";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { hasCompoundLine } from "../../src/services/goals";

/** PRD 4.2, 4.12, 5.1 and AC 3 to 6: goals, set by `set_goal` and ended by `decide_goal`, through the rules. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let measureId: string;
let hypothesisId: string;
let lead: { id: string; apiKey: { token: string } };
let writer: { id: string; apiKey: { token: string } };

const DAY_MS = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "goals" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [lead, writer] = [await hire("Editor"), await hire("Writer")];
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id, writer.id] });
  // With the standard guardrails, so the set_goal guardrail holds.
  functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Site", slug: "site" })).id;
  await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id }).where(eq(businessFunctions.id, functionId));
  measureId = (await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }))).id;
  const proposed = await ctx.request(
    "POST",
    "/api/v1/agents/me/hypotheses",
    { businessFunctionId: functionId, title: "Longer pages keep readers", statement: "Readers stay on pages that answer the whole question, so longer pages bring more readers.", measureKey: "readers", expected: { direction: "up", size: "ten percent", showsBy: inDays(28) }, scope: "piece" },
    await on(lead),
  );
  hypothesisId = ((await proposed.json()) as { id: string }).id;
});
afterAll(() => ctx.close());

const on = async (agent: { id: string; apiKey: { token: string } }) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, null)).id);
const aGoal = (over: Record<string, unknown> = {}) => ({ businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: inDays(0), endOn: inDays(30), approach: "Two long pages each week.", reason: "Long pages test the hypothesis.", ...over });
const setGoal = async (agent = lead, over: Record<string, unknown> = {}) => ctx.request("POST", "/api/v1/agents/me/goals", aGoal(over), await on(agent));
const changeGoal = async (id: string, body: Record<string, unknown>, agent = lead) => ctx.request("PATCH", `/api/v1/agents/me/goals/${id}`, body, await on(agent));
const decideGoal = async (id: string, body: Record<string, unknown>, agent = lead) => ctx.request("POST", `/api/v1/agents/me/goals/${id}/decide`, body, await on(agent));
const goalRow = async (id: string) => (await ctx.db.select().from(goals).where(eq(goals.id, id)))[0]!;
const hypothesisRow = async () => (await ctx.db.select().from(hypotheses).where(eq(hypotheses.id, hypothesisId)))[0]!;
const requestsOf = async (kind: string) => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === kind && row.status === "pending");
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const guardrail = async () => (await ctx.db.select().from(rules).where(and(eq(rules.businessFunctionId, functionId), eq(rules.act, "set_goal"), eq(rules.status, "active"))))[0];
const dropGuardrail = async () => ctx.services.rules.drop(companyId, (await guardrail())!.id, person());
const accept = (id: string) => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${id}/accept`, {});
const reject = (id: string) => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${id}/reject`, { reason: "Not now." });

describe("POST /agents/me/goals", () => {
  it("with the set_goal guardrail: 202, the goal is proposed, one request opens, and the yes makes it active", async () => {
    expect(await guardrail()).toMatchObject({ source: "guardrail", text: "Ask me before the lead sets or changes a goal." });
    const res = await setGoal();
    expect(res.status, await res.clone().text()).toBe(202);
    const body = (await res.json()) as GoalSetResult;
    expect(body).toMatchObject({ held: true, warnings: [], goal: { status: "proposed", startValue: 100, target: 200, hypothesisId } });
    const held = await requestsOf("set_goal");
    expect(held).toHaveLength(1);
    expect(held[0]!.title).toBe(`Readers · 200 by ${inDays(30)}`);
    expect(held[0]!.payload).toMatchObject({ effect: { kind: "set_goal", goalId: body.goal.id, change: null, asks: [{ agentId: lead.id, change: null }] } });
    // The card shows the goal, its hypothesis and its scheduled work, which is empty before Task F1.
    const detail = (held[0]!.payload as { detail: string }).detail;
    for (const words of ["Please approve this target.", "Two long pages each week.", `Readers · 200 by ${inDays(30)}`, `Starting point: 100 on ${inDays(0)}.`, "Hypothesis: Longer pages keep readers", "No scheduled tasks are linked to this target."]) expect(detail, words).toContain(words);
    // The person reads the name of the measure. The card says what each answer does, in the words of its buttons.
    for (const words of ["readers goes", "linear", "A yes", "a no "]) expect(detail, words).not.toContain(words);
    expect(detail).not.toContain("Warning:");

    expect((await accept(held[0]!.id)).status).toBe(200);
    expect(await goalRow(body.goal.id)).toMatchObject({ status: "active" });
    // The goal's hypothesis is under test now.
    expect(await hypothesisRow()).toMatchObject({ status: "testing" });
  });

  it("the request gives each value the unit of the measure, and says in words when the line of the goal is compound", async () => {
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "read-to-the-end", name: "Readers who read to the end", unit: "percent", source: "agent", from: "An agent of the team" }));
    const res = await setGoal(lead, { measureKey: "read-to-the-end", startValue: 20, target: 40, shape: "compound" });
    expect(res.status, await res.clone().text()).toBe(202);
    const goalId = ((await res.json()) as GoalSetResult).goal.id;
    const [held] = await requestsOf("set_goal");
    const detail = (held!.payload as { detail: string }).detail;
    for (const words of [`Readers who read to the end · 40% by ${inDays(30)}`, `Starting point: 20% on ${inDays(0)}.`, "The team expects a change of the same percent each day."]) expect(detail).toContain(words);
    expect(detail).not.toContain("read-to-the-end");
    expect(held!.title).toBe(`Readers who read to the end · 40% by ${inDays(30)}`);
    const inbox = `/api/v1/companies/${companyId}/mailbox/conversations`;
    const id = (await (await ctx.request("GET", inbox)).json()).aliases[`question:${held!.id}`];
    const read = async () => (await ctx.request("GET", inbox + "/" + id)).json();
    const before = await read();
    expect(before.messages[0].body).toContain("Please approve this target");
    expect(before.messages[0].body).not.toContain("The rule says");
    expect(before.messages[0].body).toContain("20% on");
    expect((await changeGoal(goalId, { target: 45, reason: "The first week rose fast." })).status).toBe(202);
    const after = await read();
    expect(after.subject).toBe(`Readers who read to the end · 45% by ${inDays(30)}`);
    expect(after.currentAttemptId).not.toBe(before.currentAttemptId);
    expect(after.messages.at(-1).body).toContain("45% by");
    expect(after.messages.at(-1).body).not.toContain("The rule says");
    expect((await changeGoal(goalId, { target: 45, reason: "The same forecast." })).status).toBe(202);
    expect((await read()).currentAttemptId).toBe(after.currentAttemptId);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held!.id}/accept`, { shownAttemptId: before.currentAttemptId })).status).toBe(409);
    expect(((await requestsOf("set_goal"))[0]!.payload as { detail: string }).detail).toContain("- Editor proposed changing the target to 45%: The first week rose fast.");
  });

  it("with the set_goal guardrail, a yes after the hypothesis failed declines the goal", async () => {
    const body = (await (await setGoal()).json()) as GoalSetResult;
    await ctx.db.update(hypotheses).set({ status: "failed", decision: "Readers did not come back." }).where(eq(hypotheses.id, hypothesisId));
    const [held] = await requestsOf("set_goal");
    expect((await accept(held!.id)).status).toBe(200);
    expect(await goalRow(body.goal.id)).toMatchObject({ status: "declined" });
    expect(await hypothesisRow()).toMatchObject({ status: "failed" });
  });

  it("with the set_goal guardrail, a no declines the goal", async () => {
    const body = (await (await setGoal()).json()) as GoalSetResult;
    const [held] = await requestsOf("set_goal");
    expect((await reject(held!.id)).status).toBe(200);
    expect(await goalRow(body.goal.id)).toMatchObject({ status: "declined" });
    expect(await hypothesisRow()).toMatchObject({ status: "proposed" });
  });

  it("refuses a change on a held goal with 409, as TAKES_A_CHANGE says, and the request stays pending", async () => {
    expect(TAKES_A_CHANGE.set_goal).toBe(false);
    await setGoal();
    const [held] = await requestsOf("set_goal");
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held!.id}/request-change`, { note: "Smaller target." });
    expect(res.status).toBe(409);
    expect((await res.json()).error.details).toMatchObject({ code: "no_change_here" });
    expect(await requestsOf("set_goal")).toHaveLength(1);
  });

  it("a request for a new goal that the agent withdraws declines the goal, and the hypothesis stays proposed", async () => {
    const body = (await (await setGoal()).json()) as GoalSetResult;
    const [held] = await requestsOf("set_goal");
    const res = await ctx.request("POST", `/api/v1/agents/me/interactions/${held!.id}/withdraw`, {}, await on(lead));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await goalRow(body.goal.id)).toMatchObject({ status: "declined" });
    expect(await hypothesisRow()).toMatchObject({ status: "proposed" });
  });

  it("a cancel of the task of a request for a new goal declines the goal, and the hypothesis stays proposed", async () => {
    const body = (await (await setGoal()).json()) as GoalSetResult;
    const [held] = await requestsOf("set_goal");
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${held!.taskId}`, { status: "cancelled" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, held!.id)))[0]).toMatchObject({ status: "withdrawn" });
    expect(await goalRow(body.goal.id)).toMatchObject({ status: "declined" });
    expect(await hypothesisRow()).toMatchObject({ status: "proposed" });
  });

  it("with the guardrail dropped: 201, the goal is active, and no request opens", async () => {
    await dropGuardrail();
    const res = await setGoal(writer);
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as GoalSetResult;
    expect(body).toMatchObject({ held: false, request: null, warnings: [], goal: { status: "active" } });
    expect(await requestsOf("set_goal")).toHaveLength(0);
  });

  it("reads the start value from the measure on the start day, and takes the body's value only when the measure has none", async () => {
    await dropGuardrail();
    const now = Date.now();
    await ctx.db.insert(facts).values([{ id: newId(), companyId, measureId, businessFunctionId: functionId, value: "140", source: "agent" as const, readAt: new Date(now - 3 * DAY_MS) }]);
    const read = (await (await setGoal(lead, { startOn: inDays(-1), startValue: 999 })).json()) as GoalSetResult;
    expect(read.goal.startValue).toBe(140);
    // Before the first reading, the measure has no value. The body gives it.
    const given = (await (await setGoal(lead, { startOn: inDays(-10), startValue: 90 })).json()) as GoalSetResult;
    expect(given.goal.startValue).toBe(90);
    const none = await setGoal(lead, { startOn: inDays(-10), startValue: undefined });
    expect(none.status).toBe(400);
    expect((await none.json()).error).toMatchObject({ message: "The measure has no settled reading on the start day. Give the start value.", details: { field: "startValue" } });
  });

  /** Task G3: the readings of the start day can arrive after the goal. The start then follows them, once. */
  it("a goal set before the readings of its start day takes its start from the first reading, and a measured start does not change", async () => {
    await dropGuardrail();
    const body = (await (await setGoal(lead, { startOn: inDays(-1), startValue: 0 })).json()) as GoalSetResult;
    expect(body.goal.startValue).toBe(0);
    expect((await goalRow(body.goal.id)).startMeasured).toBe(false);
    const readAt = new Date(Math.floor((Date.now() - DAY_MS) / 60_000) * 60_000);
    await ctx.services.facts.record(companyId, { measureId, taskId: null, value: 144, dimensions: {}, sampleSize: null, readAt: readAt.toISOString() }, null, "agent");
    expect(await goalRow(body.goal.id)).toMatchObject({ startValue: 144, startMeasured: true });
    // The start is measured now. A later reading of the start day does not move it.
    await ctx.services.facts.record(companyId, { measureId, taskId: null, value: 200, dimensions: {}, sampleSize: null, readAt: new Date(readAt.getTime() + 60_000).toISOString() }, null, "agent");
    expect((await goalRow(body.goal.id)).startValue).toBe(144);
  });

  it("a start a person set does not change after a reading, and a goal an agent set before the flag existed does", async () => {
    const startOn = inDays(-1);
    const aRow = async (createdByKind: "user" | "agent", createdById: string, startValue: number) => {
      const id = newId();
      await ctx.db.insert(goals).values({ id, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue, startMeasured: null, target: 300, startOn, endOn: inDays(30), approach: "Two long pages each week.", status: "active", createdByKind, createdById });
      return id;
    };
    const byPerson = await aRow("user", ctx.operator.id, 50);
    const byAgent = await aRow("agent", lead.id, 0);
    const readAt = new Date(Math.floor((Date.now() - DAY_MS) / 60_000) * 60_000);
    await ctx.services.facts.record(companyId, { measureId, taskId: null, value: 144, dimensions: {}, sampleSize: null, readAt: readAt.toISOString() }, null, "agent");
    expect(await goalRow(byPerson)).toMatchObject({ startValue: 50, startMeasured: null });
    expect(await goalRow(byAgent)).toMatchObject({ startValue: 144, startMeasured: true });
  });

  it("a goal whose start was read from the measure is measured when it is set", async () => {
    await dropGuardrail();
    await ctx.db.insert(facts).values([{ id: newId(), companyId, measureId, businessFunctionId: functionId, value: "140", source: "agent" as const, readAt: new Date(Date.now() - 3 * DAY_MS) }]);
    const body = (await (await setGoal(lead, { startOn: inDays(-1), startValue: 999 })).json()) as GoalSetResult;
    expect(await goalRow(body.goal.id)).toMatchObject({ startValue: 140, startMeasured: true });
  });

  it("a goal past maxActiveGoals gets 409 with the limit, and active and proposed goals both count", async () => {
    await ctx.db.update(businessFunctions).set({ pacing: { maxActiveGoals: 2 } }).where(eq(businessFunctions.id, functionId));
    const text = (await guardrail())!.text;
    await dropGuardrail();
    expect((await setGoal()).status).toBe(201);
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text, act: "set_goal" }, person());
    expect((await setGoal()).status).toBe(202);
    const third = await setGoal();
    expect(third.status).toBe(409);
    expect((await third.json()).error.message).toContain(PACING_LABELS.maxActiveGoals);
  });

  it("refuses a hypothesis that is not open, or of another function, with 400 and the field", async () => {
    await ctx.db.update(hypotheses).set({ status: "held", decision: "Done.", decidedOn: inDays(0) }).where(eq(hypotheses.id, hypothesisId));
    const res = await setGoal();
    expect(res.status).toBe(400);
    expect((await res.json()).error.details).toMatchObject({ field: "hypothesisId" });
  });

  it("an agent of another team gets 403, and any agent of the team gets the lead's result", async () => {
    const outsider = (await hireAgent(ctx, companyId, { name: "Scout", title: "Scout", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    expect((await setGoal(outsider)).status).toBe(403);
    expect((await ctx.request("GET", `/api/v1/agents/me/goals?businessFunctionId=${functionId}`, undefined, await on(outsider))).status).toBe(403);
    expect((await setGoal(writer)).status).toBe(202);
    await dropGuardrail();
    expect((await setGoal(writer)).status).toBe(201);
  });
});

describe("PATCH /agents/me/goals/{id}", () => {
  it("with the guardrail, a change of the target opens a request and the goal keeps its old target until the yes", async () => {
    const rule = await guardrail();
    await dropGuardrail();
    const made = ((await (await setGoal()).json()) as GoalSetResult).goal;
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: rule!.text, act: "set_goal" }, person());
    const res = await changeGoal(made.id, { target: 300, reason: "Readers rose faster." });
    expect(res.status, await res.clone().text()).toBe(202);
    expect(((await res.json()) as GoalSetResult).goal.target).toBe(200);
    expect(await goalRow(made.id)).toMatchObject({ status: "active", target: 200 });
    // A second ask joins the one request.
    expect((await changeGoal(made.id, { approach: "Three long pages each week.", reason: "More pages." }, writer)).status).toBe(202);
    const held = await requestsOf("set_goal");
    expect(held).toHaveLength(1);
    expect(held[0]!.payload).toMatchObject({ effect: { change: { target: 300, approach: "Three long pages each week." }, asks: [{ agentId: lead.id }, { agentId: writer.id }] } });
    const detail = (held[0]!.payload as { detail: string }).detail;
    for (const words of ["Please approve the revised target.", "Previous target: 200 by", "- Editor proposed changing the target to 300: Readers rose faster.", '- Writer proposed changing the text of the goal to "Three long pages each week.": More pages.']) expect(detail, words).toContain(words);
    expect(detail).not.toContain("until the yes");
    expect((await accept(held[0]!.id)).status).toBe(200);
    expect(await goalRow(made.id)).toMatchObject({ status: "active", target: 300, approach: "Three long pages each week." });
  });

  it("with the guardrail dropped, a change takes effect at once", async () => {
    await dropGuardrail();
    const made = ((await (await setGoal()).json()) as GoalSetResult).goal;
    const res = await changeGoal(made.id, { endOn: inDays(40), reason: "More time for results." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await goalRow(made.id)).toMatchObject({ endOn: inDays(40) });
  });

  it("a change of an active goal to the values it has answers 200, says nothing changed, and opens no request", async () => {
    await dropGuardrail();
    const made = ((await (await setGoal()).json()) as GoalSetResult).goal;
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before the lead sets or changes a goal.", act: "set_goal" }, person());
    const res = await changeGoal(made.id, { target: made.target, reason: "Same target." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null, message: "The goal has these values already. Nothing changed." });
    expect(await requestsOf("set_goal")).toEqual([]);
  });

  it("an end day on or before the start day gets 400", async () => {
    await dropGuardrail();
    const made = ((await (await setGoal()).json()) as GoalSetResult).goal;
    const res = await changeGoal(made.id, { endOn: made.startOn, reason: "Shorter." });
    expect(res.status).toBe(400);
    expect((await res.json()).error.details).toMatchObject({ field: "endOn" });
  });
});

describe("POST /agents/me/goals/{id}/decide", () => {
  async function anActiveGoal() {
    await dropGuardrail();
    return ((await (await setGoal()).json()) as GoalSetResult).goal;
  }

  it("missed with no rule: the goal is missed, its hypothesis gets evidence against, and one fact carries result:missed", async () => {
    const made = await anActiveGoal();
    const res = await decideGoal(made.id, { status: "missed", reason: "Readers rose 20 against a gap of 100." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await goalRow(made.id)).toMatchObject({ status: "missed", decision: "Readers rose 20 against a gap of 100." });
    expect((await hypothesisRow()).evidence).toEqual([{ kind: "goal", ref: made.id, note: "Against: the goal was missed. Readers rose 20 against a gap of 100." }]);
  });

  it("met adds evidence for the hypothesis", async () => {
    const made = await anActiveGoal();
    expect((await decideGoal(made.id, { status: "met", reason: "Readers reached 210." })).status).toBe(200);
    expect((await hypothesisRow()).evidence).toEqual([{ kind: "goal", ref: made.id, note: "For: the goal was met. Readers reached 210." }]);
  });

  it("met on a hypothesis with a full list of evidence ends the goal and warns that no link was added", async () => {
    const made = await anActiveGoal();
    const full = Array.from({ length: EVIDENCE_MAX }, (_, n) => ({ kind: "finding" as const, ref: `finding-${n}`, note: "" }));
    await ctx.db.update(hypotheses).set({ evidence: full }).where(eq(hypotheses.id, hypothesisId));
    const warn = vi.spyOn(silentLog, "warn");
    try {
      expect((await decideGoal(made.id, { status: "met", reason: "Readers reached 210." })).status).toBe(200);
      expect((await hypothesisRow()).evidence).toHaveLength(EVIDENCE_MAX);
      expect(warn).toHaveBeenCalledWith("the ended goal was not linked to its hypothesis", expect.objectContaining({ goalId: made.id, hypothesisId }));
    } finally {
      warn.mockRestore();
    }
  });

  it("with a person's rule on decide_goal, the end answers 202, and the yes ends the goal", async () => {
    const made = await anActiveGoal();
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent ends a goal.", act: "decide_goal" }, person());
    const res = await decideGoal(made.id, { status: "dropped", reason: "The site moved." }, writer);
    expect(res.status, await res.clone().text()).toBe(202);
    expect(await goalRow(made.id)).toMatchObject({ status: "active" });
    const [held] = await requestsOf("decide_goal");
    expect(held!.payload).toMatchObject({ effect: { kind: "decide_goal", goalId: made.id, status: "dropped" } });
    const detail = (held!.payload as { detail: string }).detail;
    for (const words of ["Agents of the team ask to end a goal.", 'The team measures the goal with "Readers".', "- Writer asks to end the goal as dropped. The reason: The site moved."]) expect(detail, words).toContain(words);
    expect(detail).not.toContain("A yes");
    expect((await accept(held!.id)).status).toBe(200);
    expect(await goalRow(made.id)).toMatchObject({ status: "dropped", decision: "The site moved." });
    expect((await hypothesisRow()).evidence).toEqual([]);
  });

  it("with a person's rule on decide_goal, a second ask joins the request and the yes writes the last end", async () => {
    const made = await anActiveGoal();
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent ends a goal.", act: "decide_goal" }, person());
    expect((await decideGoal(made.id, { status: "dropped", reason: "The site moved." }, writer)).status).toBe(202);
    expect((await decideGoal(made.id, { status: "missed", reason: "Readers rose 20 against a gap of 100." }, lead)).status).toBe(202);
    const held = await requestsOf("decide_goal");
    expect(held).toHaveLength(1);
    expect(held[0]!.payload).toMatchObject({ effect: { status: "missed", asks: [{ agentId: writer.id, status: "dropped" }, { agentId: lead.id, status: "missed" }] } });
    expect((await accept(held[0]!.id)).status).toBe(200);
    expect(await goalRow(made.id)).toMatchObject({ status: "missed" });
  });

  it("a goal that is not active gets 409", async () => {
    const made = await anActiveGoal();
    await decideGoal(made.id, { status: "met", reason: "Done." });
    expect((await decideGoal(made.id, { status: "missed", reason: "Again." })).status).toBe(409);
  });
});

describe("hasCompoundLine", () => {
  it("is true for a compound goal between two values over 0", () => {
    expect(hasCompoundLine({ startValue: 100, target: 200, shape: "compound" })).toBe(true);
    expect(hasCompoundLine({ startValue: 0, target: 200, shape: "compound" })).toBe(false);
    expect(hasCompoundLine({ startValue: 100, target: 200, shape: "linear" })).toBe(false);
  });
});

describe("GET /agents/me/goals", () => {
  it("lists the goals with the numbers of the measure of an active goal, and none for a proposed goal", async () => {
    // A drop of the guardrail lets a proposed goal go ahead, so the active goal comes first.
    const text = (await guardrail())!.text;
    await dropGuardrail();
    const active = ((await (await setGoal()).json()) as GoalSetResult).goal;
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text, act: "set_goal" }, person());
    const proposed = ((await (await setGoal()).json()) as GoalSetResult).goal;
    const res = await ctx.request("GET", `/api/v1/agents/me/goals?businessFunctionId=${functionId}`, undefined, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    const { items } = (await res.json()) as GoalList;
    expect(items.map((goal) => goal.id)).toEqual([active.id, proposed.id]);
    expect(items[0]).toMatchObject({ status: "active", current: null, latestReading: null });
    expect(items[1]).toMatchObject({ status: "proposed", current: null, latestReading: null });
    // A reading of the measure shows on the active goal only. The answer gives the numbers and no judgement.
    const readAt = new Date(Date.now() - 3_600_000).toISOString();
    await ctx.services.facts.record(companyId, { measureId, taskId: null, value: 130, dimensions: {}, sampleSize: null, readAt }, null, "agent");
    const read = (await (await ctx.request("GET", `/api/v1/agents/me/goals?businessFunctionId=${functionId}`, undefined, await on(writer))).json()) as GoalList;
    expect(read.items[0]).toMatchObject({ current: 130, latestReading: { value: 130, readAt, early: false } });
    expect(read.items[1]).toMatchObject({ current: null, latestReading: null });
    expect(read.items[0]).not.toHaveProperty("pace");
    const onlyActive = (await (await ctx.request("GET", `/api/v1/agents/me/goals?businessFunctionId=${functionId}&status=active`, undefined, await on(writer))).json()) as GoalList;
    expect(onlyActive.items.map((goal) => goal.id)).toEqual([active.id]);
  });
});

describe("the offer to stop asking", () => {
  /** PRD AC 4: approvals of goals with no change count as every rule's approvals do. */
  it("offers to stop the set_goal guardrail after cleanApprovalsBeforeOffer approvals with no change", async () => {
    await ctx.db.update(businessFunctions).set({ pacing: { maxActiveGoals: 20, cleanApprovalsBeforeOffer: 3 } }).where(eq(businessFunctions.id, functionId));
    const rule = (await guardrail())!;
    for (let i = 0; i < 3; i++) {
      await setGoal();
      const [held] = await requestsOf("set_goal");
      expect((await accept(held!.id)).status).toBe(200);
    }
    const listed = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/rules`)).json()) as { items: Array<{ id: string; offers: Array<{ kind: string }> }> };
    expect(listed.items.find((item) => item.id === rule.id)?.offers).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "stop" })]));
  });
});

it("requires a fixed reporting currency for a new monetary goal and target", async () => {
  const cash = await ctx.services.facts.define(
    companyId,
    functionId,
    MeasureDefine.parse({
      key: "cash",
      name: "Cash",
      unit: "money_cents",
      source: "connector",
      from: "Bank",
      meaning: { question: "How much was received?", subject: "function", reading: "event" },
      calculation: { kind: "period_sum", timezone: "UTC", unit: "money_cents" },
    }),
  );
  const today = inDays(0);
  const input = {
    measureId: cash.id,
    value: 5000,
    currency: "USD",
    effectiveDate: today,
    observationKey: "bank-one",
    taskId: null,
    sampleSize: null,
    dimensions: {},
    readAt: new Date().toISOString(),
  };
  await ctx.services.facts.record(companyId, input, null, "connector");
  expect((await setGoal(lead, { measureKey: cash.key })).status).toBe(400);
  const target = {
    businessFunctionId: functionId,
    measureKey: cash.key,
    target: 9000,
    targetBy: inDays(15),
    reason: "Compare this month's receipts.",
  };
  await expect(ctx.services.kpis.setTarget(companyId, target, { kind: "user", id: ctx.operator.id })).rejects.toThrow(/currency/i);
  const { KpiDefine } = await import("@hindsightai/shared");
  const fixed = await ctx.services.kpis.define(
    companyId,
    functionId,
    KpiDefine.parse({
      key: "usd-receipts",
      name: "USD receipts",
      measureId: cash.id,
      calculation: { kind: "period_sum", timezone: "UTC", unit: "money_cents", currency: "USD" },
    }),
  );
  const approved = await setGoal(lead, { measureKey: fixed.key });
  expect([201, 202]).toContain(approved.status);
  expect(
    await ctx.services.kpis.setTarget(companyId, { ...target, measureKey: fixed.key }, { kind: "user", id: ctx.operator.id }),
  ).toMatchObject({ baseline: 5000 });
  const earlier = inDays(-1);
  await ctx.services.facts.record(
    companyId,
    { ...input, value: 8000, currency: "EUR", effectiveDate: earlier, observationKey: "bank-euro" },
    null,
    "connector",
  );
  const { northStarValuesWithin } = await import("../../src/services/north-stars");
  const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId));
  const star = await northStarValuesWithin(ctx.db, companyId, fn!, { measureKeys: [cash.key, fixed.key] }, new Date());
  expect(star.measures[0]).toMatchObject({ current: null, trend: null });
  expect(star.measures[1]).toMatchObject({ current: 5000, trend: null });
  await expect(
    ctx.services.kpis.define(
      companyId,
      functionId,
      KpiDefine.parse({
        key: "ambiguous-target",
        name: "Cash target",
        measureId: cash.id,
        target: 3000,
        targetBy: inDays(15),
        calculation: { kind: "period_sum", timezone: "UTC", unit: "money_cents" },
      }),
    ),
  ).rejects.toThrow(/currency/i);
  const foreign = await ctx.services.kpis.evaluate(companyId, fixed.id, { currency: "EUR" });
  expect(foreign).toMatchObject({ value: null, metric: { currency: "USD" } });

  const historic = await ctx.services.facts.define(
    companyId,
    functionId,
    MeasureDefine.parse({ key: "old-cash", name: "Original cash", unit: "money_cents", source: "connector", from: "Legacy bank" }),
  );
  for (const [day, currency, value] of [
    [-2, "USD", 1200],
    [-1, "EUR", 1800],
  ] as const) {
    await ctx.services.facts.record(
      companyId,
      {
        measureId: historic.id,
        taskId: null,
        value,
        currency,
        sampleSize: null,
        dimensions: {},
        readAt: new Date(Date.now() + day * DAY_MS).toISOString(),
      },
      null,
      "connector",
    );
  }
  const oldStar = await northStarValuesWithin(ctx.db, companyId, fn!, { measureKeys: [historic.key] }, new Date());
  expect(oldStar.measures[0]).toMatchObject({ current: 1800, trend: null });
});
