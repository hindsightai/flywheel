import { newId, users } from "@hindsight-os/db";
import { createCompany, createGoal, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/goals`;

async function post(body: Record<string, unknown>, company = companyId) {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/goals`, body);
  return { res, body: await res.json() };
}

type Node = { slug: string; children: Node[] };
const shape = (n: Node): unknown => ({ [n.slug]: n.children.map(shape) });

describe("POST .../goals", () => {
  it("creates an active goal with a slug derived from the title and the §5 defaults", async () => {
    const { res, body } = await post({ title: "Launch Video 1" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      slug: "launch-video-1",
      title: "Launch Video 1",
      description: "",
      status: "active",
      parentGoalId: null,
      owner: null,
      targetDate: null,
    });
  });

  it("accepts an explicit slug, an agent owner, a parent, and a target date", async () => {
    const parent = await createGoal(ctx, companyId, { title: "Channel" });
    const agent = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const { res, body } = await post({ title: "Video 1", slug: "video-1", owner: { kind: "agent", id: agent.id }, parentGoalId: parent.id, targetDate: "2026-12-01" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ slug: "video-1", owner: { kind: "agent", id: agent.id }, parentGoalId: parent.id, targetDate: "2026-12-01" });
  });

  it("rejects a duplicate slug with 409, an underivable slug with 400, and an unknown company or parent with 404", async () => {
    await post({ title: "Video 1" });
    const dupe = await post({ title: "Video 1" });
    expect(dupe.res.status).toBe(409);
    expect(dupe.body.error.details.field).toBe("slug");
    const noSlug = await post({ title: "!!!" });
    expect(noSlug.res.status).toBe(400);
    expect(noSlug.body.error.details.fields[0].path).toBe("slug");
    const shortSlug = await post({ title: "X" });
    expect(shortSlug.res.status).toBe(400);
    expect(shortSlug.body.error.details.fields[0].message).toContain('"x" derived from the title is not valid');
    expect((await post({ title: "Goal X" }, UNKNOWN_ID)).res.status).toBe(404);
    const parent = await post({ title: "Goal Y", parentGoalId: UNKNOWN_ID });
    expect(parent.res.status).toBe(404);
    expect(parent.body.error.details.field).toBe("parentGoalId");
  });

  it("validates the owner: an agent of this company or a member user, else 404 naming the field", async () => {
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const bad = await post({ title: "Goal X", owner: { kind: "agent", id: foreign.id } });
    expect(bad.res.status).toBe(404);
    expect(bad.body.error.details.field).toBe("owner");
    const strangerId = newId();
    await ctx.db.insert(users).values({ id: strangerId, slug: `stranger-${strangerId.slice(0, 8)}`, displayName: "Stranger", email: null, avatarSeed: strangerId });
    expect((await post({ title: "Goal Y", owner: { kind: "user", id: strangerId } })).res.status).toBe(404);
    const mine = await post({ title: "Goal Z", owner: { kind: "user", id: ctx.operator.id } });
    expect(mine.res.status).toBe(201);
    expect(mine.body.owner).toEqual({ kind: "user", id: ctx.operator.id });
  });
});

describe("GET .../goals, .../goals/{id}, .../goals/by-slug/{slug}", () => {
  it("lists goals by title and returns the detail with every status group, by id and by slug", async () => {
    await createGoal(ctx, companyId, { title: "Zeta" });
    const alpha = await createGoal(ctx, companyId, { title: "Alpha" });
    const list = await (await ctx.request("GET", base())).json();
    expect(list.items.map((g: { slug: string }) => g.slug)).toEqual(["alpha", "zeta"]);
    const byId = await ctx.request("GET", `${base()}/${alpha.id}`);
    expect(byId.status).toBe(200);
    const detail = await byId.json();
    expect(detail).toMatchObject(alpha);
    expect(Object.keys(detail.tasks).sort()).toEqual(["backlog", "blocked", "cancelled", "done", "in_progress", "in_review", "todo", "triage"]);
    expect(Object.values(detail.tasks)).toEqual([[], [], [], [], [], [], [], []]);
    expect(await (await ctx.request("GET", `${base()}/by-slug/alpha`)).json()).toEqual(detail);
  });

  it("404s for an unknown id, slug, or company, and 400s on a malformed id", async () => {
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/by-slug/nope`)).status).toBe(404);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/goals`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/not-a-uuid`)).status).toBe(400);
  });
});

describe("PATCH .../goals/{id}", () => {
  it("edits fields, clears the owner, and rejects an empty patch, a slug change, or an unknown goal", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const goal = await createGoal(ctx, companyId, { title: "Video 1", owner: { kind: "agent", id: agent.id } });
    const res = await ctx.request("PATCH", `${base()}/${goal.id}`, { title: "Video One", status: "achieved", targetDate: "2026-12-24", owner: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ slug: "video-1", title: "Video One", status: "achieved", targetDate: "2026-12-24", owner: null });
    expect((await ctx.request("PATCH", `${base()}/${goal.id}`, {})).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${goal.id}`, { slug: "x" })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${UNKNOWN_ID}`, { title: "x" })).status).toBe(404);
  });

  it("rejects self-parenting and cycles with 409 and a parent from another company with 404", async () => {
    const a = await createGoal(ctx, companyId, { title: "Goal A" });
    const b = await createGoal(ctx, companyId, { title: "Goal B", parentGoalId: a.id });
    const c = await createGoal(ctx, companyId, { title: "Goal C", parentGoalId: b.id });
    expect((await ctx.request("PATCH", `${base()}/${a.id}`, { parentGoalId: a.id })).status).toBe(409);
    const cycle = await ctx.request("PATCH", `${base()}/${a.id}`, { parentGoalId: c.id });
    expect(cycle.status).toBe(409);
    expect((await cycle.json()).error.message).toMatch(/cycle/i);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await createGoal(ctx, other.id, { title: "Foreign" });
    expect((await ctx.request("PATCH", `${base()}/${a.id}`, { parentGoalId: foreign.id })).status).toBe(404);
    const cleared = await ctx.request("PATCH", `${base()}/${c.id}`, { parentGoalId: null });
    expect((await cleared.json()).parentGoalId).toBeNull();
  });
});

describe("GET .../goals/tree", () => {
  it("nests goals under their parents in the order they were written, and 404s for an unknown company", async () => {
    const channel = await createGoal(ctx, companyId, { title: "Channel" });
    await createGoal(ctx, companyId, { title: "Video 2", parentGoalId: channel.id });
    await createGoal(ctx, companyId, { title: "Video 1", parentGoalId: channel.id });
    await createGoal(ctx, companyId, { title: "Admin" });
    const res = await ctx.request("GET", `${base()}/tree`);
    expect(res.status).toBe(200);
    // A tree is a road: the order the goals were written is the order they are read, at every level.
    expect((await res.json()).roots.map(shape)).toEqual([{ channel: [{ "video-2": [] }, { "video-1": [] }] }, { admin: [] }]);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/goals/tree`)).status).toBe(404);
  });
});
