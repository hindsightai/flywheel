import { createCompany, createGoal, createProject, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string; // task key ACME
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/projects`;

async function post(body: Record<string, unknown>, company = companyId) {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/projects`, body);
  return { res, body: await res.json() };
}

describe("POST .../projects", () => {
  it("creates a planned project with the §5 defaults and a fresh task counter", async () => {
    const { res, body } = await post({ key: "OPS", name: "Operations" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      key: "OPS",
      name: "Operations",
      summary: "",
      status: "planned",
      goalId: null,
      lead: null,
      startDate: null,
      targetDate: null,
      nextTaskNumber: 1,
    });
  });

  it("accepts a lead, a goal, a status, a summary, and dates", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const goal = await createGoal(ctx, companyId, { title: "Channel" });
    const { res, body } = await post({
      key: "VID",
      name: "Videos",
      summary: "All videos",
      status: "active",
      lead: { kind: "agent", id: agent.id },
      goalId: goal.id,
      startDate: "2026-10-01",
      targetDate: "2026-12-31",
    });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ summary: "All videos", status: "active", lead: { kind: "agent", id: agent.id }, goalId: goal.id, startDate: "2026-10-01", targetDate: "2026-12-31" });
  });

  it("rejects the company task key and a duplicate key with 409, a malformed key with 400, and allows the key in another company", async () => {
    const clash = await post({ key: "ACME", name: "Clash" });
    expect(clash.res.status).toBe(409);
    expect(clash.body.error.details).toEqual({ field: "key", taskKey: "ACME" });
    await post({ key: "OPS", name: "Operations" });
    const dupe = await post({ key: "OPS", name: "Again" });
    expect(dupe.res.status).toBe(409);
    expect(dupe.body.error.details.field).toBe("key");
    expect((await post({ key: "ops", name: "x" })).res.status).toBe(400);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await post({ key: "OPS", name: "Operations" }, other.id)).res.status).toBe(201);
  });

  /** A project a person opens says `asap` unless they chose otherwise. */
  it("creates an asap project by default and takes the kind the caller gives", async () => {
    expect((await post({ key: "SKD", name: "Schedules" })).body).toMatchObject({ scheduleKind: "asap", targetDate: null });
    expect((await post({ key: "BYD", name: "By a day", scheduleKind: "by_date", targetDate: "2026-12-31" })).body).toMatchObject({ scheduleKind: "by_date", targetDate: "2026-12-31" });
  });

  it("404s for an unknown company, a lead outside the company, or a goal outside the company", async () => {
    expect((await post({ key: "OPS", name: "x" }, UNKNOWN_ID)).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreignAgent = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const lead = await post({ key: "OPS", name: "x", lead: { kind: "agent", id: foreignAgent.id } });
    expect(lead.res.status).toBe(404);
    expect(lead.body.error.details.field).toBe("lead");
    const foreignGoal = await createGoal(ctx, other.id, { title: "Foreign" });
    const goal = await post({ key: "OPS", name: "x", goalId: foreignGoal.id });
    expect(goal.res.status).toBe(404);
    expect(goal.body.error.details.field).toBe("goalId");
  });
});

describe("GET .../projects and .../projects/{id}", () => {
  it("lists projects by key and gets one, scoped to the company", async () => {
    const vid = await createProject(ctx, companyId, { key: "VID", name: "Videos" });
    await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const list = await (await ctx.request("GET", base())).json();
    expect(list.items.map((p: { key: string }) => p.key)).toEqual(["OPS", "VID"]);
    const res = await ctx.request("GET", `${base()}/${vid.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(vid);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/projects/${vid.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/nope`)).status).toBe(400);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/projects`)).status).toBe(404);
  });
});

describe("PATCH .../projects/{id}", () => {
  it("edits fields, sets and clears the lead and goal, and keeps the key", async () => {
    const goal = await createGoal(ctx, companyId, { title: "Channel" });
    const project = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const res = await ctx.request("PATCH", `${base()}/${project.id}`, {
      name: "Ops",
      summary: "s",
      status: "completed",
      lead: { kind: "user", id: ctx.operator.id },
      goalId: goal.id,
      startDate: "2026-10-01",
      targetDate: null,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      key: "OPS",
      name: "Ops",
      summary: "s",
      status: "completed",
      lead: { kind: "user", id: ctx.operator.id },
      goalId: goal.id,
      startDate: "2026-10-01",
      targetDate: null,
    });
    const cleared = await (await ctx.request("PATCH", `${base()}/${project.id}`, { lead: null, goalId: null })).json();
    expect(cleared).toMatchObject({ lead: null, goalId: null });
  });

  /**
   * D5. The Boss sets the pair he wants. He is looking at the project, so a date he typed is a date he meant, and
   * the kind he picked is the kind he meant. The product keeps both and shows both.
   */
  it("takes a schedule kind, and keeps whatever pair of kind and date the Boss sends", async () => {
    const project = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const path = `${base()}/${project.id}`;
    expect(((await (await ctx.request("GET", path)).json()) as { scheduleKind: string }).scheduleKind).toBe("asap");

    expect(await (await ctx.request("PATCH", path, { scheduleKind: "by_date", targetDate: "2026-12-31" })).json()).toMatchObject({ scheduleKind: "by_date", targetDate: "2026-12-31" });

    // Back to asap with the date still stored. The product does not argue with him, and the page shows both.
    expect(await (await ctx.request("PATCH", path, { scheduleKind: "asap" })).json()).toMatchObject({ scheduleKind: "asap", targetDate: "2026-12-31" });

    // And he can clear the date on its own.
    expect(await (await ctx.request("PATCH", path, { targetDate: null })).json()).toMatchObject({ scheduleKind: "asap", targetDate: null });

    expect(await (await ctx.request("PATCH", path, { scheduleKind: "recurring" })).json()).toMatchObject({ scheduleKind: "recurring" });
  });

  it("rejects an empty patch, a key change, a foreign lead or goal, and an unknown project", async () => {
    const project = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const url = `${base()}/${project.id}`;
    expect((await ctx.request("PATCH", url, {})).status).toBe(400);
    expect((await ctx.request("PATCH", url, { key: "NEW" })).status).toBe(400);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreignAgent = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const foreignGoal = await createGoal(ctx, other.id, { title: "Foreign" });
    expect((await ctx.request("PATCH", url, { lead: { kind: "agent", id: foreignAgent.id } })).status).toBe(404);
    expect((await ctx.request("PATCH", url, { goalId: foreignGoal.id })).status).toBe(404);
    expect((await ctx.request("PATCH", `${base()}/${UNKNOWN_ID}`, { name: "x" })).status).toBe(404);
  });
});
