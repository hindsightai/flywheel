import { and, eq } from "drizzle-orm";
import { accessRequests, agents, agentWakeupRequests, businessFunctions, cases, documentRevisions, documents, pipelineStages, pipelines, routines, rules, tasks } from "@hindsight-os/db";
import { SOLUTIONS } from "@hindsight-os/shared";
import { listCommentsForTask } from "../repos/task-comments";
import { createCompany, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
   * Fourteen cards, and every one carries the six fields a card draws.
   *
   * The category is what the chips filter on, so every entry has one. The whole list is not written out here:
   * each solution has its own tests, and this says what the route answers per entry.
   */
  it("lists the catalog, enough per entry to choose one", async () => {
    const res = await ctx.request("GET", "/api/v1/solutions");
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as { items: Record<string, unknown>[] };
    expect(items).toHaveLength(14);
    for (const item of items) expect(Object.keys(item).sort()).toEqual(["behavesLike", "category", "key", "name", "oneLine", "roleCount", "routineCount"]);
    expect(items[0]).toEqual({ key: "run-a-youtube-channel", name: "Run a YouTube channel", oneLine: "Publishes short videos on a schedule and reports how they performed.", category: "marketing", behavesLike: "artifact", roleCount: 5, routineCount: 7 });
    expect(items.find((item) => item.key === "order-to-cash")).toEqual({ key: "order-to-cash", name: "Send invoices and collect payment", oneLine: "Watches the CRM for closed deals and runs each one until the money arrives.", category: "finance", behavesLike: "case", roleCount: 2, routineCount: 4 });
    // The six chips the catalog draws, and every card sits behind one of them.
    expect(new Set(items.map((item) => item.category))).toEqual(new Set(["marketing", "support", "finance", "people", "sales", "research"]));
  });

  it("reads one entry with all sixteen parts, and answers 404 for a key nothing declares", async () => {
    const res = await ctx.request("GET", "/api/v1/solutions/run-a-youtube-channel");
    expect(res.status).toBe(200);
    const solution = await res.json();
    expect(Object.keys(solution).sort()).toEqual(["behavesLike", "documents", "firstOutputWithin", "identity", "key", "mission", "outputs", "produces", "promises", "reports", "roles", "routines", "rules", "skills", "startingWork", "steps", "strategies", "tracks"]);
    expect((await ctx.request("GET", "/api/v1/solutions/run-a-tv-channel")).status).toBe(404);
  });
});

describe("POST .../solutions/{key}/instantiate", () => {
  it("answers 201 with the ids of everything it made", async () => {
    const { res, body } = await instantiate({ name: "Generated Genius AI" });
    expect(res.status).toBe(201);
    expect(body.agentIds).toHaveLength(5);
    expect(body.routineIds).toHaveLength(7);
    expect(body.documentIds).toHaveLength(5);
    // Four the person owes, and two the team starts on its own.
    expect(body.caseIds).toHaveLength(6);
    // The six standard guardrails and the one rule the entry declares.
    expect(body.ruleIds).toHaveLength(7);
    expect(typeof body.teamId).toBe("string");
    expect(typeof body.businessFunctionId).toBe("string");
    expect(typeof body.pipelineId).toBe("string");
  });

  it("puts the function on the list, with its team and its traits", async () => {
    const { body } = await instantiate({ name: "Generated Genius AI" });
    const functions = await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions`)).json();
    expect(functions.items).toHaveLength(1);
    expect(functions.items[0]).toMatchObject({
      id: body.businessFunctionId,
      teamId: body.teamId,
      slug: "generated-genius-ai",
      solutionKey: "run-a-youtube-channel",
      status: "setting_up",
      traits: { reviewableOutput: true, owedToAPerson: true, hasStages: true, waitsOutside: false, hasWindow: false, hasArms: false, manyInstances: false },
    });
    const teams = await (await ctx.request("GET", `/api/v1/companies/${companyId}/teams`)).json();
    expect(teams.items[0]).toMatchObject({ slug: "generated-genius-ai-team", leadAgentName: "Producer" });
    expect(teams.items[0].agentIds).toHaveLength(5);
  });

  it("takes the solution's own name when the caller gives none", async () => {
    const { res } = await instantiate({});
    expect(res.status).toBe(201);
    const functions = await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions`)).json();
    expect(functions.items[0]).toMatchObject({ name: "Run a YouTube channel", slug: "run-a-youtube-channel" });
  });

  it("answers 404 for a solution nothing declares, and for a company that does not exist", async () => {
    expect((await instantiate({}, companyId, "run-a-tv-channel")).res.status).toBe(404);
    expect((await instantiate({}, UNKNOWN_ID)).res.status).toBe(404);
  });

  /** A solution is a template: a second pick builds a second team under the next free slug. */
  it("answers 201 on a second pick under the same name, and builds a second team", async () => {
    await instantiate({ name: "Generated Genius AI" });
    const { res, body } = await instantiate({ name: "Generated Genius AI" });
    expect(res.status).toBe(201);
    expect(body.businessFunctionSlug).toBe("generated-genius-ai-2");
    const agents = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json();
    expect(agents.items).toHaveLength(10);
  });

  it("hires a role that never delegates unable to assign tasks, and the lead able to", async () => {
    await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    const hired = await ctx.db.select({ id: agents.id, role: agents.solutionRoleKey }).from(agents).where(eq(agents.companyId, companyId));
    const can = async (role: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${hired.find((agent) => agent.role === role)!.id}/trust`)).json()).canAssignTasks;
    expect(await can("writer")).toBe(false);
    expect(await can("watcher")).toBe(false);
    expect(await can("analyst")).toBe(true);
  });

  /** The same capability that hires, because hiring a roster is the biggest part of what one call does. */
  it("needs agents:hire", async () => {
    const { ROUTE_CAPABILITIES } = await import("../auth/capability-table");
    expect(ROUTE_CAPABILITIES).toContainEqual(["POST", "solutions/{key}/instantiate", "agents:hire"]);
  });
});

describe("an answered setup", () => {
  const SETUP_DONE = 'Setup is done. Every answer is in "What the person told the team".';

  /**
   * The answer to every question, then the connect item closed one of three ways. The questions go first, so
   * the connect item is the last thing owed and its close is what starts the function.
   */
  type Close = "declined" | "signed-in" | "resolved";
  const setUpAndClose = async (close: Close) => {
    const { body: made } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const items = await Promise.all((made.caseIds as string[]).map((id) => ctx.services.pipelines.getCase(companyId, id)));
    const isConnect = (item: (typeof items)[number]) => item.asks?.verb === "do" && item.asks.confirmLabel === "I connected it";
    const questions = items.filter((item) => item.asks && !isConnect(item));
    const connects = items.filter(isConnect);
    const begun = items.filter((item) => !item.asks);
    expect(connects.length).toBeGreaterThan(0);
    expect(begun.length).toBeGreaterThan(0);
    const workTaskOf = (item: (typeof items)[number]) => item.tasks.find((link) => link.role === "work")!.taskId;
    const countDone = async () => {
      let total = 0;
      for (const item of begun) total += (await listCommentsForTask(ctx.db, companyId, workTaskOf(item))).filter((comment) => comment.body === SETUP_DONE).length;
      return total;
    };
    const statusesAndWakes = async () =>
      Promise.all(
        begun.map(async (item) => {
          const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, workTaskOf(item)));
          const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, workTaskOf(item)));
          return { status: task!.status, wakes: wakes.length };
        }),
      );
    // Both first tasks read the answers, so they wait in the backlog and nobody is woken for them.
    const held = begun.map(() => ({ status: "backlog", wakes: 0 }));
    expect(await statusesAndWakes()).toEqual(held);
    for (const item of questions) {
      await ctx.services.pipelines.answer(companyId, item.id, { confirmed: true, note: "Mem0, Zep, Letta" }, actor);
      expect(await statusesAndWakes()).toEqual(held);
    }
    for (const [index, item] of connects.entries()) {
      if (close === "declined") await ctx.services.pipelines.answer(companyId, item.id, { declined: true, note: "" }, actor);
      if (close === "resolved") await ctx.services.pipelines.resolve(companyId, item.id, "Connected it.", actor);
      if (close === "signed-in") {
        const [ask] = await ctx.db.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.caseId, item.id)));
        await ctx.services.accessRequests.decide(companyId, ask!.id, { status: "connected" }, actor);
      }
      if (index < connects.length - 1) expect(await statusesAndWakes()).toEqual(held);
    }
    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(fn?.status).toBe("running");
    // Each task moves to todo, and that one change wakes the agent that holds it.
    expect(await statusesAndWakes()).toEqual(begun.map(() => ({ status: "todo", wakes: 1 })));
    // A task that was held gets no setup comment as well: it would say the same thing twice.
    expect(await countDone()).toBe(0);
  };

  /** The Watcher blocked on day one asking for names the person then gave. The last answer starts it. */
  it("starts the function's held tasks when the last answer starts the function", () => setUpAndClose("declined"));
  /** A sign-in closes the last connect item. The function starts on that close, so its tasks start on it too. */
  it("starts the function's held tasks when a sign-in closes the last item", () => setUpAndClose("signed-in"));
  it("starts the function's held tasks when a resolve closes the last item", () => setUpAndClose("resolved"));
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
    for (const row of await ctx.db.select().from(cases).where(eq(cases.companyId, companyId))) texts.push(row.title, row.description ?? "");
    for (const row of await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId))) texts.push(row.title, row.description ?? "");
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
