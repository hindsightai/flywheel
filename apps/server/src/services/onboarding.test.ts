import { eq } from "drizzle-orm";
import { agentApiKeys, companyOnboarding } from "@hindsight-os/db";
import { MANAGER_MONTHLY_BUDGET_CENTS, type Routine } from "@hindsight-os/shared";
import { createCompanyWithChief, createGoal, createProject, createTask, hireAgent, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { REFRESH_EVERY_MINUTES, REFRESH_PERIOD_HOURS } from "./onboarding";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompanyWithChief(ctx, { name: "Acme Video", slug: "acme-video", description: "Short videos." })).id;
});
afterAll(() => ctx.close());

/** The operator's Finish, as the wizard and `test-drive` send it: no body at all. */
const onboard = (body?: Record<string, unknown>) => ctx.request("POST", `/api/v1/companies/${companyId}/onboarding`, body);
const items = async (path: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}${path}`)).json()) as { items: Record<string, unknown>[] }).items;
const thread = async (taskId: string) =>
  (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/thread`)).json()) as {
    items: { type: string; comment?: { body: string; author: { kind: string; id: string } }; activity?: { kind: string } }[];
  };

describe("POST /companies/{id}/onboarding", () => {
  /**
   * The Chief of Staff arrives with the company, not with Finish. A company without her opens on a redirect and
   * can never be given an objective, and the Boss found three of them: one from an abandoned wizard, one built
   * through the API, and one from a script. So every path that makes a company hires her, and Finish is left with
   * the one thing it alone knows — the harness the Boss picked.
   */
  it("already has her by the time Finish arrives, and Finish settles the harness the Boss picked", async () => {
    const res = await onboard({ harness: { kind: "fake" } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.changed).toBe(false);
    expect(body.chief).toMatchObject({ name: "Chief", role: "chief_of_staff", title: "Chief of Staff", status: "active", reportsToAgentId: null, harness: { kind: "fake" } });
    expect(body.chief.charter).toContain("# Chief of Staff of Acme Video");
    // Her standing key was handed over once, when the company was made. Finish does not mint a second one.
    expect(body.chief.apiKey).toBeUndefined();
    // D11: no timer during the orientation; the role's heartbeat is turned on when the team is approved.
    // Two minutes, not zero: a Chief with no clock posted the tree and then scheduled no wake, and the company
    // froze with nothing pending. Her own timer is what carries the orientation forward.
    expect(body.chief.heartbeat).toMatchObject({ intervalSec: 120, enabled: true });
    // Her own preset, the way a supervisor hire gets its own.
    expect(await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${body.chief.id}/trust`)).json()).toMatchObject({ preset: "chief_of_staff" });

    // The company is her and the conversation, nothing else.
    expect((await items("/agents")).map((a) => a.role)).toEqual(["chief_of_staff"]);
    expect(await items("/goals")).toHaveLength(0);
    expect(await items("/projects")).toHaveLength(0);
    /*
     * The conversation is a task, and it is not on the task list.
     *
     * A chat is held as a task because everything here is, and it opens `in_review` because the work is with a
     * person. The board then carried a card titled "Chief of Staff" in the IN REVIEW lane on every company for
     * the life of the company. It is read on its own page, so the list leaves it out, as the inbox already did.
     */
    expect(await items("/tasks")).toHaveLength(0);
    const conversation = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${body.conversationTaskId}`)).json();
    expect(conversation).toMatchObject({ id: body.conversationTaskId, title: "Chief of Staff", status: "in_review", projectId: null, goalId: null, assignee: { kind: "agent", id: body.chief.id } });

    // Her greeting, four paragraphs as four comments, in order, and the thread's `created` row beside them.
    const { items: threadItems } = await thread(body.conversationTaskId);
    const comments = threadItems.filter((i) => i.type === "comment");
    expect(comments).toHaveLength(4);
    expect(comments[0]?.comment?.body).toMatch(/^Hi, Boss\. I'm your chief of staff\. You can call me Chief\./);
    // The starters are buttons on the page, so the greeting does not name them as well.
    expect(comments[3]?.comment?.body).toContain("Pick one below");
    for (const c of comments) expect(c.comment?.author).toEqual({ kind: "agent", id: body.chief.id });
    expect(threadItems.filter((i) => i.type === "activity").map((i) => i.activity?.kind)).toEqual(["created"]);

    // D1: the Boss speaks first, so nothing woke her.
    expect(await wakesFor(ctx, companyId, body.chief.id)).toHaveLength(0);
    // The orientation starts at `objective`, on her and the conversation.
    expect(await ctx.services.orientation.find(companyId)).toMatchObject({ stage: "objective", chiefAgentId: body.chief.id, conversationTaskId: body.conversationTaskId });
    // And the conversation is hers with the operator, waiting on them.
    const [row] = await ctx.db.select().from(companyOnboarding).where(eq(companyOnboarding.companyId, companyId));
    expect(row).toMatchObject({ chiefAgentId: body.chief.id, conversationTaskId: body.conversationTaskId, ceoAgentId: null, goalId: null, projectId: null, taskId: null, harnessKind: "fake" });
  });

  it("asks for nothing: a company made with no harness named takes the one the instance recommends", async () => {
    const res = await onboard();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.chief).toMatchObject({ name: "Chief", harness: { kind: "fake" } });
    const keys = await ctx.db.select().from(agentApiKeys).where(eq(agentApiKeys.agentId, body.chief.id));
    expect(keys).toHaveLength(1);
  });

  it("uses the model the wizard connected", async () => {
    const body = await (await onboard({ harness: { kind: "fake", model: "fast" } })).json();
    expect(body.chief.harness).toMatchObject({ kind: "fake", config: { model: "fast" } });
  });

  /**
   * The harness the wizard picks replaces the one the Chief was hired with, so it has to carry her role's
   * capabilities over. It did not. On Harbourline Safety the Chief could not open an RNLI page, raised an access
   * request for web reading, and the company stopped for five hours on a switch her role says starts on. Three of
   * the four Chiefs on that instance held the same empty config.
   */
  it("keeps the Chief's web reading on when Finish writes the harness the Boss picked", async () => {
    const body = await (await onboard({ harness: { kind: "claude_local", model: "opus" } })).json();
    expect(body.chief.harness).toMatchObject({ kind: "claude_local", config: { model: "opus", webAccess: true } });
  });

  it("repeats idempotently: every Finish is 200 with the same ids, no key, and nothing new", async () => {
    const first = await (await onboard()).json();
    const res = await onboard();
    expect(res.status).toBe(200);
    const second = await res.json();
    expect(second.changed).toBe(false);
    expect(second.chief.id).toBe(first.chief.id);
    expect(second.chief.apiKey).toBeUndefined();
    expect(second.conversationTaskId).toBe(first.conversationTaskId);
    expect(second.ceo).toBeUndefined();
    expect(await items("/agents")).toHaveLength(1);
    // The Chief's conversation is a task and is deliberately not on the task list.
    expect(await items("/tasks")).toHaveLength(0);
    expect((await thread(first.conversationTaskId)).items.filter((i) => i.type === "comment")).toHaveLength(4);
  });

  it("two Finish clicks at once onboard the company once", async () => {
    const [a, b] = await Promise.all([onboard(), onboard()]);
    const bodies = await Promise.all([a.json(), b.json()]);
    // She was hired when the company was made, so neither click hires anybody.
    expect(bodies.map((x: { changed: boolean }) => x.changed)).toEqual([false, false]);
    expect(new Set(bodies.map((x: { chief: { id: string } }) => x.chief.id)).size).toBe(1);
    expect(await items("/agents")).toHaveLength(1);
  });

  it("grants the Chief the supervising skill, as a supervisor hire is granted it", async () => {
    const body = await (await onboard()).json();
    const skills = await items(`/agents/${body.chief.id}/skills`);
    expect(skills.map((s) => s.slug)).toContain("supervising-the-company");
    expect(skills.map((s) => s.slug)).toContain("writing-okrs"); // P10b: how she writes a number that is not a guess
  });

  /**
   * P10b Task 11: the habit that keeps the board honest. Nothing in the company notices when a fact it believes
   * changes, so the Chief re-checks them once a week — hers, one at a time, and created exactly once.
   */
  it("gives the Chief a daily refresh of the findings, and a repeat Finish creates no second one", async () => {
    const list = async () => (await items("/routines")) as unknown as Routine[];
    const body = await (await onboard()).json();
    const all = await list();
    expect(all).toHaveLength(1);
    const [routine] = all;
    expect(routine).toMatchObject({
      name: "Refresh the findings",
      description: "Re-check what the company believes against its sources.",
      taskTitle: "Refresh the findings ({date})",
      agentId: body.chief.id,
      agentName: "Chief",
      projectId: null,
      goalId: null,
      priority: 1,
      enabled: true,
      // One open refresh at a time: a day she did not get to it is not a reason to stack a second.
      skipWhenOpen: true,
      lastRun: null,
      revisionCount: 1,
    });
    // The instructions name the two calls the job is made of, so a run that changes nothing still ends cleanly.
    expect(routine?.instructions).toContain("`record_fact`");
    expect(routine?.instructions).toContain("`supersedes`");
    expect(routine?.instructions).toContain("If nothing changed, say nothing and end the run.");
    expect(routine?.triggers).toHaveLength(1);
    /**
     * One day, not seven. It used to fire weekly and re-check facts older than seven days, which was inert twice
     * over: a company here is finished in hours or days, so it never fired once in its life.
     */
    expect(routine?.triggers[0]).toMatchObject({ kind: "schedule", enabled: true, schedule: { kind: "interval", everyMinutes: REFRESH_EVERY_MINUTES }, lastFiredAt: null, publicId: null });
    // The one number both halves are read from, so the cadence and the age threshold cannot drift apart again.
    expect(routine?.instructions).toContain(`older than ${REFRESH_PERIOD_HOURS} hours`);
    // A period out, not now: on the day she is hired there is nothing old enough to re-read.
    expect(new Date(routine?.nextDueAt ?? 0).getTime()).toBeGreaterThan(Date.now() + (REFRESH_PERIOD_HOURS - 1) * 3600_000);
    // And nothing has been materialised yet, so the company is still her and the conversation.
    // The Chief's conversation is a task and is deliberately not on the task list.
    expect(await items("/tasks")).toHaveLength(0);

    expect((await onboard()).status).toBe(200);
    expect(await list()).toHaveLength(1);
  });

  /** The Manager level: every company starts with a small monthly budget and a hard stop, so a Boss who steps away comes back to a bill with a ceiling. */
  it("gives the company a $25 monthly budget with a hard stop, once, and the overview's HUD reads it", async () => {
    const policies = async () => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/budgets`)).json()).policies as Record<string, unknown>[]);
    // Written when the company was made, with the Chief of Staff, so the Boss is covered from the first run.
    const after = await policies();
    expect(after).toHaveLength(1);
    expect(MANAGER_MONTHLY_BUDGET_CENTS).toBe(2500);
    expect(after[0]).toMatchObject({ scopeKind: "company", scopeId: companyId, windowKind: "month", amountCents: 2500, warnPercent: 80, hardStopEnabled: true, unpricedUsagePolicy: "allow", isActive: true });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/overview`)).json()).budgetMonthCents).toBe(2500);
    // A repeat Finish writes no second one.
    expect((await onboard()).status).toBe(200);
    expect(await policies()).toHaveLength(1);
  });

  it("leaves a monthly budget the Boss changed before Finish exactly as they set it", async () => {
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/budgets`, { scopeKind: "company", scopeId: companyId, windowKind: "month", amountCents: 50_000, hardStopEnabled: false })).status).toBe(200);
    expect((await onboard()).status).toBe(200);
    const policies = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/budgets`)).json()).policies as Record<string, unknown>[];
    expect(policies).toHaveLength(1);
    expect(policies[0]).toMatchObject({ amountCents: 50_000, hardStopEnabled: false });
  });

  it("a comment from the operator on the conversation wakes the Chief with reason commented", async () => {
    const body = await (await onboard()).json();
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${body.conversationTaskId}/comments`, { body: "Use LinkedIn to advance my career" });
    expect(res.status).toBe(201);
    const wakes = await wakesFor(ctx, companyId, body.chief.id);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ reason: "commented", taskId: body.conversationTaskId });
  });

  /** D8: a company onboarded before P10a has a CEO, a goal, the Onboarding project and ONB-1; its repeat still answers with them. */
  it("repeats a company onboarded before the Chief with what it was given then", async () => {
    // A database from before P10a: a CEO and no Chief of Staff. The record this company was born with is removed
    // first, because that shape cannot be reached through the API any more.
    await ctx.db.delete(companyOnboarding).where(eq(companyOnboarding.companyId, companyId));
    const ceo = (await hireAgent(ctx, companyId, { role: "ceo", name: "CEO" })) as { id: string };
    const goal = (await createGoal(ctx, companyId, { title: "Get Acme Video running", owner: { kind: "agent", id: ceo.id } })) as { id: string };
    const project = (await createProject(ctx, companyId, { key: "ONB", name: "Onboarding", goalId: goal.id })) as { id: string };
    const task = (await createTask(ctx, companyId, { title: "Getting started", status: "todo", projectId: project.id, assignee: { kind: "agent", id: ceo.id } })) as { id: string };
    await ctx.db.insert(companyOnboarding).values({ companyId, ceoAgentId: ceo.id, goalId: goal.id, projectId: project.id, taskId: task.id, harnessKind: "fake" });
    const res = await onboard();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ changed: false, ceo: { id: ceo.id }, goal: { id: goal.id }, project: { id: project.id }, task: { id: task.id } });
    expect(body.chief).toBeUndefined();
    // Nothing new was hired for it: the Chief of Staff the company was made with, and the CEO of the old shape.
    expect((await items("/agents")).map((a) => a.role).sort()).toEqual(["ceo", "chief_of_staff"]);
  });

  it("rejects a harness no adapter on this instance can run, and an unknown company is 404", async () => {
    const res = await onboard({ harness: { kind: "cursor" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.details.fields[0].path).toBe("harness.kind");
    // The rejected call changed nothing: the Chief of Staff the company was made with keeps the harness she had.
    const agents = await items("/agents");
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ role: "chief_of_staff", harness: { kind: "fake" } });
    expect((await ctx.request("POST", `/api/v1/companies/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50/onboarding`)).status).toBe(404);
  });
});
