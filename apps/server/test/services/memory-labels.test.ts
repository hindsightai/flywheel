import { eq } from "drizzle-orm";
import { businessFunctions, hypotheses, newId } from "@hindsight-os/db";
import { MeasureDefine, PACING_DEFAULTS, pacingOf } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { labelsOf } from "../../src/services/memory-labels";

// A test waits up to 5 s for a retain that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** Plan Part M, Task M3, PRD 4.15.2 and AC 24: the label groups that Hindsight uses to tag facts. */

const today = "2026-11-17";
const settings = pacingOf({});

describe("labelsOf", () => {
  const hypothesis = (over: Partial<Parameters<typeof labelsOf>[0]["hypotheses"][number]> = {}) => ({
    slug: "long-pages",
    title: "Long pages keep readers",
    expected: { direction: "up", size: "ten percent", showsBy: "2026-12-15" },
    status: "testing" as const,
    decidedOn: null,
    ...over,
  });

  it("returns the five groups of PRD 4.15.2 in order, each with tag and optional", () => {
    const groups = labelsOf({ hypotheses: [hypothesis()], measures: [{ key: "Readers", name: "Readers", unit: "count", fromName: "Analytics" }], tests: [{ choiceField: "Hook", values: ["Number", "Joke"], question: "Which hook keeps viewers?", status: "running", decidedOn: null }] }, today, settings);
    expect(groups.map((group) => group.key)).toEqual(["hypothesis", "measure", "choice", "effect", "cause"]);
    for (const group of groups) expect(group).toMatchObject({ tag: true, optional: true });
    expect(groups.map((group) => group.type)).toEqual(["multi-values", "multi-values", "multi-values", "value", "multi-values"]);
    expect(groups[0]!.values).toEqual([{ value: "long-pages", description: expect.stringContaining("Long pages keep readers") }]);
    expect(groups[0]!.values[0]!.description).toContain("up");
    expect(groups[0]!.values[0]!.description).toContain("ten percent");
    expect(groups[1]!.values).toEqual([{ value: "readers", description: expect.stringContaining("Readers") }]);
    expect(groups[2]!.values.map((v) => v.value)).toEqual(["hook=number", "hook=joke"]);
    expect(groups[2]!.values[0]!.description).toContain("Which hook keeps viewers?");
    expect(groups[3]!.values.map((v) => v.value)).toEqual(["helped", "hurt", "no-change"]);
    expect(groups[4]!.values.map((v) => v.value)).toEqual(["our-work", "outside-event", "seasonal", "channel-change"]);
  });

  it("holds open hypotheses and those decided in the last decisionWindowDays, and the tests running or decided in that window", () => {
    const window = PACING_DEFAULTS.decisionWindowDays;
    const day = (back: number) => new Date(Date.parse(`${today}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
    const groups = labelsOf(
      {
        hypotheses: [hypothesis({ slug: "open" }), hypothesis({ slug: "recent", status: "held", decidedOn: day(window) }), hypothesis({ slug: "old", status: "failed", decidedOn: day(window + 1) })],
        measures: [],
        tests: [
          { choiceField: "hook", values: ["a", "b"], question: "Q1", status: "kept", decidedOn: day(window) },
          { choiceField: "length", values: ["a", "b"], question: "Q2", status: "dropped", decidedOn: day(window + 1) },
        ],
      },
      today,
      settings,
    );
    expect(groups[0]!.values.map((v) => v.value)).toEqual(["open", "recent"]);
    expect(groups[2]!.values.map((v) => v.value)).toEqual(["hook=a", "hook=b"]);
  });

  it("a team with no hypotheses gets a hypothesis group with no values", () => {
    const groups = labelsOf({ hypotheses: [], measures: [], tests: [] }, today, settings);
    expect(groups[0]).toMatchObject({ key: "hypothesis", values: [] });
  });
});

describe("the label groups on the team bank", () => {
  let ctx: TestContext;
  let companyId: string;
  let teamId: string;
  let functionId: string;
  let lead: { id: string; apiKey: { token: string } };
  const BANK = "hos-acme-site-team";

  beforeAll(async () => {
    ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "memorylabels" });
  }, 120_000);
  beforeEach(async () => {
    await ctx.reset();
    companyId = ((await createCompany(ctx)) as { id: string }).id;
    lead = (await hireAgent(ctx, companyId, { name: "Editor", title: "Editor", harness: { kind: "fake", config: {} } })) as typeof lead;
    teamId = (await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id] })).id;
    functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Site", slug: "site" })).id;
    await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id }).where(eq(businessFunctions.id, functionId));
  });
  afterAll(() => ctx.close());

  const on = async () => boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, null)).id);
  const groupsOf = async (bank = BANK) => (await ctx.hindsight.getBankConfig(bank)).entityLabels;
  /** The write runs after the commit, so this waits for the group to hold `value`, bounded. */
  async function valuesOf(key: string, value: string, bank = BANK): Promise<string[]> {
    const deadline = Date.now() + 5000;
    for (;;) {
      const values = ((await groupsOf(bank)).find((group) => group.key === key)?.values ?? []).map((v) => v.value);
      if (values.includes(value) || Date.now() > deadline) return values;
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  const propose = async (body: Record<string, unknown> = {}) =>
    ctx.request("POST", "/api/v1/agents/me/hypotheses", { businessFunctionId: functionId, title: "Long pages keep readers", statement: "Readers stay on long pages.", measureKey: "readers", expected: { direction: "up", size: "ten percent", showsBy: "2026-12-31" }, scope: "piece", ...body }, await on());

  it("the bank of a new team holds the five groups", async () => {
    expect((await groupsOf()).map((group) => group.key)).toEqual(["hypothesis", "measure", "choice", "effect", "cause"]);
  });

  it("a declared measure and a new hypothesis rewrite the groups", async () => {
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    expect(await valuesOf("measure", "readers")).toContain("readers");
    const res = await propose();
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await valuesOf("hypothesis", "long-pages-keep-readers")).toContain("long-pages-keep-readers");
  });

  it("starting and deciding a test rewrite the choice group, in lower case", async () => {
    const analyst = (await hireAgent(ctx, companyId, { role: "general", name: "Analyst" })) as { id: string };
    const pagesTeam = await createTeam(ctx, companyId, { name: "Pages", slug: "pages-team", agentIds: [analyst.id] });
    const fn = await createBusinessFunction(ctx, companyId, { teamId: pagesTeam.id, name: "Pages", slug: "pages", deliverableTypes: [{ key: "page", label: "Page", fields: [{ name: "title", kind: "text", required: true }, { name: "page-kind", kind: "text", choice: true }] }] });
    await ctx.db.update(businessFunctions).set({ hasArms: true }).where(eq(businessFunctions.id, fn.id));
    await ctx.services.facts.define(companyId, fn.id, MeasureDefine.parse({ key: "clicks", name: "Clicks", source: "agent", from: "An agent of the team" }));
    const reviewOn = new Date(Date.now() + 28 * 86_400_000).toISOString().slice(0, 10);
    const test = await ctx.services.experiments.start(companyId, analyst.id, fn.id, { question: "Which kind of page wins clicks", choiceField: "page-kind", values: ["Comparison", "Topic"], measureKey: "clicks", expected: "Comparison pages win", reviewOn });
    expect(await valuesOf("choice", "page-kind=comparison", "hos-acme-pages-team")).toEqual(["page-kind=comparison", "page-kind=topic"]);
    ctx.hindsight.banks.get("hos-acme-pages-team")!.entityLabels = [];
    await ctx.services.experiments.decide(companyId, analyst.id, test.id, { decision: "dropped", result: "No difference in clicks." });
    expect(await valuesOf("choice", "page-kind=comparison", "hos-acme-pages-team")).toEqual(["page-kind=comparison", "page-kind=topic"]);
  });

  it("a Hindsight failure on the write is logged and the create stands", async () => {
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    ctx.hindsight.setUnreachable("down for the test");
    const res = await propose();
    expect(res.status, await res.clone().text()).toBe(201);
    await new Promise((r) => setTimeout(r, 50));
    ctx.hindsight.setUnreachable(null);
    expect(await ctx.db.select().from(hypotheses).where(eq(hypotheses.businessFunctionId, functionId))).toHaveLength(1);
  });

  it("a slug outside the pattern gets 400 on the hypothesis create", async () => {
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    expect((await propose({ slug: "Long_Pages" })).status).toBe(400);
  });

  /** Fix M: the daily job writes the groups of each team again, so a decision leaves the list once its window ends. */
  it("the daily job drops a hypothesis decided before the window", async () => {
    const id = newId();
    await ctx.db.insert(hypotheses).values({ id, companyId, teamId, businessFunctionId: functionId, slug: "old-test", title: "Old", statement: "s", measureKey: "readers", expected: {}, scope: "piece", status: "proposed" });
    await ctx.services.memory.syncLabels(companyId, teamId);
    expect((await groupsOf())[0]!.values.map((v) => v.value)).toEqual(["old-test"]);
    const decidedOn = new Date(Date.now() - (PACING_DEFAULTS.decisionWindowDays + 1) * 86_400_000).toISOString().slice(0, 10);
    await ctx.db.update(hypotheses).set({ status: "failed", decidedOn }).where(eq(hypotheses.id, id));
    await ctx.services.outcomeLoop.daily(new Date());
    expect((await groupsOf())[0]!.values).toEqual([]);
  });

  it("at server start, a bank made before the labels gets the groups", async () => {
    await ctx.db.insert(hypotheses).values({ id: newId(), companyId, teamId, businessFunctionId: functionId, slug: "older", title: "Older", statement: "s", measureKey: "readers", expected: {}, scope: "piece", status: "proposed" });
    ctx.hindsight.banks.get(BANK)!.entityLabels = [];
    await ctx.services.memory.syncAllLabels();
    const groups = await groupsOf();
    expect(groups.map((group) => group.key)).toEqual(["hypothesis", "measure", "choice", "effect", "cause"]);
    expect(groups[0]!.values.map((v) => v.value)).toEqual(["older"]);
  });
});
