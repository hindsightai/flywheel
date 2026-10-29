import type { Company, KeyResult, Project } from "@hindsight-os/shared";
import { asAgent, boundAgent, createCompany, createGoal, hireAgent, startRun, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const open = (token: string, body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/projects", body, asAgent(token));

/**
 * P10c R13: what an agent has to send now — a deliverable named as a thing, a start, and an end. Every case below
 * that is not about the three fields themselves spreads this, because a project without them is not openable.
 */
const bounded = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ deliverable: "A live channel and video one", startDate: "2026-10-24", targetDate: "2026-11-21", scheduleKind: "by_date", ...over });

async function opened(token: string, body: Record<string, unknown>): Promise<Project> {
  const res = await open(token, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Project;
}

const listProjects = async (companyId: string): Promise<Project[]> =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/projects`)).json()) as { items: Project[] }).items;

/** A company, one hire and its standing key: every case below opens a project through that agent's own door. */
async function anAgentWithAKey(companyBody?: Record<string, unknown>) {
  const company = companyBody ? await createCompany(ctx, companyBody) : await createCompany(ctx);
  const agent = (await hireAgent(ctx, company.id, { role: "general", name: "Ada Vance" })) as { id: string; apiKey: { token: string } };
  return { company, agent, token: agent.apiKey.token };
}

/** One goal of this company with one number on it, written the way the product writes one: the Boss as its basis. */
async function aKeyResult(companyId: string): Promise<{ goal: { id: string }; keyResult: KeyResult }> {
  const goal = (await createGoal(ctx, companyId, { title: "Grow the channel" })) as { id: string };
  const keyResult = await ctx.services.keyResults.create(companyId, goal.id, {
    metric: "Subscribers",
    unit: "count",
    current: 0,
    target: 1000,
    dueDate: "2027-04-01",
    kind: "lagging",
    direction: "at_least",
    basis: { kind: "boss", id: null, note: "The Boss said so" },
    measurement: { kind: "boss", cadence: "weekly", connectionId: null },
  });
  return { goal, keyResult };
}

/** A key result in another company, so a test can name one that is real and is not this company's. */
async function aKeyResultElsewhere(): Promise<KeyResult> {
  const other = await createCompany(ctx, { name: "Other Co", slug: "other-co" });
  const goal = (await createGoal(ctx, other.id, { title: "Grow somewhere else" })) as { id: string };
  return ctx.services.keyResults.create(other.id, goal.id, {
    metric: "Subscribers",
    unit: "count",
    current: 0,
    target: 1000,
    dueDate: "2027-04-01",
    kind: "lagging",
    direction: "at_least",
    basis: { kind: "boss", id: null, note: "The Boss said so" },
    measurement: { kind: "boss", cadence: "weekly", connectionId: null },
  });
}

describe("an agent opens a project for the work that moves one key result", () => {
  it("opens it against a key result, leads it itself, and derives the letter key from the name", async () => {
    const { company, agent, token } = await anAgentWithAKey();
    const { goal, keyResult } = await aKeyResult(company.id);

    const project = await opened(token, bounded({ name: "Thumbnail and Title Lead", goalId: goal.id, keyResultId: keyResult.id }));
    expect(project).toMatchObject({
      companyId: company.id,
      key: "TTL",
      name: "Thumbnail and Title Lead",
      summary: "",
      status: "planned",
      goalId: goal.id,
      keyResultId: keyResult.id,
      lead: { kind: "agent", id: agent.id },
      nextTaskNumber: 1,
    });

    // It is the company's project, and the number it moves is on the row the Boss reads.
    const listed = await listProjects(company.id);
    expect(listed.map((row) => ({ id: row.id, goalId: row.goalId, keyResultId: row.keyResultId }))).toEqual([
      { id: project.id, goalId: goal.id, keyResultId: keyResult.id },
    ]);
  });

  /** D14: the second project from the same name gets a letter, never a digit — the format forbids digits. */
  it("gives a second project from the same name the next letter key", async () => {
    const { token } = await anAgentWithAKey();
    expect((await opened(token, bounded({ name: "Thumbnail and Title Lead" }))).key).toBe("TTL");
    expect((await opened(token, bounded({ name: "Thumbnail and Title Lead" }))).key).toBe("TTLA");
    expect((await opened(token, bounded({ name: "Thumbnail and Title Lead" }))).key).toBe("TTLB");
    expect((await opened(token, bounded({ name: "Subscribers" }))).key).toBe("SUBS");
  });

  it("takes a key the caller chose, and refuses one that is taken or is the company's task key", async () => {
    const { company, token } = await anAgentWithAKey();
    expect((await opened(token, bounded({ name: "Subscribers", key: "SUBX" }))).key).toBe("SUBX");

    const again = await open(token, bounded({ name: "Subscribers again", key: "SUBX" }));
    expect(again.status).toBe(409);

    const read = (await (await ctx.request("GET", `/api/v1/companies/${company.id}`)).json()) as Company;
    const clash = await open(token, bounded({ name: "Subscribers", key: read.taskKey }));
    expect(clash.status).toBe(409);
    expect((await clash.json()).error.details.field).toBe("key");

    // A key with a digit never reaches the service: the body is the format.
    expect((await open(token, bounded({ name: "Subscribers", key: "SUB1" }))).status).toBe(400);
  });

  /** D: a project is the container the work goes in, so the claim is the one that delegates work — in the standard preset. */
  it("lets a hire on the standard preset open one, and hands the lead over when another agent is named", async () => {
    const { company, agent } = await anAgentWithAKey();
    const hire = (await hireAgent(ctx, company.id, { role: "general", name: "Researcher" })) as { id: string; apiKey: { token: string } };

    const mine = await opened(hire.apiKey.token, bounded({ name: "Retention Engine" }));
    expect(mine).toMatchObject({ key: "RE", lead: { kind: "agent", id: hire.id } });

    const handed = await opened(hire.apiKey.token, bounded({ name: "Retention Engine", leadAgentId: agent.id }));
    expect(handed).toMatchObject({ key: "REA", lead: { kind: "agent", id: agent.id } });

    expect((await open(hire.apiKey.token, bounded({ name: "Retention Engine", leadAgentId: UNKNOWN_ID }))).status).toBe(404);
  });

  it("refuses a goal or a key result that is not this company's, and a key result that is not on the named goal", async () => {
    const { company, token } = await anAgentWithAKey();
    const { keyResult } = await aKeyResult(company.id);

    expect((await open(token, bounded({ name: "Subscribers", goalId: UNKNOWN_ID }))).status).toBe(404);

    const unknownKeyResult = await open(token, bounded({ name: "Subscribers", keyResultId: UNKNOWN_ID }));
    expect(unknownKeyResult.status).toBe(404);
    expect((await unknownKeyResult.json()).error.details.field).toBe("keyResultId");

    const elsewhere = await aKeyResultElsewhere();
    const foreign = await open(token, bounded({ name: "Subscribers", keyResultId: elsewhere.id }));
    expect(foreign.status).toBe(404);
    expect((await foreign.json()).error.details.field).toBe("keyResultId");

    // The goal is this company's and so is the number, but the number is not on that goal.
    const otherGoal = (await createGoal(ctx, company.id, { title: "Keep the lights on" })) as { id: string };
    const mismatch = await open(token, bounded({ name: "Subscribers", goalId: otherGoal.id, keyResultId: keyResult.id }));
    expect(mismatch.status).toBe(400);
    expect((await mismatch.json()).error.details.fields).toEqual([{ path: "keyResultId", message: "Not a key result of this goal" }]);

    // Nothing was written by any of the refusals.
    expect(await listProjects(company.id)).toEqual([]);
  });

  /**
   * P10c R13. The walk's four projects were named after metrics, had no dates, no deliverable, and twenty-eight
   * tasks between them. An agent that cannot say what the work hands over and when it ends has not opened a
   * project, it has opened a folder — so the door names all three fields rather than filling them in silently.
   */
  /**
   * R15 reversed on the Boss's call: an agent cannot know when a project ends. The team runs in minutes and the
   * world does not, so a required end date made the Chief invent a month and the board reported it as chosen.
   */
  it("refuses a project with no deliverable and no start date, and takes one with no end date", async () => {
    const { company, token } = await anAgentWithAKey();
    const res = await open(token, { name: "Production" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { details: { fields: { path: string }[] } } };
    expect(body.error.details.fields.map((field) => field.path).sort()).toEqual(["deliverable", "startDate"]);
    expect(await listProjects(company.id)).toEqual([]);

    const open_ended = await open(token, { name: "Production", deliverable: "The ranked topic list", startDate: "2026-10-24" });
    expect(open_ended.status).toBe(201);
    expect(((await open_ended.json()) as { targetDate: string | null }).targetDate).toBeNull();
  });

  /** R14: a project that ends before it starts is a date mistake nobody should have to find on the page later. */
  it("refuses a target date before the start date, and takes the two on the same day", async () => {
    const { token } = await anAgentWithAKey();
    const backwards = await open(token, bounded({ name: "Production", startDate: "2026-10-24", targetDate: "2026-10-23" }));
    expect(backwards.status).toBe(400);
    expect(((await backwards.json()) as { error: { details: { fields: { path: string }[] } } }).error.details.fields.map((field) => field.path)).toContain("targetDate");
    expect((await opened(token, bounded({ name: "Production", startDate: "2026-10-24", targetDate: "2026-10-24" }))).targetDate).toBe("2026-10-24");
  });

  /**
   * D5. The rule holds here and nowhere else. A model that invents a month is the fault the walk on 2026-10-24
   * found, and the board then reported that month to the Boss as a day somebody had chosen.
   */
  it("refuses an agent a target date unless the schedule says by_date, and names the field", async () => {
    const { token } = await anAgentWithAKey();
    const refused = await open(token, bounded({ name: "Production", scheduleKind: "asap" }));
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { details: { fields: { path: string }[] } } }).error.details.fields.map((field) => field.path)).toContain("targetDate");
    expect((await opened(token, bounded({ name: "Production" }))).scheduleKind).toBe("by_date");
  });

  /** R9, R10, R11: the deliverable and the dates land on the row, and a sub-project is one level deep. */
  it("keeps the deliverable, the dates and the parent on the project it opened", async () => {
    const { token } = await anAgentWithAKey();
    const parent = await opened(token, bounded({ name: "Earn from gear", deliverable: "A gear page that pays for itself" }));
    const child = await opened(token, bounded({ name: "Pitch the ten brands", deliverable: "Ten pitches sent and three replies read", parentProjectId: parent.id }));
    expect(child).toMatchObject({
      parentProjectId: parent.id,
      deliverable: "Ten pitches sent and three replies read",
      deliverableArtifactId: null,
      startDate: "2026-10-24",
      targetDate: "2026-11-21",
    });

    // Three levels is a filing cabinet, which is the thing this phase is undoing.
    const deeper = await open(token, bounded({ name: "Deeper still", parentProjectId: child.id }));
    expect(deeper.status).toBe(400);
    // A parent from another company is not found, rather than refused in a way that says the id exists.
    expect((await open(token, bounded({ name: "Elsewhere", parentProjectId: UNKNOWN_ID }))).status).toBe(404);
  });

  it("is the agent's own door: an operator session and an unknown key are both refused", async () => {
    const { company } = await anAgentWithAKey();
    expect((await ctx.request("POST", "/api/v1/agents/me/projects", bounded({ name: "Subscribers" }))).status).toBe(401);
    expect((await open("hos_not_a_key", bounded({ name: "Subscribers" }))).status).toBe(401);
    expect(await listProjects(company.id)).toEqual([]);
  });
});

/**
 * P11d D4: the front door leads with the thing, so somebody has to be able to put the thing there. No agent route
 * patched a project at all, so the only pairing of the promise and the thing was the Boss doing it by hand.
 */
describe("attaching the deliverable", () => {
  /** One artifact of the company, through the operator door, so each test below is about the attach and not the making. */
  const anArtifact = async (companyId: string, title: string): Promise<{ id: string }> =>
    (await (await ctx.request("POST", `/api/v1/companies/${companyId}/artifacts`, { kind: "text", title, assetId: null, documentId: null, body: "It is live.", taskId: null })).json()) as { id: string };

  const attach = (token: string, projectId: string, artifactId: string) =>
    ctx.request("POST", `/api/v1/agents/me/projects/${projectId}/deliverable`, { artifactId }, asAgent(token));

  it("attaches what the agent handed over to the project it leads", async () => {
    const { company, agent, token } = await anAgentWithAKey();
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    // The real path: the thing arrives through `hand_over`, which is the one call here that needs a run binding.
    const run = await startRun(ctx, company.id, agent.id, null);
    const handed = (await (await ctx.request("POST", "/api/v1/agents/me/artifacts", { title: "The channel", body: "It is live." }, boundAgent(token, run.id))).json()) as { id: string };

    const out = await attach(token, project.id, handed.id);
    expect(out.status, await out.clone().text()).toBe(200);
    expect(await out.json()).toMatchObject({ id: project.id, deliverableArtifactId: handed.id });
  });

  /** A run can retry, so the same id twice is the same answer twice. */
  it("takes the same artifact twice and changes nothing", async () => {
    const { company, token } = await anAgentWithAKey();
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    const thing = await anArtifact(company.id, "The channel");
    expect((await attach(token, project.id, thing.id)).status).toBe(200);

    const again = await attach(token, project.id, thing.id);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ deliverableArtifactId: thing.id });
  });

  /**
   * The project page leads with the thing. A swap on a later run would show the Boss something he did not choose,
   * and nothing on the page would say why. So the first attach wins and the refusal names what is already there.
   */
  it("refuses a second, different artifact and names the one already attached", async () => {
    const { company, token } = await anAgentWithAKey();
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    const first = await anArtifact(company.id, "The channel");
    const second = await anArtifact(company.id, "A draft");
    expect((await attach(token, project.id, first.id)).status).toBe(200);

    const out = await attach(token, project.id, second.id);
    expect(out.status).toBe(409);
    expect(await out.json()).toMatchObject({ error: { details: { deliverableArtifactId: first.id } } });
    // The project still hands over what it handed over.
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/projects/${project.id}`)).json()) as Project;
    expect(after.deliverableArtifactId).toBe(first.id);
  });

  /** Ownership is the lead. A teammate reports the thing to the lead, and the lead attaches it. */
  it("refuses an agent that does not lead the project", async () => {
    const { company, token } = await anAgentWithAKey();
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    const thing = await anArtifact(company.id, "The channel");
    const other = (await hireAgent(ctx, company.id, { role: "engineer", name: "Other" })) as { apiKey: { token: string } };

    const out = await attach(other.apiKey.token, project.id, thing.id);
    expect(out.status).toBe(403);
    expect(await out.json()).toMatchObject({ error: { code: "not_project_lead" } });
  });

  /** Another company's artifact is not an artifact, and a 404 is not a hint that the id exists. */
  it("refuses an artifact that is not this company's", async () => {
    const { token } = await anAgentWithAKey();
    const elsewhere = await anAgentWithAKey({ name: "Other Co", slug: "other-co" });
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    const theirs = await anArtifact(elsewhere.company.id, "Theirs");
    expect((await attach(token, project.id, theirs.id)).status).toBe(404);
  });

  /** And another company's project is simply not found, which `findProject` already answers (spec section 5). */
  it("refuses a project that is not this company's, and an id that is nobody's", async () => {
    const { company, token } = await anAgentWithAKey();
    const elsewhere = await anAgentWithAKey({ name: "Other Co", slug: "other-co" });
    const theirProject = await opened(elsewhere.token, bounded({ name: "Their work" }));
    const mine = await anArtifact(company.id, "Mine");
    expect((await attach(token, theirProject.id, mine.id)).status).toBe(404);
    expect((await attach(token, UNKNOWN_ID, mine.id)).status).toBe(404);
  });
});
