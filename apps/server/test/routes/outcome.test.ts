import { and, eq } from "drizzle-orm";
import { agentActionAudit, businessFunctions, facts, goals, hypotheses, memoryPages, newId, northStars, routines, rules, taskInteractions } from "@hindsight-os/db";
import { MeasureDefine, RoutineCreate, STANDARD_GUARDRAILS } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

// A test waits up to 5 s for a retain that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** PRD 4.1, AC 1 and 2: the north star of a function, set by the person and changed by an agent of the team. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let measureId: string;
let lead: { id: string; apiKey: { token: string } };
let writer: { id: string; apiKey: { token: string } };

const DAY_MS = 86_400_000;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "outcomeroutes" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [lead, writer] = [await hire("Editor"), await hire("Writer")];
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id, writer.id] });
  functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] })).id;
  await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id }).where(eq(businessFunctions.id, functionId));
  measureId = (await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }))).id;
  await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "sign-ups", name: "Sign-ups", source: "agent", from: "An agent of the team" }));
});
afterAll(() => ctx.close());

const northStarUrl = () => `/api/v1/companies/${companyId}/business-functions/${functionId}/north-star`;
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const guardrail = () => {
  const standard = STANDARD_GUARDRAILS.find((g) => g.act === "change_north_star")!;
  return ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: standard.text, act: "change_north_star" }, person());
};
const on = async (agent: { id: string; apiKey: { token: string } }) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, null)).id);
const rowsOf = () => ctx.db.select().from(northStars).where(eq(northStars.businessFunctionId, functionId));
const active = async () => (await rowsOf()).find((row) => row.status === "active") ?? null;
const requests = async () => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "change_north_star");
const utcDay = (at: Date) => at.toISOString().slice(0, 10);

describe("PUT .../business-functions/{id}/north-star", () => {
  it("creates the active north star, and a second PUT ends the first one", async () => {
    const first = await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKey: "readers", doneValue: 5000 });
    expect(first.status, await first.clone().text()).toBe(200);
    expect(await first.json()).toMatchObject({ statement: "More readers each week", measureKey: "readers", doneValue: 5000, status: "active" });
    const second = await ctx.request("PUT", northStarUrl(), { statement: "More sign-ups", measureKey: "sign-ups" });
    expect(second.status, await second.clone().text()).toBe(200);
    expect(await second.json()).toMatchObject({ statement: "More sign-ups", measureKey: "sign-ups", doneValue: null, status: "active" });
    const rows = await rowsOf();
    expect(rows.map((row) => [row.measureKey, row.status]).sort()).toEqual([["readers", "ended"], ["sign-ups", "active"]]);
  });

  it("refuses a measure the function has not declared, and names the field", async () => {
    const res = await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKey: "views" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.details).toMatchObject({ field: "measureKey" });
    expect(await rowsOf()).toEqual([]);
  });
});

describe("GET /agents/me/north-star", () => {
  it("returns the north star with current, trend and the day it reaches the done value", async () => {
    await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKey: "readers", doneValue: 500 });
    const now = Date.now();
    const reading = (value: number, daysAgo: number) => ({ id: newId(), companyId, measureId, businessFunctionId: functionId, value: String(value), source: "agent" as const, readAt: new Date(now - daysAgo * DAY_MS) });
    await ctx.db.insert(facts).values([reading(100, 20), reading(200, 10), reading(290, 1)]);
    const res = await ctx.request("GET", `/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, undefined, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as { northStar: { measureKey: string }; values: { current: number; trend: number; projectedDoneOn: string } };
    expect(body.northStar).toMatchObject({ measureKey: "readers", doneValue: 500 });
    expect(body.values.current).toBe(290);
    // The window starts 28 days back, so its first point is the reading of 20 days ago.
    expect(body.values.trend).toBeCloseTo(190 / 20, 6);
    expect(body.values.projectedDoneOn).toBe(utcDay(new Date(now + Math.ceil(210 / (190 / 20)) * DAY_MS)));
  });

  it("answers null for a function with no north star", async () => {
    const res = await ctx.request("GET", `/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, undefined, await on(lead));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ northStar: null, values: null });
  });

  it("refuses an agent of another team", async () => {
    const outsider = (await hireAgent(ctx, companyId, { name: "Scout", title: "Scout", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    const res = await ctx.request("GET", `/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, undefined, await on(outsider));
    expect(res.status).toBe(403);
  });
});

describe("POST /agents/me/north-star/changes", () => {
  const change = async (agent: { id: string; apiKey: { token: string } }, body: Record<string, unknown> = {}) =>
    ctx.request("POST", "/api/v1/agents/me/north-star/changes", { businessFunctionId: functionId, statement: "More sign-ups", measureKey: "sign-ups", doneValue: 300, reason: "Sign-ups pay. Readers do not.", ...body }, await on(agent));

  beforeEach(async () => {
    expect((await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKey: "readers" })).status).toBe(200);
  });

  it("under the guardrail the change waits for a person, and a yes changes the north star", async () => {
    const rule = await guardrail();
    const res = await change(lead);
    expect(res.status, await res.clone().text()).toBe(202);
    expect(await res.json()).toMatchObject({ held: true, message: expect.stringContaining(`The rule says: ${rule.text}`) });
    expect(await active()).toMatchObject({ measureKey: "readers" });
    const [request] = await requests();
    expect(request).toMatchObject({ status: "pending", payload: { ruleId: rule.id, effect: { kind: "change_north_star", businessFunctionId: functionId, change: { statement: "More sign-ups", measureKey: "sign-ups", doneValue: 300 }, agentId: lead.id } } });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    expect(await active()).toMatchObject({ statement: "More sign-ups", measureKey: "sign-ups", doneValue: 300 });
  });

  it("a second ask while one waits keeps both asks in the one request", async () => {
    await guardrail();
    expect((await change(lead)).status).toBe(202);
    expect((await change(writer, { doneValue: 400, reason: "Three hundred is too low." })).status).toBe(202);
    const held = await requests();
    expect(held).toHaveLength(1);
    expect(held[0]!.payload).toMatchObject({ effect: { change: { doneValue: 400 }, asks: [{ agentId: lead.id, change: { doneValue: 300 } }, { agentId: writer.id, change: { doneValue: 400 } }] } });
  });

  it("with the guardrail dropped the change happens at once, and no request opens", async () => {
    const rule = await guardrail();
    await ctx.services.rules.drop(companyId, rule.id, person());
    const res = await change(lead);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    expect(await active()).toMatchObject({ statement: "More sign-ups", measureKey: "sign-ups", doneValue: 300 });
    expect(await requests()).toHaveLength(0);
  });

  it("an agent of the team that is not the lead gets the same answers as the lead", async () => {
    await guardrail();
    expect((await change(writer)).status).toBe(202);
    expect(await requests()).toHaveLength(1);
    const rule = (await ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.act, "change_north_star"))))[0]!;
    await ctx.services.rules.drop(companyId, rule.id, person());
    // The drop releases the held change, so this ask changes it again.
    const res = await change(writer, { doneValue: 350 });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await active()).toMatchObject({ measureKey: "sign-ups", doneValue: 350 });
  });

  it("refuses an agent of another team and a measure the function has not declared", async () => {
    const outsider = (await hireAgent(ctx, companyId, { name: "Scout", title: "Scout", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    expect((await change(outsider)).status).toBe(403);
    const unknown = await change(lead, { measureKey: "views" });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error.details).toMatchObject({ field: "measureKey" });
    expect(await active()).toMatchObject({ measureKey: "readers" });
  });
});

/** Plan Task M6, PRD 4.15.4, 5.1 and AC 29, and the team pages PRD section 9: the agents read, search and keep pages. */
describe("the pages of a function", () => {
  const BANK = "hos-acme-site-team";
  const pagesOf = () => ctx.db.select().from(memoryPages).where(eq(memoryPages.businessFunctionId, functionId));
  const fakeBank = () => ctx.hindsight.banks.get(BANK)!;
  const folderNamed = (name: string, parentId: string | null) => [...fakeBank().folders.entries()].find(([, folder]) => folder.name === name && folder.parentId === parentId)?.[0];
  const body = (over: Record<string, unknown> = {}) => ({ businessFunctionId: functionId, slug: "hooks", name: "Which openings hold readers", sourceQuery: "Which openings of a page kept readers past the first screen?", tags: ["kind:result"], readBy: "all", reason: "The team asks this each week.", ...over });
  const create = async (agent = writer, over: Record<string, unknown> = {}) => ctx.request("POST", "/api/v1/agents/me/pages", body(over), await on(agent));
  const made = async () => {
    const res = await create();
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as { page: { id: string } }).page.id;
  };
  async function until(check: () => Promise<boolean> | boolean) {
    const deadline = Date.now() + 5000;
    while (!(await check()) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  }
  const pageChanges = () => ctx.hindsight.retained(BANK).filter((item) => item.tags.includes("kind:page-change"));

  it("any agent on the team makes a team page: 201, a page in Team pages, a row of kind team, one audit row and one page-change fact", async () => {
    const id = await made();
    const [row] = await pagesOf();
    expect(row).toMatchObject({ id, kind: "team", slug: "team-hooks", name: "Which openings hold readers (hooks)", tags: ["fn:site", "kind:result"], readBy: { all: true }, createdByKind: "agent", createdById: writer.id, reason: "The team asks this each week." });
    const page = fakeBank().pages.get(row!.pageId!)!;
    expect(page.parentId).toBe(folderNamed("Team pages", folderNamed("Site (site)", null)!));
    expect(page.sourceQuery).toContain("kept readers past the first screen?");
    expect(page.sourceQuery).toContain("Do not guess.");
    expect(page).toMatchObject({ tags: ["fn:site", "kind:result"], maxTokens: 1500, trigger: { refreshAfterConsolidation: true } });
    const audit = (await ctx.db.select().from(agentActionAudit).where(eq(agentActionAudit.agentId, writer.id))).filter((a) => a.action === "POST /agents/me/pages");
    expect(audit).toHaveLength(1);
    await until(() => pageChanges().length > 0);
    expect(pageChanges()).toHaveLength(1);
    expect(pageChanges()[0]!.content).toContain("The team asks this each week.");
  });

  it("with a person's rule on keep_page, the make answers 202 and the yes makes the page", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent keeps a team page.", act: "keep_page" }, person());
    const res = await create();
    expect(res.status, await res.clone().text()).toBe(202);
    expect(await pagesOf()).toEqual([]);
    const [request] = (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "keep_page");
    expect(request).toBeDefined();
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    expect(await pagesOf()).toEqual([expect.objectContaining({ kind: "team", slug: "team-hooks" })]);
  });

  it("refuses a tag the agent cannot recall with 400, and the page past maxTeamPages with 409 that names the active pages", async () => {
    expect((await create(writer, { tags: ["fn:other-team"] })).status).toBe(400);
    expect((await create(writer, { name: "No" })).status).toBe(400);
    await ctx.db.update(businessFunctions).set({ pacing: { maxTeamPages: 1 } }).where(eq(businessFunctions.id, functionId));
    const id = await made();
    const second = await create(writer, { slug: "lengths" });
    expect(second.status).toBe(409);
    expect((await second.json()).error.message).toContain(id);
    expect((await create(writer)).status).toBe(409);
  });

  it("PATCH changes the query through updatePage, and a change or a retire of a server page gets 409", async () => {
    const id = await made();
    const res = await ctx.request("PATCH", `/api/v1/agents/me/pages/${id}`, { sourceQuery: "Which openings kept readers to the end of the page?", reason: "A sharper question." }, await on(lead));
    expect(res.status, await res.clone().text()).toBe(200);
    const [row] = await pagesOf();
    expect(row!.sourceQuery).toBe("Which openings kept readers to the end of the page?");
    expect(fakeBank().pages.get(row!.pageId!)!.sourceQuery).toContain("to the end of the page?");
    await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKey: "readers" });
    await until(async () => (await pagesOf()).some((p) => p.kind === "north-star"));
    const server = (await pagesOf()).find((p) => p.kind === "north-star")!;
    const changed = await ctx.request("PATCH", `/api/v1/agents/me/pages/${server.id}`, { name: "Another name", reason: "r" }, await on(lead));
    expect(changed.status).toBe(409);
    expect((await changed.json()).error.message).toBe("The server keeps this page.");
    expect((await ctx.request("POST", `/api/v1/agents/me/pages/${server.id}/retire`, { reason: "r" }, await on(lead))).status).toBe(409);
  });

  it("retire moves the page to Retired, stops its refresh and sets retired_at, and GET still returns it", async () => {
    const id = await made();
    const res = await ctx.request("POST", `/api/v1/agents/me/pages/${id}/retire`, { reason: "The team no longer asks this." }, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    const [row] = await pagesOf();
    expect(row!.retiredAt).not.toBeNull();
    const page = fakeBank().pages.get(row!.pageId!)!;
    expect(page.parentId).toBe(folderNamed("Retired", folderNamed("Site (site)", null)!));
    expect(page.trigger.refreshAfterConsolidation).toBe(false);
    const read = await ctx.request("GET", `/api/v1/agents/me/pages/${id}`, undefined, await on(writer));
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ id, retiredAt: expect.any(String), frozen: true });
    const list = (await (await ctx.request("GET", `/api/v1/agents/me/pages?businessFunctionId=${functionId}`, undefined, await on(writer))).json()) as { items: unknown[] };
    expect(list.items).toEqual([]);
  });

  it("lists the pages of the function with body and last refresh, and an agent of another team gets 403", async () => {
    const id = await made();
    const [row] = await pagesOf();
    ctx.hindsight.setMentalModelContent(BANK, row!.modelId!, "Openings with a number kept readers. 4 events, last on 2026-11-10.");
    const res = await ctx.request("GET", `/api/v1/agents/me/pages?businessFunctionId=${functionId}`, undefined, await on(writer));
    expect(res.status).toBe(200);
    expect((await res.json()).items).toEqual([expect.objectContaining({ id, kind: "team", body: "Openings with a number kept readers. 4 events, last on 2026-11-10.", lastRefreshedAt: expect.any(String) })]);
    const outsider = (await hireAgent(ctx, companyId, { name: "Other", title: "Other", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    expect((await ctx.request("GET", `/api/v1/agents/me/pages?businessFunctionId=${functionId}`, undefined, await on(outsider))).status).toBe(403);
    expect((await ctx.request("GET", `/api/v1/agents/me/pages/${id}`, undefined, await on(outsider))).status).toBe(403);
    expect((await create(outsider)).status).toBe(403);
  });

  it("search returns only the hits whose page is a page of the function", async () => {
    const id = await made();
    await ctx.hindsight.createPage(BANK, { name: "Openings outside the function", sourceQuery: "q", parentId: null, tags: [], maxTokens: 1500, trigger: { refreshAfterConsolidation: true } });
    const res = await ctx.request("GET", `/api/v1/agents/me/pages/search?businessFunctionId=${functionId}&q=openings`, undefined, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).items).toEqual([expect.objectContaining({ id, name: "Which openings hold readers (hooks)" })]);
  });

  /** Fix M6: the bank is the team's, so the pages of another function of the team must not use up the hits. */
  it("search finds the page of the function when a page of another function on the team scores higher", async () => {
    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId));
    const blog = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: fn!.teamId, name: "Blog", slug: "blog", deliverableTypes: [{ key: "post", label: "Post", isDeliverable: true, fields: [] }] });
    const id = await made();
    expect((await create(writer, { businessFunctionId: blog.id, slug: "blog-openings", name: "Openings of the blog" })).status).toBe(201);
    const res = await ctx.request("GET", `/api/v1/agents/me/pages/search?businessFunctionId=${functionId}&q=openings blog`, undefined, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).items).toEqual([expect.objectContaining({ id, name: "Which openings hold readers (hooks)" })]);
  });

  /** Fix M6: Hindsight made the page and the commit of the row failed. The next make gets 409 and adopts the page. */
  it("a team page that Hindsight already holds is adopted on 409: 201, the row gets its ids, and one page has the name", async () => {
    await made();
    const [first] = await pagesOf();
    await ctx.db.delete(memoryPages).where(eq(memoryPages.businessFunctionId, functionId));
    const res = await create(writer, { sourceQuery: "Which openings kept readers to the end?" });
    expect(res.status, await res.clone().text()).toBe(201);
    const [row] = await pagesOf();
    expect(row).toMatchObject({ kind: "team", slug: "team-hooks", pageId: first!.pageId, modelId: first!.modelId, sourceQuery: "Which openings kept readers to the end?" });
    expect([...fakeBank().pages.values()].filter((p) => p.name === "Which openings hold readers (hooks)")).toHaveLength(1);
    expect(fakeBank().pages.get(first!.pageId!)!.sourceQuery).toContain("to the end?");
  });

  it("a Hindsight failure on the make answers 502 and keeps no row", async () => {
    const auth = await on(writer);
    ctx.hindsight.setUnreachable("down for the test");
    try {
      const res = await ctx.request("POST", "/api/v1/agents/me/pages", body(), auth);
      expect(res.status).toBe(502);
    } finally {
      ctx.hindsight.setUnreachable(null);
    }
    expect(await pagesOf()).toEqual([]);
  });

  it("the team page lists every page with its tags, and the person corrects and retires a team page", async () => {
    const id = await made();
    const [row] = await pagesOf();
    const learned = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}/learned`)).json()) as { items: Array<{ id: string; tags: string[]; page: { id: string; team: boolean } | null }> };
    expect(learned.items.at(-1)).toMatchObject({ id: row!.modelId, tags: ["fn:site", "kind:result"], page: { id, kind: "team", team: true } });
    const corrected = await ctx.request("POST", `/api/v1/companies/${companyId}/learned/corrections`, { businessFunctionId: functionId, modelId: row!.modelId, text: "The number openings held only on long pages." });
    expect(corrected.status, await corrected.clone().text()).toBe(201);
    const correction = ctx.hindsight.retained(BANK).find((item) => item.tags.includes("kind:correction"))!;
    expect(correction.tags).toEqual(expect.arrayContaining(["fn:site", "kind:result", "kind:correction"]));
    const retired = await ctx.request("POST", `/api/v1/companies/${companyId}/pages/${id}/retire`, { reason: "Asked and answered." });
    expect(retired.status, await retired.clone().text()).toBe(200);
    expect((await pagesOf())[0]!.retiredAt).not.toBeNull();
  });

  it("a run of the function reads each team page whose readBy matches, after the fixed models", async () => {
    await made();
    const second = await create(writer, { slug: "lengths", name: "Which lengths hold readers", readBy: [newId()] });
    expect(second.status).toBe(201);
    for (const row of await pagesOf()) ctx.hindsight.setMentalModelContent(BANK, row.modelId!, `Body of ${row.slug}.`);
    const company = (await ctx.db.query.companies.findFirst({ where: (c, { eq: is }) => is(c.id, companyId) }))!;
    const blocks = await ctx.services.memory.learnedForRun({ company, functionId, task: null });
    expect(blocks.map((b) => b.content)).toEqual(["Body of team-hooks."]);
    expect(blocks[0]).toMatchObject({ id: expect.any(String), name: "Which openings hold readers (hooks)" });
  });
});

/** Plan 2026-11-24, Task C2: `read_plan_needs` reads why the team needs a plan. */
describe("GET /agents/me/plan-needs", () => {
  const url = () => `/api/v1/agents/me/plan-needs?businessFunctionId=${functionId}`;
  const aGoal = async () => {
    const hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId: (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId)))[0]!.teamId!, businessFunctionId: functionId, slug: "long-pages", title: "Long pages", statement: "Long pages keep readers.", measureKey: "readers", expected: {}, scope: "piece", status: "testing" });
    const id = newId();
    const day = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
    await ctx.db.insert(goals).values({ id, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: day(-7), endOn: day(60), approach: "Two long pages each week.", status: "active" });
    return id;
  };
  /** A routine of the function, given to `agentId`. With `kept`, the server keeps it as "Plan the schedule". */
  const aRoutine = async (agentId: string, kept: boolean) => {
    const { routine } = await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: "Plan the schedule", taskTitle: "Plan the schedule", agentId, businessFunctionId: functionId }), null);
    if (kept) await ctx.db.update(routines).set({ keptKey: "plan-the-schedule" }).where(eq(routines.id, routine.id));
  };

  it("the lead reads the reasons and the active goals with their approach", async () => {
    const goalId = await aGoal();
    const res = await ctx.request("GET", url(), undefined, await on(lead));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({
      reasons: [{ kind: "no-work", goalId, windowEnd: expect.any(String) }],
      goals: [expect.objectContaining({ id: goalId, measureKey: "readers", target: 200, approach: "Two long pages each week." })],
    });
  });

  it("the agent that Plan the schedule is given to reads them too", async () => {
    await aRoutine(writer.id, true);
    const res = await ctx.request("GET", url(), undefined, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ reasons: [], goals: [] });
  });

  it("refuses any other agent with 403, also the agent of a routine the server does not keep", async () => {
    await aRoutine(writer.id, false);
    const res = await ctx.request("GET", url(), undefined, await on(writer));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the lead, or the agent of Plan the schedule, reads why the team needs a plan.");
    expect((await ctx.request("GET", `/api/v1/agents/me/plan-needs?businessFunctionId=${newId()}`, undefined, await on(lead))).status).toBe(404);
  });
});
