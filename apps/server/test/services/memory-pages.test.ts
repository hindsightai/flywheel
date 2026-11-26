import { and, eq } from "drizzle-orm";
import type { FakePage } from "@hindsight-os/hindsight-client";
import { businessFunctions, memoryPages, rules } from "@hindsight-os/db";
import { MeasureDefine, PACING_DEFAULTS } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { PAGE_EVIDENCE_SUFFIX } from "../../src/services/memory-pages";

// A test waits up to 5 s for a retain that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** Plan Part M, Task M4, PRD 4.15.3 and AC 26: the pages Hindsight writes from the facts. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let lead: { id: string; apiKey: { token: string } };

const BANK = "hos-acme-site-team";
const DAY_MS = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
const FACT_TYPES = ["world", "experience"];

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "memorypages" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  lead = (await hireAgent(ctx, companyId, { name: "Editor", title: "Editor", harness: { kind: "fake", config: {} } })) as typeof lead;
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id] });
  functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Site", slug: "site" })).id;
  await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id, status: "running" }).where(eq(businessFunctions.id, functionId));
  await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
});
afterAll(() => ctx.close());

const on = async () => boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, null)).id);
const bank = () => ctx.hindsight.banks.get(BANK)!;
const pages = (): FakePage[] => [...(ctx.hindsight.banks.get(BANK)?.pages.values() ?? [])];
const folderNamed = (name: string, parentId: string | null) => [...bank().folders.entries()].find(([, folder]) => folder.name === name && folder.parentId === parentId)?.[0];
const rowOf = async (slug: string) => (await ctx.db.select().from(memoryPages).where(and(eq(memoryPages.businessFunctionId, functionId), eq(memoryPages.slug, slug))))[0];
/** The pages are made after the commit, so this waits for a page with this name, bounded. */
async function pageNamed(name: string): Promise<FakePage | undefined> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const page = pages().find((p) => p.name === name);
    if (page || Date.now() > deadline) return page;
    await new Promise((r) => setTimeout(r, 10));
  }
}
async function until(check: () => Promise<boolean> | boolean) {
  const deadline = Date.now() + 5000;
  while (!(await check()) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
}
const northStar = (measureKey = "readers", statement = "More people read the site.") => ctx.services.northStars.set(companyId, functionId, { statement, measureKey, doneValue: 1000 });
const propose = async () => {
  const res = await ctx.request(
    "POST",
    "/api/v1/agents/me/hypotheses",
    { businessFunctionId: functionId, title: "Long pages keep readers", statement: "Readers stay on pages that answer the whole question.", measureKey: "readers", expected: { direction: "up", size: "ten percent", showsBy: inDays(28) }, scope: "piece" },
    await on(),
  );
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as { id: string; slug: string };
};
const newDay = () => ctx.db.update(businessFunctions).set({ outcomeDailyOn: null }).where(eq(businessFunctions.id, functionId));

describe("the pages of the north star", () => {
  it("setting the north star makes the folder of the function, its subfolders, and 'What moves <measure>'", async () => {
    await northStar();
    const page = await pageNamed("What moves readers");
    expect(page).toBeDefined();
    const folder = folderNamed("Site (site)", null);
    expect(folder).toBeDefined();
    for (const name of ["Hypotheses", "Goals", "Team pages", "Retired"]) expect(folderNamed(name, folder!), name).toBeDefined();
    expect(page).toMatchObject({ tags: ["fn:site", "measure:readers"], parentId: folder, maxTokens: PACING_DEFAULTS.pageMaxTokens, trigger: { refreshAfterConsolidation: true, mode: "delta", factTypes: FACT_TYPES } });
    expect(page!.sourceQuery.endsWith(PAGE_EVIDENCE_SUFFIX)).toBe(true);
    await until(async () => (await rowOf("north-star")) !== undefined);
    expect(await rowOf("north-star")).toMatchObject({ kind: "north-star", pageId: page!.pageId, modelId: page!.modelId, tags: ["fn:site", "measure:readers"] });
  });

  it("a change of the measure changes the tags and the query of the page", async () => {
    await northStar();
    const page = await pageNamed("What moves readers");
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "minutes", name: "Minutes", source: "agent", from: "An agent of the team" }));
    await northStar("minutes");
    await until(() => ctx.hindsight.banks.get(BANK)!.pages.get(page!.pageId)!.tags.includes("measure:minutes"));
    const changed = ctx.hindsight.banks.get(BANK)!.pages.get(page!.pageId)!;
    expect(changed.tags).toEqual(["fn:site", "measure:minutes"]);
    expect(changed.sourceQuery).toContain("minutes");
    expect(ctx.hindsight.calls.some((call) => call.operation === "updatePage")).toBe(true);
    expect(pages().filter((p) => p.name.startsWith("What moves"))).toHaveLength(1);
  });

  it("a Hindsight failure leaves no row, and the next trigger makes the page", async () => {
    ctx.hindsight.setUnreachable("down for the test");
    await northStar();
    await new Promise((r) => setTimeout(r, 100));
    ctx.hindsight.setUnreachable(null);
    expect(await rowOf("north-star")).toBeUndefined();
    await northStar("readers", "Many more people read the site.");
    expect(await pageNamed("What moves readers")).toBeDefined();
    await until(async () => (await rowOf("north-star")) !== undefined);
    expect(await rowOf("north-star")).toBeDefined();
  });

  /** Fix M: Hindsight made the page, and the write of the row failed. The next trigger gets 409 and adopts the page. */
  it("a page that Hindsight already holds is adopted on 409: the row gets its ids", async () => {
    await northStar();
    const page = await pageNamed("What moves readers");
    await until(async () => (await rowOf("north-star")) !== undefined);
    await ctx.db.delete(memoryPages).where(eq(memoryPages.businessFunctionId, functionId));
    await northStar("readers", "Many more people read the site.");
    await until(async () => (await rowOf("north-star")) !== undefined);
    expect(await rowOf("north-star")).toMatchObject({ pageId: page!.pageId, modelId: page!.modelId, name: "What moves readers", tags: ["fn:site", "measure:readers"] });
    expect(pages().filter((p) => p.name === "What moves readers")).toHaveLength(1);
  });
});

describe("the pages of a hypothesis", () => {
  it("the first hypothesis makes 'What we tried', and each hypothesis makes its evidence page in Hypotheses", async () => {
    const made = await propose();
    const evidence = await pageNamed(`Evidence on: Long pages keep readers (${made.slug})`);
    const tried = await pageNamed("What we tried");
    expect(tried).toMatchObject({ tags: ["fn:site", "kind:hypothesis"], trigger: { factTypes: FACT_TYPES } });
    const folder = folderNamed("Site (site)", null)!;
    expect(evidence).toMatchObject({ tags: [`hypothesis:${made.slug}`], parentId: folderNamed("Hypotheses", folder), trigger: { refreshAfterConsolidation: true, factTypes: FACT_TYPES } });
    expect(evidence!.sourceQuery.endsWith(PAGE_EVIDENCE_SUFFIX)).toBe(true);
    await until(async () => (await rowOf(`hypothesis-${made.slug}`)) !== undefined && (await rowOf("tried")) !== undefined);
    expect(await rowOf(`hypothesis-${made.slug}`)).toMatchObject({ kind: "hypothesis", ownerId: made.id });
    expect(await rowOf("tried")).toMatchObject({ kind: "tried" });
  });

  it("the first daily run after the decision refreshes the page, stops its refresh, and the page keeps its body", async () => {
    const made = await propose();
    const evidence = await pageNamed(`Evidence on: Long pages keep readers (${made.slug})`);
    await until(async () => (await rowOf(`hypothesis-${made.slug}`)) !== undefined);
    await ctx.hindsight.retain(BANK, [{ content: "Long page one kept readers six minutes.", tags: ["fn:site", `hypothesis:${made.slug}`], scopes: [["fn:site"]], documentId: null }]);
    // The daily run before the decision leaves the page refreshing.
    await ctx.services.outcomeLoop.daily(new Date());
    expect((await rowOf(`hypothesis-${made.slug}`))!.frozenAt).toBeNull();
    const decided = await ctx.request("PATCH", `/api/v1/agents/me/hypotheses/${made.id}`, { status: "held", decision: "Readers rose 12 percent over 28 days.", reason: "The rise is above the spread." }, await on());
    expect(decided.status, await decided.clone().text()).toBe(200);
    await newDay();
    await ctx.services.outcomeLoop.daily(new Date());
    const model = bank().models.get(evidence!.modelId)!;
    expect(model.refreshes).toBe(1);
    expect(bank().pages.get(evidence!.pageId)!.trigger).toMatchObject({ refreshAfterConsolidation: false, factTypes: FACT_TYPES });
    expect((await rowOf(`hypothesis-${made.slug}`))!.frozenAt).not.toBeNull();
    expect((await ctx.hindsight.getPage(BANK, evidence!.pageId)).body).toContain("Long page one kept readers six minutes.");
    // A later daily run does not refresh it again.
    await newDay();
    await ctx.services.outcomeLoop.daily(new Date());
    expect(bank().models.get(evidence!.modelId)!.refreshes).toBe(1);
  });
});

describe("the page of a goal", () => {
  const dropGuardrail = async () => {
    const [rule] = await ctx.db.select().from(rules).where(and(eq(rules.businessFunctionId, functionId), eq(rules.act, "set_goal"), eq(rules.status, "active")));
    await ctx.services.rules.drop(companyId, rule!.id, { kind: "user", id: ctx.operator.id });
  };

  const makeGoal = async () => {
    const made = await propose();
    await dropGuardrail();
    const res = await ctx.request("POST", "/api/v1/agents/me/goals", { businessFunctionId: functionId, hypothesisId: made.id, measureKey: "readers", startValue: 100, target: 200, startOn: inDays(0), endOn: inDays(30), approach: "Two long pages each week.", reason: "Long pages test the hypothesis." }, await on());
    expect(res.status, await res.clone().text()).toBe(201);
    const goal = ((await res.json()) as { goal: { id: string } }).goal;
    await until(async () => (await rowOf(`goal-${goal.id}`)) !== undefined);
    return goal;
  };
  const decide = async (goalId: string, status: "met" | "missed" | "dropped") => {
    const res = await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/decide`, { status, reason: "Readers rose to 210 by the end." }, await on());
    expect(res.status, await res.clone().text()).toBe(200);
  };
  const openReview = (goalId: string) =>
    ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Review the goal", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: lead.id }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, goalId, openedWith: "goal_ended" }),
    );

  it("an active goal makes its page in Goals, and the first daily run after the goal ends and its review closes stops the refresh", async () => {
    const goal = await makeGoal();
    const page = pages().find((p) => p.tags.includes(`goal:${goal.id}`));
    expect(page).toBeDefined();
    expect(page!.name.endsWith(`(${goal.id})`)).toBe(true);
    expect(page!.name.startsWith("How ")).toBe(true);
    expect(page).toMatchObject({ tags: [`goal:${goal.id}`], parentId: folderNamed("Goals", folderNamed("Site (site)", null)!), trigger: { factTypes: FACT_TYPES } });
    expect(page!.sourceQuery.endsWith(PAGE_EVIDENCE_SUFFIX)).toBe(true);
    expect(await rowOf(`goal-${goal.id}`)).toMatchObject({ kind: "goal", ownerId: goal.id });
    // The review of the goal opens, and the lead ends the goal while the review is open.
    const review = await openReview(goal.id);
    await decide(goal.id, "met");
    await ctx.services.outcomeLoop.daily(new Date());
    expect((await rowOf(`goal-${goal.id}`))!.frozenAt).toBeNull();
    await ctx.services.tasks.patch(companyId, review.id, { status: "done" }, { kind: "agent", id: lead.id });
    await newDay();
    await ctx.services.outcomeLoop.daily(new Date());
    expect((await rowOf(`goal-${goal.id}`))!.frozenAt).not.toBeNull();
    expect(bank().pages.get(page!.pageId)!.trigger.refreshAfterConsolidation).toBe(false);
    expect(bank().models.get(page!.modelId)!.refreshes).toBe(1);
  });

  it("a goal dropped before its end, with no review, stops its refresh on the next daily run", async () => {
    const goal = await makeGoal();
    await decide(goal.id, "dropped");
    await newDay();
    await ctx.services.outcomeLoop.daily(new Date());
    expect((await rowOf(`goal-${goal.id}`))!.frozenAt).not.toBeNull();
  });

  it("an extended goal that is still active keeps its refresh after its first review closes", async () => {
    const goal = await makeGoal();
    const review = await openReview(goal.id);
    await ctx.services.tasks.patch(companyId, review.id, { status: "done" }, { kind: "agent", id: lead.id });
    await newDay();
    await ctx.services.outcomeLoop.daily(new Date());
    expect((await rowOf(`goal-${goal.id}`))!.frozenAt).toBeNull();
  });
});
