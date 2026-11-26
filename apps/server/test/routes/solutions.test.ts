import { and, eq } from "drizzle-orm";
import { accessRequests, agents, agentWakeupRequests, businessFunctions, deliverableTypes, documentRevisions, documents, measures, northStars, pipelineStages, pipelines, routines, rules, taskInteractions, tasks, teams } from "@hindsight-os/db";
import { MeasureDefine, SOLUTIONS, STANDARD_GUARDRAILS, startingPlan } from "@hindsight-os/shared";
import { createCompany, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { purposeOfPlan } from "../../src/services/team-banks";
import { openThePlan } from "../support/open-the-plan";
import { requireSite, withEntry } from "../support/required-site";
import { isConnectRequest, setupRequestsOf } from "../support/setup-requests";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Its own database: one pick is a single transaction of some forty statements, and it holds the company
  // row lock across every one of them. A suite sharing the database would stall on its own `reset()`
  // truncate while that lock is held, and the failure reads as an unrelated timeout.
  ctx = await createTestContext({}, { databaseSuffix: "solutionroutes" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const instantiate = async (body: Record<string, unknown> = {}, company = companyId, key = "run-a-youtube-channel") => {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/solutions/${key}/instantiate`, body);
  return { res, body: await res.json() };
};

describe("GET /api/v1/solutions", () => {
  /**
   * Eighteen cards, and every one carries the fields a card draws, with the names of the numbers it reports.
   *
   * The category is what the chips filter on, so every entry has one. The whole list is not written out here:
   * each solution has its own tests, and this says what the route answers per entry.
   */
  it("lists the catalog, enough per entry to choose one", async () => {
    const res = await ctx.request("GET", "/api/v1/solutions");
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as { items: Record<string, unknown>[] };
    expect(items).toHaveLength(17);
    for (const item of items) expect(Object.keys(item).sort()).toEqual(["behavesLike", "category", "key", "measures", "name", "oneLine", "roleCount", "routineCount", "tools"]);
    expect(items[0]).toEqual({ key: "run-a-youtube-channel", name: "Run a YouTube channel", oneLine: "Produces videos from scratch. Optimizes content to grow your audience.", category: "marketing", behavesLike: "artifact", roleCount: 5, routineCount: 7, measures: ["Video views", "Watch time", "Video engagement"], tools: ["youtube", "vimeo", "wistia"] });
    expect(items.find((item) => item.key === "order-to-cash")).toEqual({ key: "order-to-cash", name: "Turn orders into cash", oneLine: "Track customer orders, send invoices, and ensure you get paid.", category: "finance", behavesLike: "case", roleCount: 2, routineCount: 4, measures: ["Invoices approved with no change", "Days from close to cash", "Amount outstanding"], tools: ["hubspot", "salesforce", "pipedrive", "mercury", "attio"] });
    // The six chips the catalog draws. Every card sits behind one of them, except the card for any work.
    expect(new Set(items.map((item) => item.category))).toEqual(new Set(["marketing", "support", "finance", "people", "sales", "research", "general"]));
    expect(items.at(-1)).toEqual({ key: "start-from-nothing", name: "Build your own", oneLine: expect.any(String), category: "general", behavesLike: "artifact", roleCount: 1, routineCount: 0, measures: [], tools: [] });
  });

  it("reads one entry with all twenty-four parts, and answers 404 for a key nothing declares", async () => {
    const res = await ctx.request("GET", "/api/v1/solutions/run-a-youtube-channel");
    expect(res.status).toBe(200);
    const solution = await res.json();
    expect(Object.keys(solution).sort()).toEqual(["behavesLike", "deliveries", "documents", "firstOutputWithin", "goals", "identity", "key", "memory", "northStar", "outputs", "pacing", "plan", "produces", "promises", "reports", "roles", "routines", "rules", "skills", "startingWork", "steps", "strategies", "tests", "tracks"]);
    expect((await ctx.request("GET", "/api/v1/solutions/run-a-tv-channel")).status).toBe(404);
  });
});

describe("POST .../solutions/{key}/instantiate", () => {
  it("answers 201 with the ids of everything it made", async () => {
    const { res, body } = await instantiate({ name: "Example channel" });
    expect(res.status).toBe(201);
    // Task 9.4: only the lead. The lead hires the rest after the person accepts the plan.
    expect(body.agentIds).toHaveLength(1);
    expect(body.routineIds).toHaveLength(7);
    expect(body.documentIds).toHaveLength(6);
    // One the person owes: the sign-in. The questions are fields of the Start form. No work starts before the plan.
    expect(body.taskIds).toHaveLength(1);
    expect(body.caseIds).toBeUndefined();
    // The standard guardrails and the one rule the entry declares.
    expect(body.ruleIds).toHaveLength(STANDARD_GUARDRAILS.length + 1);
    expect(typeof body.teamId).toBe("string");
    expect(typeof body.businessFunctionId).toBe("string");
    expect(typeof body.pipelineId).toBe("string");
  });

  it("puts the function on the list, with its team and its traits", async () => {
    const { body } = await instantiate({ name: "Example channel" });
    const functions = await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions`)).json();
    expect(functions.items).toHaveLength(1);
    expect(functions.items[0]).toMatchObject({
      id: body.businessFunctionId,
      teamId: body.teamId,
      slug: "example-channel",
      solutionKey: "run-a-youtube-channel",
      status: "setting_up",
      traits: { reviewableOutput: true, owedToAPerson: true, hasStages: true, waitsOutside: false, hasWindow: false, hasArms: true, manyInstances: false },
    });
    const teams = await (await ctx.request("GET", `/api/v1/companies/${companyId}/teams`)).json();
    // Functional teams, Task 8: the first marketing entry makes Marketing team, under a slug from its own name.
    expect(teams.items[0]).toMatchObject({ name: "Marketing team", slug: "marketing-team", leadAgentName: "Producer" });
    expect(teams.items[0].agentIds).toHaveLength(1);
  });

  /**
   * UX fixes, Task 5: the function takes the entry's function name, not the card title.
   *
   * Functional teams, Task 8: the team takes its category's name.
   */
  it("takes the entry's function name when the caller gives none, and the team takes its category's name", async () => {
    const { res } = await instantiate({});
    expect(res.status).toBe(201);
    const functions = await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions`)).json();
    expect(functions.items[0]).toMatchObject({ name: "YouTube channel", slug: "youtube-channel" });
    const teams = await (await ctx.request("GET", `/api/v1/companies/${companyId}/teams`)).json();
    expect(teams.items[0]).toMatchObject({ name: "Marketing team" });
  });

  it("names the battlecards function for its work, in Sales team", async () => {
    const { res } = await instantiate({}, companyId, "watch-competitors");
    expect(res.status).toBe(201);
    const functions = await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions`)).json();
    expect(functions.items.map((item: { name: string }) => item.name)).toEqual(["Battlecards"]);
    const teams = await (await ctx.request("GET", `/api/v1/companies/${companyId}/teams`)).json();
    expect(teams.items.map((item: { name: string }) => item.name)).toEqual(["Sales team"]);
  });

  it("answers 404 for a solution nothing declares, and for a company that does not exist", async () => {
    expect((await instantiate({}, companyId, "run-a-tv-channel")).res.status).toBe(404);
    expect((await instantiate({}, UNKNOWN_ID)).res.status).toBe(404);
  });

  /** A solution is a template: a second pick builds a second team under the next free slug. */
  it("answers 201 on a second pick under the same name, and builds a second team", async () => {
    await instantiate({ name: "Example channel" });
    // With no team choice, a second marketing pick joins Marketing team. A second channel asks for its own team.
    const { res, body } = await instantiate({ name: "Example channel", team: { kind: "new", name: "Second channel" } });
    expect(res.status).toBe(201);
    expect(body.businessFunctionSlug).toBe("example-channel-2");
    const agents = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json();
    expect(agents.items).toHaveLength(2);
  });

  it("hires a role that never delegates unable to assign tasks, and the lead able to", async () => {
    const { body: made } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    // Task 9.4: the Watcher and the Writer are hired by the lead, by role key, once the person accepts the plan.
    await openThePlan(ctx, companyId, made, "watch-competitors");
    const hired = await ctx.db.select({ id: agents.id, role: agents.solutionRoleKey }).from(agents).where(eq(agents.companyId, companyId));
    const can = async (role: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${hired.find((agent) => agent.role === role)!.id}/trust`)).json()).canAssignTasks;
    expect(await can("writer")).toBe(false);
    expect(await can("watcher")).toBe(false);
    expect(await can("analyst")).toBe(true);
  });

  /** The same capability that hires, because hiring a roster is the biggest part of what one call does. */
  it("needs agents:hire", async () => {
    const { ROUTE_CAPABILITIES } = await import("../../src/auth/capability-table");
    expect(ROUTE_CAPABILITIES).toContainEqual(["POST", "solutions/{key}/instantiate", "agents:hire"]);
  });
});

/** Part F: the purpose of a plan works without the seven headings. */
describe("purposeOfPlan", () => {
  it("uses the text under What we are trying to achieve when that heading exists", () => {
    expect(purposeOfPlan("# Plan\n\n## Who the work is for\n\nSales teams.\n\n## What we are trying to achieve\n\nThree cards.\n\n## Agents to hire\n\nNone.", "Win deals.")).toBe("Three cards.");
  });

  it("else uses the statement of the active north star", () => {
    expect(purposeOfPlan("# Plan\n\n## Who the work is for\n\nSales teams.", "Win deals.")).toBe("Win deals.");
  });

  it("else uses the first paragraph of the plan", () => {
    expect(purposeOfPlan("# Plan\n\n## Who the work is for\n\nSales teams.\nThey read before a call.\n\nA second paragraph.\n\n## Agents to hire\n\nNone.", null)).toBe("Sales teams.\nThey read before a call.");
    expect(purposeOfPlan("# Plan\n\n## Who the work is for\n\n", null)).toBe("");
  });
});

/** Part A: the bank of the team an install made or joined. */
const bankOf = (installed: { teamSlug: string }) => `hos-acme-${installed.teamSlug}`;

/** Part 5, Task 5.4 and Part A: each team's bank learns the team's work under the team's own instruction. */
describe("the team's observation strategy", () => {
  const strategies = async (bank: string) => (await ctx.hindsight.getBankConfig(bank)).observationStrategies;

  it("an install makes the team's bank and adds the team's strategy, scoped to fn:<function slug>, from the entry's memory", async () => {
    const { res, body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    expect(res.status).toBe(201);
    expect(await strategies(bankOf(body))).toEqual([{ scopes: [["fn:battlecards"]], mission: SOLUTIONS["watch-competitors"]!.memory!.observations }]);
    expect((await ctx.hindsight.getBankConfig(bankOf(body))).retainMission).toContain("Keep each decision");
  });

  it("the team bank's reflect mission is the purpose in the team's plan", async () => {
    const { body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    const fn = await ctx.db.query.businessFunctions.findFirst({ where: (t, { eq: is }) => is(t.id, body.businessFunctionId) });
    const plan = (await ctx.services.documents.list(companyId, "pipeline", fn!.pipelineId!)).find((doc) => doc.key === "plan")!;
    const body1 = (await ctx.services.documents.get(companyId, plan.id)).currentRevision.body;
    const purpose = purposeOfPlan(body1, null);
    expect(purpose.length).toBeGreaterThan(0);
    expect(ctx.hindsight.banks.get(bankOf(body))?.reflectMission).toBe(purpose);
    // A plan revision gives the bank the new purpose.
    const revised = body1.replace(purpose, "Win every deal against the two largest rivals.");
    await ctx.services.documents.revise(companyId, plan.id, { body: revised, summary: "The person narrowed the purpose." }, { kind: "user", id: ctx.operator.id });
    const deadline = Date.now() + 2000;
    while (ctx.hindsight.banks.get(bankOf(body))?.reflectMission !== "Win every deal against the two largest rivals." && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    expect(ctx.hindsight.banks.get(bankOf(body))?.reflectMission).toBe("Win every deal against the two largest rivals.");
  });

  it("the team bank's reflect mission is the north star, else the first paragraph, for a plan with no purpose heading", async () => {
    const { body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    const fn = await ctx.db.query.businessFunctions.findFirst({ where: (t, { eq: is }) => is(t.id, body.businessFunctionId) });
    const plan = (await ctx.services.documents.list(companyId, "pipeline", fn!.pipelineId!)).find((doc) => doc.key === "plan")!;
    const by = { kind: "user" as const, id: ctx.operator.id };
    const mission = () => ctx.hindsight.banks.get(bankOf(body))?.reflectMission;
    const waitFor = async (text: string) => {
      const deadline = Date.now() + 2000;
      while (mission() !== text && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    };
    await ctx.db.update(northStars).set({ status: "ended" }).where(eq(northStars.businessFunctionId, body.businessFunctionId));
    const other = "# Plan\n\n## Who the work is for\n\nSales teams that compare memory tools.\nThey read one card before a call.\n\n## Agents to hire\n\nNone.";
    await ctx.services.documents.revise(companyId, plan.id, { body: other, summary: "The lead wrote its own sections." }, by);
    await waitFor("Sales teams that compare memory tools.\nThey read one card before a call.");
    expect(mission()).toBe("Sales teams that compare memory tools.\nThey read one card before a call.");
    await ctx.services.facts.define(companyId, body.businessFunctionId, MeasureDefine.parse({ key: "cards-read", name: "Cards read", source: "agent", from: "An agent of the team" }));
    await ctx.services.northStars.set(companyId, body.businessFunctionId, { statement: "Sales teams read a card before each call.", measureKey: "cards-read", doneValue: 100 });
    await ctx.services.documents.revise(companyId, plan.id, { body: `${other}\n`, summary: "The north star is set." }, by);
    await waitFor("Sales teams read a card before each call.");
    expect(mission()).toBe("Sales teams read a card before each call.");
  });

  it("a second team's install goes into its own bank, and leaves the first team's strategy as it was", async () => {
    const one = (await instantiate({ name: "Battlecards" }, companyId, "watch-competitors")).body;
    const first = await strategies(bankOf(one));
    const two = (await instantiate({ name: "Channel" }, companyId, "run-a-youtube-channel")).body;
    expect(bankOf(two)).not.toBe(bankOf(one));
    expect(await strategies(bankOf(one))).toEqual(first);
    expect(await strategies(bankOf(two))).toEqual([{ scopes: [["fn:channel"]], mission: SOLUTIONS["run-a-youtube-channel"]!.memory!.observations }]);
  });

  it("a Hindsight failure is logged, and the install stands", async () => {
    ctx.hindsight.setUnreachable("timeout");
    let installed: { teamSlug: string };
    try {
      const { res, body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
      expect(res.status).toBe(201);
      installed = body;
    } finally {
      ctx.hindsight.setUnreachable(null);
    }
    const functions = await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions`)).json();
    expect(functions.items.map((fn: { slug: string }) => fn.slug)).toEqual(["battlecards"]);
    expect(ctx.hindsight.banks.has(bankOf(installed!))).toBe(false);
  });
});

/** Part 5, Task 5.5: an install creates the team's model "What works". */
describe("the team's model What works", () => {
  it("an install creates What works with the tag fn:<function slug>, refreshed after consolidation", async () => {
    const { res, body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    expect(res.status).toBe(201);
    const model = ctx.hindsight.banks.get(bankOf(body))?.models.get(`what-works-${body.businessFunctionId}`);
    expect(model).toMatchObject({ name: "What works", tags: ["fn:battlecards"], maxTokens: 1500, trigger: { refreshAfterConsolidation: true } });
    expect(model?.sourceQuery).toContain("look-backs");
    expect(model?.sourceQuery).toContain("number of events");
  });

  it("a second team gets its own model in its own bank, and the first team's stays", async () => {
    const first = (await instantiate({ name: "Battlecards" }, companyId, "watch-competitors")).body;
    const second = (await instantiate({ name: "Channel" }, companyId, "run-a-youtube-channel")).body;
    expect(ctx.hindsight.banks.get(bankOf(first))!.models.get(`what-works-${first.businessFunctionId}`)?.tags).toEqual(["fn:battlecards"]);
    expect(ctx.hindsight.banks.get(bankOf(second))!.models.get(`what-works-${second.businessFunctionId}`)?.tags).toEqual(["fn:channel"]);
    expect(ctx.hindsight.banks.get(bankOf(first))!.models.has(`what-works-${second.businessFunctionId}`)).toBe(false);
  });

  it("a Hindsight failure keeps the install, and no model is made", async () => {
    ctx.hindsight.setUnreachable("timeout");
    try {
      const { res } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
      expect(res.status).toBe(201);
    } finally {
      ctx.hindsight.setUnreachable(null);
    }
    expect([...ctx.hindsight.banks.values()].every((b) => b.models.size === 0)).toBe(true);
  });
});

/**
 * UX fixes, Task 3 (friction item 1c): the install makes no standing task.
 *
 * Plan From A Brief 2: PLANFR-1 "Build your own" sat in the backlog with nobody on it, and held nothing. What the
 * person asks of every deliverable is a rule of the function. An organization installed before the change keeps
 * its standing task, and the function still names it, so the board and the tree leave it out.
 */
describe("no standing task", () => {
  const standingOf = async (functionId: string) => {
    const rows = await ctx.db
      .select({ task: tasks })
      .from(tasks)
      .innerJoin(documents, and(eq(documents.ownerKind, "task"), eq(documents.ownerId, tasks.id)))
      .where(and(eq(tasks.businessFunctionId, functionId), eq(documents.key, "standing-instructions")));
    return rows.map((row) => row.task);
  };
  const functionOf = async (functionId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}`)).json()) as { standingTaskId: string | null };

  it("is made by the install, and the function names none", async () => {
    const { body: made } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    expect(await standingOf(made.businessFunctionId)).toEqual([]);
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.businessFunctionId, made.businessFunctionId));
    expect(rows.map((row) => row.id).sort()).toEqual([...made.taskIds].sort());
    expect((await functionOf(made.businessFunctionId)).standingTaskId).toBeNull();
  });

  /** An organization from before the change: its standing task loads, the function names it, and new work skips it. */
  it("keeps an old standing task loading and named on the function, and files no new work under it", async () => {
    const { body: made } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    const old = await ctx.services.tasks.create(companyId, { title: "Battlecards", description: "The team's standing work.", status: "backlog", priority: 0, assignee: null, parentTaskId: null, projectId: null, dueDate: null, businessFunctionId: made.businessFunctionId }, { kind: "user", id: ctx.operator.id });
    await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: old.id, key: "standing-instructions", title: "Standing instructions", body: "# Standing instructions\n" }, { kind: "user", id: ctx.operator.id });
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${old.id}`)).status).toBe(200);
    expect((await functionOf(made.businessFunctionId)).standingTaskId).toBe(old.id);
    const list = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions`);
    const items = ((await list.json()) as { items: Array<{ id: string; standingTaskId: string | null }> }).items;
    expect(items.find((item) => item.id === made.businessFunctionId)?.standingTaskId).toBe(old.id);
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks`, { title: "Read the Zep pricing page", businessFunctionId: made.businessFunctionId });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as { parentTaskId: string | null }).parentTaskId).toBeNull();
  });
});

describe("an answered setup", () => {
  /**
   * The answer to every question, then the connect task closed one of three ways. The questions go first, so
   * the connect task is the last thing owed and its close is what starts the function.
   */
  type Close = "declined" | "signed-in" | "confirmed";
  const setUpAndClose = async (close: Close) => {
    // Watch competitors has no read slot, so its setup has no connect task. Answer support tickets has two.
    const { body: made } = await instantiate({ name: "Support" }, companyId, "answer-support-tickets");
    const base = `/api/v1/companies/${companyId}`;
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    const questions = owed.filter(({ request }) => !isConnectRequest(request));
    // Part 1: email is recommended, so its close holds nothing and starts nothing. The help desk is required, and
    // its close is the one that starts the function. So the optional one closes first.
    const optional = ({ request }: (typeof owed)[number]) => (request.payload.optional === true ? 0 : 1);
    const connects = owed.filter(({ request }) => isConnectRequest(request)).sort((a, b) => optional(a) - optional(b));
    expect(connects.map(({ request }) => request.payload.optional === true)).toEqual([true, false]);
    expect(connects.length).toBeGreaterThan(0);
    // Task 9.4: no role has work before the plan. The last close gives the lead one task: write the plan.
    const planTasks = async () => {
      const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, made.businessFunctionId), eq(tasks.assigneeKind, "agent")));
      return Promise.all(rows.map(async (task) => ({ title: task.title, status: task.status, wakes: (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id))).length })));
    };
    const held: { title: string; status: string; wakes: number }[] = [];
    expect(await planTasks()).toEqual(held);
    for (const { request } of questions) {
      const answer =
        request.kind === "questions"
          ? await ctx.request("POST", `${base}/interactions/${request.id}/respond`, { answers: [{ questionId: "answer", otherText: "Mem0, Zep, Letta" }] })
          : await ctx.request("POST", `${base}/interactions/${request.id}/accept`, { note: "Mem0, Zep, Letta" });
      expect(answer.status).toBe(200);
      expect(await planTasks()).toEqual(held);
    }
    for (const [index, { request, task }] of connects.entries()) {
      if (close === "declined") expect((await ctx.request("POST", `${base}/interactions/${request.id}/reject`, { reason: "" })).status).toBe(200);
      if (close === "confirmed") expect((await ctx.request("POST", `${base}/interactions/${request.id}/accept`, { note: "Connected it." })).status).toBe(200);
      if (close === "signed-in") {
        const [ask] = await ctx.db.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.taskId, task.id)));
        await ctx.services.accessRequests.decide(companyId, ask!.id, { status: "connected" }, { kind: "user", id: ctx.operator.id });
      }
      if (index < connects.length - 1) expect(await planTasks()).toEqual(held);
    }
    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(fn?.status).toBe("running");
    // Every setup task is done, and nothing is still owed.
    expect(await setupRequestsOf(ctx, companyId, made.businessFunctionId)).toEqual([]);
    for (const { task } of owed) expect((await ctx.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]?.status, task.title).toBe("done");
    // The lead's plan task, woken once. Nothing else is assigned to an agent yet.
    expect(await planTasks()).toEqual([{ title: "Write the plan", status: "todo", wakes: 1 }]);
  };

  /** Run five: the answers document held "Save the answer". The person's words are what it holds. */
  it("writes the person's words for each question into the answers document the agents read", () => withEntry(requireSite("watch-competitors"), async () => {
    // The Start form sends one field. The site is required in this copy and left empty, so a setup task asks for it.
    const words = ["https://hindsight.vectorize.io", "Public sources only. Never name a customer."];
    const { body: made } = await instantiate({ name: "Battlecards", answers: { "what-we-may-say": words[1] } }, companyId, "watch-competitors");
    const base = `/api/v1/companies/${companyId}`;
    const questions = (await setupRequestsOf(ctx, companyId, made.businessFunctionId)).filter(({ request }) => !isConnectRequest(request));
    expect(questions.map(({ request }) => [request.title, request.kind, request.payload.inWords])).toEqual([["Which site is ours?", "confirmation", true]]);
    expect((await ctx.request("POST", `${base}/interactions/${questions[0]!.request.id}/accept`, { note: words[0] })).status).toBe(200);
    const [answers] = await ctx.db
      .select({ body: documentRevisions.body })
      .from(documents)
      .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
      .innerJoin(businessFunctions, eq(businessFunctions.pipelineId, documents.ownerId))
      .where(and(eq(businessFunctions.id, made.businessFunctionId), eq(documents.ownerKind, "pipeline"), eq(documents.key, "answers")));
    for (const said of words) expect(answers?.body).toContain(said);
    expect(answers?.body).not.toContain("Save the answer");
  }));

  /** The lead writes the plan from the answers, so the last answer is what gives it that task. */
  it("gives the lead the plan task when a decline closes the last connect task", () => setUpAndClose("declined"));
  /** A sign-in closes the last connect task. The function starts on that close, so the plan task comes on it too. */
  it("gives the lead the plan task when a sign-in closes the last connect task", () => setUpAndClose("signed-in"));
  it("gives the lead the plan task when the person confirms the last connect task", () => setUpAndClose("confirmed"));
});

/**
 * Task 2.1: every installed text is filled.
 *
 * The web picks with no variables. So a hole only the person can fill stays a hole, and the agent reads
 * "{{team_name}}" in its own charter. After a pick of each entry, no text the team reads holds "{{".
 */
describe("every installed text is filled", () => {
  async function textsLeft(): Promise<string[]> {
    const pipelineIds = (await ctx.db.select({ id: pipelines.id }).from(pipelines).where(eq(pipelines.companyId, companyId))).map((row) => row.id);
    const texts: string[] = [];
    for (const row of await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))) texts.push(row.name, row.title ?? "", row.charter ?? "");
    for (const row of await ctx.db.select().from(documents).where(eq(documents.companyId, companyId))) texts.push(row.title);
    for (const row of await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.companyId, companyId))) texts.push(row.body);
    for (const row of await ctx.db.select().from(routines).where(eq(routines.companyId, companyId))) texts.push(row.name, row.description, row.instructions, row.taskTitle);
    for (const row of await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId))) texts.push(row.title, row.description ?? "");
    // The setup requests carry the question and its options, which the person reads.
    for (const row of await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))) texts.push(row.title, JSON.stringify(row.payload));
    for (const row of await ctx.db.select().from(rules).where(eq(rules.companyId, companyId))) texts.push(row.text);
    for (const id of pipelineIds) for (const row of await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, id))) texts.push(row.name, row.description);
    return texts.filter((text) => text.includes("{{"));
  }

  it.each(Object.keys(SOLUTIONS))("%s leaves no hole in any text after a pick with no variables", async (key) => {
    const { res } = await instantiate({ name: "Battlecards" }, companyId, key);
    expect(res.status).toBe(201);
    expect(await textsLeft()).toEqual([]);
  }, 60_000);

  it("names the team once in the lead's charter", async () => {
    const { body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    const [lead] = await ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, body.agentIds[0])));
    // The team and the function take one name, so the first sentence names it once.
    expect(lead?.charter.startsWith("# Analyst\n\nYou are the Analyst of the Battlecards team.")).toBe(true);
  });
});

/**
 * Part 6, Task 6.1: start from nothing.
 *
 * One agent, an empty plan, the standard guardrails and the hold on each deliverable. The one answer the person gives
 * becomes the lead's first task, and the task carries the answer.
 */
describe("start from nothing", () => {
  const FIRST_TASK = "Read every page of our help center and list the pages that contradict each other. Spend no money.";

  it("installs one lead, the empty plan, the standard guardrails, the hold on each deliverable and one question, and nothing else", async () => {
    const { res, body } = await instantiate({ name: "From nothing" }, companyId, "start-from-nothing");
    expect(res.status).toBe(201);
    expect(body.agentIds).toHaveLength(1);
    expect(body.routineIds).toEqual([]);
    expect(body.measureIds).toEqual([]);
    expect(body.kpiIds).toEqual([]);
    expect(body.ruleIds).toHaveLength(STANDARD_GUARDRAILS.length + 1);
    expect(body.taskIds).toHaveLength(1);

    const [team] = await ctx.db.select().from(teams).where(eq(teams.id, body.teamId));
    expect(team?.leadAgentId).toBe(body.agentIds[0]);
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.id, body.agentIds[0]));
    expect(lead).toMatchObject({ name: "Team lead", title: "Team lead", solutionRoleKey: "lead" });

    const installed = await ctx.db.select().from(rules).where(eq(rules.businessFunctionId, body.businessFunctionId));
    expect(installed.map((rule) => rule.source).sort()).toEqual([...STANDARD_GUARDRAILS.map(() => "guardrail"), "entry"].sort());
    expect(installed.filter((rule) => rule.act === "send_out_deliverable").map((rule) => rule.text)).toEqual(["Hold every deliverable for my approval before it goes out."]);
    expect(await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, body.businessFunctionId))).toEqual([]);
    expect(await ctx.db.select().from(measures).where(eq(measures.businessFunctionId, body.businessFunctionId))).toEqual([]);
    expect(await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, body.pipelineId))).toEqual([]);

    const [plan] = await ctx.db.select().from(documents).where(and(eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, body.pipelineId), eq(documents.key, "plan")));
    const [revision] = await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, plan!.id));
    expect(revision?.body).toBe(startingPlan());

    const owed = await setupRequestsOf(ctx, companyId, body.businessFunctionId);
    expect(owed.map(({ task }) => task.title)).toEqual(["What do you want this team to do first?"]);
  });

  it("lets the lead hire", async () => {
    const { body } = await instantiate({ name: "From nothing" }, companyId, "start-from-nothing");
    const trust = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${body.agentIds[0]}/trust`)).json();
    expect(trust.canAssignTasks).toBe(true);
  });

  it("gives the lead the person's answer as its first task", async () => {
    const { body } = await instantiate({ name: "From nothing" }, companyId, "start-from-nothing");
    const [owed] = await setupRequestsOf(ctx, companyId, body.businessFunctionId);
    const request = owed!.request;
    const answered = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, { note: FIRST_TASK });
    expect(answered.status).toBe(200);

    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, body.businessFunctionId));
    expect(fn?.status).toBe("running");
    const first = await ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, body.businessFunctionId), eq(tasks.assigneeKind, "agent")));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ title: "Write the plan", assigneeId: body.agentIds[0], status: "todo" });
    expect(first[0]?.description).toContain(FIRST_TASK);
    expect(await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, first[0]!.id))).toHaveLength(1);
  });
});
