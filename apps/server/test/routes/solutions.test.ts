import * as catalog from "@hindsightai/skills-catalog";
import { fileURLToPath } from "node:url";
import { defaultBankId } from "../../src/slots/defaults";
import { and, eq } from "drizzle-orm";
import { accessRequests, agents, agentWakeupRequests, packageProvisioningIntents, packageInstallations, businessFunctions, deliverableTypes, documentRevisions, documents, measures, northStars, pipelineStages, pipelines, routines, rules, taskInteractions, tasks, teams } from "@hindsightai/db";
import { MeasureDefine, RUN_A_YOUTUBE_CHANNEL, SOLUTIONS, STANDARD_GUARDRAILS } from "@hindsightai/shared";
import { aSandboxEnvironment, createCompany, createTeam, UNKNOWN_ID } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { purposeOfPlan } from "../../src/services/team-banks";
import { openThePlan, seedPlan } from "../support/open-the-plan";
import { HOLDING_JOB, holdTheStart, withEntry } from "../support/held-start";
import { isConnectRequest, setupRequestsOf } from "../support/setup-requests";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Its own database: one pick is a single transaction of some forty statements, and it holds the company
  // row lock across every one of them. A suite sharing the database would stall on its own `reset()`
  // truncate while that lock is held, and the failure reads as an unrelated timeout.
  // Legacy fixture for plan-first catalog contracts and provisioning.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "solutionroutes" });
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

it("refuses a default install when the package requires a different execution target", async () => {
  const path = fileURLToPath(new URL("../fixtures/catalog-packages/frameforge/scene-workshop", import.meta.url));
  const release = await catalog.readPackage(path, 1);
  const resolver = vi.spyOn(catalog, "shippedPackage").mockReturnValue(release);
  try {
    const result = await instantiate({}, companyId, release.definition.key);
    expect(result.res.status).toBe(400);
    expect(result.body.error.message).toMatch(/requires kind=remote/);
    expect(await ctx.db.select().from(businessFunctions)).toHaveLength(0);
  } finally {
    resolver.mockRestore();
  }
});

it.each([false, true])("installs an independent GPU package through preview and apply (attach=%s)", async attach => {
  const path = fileURLToPath(new URL("../fixtures/catalog-packages/frameforge/scene-workshop", import.meta.url));
  const release = await catalog.readPackage(path, 1);
  const resolver = vi.spyOn(catalog, "shippedPackage").mockReturnValue(release);
  try {
    const worker = await aSandboxEnvironment(ctx, companyId, {config:{token:{secretKey:"FAKE_TOKEN"},gpu:true,arch:"x64",platform:"linux"}});
    const team = attach ? await createTeam(ctx, companyId) : null;
    const request = {companyId, releaseId:release.manifest.id, targets:{blender:worker.id}, ...(team ? {teamId:team.id} : {})};
    const previewResponse = await ctx.request("POST", "/api/v1/solutions/preview", request);
    const preview = await previewResponse.json();
    expect(previewResponse.status, JSON.stringify(preview)).toBe(200);
    expect(preview.blockingIssues).toEqual([]);
    expect(preview.paidResources).toContain("worker-account");
    expect(await ctx.db.select().from(packageInstallations)).toHaveLength(0);
    const applied = await ctx.request("POST", "/api/v1/solutions/apply", {...request,previewDigest:preview.digest,requestKey:"scene-fixture",input:{name:"Studio",variables:{}}});
    const result = await applied.json();
    expect(applied.status, JSON.stringify(result)).toBe(201);
    if (team) expect(result.teamId).toBe(team.id);
    const intents = await ctx.db.select().from(packageProvisioningIntents);
    expect(intents.map(row => row.artifactId).sort()).toEqual(["scene","worker"]);
    expect(intents.every(row => row.targetId === worker.id)).toBe(true);
    expect((await ctx.db.select().from(packageInstallations))[0]?.businessFunctionId).toBe(result.businessFunctionId);
  } finally {
    resolver.mockRestore();
  }
});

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
    expect(items).toHaveLength(18);
    expect(items.find(item => item.catalogPackageId === "pilot/video-production")).toMatchObject({
      key: "video-production", roleCount: 1, routineCount: 2, tools: [],
    });
    for (const item of items.filter(item => !item.catalogPackageId)) expect(Object.keys(item).sort()).toEqual(["behavesLike", "category", "key", "measures", "name", "oneLine", "roleCount", "routineCount", "tools"]);
    expect(items[0]).toEqual({ key: "run-a-youtube-channel", name: "Run a YouTube channel", oneLine: RUN_A_YOUTUBE_CHANNEL.identity.oneLine, category: "marketing", behavesLike: "artifact", roleCount: 5, routineCount: 2, measures: ["Video views", "Average percentage viewed", "Video likes", "Video comments", "Channel daily views"], tools: ["youtube", "vimeo", "wistia"] });
    expect(items.find((item) => item.key === "order-to-cash")).toEqual({ key: "order-to-cash", name: "Turn orders into cash", oneLine: SOLUTIONS["order-to-cash"]!.identity.oneLine, category: "finance", behavesLike: "case", roleCount: 2, routineCount: 4, measures: ["Invoices approved with no change", "Median days from deal creation to closure", "Amount outstanding", "Cash received"], tools: ["hubspot", "salesforce", "pipedrive", "mercury", "attio"] });
    // The six chips the catalog draws. Every card sits behind one of them, except the card for any work.
    expect(new Set(items.map((item) => item.category))).toEqual(new Set(["marketing", "support", "finance", "people", "sales", "research", "general"]));
    expect(items.at(-1)).toEqual({ key: "start-from-nothing", name: "Build your own", oneLine: expect.any(String), category: "general", behavesLike: "artifact", roleCount: 1, routineCount: 0, measures: [], tools: [] });
  });

  it("reads one entry with its work-memory suggestion, and answers 404 for a key nothing declares", async () => {
    const res = await ctx.request("GET", "/api/v1/solutions/run-a-youtube-channel");
    expect(res.status).toBe(200);
    const solution = await res.json();
    expect(solution.catalogPackageId).toBe("hindsight/run-a-youtube-channel");
    expect(Object.keys(solution).sort()).toEqual(["behavesLike", "catalogPackageId", "dashboard", "deliveries", "documents", "finalEvidence", "firstOutputWithin", "gettingStarted", "identity", "key", "knowledge", "northStar", "outputs", "pacing", "produces", "promises", "reports", "roles", "routines", "rules", "similarWork", "skills", "startingWork", "steps", "suggestedRoutines", "tracks"]);
    expect(solution.finalEvidence).toMatchObject([{
      typeKey: "short-video", stageKey: "upload", key: "upload-check",
      definition: { reporter: "stage_owner", requireApproval: true, acceptedValues: { visibility: "public" } },
    }]);
    expect((await ctx.request("GET", "/api/v1/solutions/run-a-tv-channel")).status).toBe(404);
  });
});

describe("POST .../solutions/{key}/instantiate", () => {
  it("answers 201 with the ids of everything it made", async () => {
    const { res, body } = await instantiate({ name: "Example channel" });
    expect(res.status).toBe(201);
    // Task 9.4: only the lead. The lead hires the rest after the person accepts the plan.
    expect(body.agentIds).toHaveLength(1);
    expect(body.routineIds).toHaveLength(2);
    expect(body.documentIds).toHaveLength(5);
    // The sign-in, which holds nothing, and the lead's plan task. The questions are fields of the Start form. No other work starts before the plan.
    expect(body.taskIds).toHaveLength(2);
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
      status: "running",
      traits: { reviewableOutput: true, owedToAPerson: true, hasStages: true, waitsOutside: false, hasWindow: false, hasArms: false, manyInstances: false },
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
const bankOf = (installed: { teamId: string; teamSlug: string }) => defaultBankId("acme", installed.teamSlug, installed.teamId);

/** Part A: an install makes the bank of its team. */
describe("the bank of an installed team", () => {
  it("an install makes the team's bank", async () => {
    const { res, body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    expect(res.status).toBe(201);
    expect(ctx.hindsight.banks.has(bankOf(body))).toBe(true);
  });

  it("the team bank's reflect mission is the purpose in the team's plan", async () => {
    const { body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    const fn = await ctx.db.query.businessFunctions.findFirst({ where: (t, { eq: is }) => is(t.id, body.businessFunctionId) });
    const mission = () => ctx.hindsight.banks.get(bankOf(body))?.reflectMission;
    const waitFor = async (text: string) => {
      const deadline = Date.now() + 2000;
      while (mission() !== text && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    };
    // The install writes no plan, so the bank starts with no purpose.
    expect(mission()).toBe("");
    // The first write of the plan gives the bank its purpose.
    const first = "# Plan\n\n## What we are trying to achieve\n\nSellers answer each competitor question with a claim that holds up.\n";
    expect(purposeOfPlan(first, null)).toBe("Sellers answer each competitor question with a claim that holds up.");
    const plan = await seedPlan(ctx, companyId, fn!.pipelineId!, first);
    await waitFor("Sellers answer each competitor question with a claim that holds up.");
    expect(mission()).toBe("Sellers answer each competitor question with a claim that holds up.");
    // A plan revision gives the bank the new purpose.
    const revised = first.replace("Sellers answer each competitor question with a claim that holds up.", "Win every deal against the two largest rivals.");
    await ctx.services.documents.revise(companyId, plan.id, { body: revised, summary: "The person narrowed the purpose." }, { kind: "user", id: ctx.operator.id });
    await waitFor("Win every deal against the two largest rivals.");
    expect(mission()).toBe("Win every deal against the two largest rivals.");
  });

  it("the team bank's reflect mission is the north star, else the first paragraph, for a plan with no purpose heading", async () => {
    const { body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    const fn = await ctx.db.query.businessFunctions.findFirst({ where: (t, { eq: is }) => is(t.id, body.businessFunctionId) });
    const plan = await seedPlan(ctx, companyId, fn!.pipelineId!);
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
    await ctx.services.northStars.set(companyId, body.businessFunctionId, { statement: "Sales teams read a card before each call.", body: null, measureKeys: ["cards-read"] }, { kind: "user", id: ctx.operator.id });
    await ctx.services.documents.revise(companyId, plan.id, { body: `${other}\n`, summary: "The north star is set." }, by);
    await waitFor("Sales teams read a card before each call.");
    expect(mission()).toBe("Sales teams read a card before each call.");
  });

  it("a second team's install goes into its own bank", async () => {
    const one = (await instantiate({ name: "Battlecards" }, companyId, "watch-competitors")).body;
    const two = (await instantiate({ name: "Channel" }, companyId, "run-a-youtube-channel")).body;
    expect(bankOf(two)).not.toBe(bankOf(one));
    expect(ctx.hindsight.banks.has(bankOf(one))).toBe(true);
    expect(ctx.hindsight.banks.has(bankOf(two))).toBe(true);
  });

  it("a Hindsight failure is logged, and the install stands", async () => {
    ctx.hindsight.setUnreachable("timeout");
    let installed: { teamId: string; teamSlug: string };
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
    const old = await ctx.services.tasks.create(companyId, { title: "Battlecards", description: "The team's standing work.", status: "backlog", priority: 0, assignee: null, parentTaskId: null, dueDate: null, businessFunctionId: made.businessFunctionId }, { kind: "user", id: ctx.operator.id });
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
   * No connect task holds the start, so the lead has the plan task from the install. Each connect task then closes
   * one of three ways, and no close gives the lead a second plan task.
   */
  type Close = "declined" | "signed-in" | "confirmed";
  const setUpAndClose = async (close: Close) => {
    // Watch competitors has no read slot, so its setup has no connect task. Answer support tickets has two.
    const { body: made } = await instantiate({ name: "Support" }, companyId, "answer-support-tickets");
    const base = `/api/v1/companies/${companyId}`;
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    // The help desk and email. Neither holds the start.
    expect(owed.map(({ request }) => [isConnectRequest(request), request.payload.optional])).toEqual([[true, true], [true, true]]);
    const functionStatus = async () => (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId)))[0]?.status;
    // Task 9.4: no role has work before the plan. The install gives the lead one task: write the plan.
    const planTasks = async () => {
      const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, made.businessFunctionId), eq(tasks.assigneeKind, "agent")));
      return Promise.all(rows.map(async (task) => ({ title: task.title, status: task.status, wakes: (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id))).length })));
    };
    const started = [{ title: "Write the plan", status: "todo", wakes: 1 }];
    expect(await functionStatus()).toBe("running");
    expect(await planTasks()).toEqual(started);
    for (const { request, task } of owed) {
      if (close === "declined") expect((await ctx.request("POST", `${base}/interactions/${request.id}/reject`, { reason: "" })).status).toBe(200);
      if (close === "confirmed") expect((await ctx.request("POST", `${base}/interactions/${request.id}/accept`, { note: "Connected it." })).status).toBe(200);
      if (close === "signed-in") {
        const [ask] = await ctx.db.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.taskId, task.id)));
        await ctx.services.accessRequests.decide(companyId, ask!.id, { status: "connected" }, { kind: "user", id: ctx.operator.id });
      }
      expect(await planTasks()).toEqual(started);
    }
    expect(await functionStatus()).toBe("running");
    // Every setup task is done, and nothing is still owed.
    expect(await setupRequestsOf(ctx, companyId, made.businessFunctionId)).toEqual([]);
    for (const { task } of owed) expect((await ctx.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]?.status, task.title).toBe("done");
  };

  it("gives the lead the plan task at install, and no second one when each connect task is declined", () => setUpAndClose("declined"));
  it("gives the lead the plan task at install, and no second one when a sign-in closes each connect task", () => setUpAndClose("signed-in"));
  it("gives the lead the plan task at install, and no second one when the person confirms each connect task", () => setUpAndClose("confirmed"));

  /** Run five: the answers document held "Save the answer". The person's words are what it holds. */
  it("writes the person's words for a start answer and a job into the answers document the agents read", () => withEntry(holdTheStart("watch-competitors"), async () => {
    // The Start form sends the site and the competitors. The job in this copy is a setup task the person closes in words.
    const words = ["The site is the right one.", "https://mem0.ai https://zep.ai", "https://hindsight.vectorize.io"];
    const { body: made } = await instantiate({ name: "Battlecards", answers: { "your-site": words[2], "competitors-sites": words[1] } }, companyId, "watch-competitors");
    const base = `/api/v1/companies/${companyId}`;
    const questions = (await setupRequestsOf(ctx, companyId, made.businessFunctionId)).filter(({ request }) => !isConnectRequest(request));
    expect(questions.map(({ request }) => [request.title, request.kind])).toEqual([[HOLDING_JOB.title, "confirmation"]]);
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
    // Only an entry that asks what the team should do needs the boss's words.
    const { res } = await instantiate({ name: "Battlecards", ...(SOLUTIONS[key]!.startingWork.asksWhatToDo ? { want: "Sort the mail each morning." } : {}) }, companyId, key);
    expect(res.status).toBe(201);
    expect(await textsLeft()).toEqual([]);
  }, 60_000);

  it("names the team once in the lead's charter", async () => {
    const { body } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
    const [lead] = await ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, body.agentIds[0])));
    const [team] = await ctx.db.select().from(teams).where(eq(teams.id, body.teamId));
    expect(team?.name).toBe("Sales team");
    expect(lead?.charter).toContain(`# Analyst\n\nYou are the Analyst for ${team!.name}.`);
  });
});

/**
 * Part 6, Task 6.1: start from nothing.
 *
 * One agent, an empty plan, the standard guardrails and the hold on each deliverable. The sentence the person writes on the
 * Start form is in the lead's first task.
 */
describe("start from nothing", () => {
  const FIRST_TASK = "Read every page of our help center and list the pages that contradict each other. Spend no money.";

  it("installs one lead, the empty plan, the standard guardrails, the hold on each deliverable, and nothing else", async () => {
    const { res, body } = await instantiate({ name: "From nothing", want: FIRST_TASK }, companyId, "start-from-nothing");
    expect(res.status).toBe(201);
    expect(body.agentIds).toHaveLength(1);
    expect(body.routineIds).toEqual([]);
    expect(body.measureIds).toEqual([]);
    expect(body.kpiIds).toEqual([]);
    expect(body.ruleIds).toHaveLength(STANDARD_GUARDRAILS.length + 1);
    // The one task is the lead's: write the plan. Nothing waits for the person.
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

    // No plan document: the lead's first write_plan makes it.
    expect(await ctx.db.select().from(documents).where(and(eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, body.pipelineId), eq(documents.key, "plan")))).toEqual([]);

    expect(await setupRequestsOf(ctx, companyId, body.businessFunctionId)).toEqual([]);
  });

  it("lets the lead hire", async () => {
    const { body } = await instantiate({ name: "From nothing", want: FIRST_TASK }, companyId, "start-from-nothing");
    const trust = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${body.agentIds[0]}/trust`)).json();
    expect(trust.canAssignTasks).toBe(true);
  });

  it("gives the lead the person's sentence in its first task, at install", async () => {
    const { body } = await instantiate({ name: "From nothing", want: FIRST_TASK }, companyId, "start-from-nothing");

    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, body.businessFunctionId));
    expect(fn?.status).toBe("running");
    const first = await ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, body.businessFunctionId), eq(tasks.assigneeKind, "agent")));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ title: "Write the plan", assigneeId: body.agentIds[0], status: "todo" });
    expect(first[0]?.description).toContain(FIRST_TASK);
    expect(await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, first[0]!.id))).toHaveLength(1);
  });
});

describe("portable package installation", () => {
  const releaseId = "hindsight/answer-support-tickets";
  const post = (path: string, body: unknown) => ctx.request("POST", "/api/v1/solutions/" + path, body);
  it("previews without writing and replays concurrent apply requests to one installation", async () => {
    const {packageInstallations, packageInstallationRevisions} = await import("@hindsightai/db");
    const input = {releaseId, companyId};
    const preview = await post("preview", input);
    expect(preview.status).toBe(200);
    const {digest} = await preview.json();
    expect(await ctx.db.select().from(teams)).toHaveLength(0);
    const apply = {...input,previewDigest:digest,requestKey:"concurrent-install"};
    const replies = await Promise.all([post("apply", apply),post("apply", apply)]);
    expect(replies.map(res => res.status)).toEqual([201,201]);
    const [first, second] = await Promise.all(replies.map(res => res.json()));
    expect(first).toEqual(second);
    expect(await ctx.db.select().from(packageInstallations)).toHaveLength(1);
    expect(await ctx.db.select().from(packageInstallationRevisions)).toHaveLength(1);
    expect((await post("apply",{...apply,input:{name:"conflicting"}})).status).toBe(409);
  });
  it("replays the original result after a first-run reply is lost and the client refreshes its preview", async () => {
    await ctx.reset();
    const initial = await (await post("preview",{releaseId})).json();
    const request = {releaseId,requestKey:"lost-first-reply"};
    const first = await post("apply",{...request,previewDigest:initial.digest});
    expect(first.status).toBe(201);
    const original = await first.json();
    const refreshed = await (await post("preview",{releaseId})).json();
    expect(refreshed.digest).not.toBe(initial.digest);
    const replay = await post("apply",{...request,previewDigest:refreshed.digest});
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual(original);
    expect(await ctx.db.select().from(teams)).toHaveLength(1);
  });
  it("rejects a stale first-run preview without leaving an organization", async () => {
    await ctx.reset();
    const {companies} = await import("@hindsightai/db");
    expect((await post("preview",{releaseId})).status).toBe(200);
    expect(await ctx.db.select().from(companies)).toHaveLength(0);
    expect((await post("apply",{releaseId,requestKey:"stale",previewDigest:"a".repeat(64)})).status).toBe(409);
    expect(await ctx.db.select().from(companies)).toHaveLength(0);
  });
});
