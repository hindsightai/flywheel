import { eq } from "drizzle-orm";
import { businessFunctions, experiments, hypotheses, taskInteractions } from "@hindsight-os/db";
import { MeasureDefine, PACING_LABELS } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

// A test waits up to 5 s for a retain that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** PRD 4.9, 5.1 and AC 19: the hypotheses of a function, proposed and decided by any agent of the team. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let lead: { id: string; apiKey: { token: string } };
let writer: { id: string; apiKey: { token: string } };

const DAY_MS = 86_400_000;
const BANK = "hos-acme-site-team";
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "hypotheses" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [lead, writer] = [await hire("Editor"), await hire("Writer")];
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id, writer.id] });
  functionId = (
    await createBusinessFunctionWithNoGuardrails(ctx, companyId, {
      teamId: team.id,
      name: "Site",
      slug: "site",
      deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [{ name: "title", kind: "text", required: true }, { name: "page-kind", kind: "text", choice: true }] }],
    })
  ).id;
  await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id }).where(eq(businessFunctions.id, functionId));
  await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
});
afterAll(() => ctx.close());

const on = async (agent: { id: string; apiKey: { token: string } }) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, null)).id);
const aHypothesis = (over: Record<string, unknown> = {}) => ({
  businessFunctionId: functionId,
  title: "Longer pages keep readers",
  statement: "Readers stay on pages that answer the whole question, so a longer page brings more readers back.",
  measureKey: "readers",
  expected: { direction: "up", size: "ten percent more readers", showsBy: inDays(28) },
  scope: "piece",
  ...over,
});
const propose = async (agent = writer, over: Record<string, unknown> = {}) => ctx.request("POST", "/api/v1/agents/me/hypotheses", aHypothesis(over), await on(agent));
const decide = async (id: string, body: Record<string, unknown>, agent = writer) => ctx.request("PATCH", `/api/v1/agents/me/hypotheses/${id}`, body, await on(agent));
const rowOf = async (id: string) => (await ctx.db.select().from(hypotheses).where(eq(hypotheses.id, id)))[0]!;
const requests = async () => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "decide_hypothesis");
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const aRule = () => ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent decides a hypothesis.", act: "decide_hypothesis" }, person());

/** The retain runs after the commit, so the test waits for it. */
async function retained(documentId: string) {
  const deadline = Date.now() + 5000;
  let item = ctx.hindsight.retained(BANK).find((i) => i.documentId === documentId);
  while (!item && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10));
    item = ctx.hindsight.retained(BANK).find((i) => i.documentId === documentId);
  }
  return item;
}

describe("POST /agents/me/hypotheses", () => {
  it("any agent of the team proposes a hypothesis: 201, status proposed, a slug from the title", async () => {
    const res = await propose(writer);
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as { id: string; slug: string; status: string };
    expect(body).toMatchObject({ status: "proposed", slug: "longer-pages-keep-readers", businessFunctionId: functionId, decision: null, decidedOn: null, createdBy: { kind: "agent", id: writer.id } });
    const item = await retained(`hypothesis:${body.id}:proposed`);
    expect(item?.tags).toEqual(expect.arrayContaining(["kind:hypothesis", "fn:site", "hypothesis:longer-pages-keep-readers"]));
    expect(item?.tags.some((tag) => tag.startsWith("result:"))).toBe(false);
  });

  it("a slug that the team uses gets 409, and a title that gives a used slug gets a free one", async () => {
    expect((await propose(writer, { slug: "long-pages" })).status).toBe(201);
    const taken = await propose(lead, { slug: "long-pages", title: "Another idea" });
    expect(taken.status).toBe(409);
    expect((await taken.json()).error.details).toMatchObject({ field: "slug" });
    expect((await propose(writer)).status).toBe(201);
    const again = await propose(writer);
    expect(again.status, await again.clone().text()).toBe(201);
    expect(await again.json()).toMatchObject({ slug: "longer-pages-keep-readers-2" });
  });

  it("two functions of one team that propose the same title at once each get a free slug", async () => {
    const [fn] = await ctx.db.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(eq(businessFunctions.id, functionId));
    const other = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: fn!.teamId!, name: "Blog", slug: "blog" })).id;
    await ctx.services.facts.define(companyId, other, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    const [writerOn, leadOn] = [await on(writer), await on(lead)];
    for (let round = 0; round < 4; round++) {
      const title = `Same idea ${round}`;
      const answers = await Promise.all([
        ctx.request("POST", "/api/v1/agents/me/hypotheses", aHypothesis({ title }), writerOn),
        ctx.request("POST", "/api/v1/agents/me/hypotheses", aHypothesis({ title, businessFunctionId: other }), leadOn),
      ]);
      for (const answer of answers) expect(answer.status, await answer.clone().text()).toBe(201);
      const slugs = await Promise.all(answers.map(async (answer) => ((await answer.json()) as { slug: string }).slug));
      expect(slugs.sort()).toEqual([`same-idea-${round}`, `same-idea-${round}-2`]);
    }
  });

  it("a hypothesis past maxOpenHypotheses gets 409, and the message names the limit", async () => {
    await ctx.db.update(businessFunctions).set({ pacing: { maxOpenHypotheses: 2 } }).where(eq(businessFunctions.id, functionId));
    const first = (await (await propose(writer, { slug: "one" })).json()) as { id: string };
    expect((await propose(writer, { slug: "two" })).status).toBe(201);
    const third = await propose(writer, { slug: "three" });
    expect(third.status).toBe(409);
    const message = (await third.json()).error.message as string;
    expect(message).toContain(PACING_LABELS.maxOpenHypotheses);
    expect(message).toContain("2");
    // A decided hypothesis is not open, so a new one fits again.
    expect((await decide(first.id, { status: "failed", decision: "Readers fell 3 percent over 28 days.", reason: "The numbers fell." })).status).toBe(200);
    expect((await propose(writer, { slug: "three" })).status).toBe(201);
  });

  it("an agent of another team gets 403", async () => {
    const outsider = (await hireAgent(ctx, companyId, { name: "Scout", title: "Scout", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    expect((await propose(outsider)).status).toBe(403);
  });

  it("a measure the function does not declare gets 400 with the field", async () => {
    const res = await propose(writer, { measureKey: "views" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.details).toMatchObject({ field: "measureKey" });
  });
});

describe("GET /agents/me/hypotheses", () => {
  it("lists the hypotheses of the function, and filters by status", async () => {
    const one = (await (await propose(writer, { slug: "one" })).json()) as { id: string };
    await propose(writer, { slug: "two" });
    await decide(one.id, { status: "testing", reason: "A goal tests it now." });
    const all = await ctx.request("GET", `/api/v1/agents/me/hypotheses?businessFunctionId=${functionId}`, undefined, await on(lead));
    expect(all.status, await all.clone().text()).toBe(200);
    expect(((await all.json()) as { items: Array<{ slug: string }> }).items.map((h) => h.slug).sort()).toEqual(["one", "two"]);
    const testing = await ctx.request("GET", `/api/v1/agents/me/hypotheses?businessFunctionId=${functionId}&status=testing`, undefined, await on(lead));
    expect(((await testing.json()) as { items: Array<{ slug: string }> }).items.map((h) => h.slug)).toEqual(["one"]);
  });
});

describe("PATCH /agents/me/hypotheses/{id}", () => {
  it("any agent of the team sets held with a decision: decidedOn is set and one fact is retained with the result", async () => {
    const made = (await (await propose(writer)).json()) as { id: string };
    const decision = "Readers rose 14 percent over 28 days, against a spread of 4 percent.";
    const evidence = [{ kind: "reading", ref: "reading-1", note: "Day 28" }];
    const res = await decide(made.id, { status: "held", decision, evidence, reason: "The rise is above the spread." }, writer);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    const row = await rowOf(made.id);
    expect(row).toMatchObject({ status: "held", decision, evidence: [{ kind: "reading", ref: "reading-1", note: "Day 28" }] });
    expect(row.decidedOn).toBe(new Date().toISOString().slice(0, 10));
    const item = await retained(`hypothesis:${made.id}:held`);
    expect(item?.tags).toEqual(expect.arrayContaining(["kind:hypothesis", "fn:site", "hypothesis:longer-pages-keep-readers", "result:held"]));
    expect(item?.content).toContain(decision);
    expect(ctx.hindsight.retained(BANK).filter((i) => i.documentId === `hypothesis:${made.id}:held`)).toHaveLength(1);
  });

  it("held, failed or dropped with no decision gets 400", async () => {
    const made = (await (await propose(writer)).json()) as { id: string };
    expect((await decide(made.id, { status: "held", reason: "It worked." })).status).toBe(400);
    expect(await rowOf(made.id)).toMatchObject({ status: "proposed" });
  });

  it("with a person's rule on decide_hypothesis the same PATCH answers 202, a second ask joins it, and a yes decides", async () => {
    const made = (await (await propose(writer)).json()) as { id: string };
    const rule = await aRule();
    const first = await decide(made.id, { status: "held", decision: "Readers rose 14 percent.", reason: "Above the spread." }, writer);
    expect(first.status, await first.clone().text()).toBe(202);
    expect(await first.json()).toMatchObject({ held: true, message: expect.stringContaining(`The rule says: ${rule.text}`) });
    expect(await rowOf(made.id)).toMatchObject({ status: "proposed", decidedOn: null });
    expect((await decide(made.id, { status: "failed", decision: "The rise came from one page.", reason: "One page made all of it." }, lead)).status).toBe(202);
    const held = await requests();
    expect(held).toHaveLength(1);
    expect(held[0]!.payload).toMatchObject({
      ruleId: rule.id,
      effect: { kind: "decide_hypothesis", hypothesisId: made.id, businessFunctionId: functionId, change: { status: "failed" }, asks: [{ agentId: writer.id, change: { status: "held" } }, { agentId: lead.id, change: { status: "failed" } }] },
    });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held[0]!.id}/accept`, {})).status).toBe(200);
    expect(await rowOf(made.id)).toMatchObject({ status: "failed", decision: "The rise came from one page." });
    const item = await retained(`hypothesis:${made.id}:failed`);
    expect(item?.tags).toEqual(expect.arrayContaining(["kind:hypothesis", "result:failed"]));
  });

  it("a drop of the rule releases the held decision, and the hypothesis takes it", async () => {
    const made = (await (await propose(writer)).json()) as { id: string };
    const rule = await aRule();
    expect((await decide(made.id, { status: "dropped", decision: "The measure moved for another cause.", reason: "Another cause." })).status).toBe(202);
    await ctx.services.rules.drop(companyId, rule.id, person());
    expect(await rowOf(made.id)).toMatchObject({ status: "dropped", decision: "The measure moved for another cause." });
  });

  it("a decision on another hypothesis opens its own request", async () => {
    const one = (await (await propose(writer, { slug: "one" })).json()) as { id: string };
    const two = (await (await propose(writer, { slug: "two" })).json()) as { id: string };
    await aRule();
    expect((await decide(one.id, { status: "dropped", decision: "No time.", reason: "No time." })).status).toBe(202);
    expect((await decide(two.id, { status: "dropped", decision: "No time.", reason: "No time." })).status).toBe(202);
    expect(await requests()).toHaveLength(2);
  });

  it("a decided hypothesis that opens again counts against maxOpenHypotheses", async () => {
    await ctx.db.update(businessFunctions).set({ pacing: { maxOpenHypotheses: 1 } }).where(eq(businessFunctions.id, functionId));
    const one = (await (await propose(writer, { slug: "one" })).json()) as { id: string };
    await decide(one.id, { status: "dropped", decision: "No time.", reason: "No time." });
    expect((await propose(writer, { slug: "two" })).status).toBe(201);
    const reopen = await decide(one.id, { status: "testing", reason: "A goal tests it again." });
    expect(reopen.status).toBe(409);
    expect((await reopen.json()).error.message).toContain(PACING_LABELS.maxOpenHypotheses);
  });

  it("an agent of another team gets 403, and an unknown hypothesis gets 404", async () => {
    const made = (await (await propose(writer)).json()) as { id: string };
    const outsider = (await hireAgent(ctx, companyId, { name: "Scout", title: "Scout", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    expect((await decide(made.id, { status: "testing", reason: "Mine now." }, outsider)).status).toBe(403);
    expect((await decide("019a0000-0000-7000-8000-000000000000", { status: "testing", reason: "Mine now." })).status).toBe(404);
  });
});

describe("a test that names a hypothesis", () => {
  it("start_experiment stores the hypothesisId, and the decision adds a link to the hypothesis's evidence", async () => {
    await ctx.db.update(businessFunctions).set({ hasArms: true }).where(eq(businessFunctions.id, functionId));
    const made = (await (await propose(writer)).json()) as { id: string };
    const start = await ctx.request(
      "POST",
      "/api/v1/agents/me/experiments",
      { businessFunctionId: functionId, question: "Which kind of page keeps readers", choiceField: "page-kind", values: ["long", "short"], measureKey: "readers", expected: "Long pages keep more readers", reviewOn: inDays(28), hypothesisId: made.id },
      await on(writer),
    );
    expect(start.status, await start.clone().text()).toBe(201);
    const test = (await start.json()) as { id: string; hypothesisId: string };
    expect(test.hypothesisId).toBe(made.id);
    expect((await ctx.db.select().from(experiments).where(eq(experiments.id, test.id)))[0]!.hypothesisId).toBe(made.id);
    const decided = await ctx.request("POST", `/api/v1/agents/me/experiments/${test.id}/decide`, { decision: "kept", value: "long", result: "Long pages kept 12 percent more readers." }, await on(writer));
    expect(decided.status, await decided.clone().text()).toBe(200);
    expect((await rowOf(made.id)).evidence).toEqual([{ kind: "test", ref: test.id, note: "kept: Long pages kept 12 percent more readers." }]);
    // PRD 4.15.1: the decided test carries the static tag of its hypothesis.
    const item = await retained(`experiment:${test.id}`);
    expect(item?.tags).toEqual(expect.arrayContaining(["kind:experiment", `hypothesis:${(await rowOf(made.id)).slug}`]));
  });

  it("a hypothesis of another function gets 400 with the field", async () => {
    await ctx.db.update(businessFunctions).set({ hasArms: true }).where(eq(businessFunctions.id, functionId));
    const start = await ctx.request(
      "POST",
      "/api/v1/agents/me/experiments",
      { businessFunctionId: functionId, question: "Which kind of page keeps readers", choiceField: "page-kind", values: ["long", "short"], measureKey: "readers", expected: "Long pages keep more readers", reviewOn: inDays(28), hypothesisId: "019a0000-0000-7000-8000-000000000000" },
      await on(writer),
    );
    expect(start.status).toBe(400);
    expect((await start.json()).error.details).toMatchObject({ field: "hypothesisId" });
  });
});
