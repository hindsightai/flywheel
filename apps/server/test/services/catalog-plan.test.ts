import { and, eq } from "drizzle-orm";
import { agents, deliverableTypes, measures, pipelineStages, routines, tasks } from "@hindsight-os/db";
import { WATCH_COMPETITORS, draftPlanOf, findSolution, type SolutionInstantiated } from "@hindsight-os/shared";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { leadOfInstall } from "../support/open-the-plan";
import { ROUTINE_HAS_NO_OWNER, ROUTINE_WAITS_FOR_PLAN } from "../../src/services/routines";

/**
 * Part 9, Task 9.4: a catalog entry hands its lead a draft plan.
 *
 * The install hires only the lead. The lead writes the plan from the draft and the person's answers. The person
 * accepts it. Only then does the lead hire the roles the draft suggests, each by its role key, and the work starts.
 */

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "catalog_plan" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const by = () => ({ kind: "user" as const, id: ctx.operator.id });
const ANSWER = "https://hindsight.vectorize.io. Public sources only. Never name a customer.";
const install = () => ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, answers: { "which-site": ANSWER }, harness: { kind: "fake", model: null } }, by());

async function teamOf(made: SolutionInstantiated) {
  return ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.teamId, made.teamId)));
}

async function stageOwners(made: SolutionInstantiated) {
  const rows = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId)).orderBy(pipelineStages.position);
  const team = await teamOf(made);
  return rows.map((row) => [row.key, team.find((agent) => agent.id === row.ownerAgentId)?.name ?? null]);
}

async function routineOwners(made: SolutionInstantiated) {
  const rows = await ctx.db.select().from(routines).where(eq(routines.businessFunctionId, made.businessFunctionId));
  const team = await teamOf(made);
  return Object.fromEntries(rows.map((row) => [row.name, team.find((agent) => agent.id === row.agentId)?.name ?? null]));
}

describe("the install of a catalog entry", () => {
  it("hires only the lead, and leaves the other roles' stages and routines with no owner", async () => {
    const made = await install();
    expect((await teamOf(made)).map((agent) => agent.name)).toEqual(["Analyst"]);
    expect(made.agentIds).toHaveLength(1);
    expect(await stageOwners(made)).toEqual([
      ["watched", null],
      ["drafted", null],
      ["review", "Analyst"],
      ["published", null],
    ]);
    expect(await routineOwners(made)).toEqual({ "Plan the schedule": "Analyst", "Watch the competitors": null, "Weekly order": "Analyst", "Stale card sweep": "Analyst", "Weekly review": "Analyst" });
  });

  it("files no setup task and no work for any role, only the lead's plan", async () => {
    const made = await install();
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.businessFunctionId, made.businessFunctionId));
    // Each question is a field of the Start form, so none is a task. Nothing blocks, so the lead gets the plan at install.
    expect(rows.map((row) => [row.title, row.assigneeKind])).toEqual([["Write the plan", "agent"]]);
  });

  it("writes the draft plan as revision 1, with the suggested team and each role's key", async () => {
    const made = await install();
    const plan = await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${made.businessFunctionId}/plan`)).json();
    const body = plan.document.currentRevision.body as string;
    expect(body).toBe(draftPlanOf(WATCH_COMPETITORS, { team_name: "Battlecards", function_name: "Battlecards" }));
    expect(body).toContain("- **Watcher** (`watcher`).");
    expect(body).toContain("Suggested charter: You are the Watcher of the Battlecards team.");
    expect(body).toContain("Documentation, changelogs and source code outrank home, pricing and blog pages.");
    expect(plan.acceptedAt).toBeNull();
  });
});

/** UX fixes, Task 2: the task the lead files for the result, a root that names the number it moves. */
async function resultTaskOf(made: SolutionInstantiated, auth: Record<string, string>) {
  const [measure] = await ctx.db.select().from(measures).where(eq(measures.businessFunctionId, made.businessFunctionId));
  const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Deliver: a current card for each competitor", parentTaskId: null, businessFunctionId: made.businessFunctionId, moves: measure!.key }, auth);
  expect(res.status, await res.clone().text()).toBe(201);
  const task = (await res.json()) as { id: string; parentTaskId: string | null };
  expect(task.parentTaskId).toBeNull();
  return task;
}

/**
 * UX fixes, Task 2 (friction item 1b): the plan task is never the default parent of new work.
 *
 * Plan From A Brief 2: the lead filed the work in its "Write the plan" run after the person accepted the plan.
 * Each task named no parent, so PLANFR-4 to PLANFR-12 all hung under PLANFR-3 "Write the plan".
 */
describe("the work the lead files in its plan run", () => {
  async function accepted() {
    const made = await install();
    const lead = await leadOfInstall(ctx, companyId, made, ANSWER);
    await lead.writePlan(await lead.fitted());
    await ctx.services.interactions.accept(companyId, (await (await lead.requestApproval()).json()).id, {}, by());
    return { made, lead };
  }

  it("does not hang a task that names no parent under the plan task", async () => {
    const { made, lead } = await accepted();
    const [measure] = await ctx.db.select().from(measures).where(eq(measures.businessFunctionId, made.businessFunctionId));
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Deliver: a current card for each competitor", businessFunctionId: made.businessFunctionId, moves: measure!.key }, lead.auth);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as { parentTaskId: string | null }).parentTaskId).toBeNull();
  });

  it("hangs work under a parent the lead names", async () => {
    const { made, lead } = await accepted();
    const result = await resultTaskOf(made, lead.auth);
    const card = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Read the Zep pricing page", parentTaskId: result.id }, lead.auth);
    expect(card.status, await card.clone().text()).toBe(201);
    expect(((await card.json()) as { parentTaskId: string | null }).parentTaskId).toBe(result.id);
  });
});

describe("accepting the plan of a catalog team opens the work", () => {
  it("holds every hire and every routine until the person accepts, then hires each role by its key", async () => {
    const made = await install();
    const lead = await leadOfInstall(ctx, companyId, made, ANSWER);
    // The lead's first task is the plan, from the draft and the person's answers.
    expect(lead.planTask).toMatchObject({ assigneeId: lead.lead, status: "todo" });
    expect(lead.planTask.description).toContain(ANSWER);

    // Before the yes: no hire, and no routine runs.
    const early = await lead.hire({ roleKey: "watcher", rationale: "Research is its own job." });
    expect(early.status).toBe(409);
    expect((await early.json()).error.code).toBe("plan_not_accepted");
    const weekly = (await ctx.services.routines.list(companyId)).find((routine) => routine.name === "Weekly order")!;
    const held = await ctx.services.routines.runNow(companyId, weekly.id, by());
    expect(held).toMatchObject({ outcome: "skipped", detail: ROUTINE_WAITS_FOR_PLAN("Battlecards") });
    expect((await teamOf(made)).map((agent) => agent.name)).toEqual(["Analyst"]);

    // The lead fits the draft to the answers, and the person accepts it.
    const draft = await lead.fitted();
    const plan = draft.replace("Which competitors buyers compare us with. The Analyst's research finds them.", "Which of Mem0, Zep and Letta buyers compare us with most often.");
    expect((await lead.writePlan(plan, "The site research found three competitors.")).status).toBe(200);
    const request = await (await lead.requestApproval()).json();
    await ctx.services.interactions.accept(companyId, request.id, {}, by());

    // The Watcher, with the charter the lead wrote. It takes its role's model, effort, skills, stage and routine.
    const charter = "# Watcher\n\nResearch Mem0, Zep and Letta from their documentation and source. Mark what no public page confirms as unverified.";
    const watcherRes = await lead.hire({ roleKey: "watcher", rationale: "Research is its own job.", charter });
    expect(watcherRes.status).toBe(201);
    const watcher = (await watcherRes.json()).agent;
    const [watcherRow] = await ctx.db.select().from(agents).where(eq(agents.id, watcher.id));
    expect(watcherRow).toMatchObject({ name: "Watcher", title: "Watcher", role: "researcher", solutionRoleKey: "watcher", teamId: made.teamId, reportsToAgentId: lead.lead, charter });
    expect(watcherRow!.harness?.config).toMatchObject({ model: "sonnet", effort: "medium" });
    const skills = (await ctx.services.skills.audit(companyId)).filter((row) => row.agentIds.includes(watcher.id)).map((row) => row.slug).sort();
    // The skills of its role. It reads the built-in skills from the organization, so it holds none of them.
    expect(skills).toEqual(["working-in-a-browser", "writing-and-checking-a-battlecard"]);
    // A role that never delegates may not file work for others.
    expect(watcherRow!.permissions.revokedClaims).toEqual(expect.arrayContaining(["delegation:tasks:create"]));

    // The Writer, with no charter: the plan's suggestion is the fallback.
    const writer = (await (await lead.hire({ roleKey: "writer", rationale: "Writes for a seller in a call." })).json()).agent;
    const [writerRow] = await ctx.db.select().from(agents).where(eq(agents.id, writer.id));
    expect(writerRow!.charter).toContain("# Writer");
    expect(writerRow!.charter).toContain("You are the Writer of the Battlecards team. One card per competitor, kept current");
    expect(writerRow!.charter).toContain("## What you own");

    expect(await stageOwners(made)).toEqual([
      ["watched", "Watcher"],
      ["drafted", "Writer"],
      ["review", "Analyst"],
      ["published", "Writer"],
    ]);
    expect(await routineOwners(made)).toEqual({ "Plan the schedule": "Analyst", "Watch the competitors": "Watcher", "Weekly order": "Analyst", "Stale card sweep": "Analyst", "Weekly review": "Analyst" });

    // The routines run now, each on the agent that owns it.
    const watch = (await ctx.services.routines.list(companyId)).find((routine) => routine.name === "Watch the competitors")!;
    const fired = await ctx.services.routines.runNow(companyId, watch.id, by());
    expect(fired.outcome).toBe("materialised");
    const [routineTask] = await ctx.db.select().from(tasks).where(eq(tasks.id, fired.taskId!));
    expect(routineTask).toMatchObject({ assigneeKind: "agent", assigneeId: watcher.id });

    // UX fixes, Task 2: the lead files one task named for the result, then the first task of a process under it.
    const result = await resultTaskOf(made, lead.auth);
    const first = await ctx.request(
      "POST",
      "/api/v1/agents/me/tasks",
      { title: "Check Mem0: the hosted platform and the open source package", description: "Read docs.mem0.ai on each point a buyer chooses between. Separate the two editions.", assigneeAgentId: watcher.id, businessFunctionId: made.businessFunctionId, parentTaskId: result.id },
      lead.auth,
    );
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ assignee: { kind: "agent", id: watcher.id }, businessFunctionId: made.businessFunctionId, parentTaskId: result.id });
  });

  it("gives an unowned routine no task after the yes, until the lead hires its owner", async () => {
    const made = await install();
    const lead = await leadOfInstall(ctx, companyId, made, ANSWER);
    await lead.writePlan(await lead.fitted());
    await ctx.services.interactions.accept(companyId, (await (await lead.requestApproval()).json()).id, {}, by());
    const watch = (await ctx.services.routines.list(companyId)).find((routine) => routine.name === "Watch the competitors")!;
    expect(await ctx.services.routines.runNow(companyId, watch.id, by())).toMatchObject({ outcome: "skipped", detail: ROUTINE_HAS_NO_OWNER });
  });

  it("a role hire keeps the web access its role suggests when the lead has none, and takes the lead's when it has it", async () => {
    const made = await install();
    const lead = await leadOfInstall(ctx, companyId, made, ANSWER);
    await lead.writePlan(await lead.fitted());
    await ctx.services.interactions.accept(companyId, (await (await lead.requestApproval()).json()).id, {}, by());
    const runOn = (webAccess: boolean) => ctx.db.update(agents).set({ harness: { kind: "claude_local", config: { model: "opus", webAccess } } }).where(eq(agents.id, lead.lead));
    const configOf = async (res: Response) => {
      expect(res.status, await res.clone().text()).toBe(201);
      const [row] = await ctx.db.select().from(agents).where(eq(agents.id, ((await res.json()) as { agent: { id: string } }).agent.id));
      return row!.harness?.config;
    };
    await runOn(false);
    expect(await configOf(await lead.hire({ roleKey: "watcher", rationale: "Research is its own job." }))).toMatchObject({ webAccess: true });
    await runOn(true);
    expect(await configOf(await lead.hire({ roleKey: "writer", rationale: "Writes for a seller in a call." }))).toMatchObject({ webAccess: true });
  });

  /** The lead researches before it plans, so the install gives it the web. That grant stays with the lead. */
  it("gives the lead web access when its role asks for none, and a hire of that lead keeps what its own role suggests", async () => {
    const entry = findSolution("answer-support-tickets")!;
    expect(entry.roles.find((role) => role.lead)!.webAccess).toBeUndefined();
    const made = await ctx.services.solutions.instantiate(companyId, entry.key, { name: "Support", variables: {}, harness: { kind: "claude_local", model: null } }, by());
    const lead = await leadOfInstall(ctx, companyId, made);
    const configOf = async (agentId: string) => (await ctx.db.select().from(agents).where(eq(agents.id, agentId)))[0]!.harness?.config;
    expect(await configOf(lead.lead)).toMatchObject({ webAccess: true });
    await lead.writePlan(await lead.fitted());
    await ctx.services.interactions.accept(companyId, (await (await lead.requestApproval()).json()).id, {}, by());
    const hired = async (body: Record<string, unknown>) => {
      const res = await lead.hire(body);
      expect(res.status, await res.clone().text()).toBe(201);
      return configOf(((await res.json()) as { agent: { id: string } }).agent.id);
    };
    expect(await hired({ roleKey: "responder", rationale: "Answers the tickets." })).toMatchObject({ webAccess: false });
    expect(await hired({ role: "general", name: "Helper", rationale: "Sorts the old tickets." })).toMatchObject({ webAccess: false });
  });

  it("refuses a role key the plan does not suggest, and the lead's own", async () => {
    const made = await install();
    const lead = await leadOfInstall(ctx, companyId, made, ANSWER);
    await lead.writePlan(await lead.fitted());
    await ctx.services.interactions.accept(companyId, (await (await lead.requestApproval()).json()).id, {}, by());
    const unknown = await lead.hire({ roleKey: "verifier" });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error.message).toBe("No role called verifier in your team's plan. The plan suggests: watcher, writer.");
    const itself = await lead.hire({ roleKey: "analyst" });
    expect(itself.status).toBe(400);
    expect((await itself.json()).error.message).toBe("The lead is already hired. Give the roleKey of another role in the plan.");
    // A role the plan does not name is hired with no key, and a charter the lead writes.
    const verifier = await lead.hire({ role: "researcher", name: "Claim checker", rationale: "The one who found a claim should not check it.", charter: "# Claim checker\n\nOpen each cited page again." });
    expect(verifier.status).toBe(201);
  });
});
