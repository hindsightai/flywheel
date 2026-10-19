import { eq } from "drizzle-orm";
import { agentApiKeys, agentWakeupRequests } from "@hindsight-os/db";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx, { name: "Acme Video", slug: "acme-video", description: "Short videos." })).id;
});
afterAll(() => ctx.close());

/** The operator's Finish, as the wizard and `test-drive` send it: no body at all. */
const onboard = (body?: Record<string, unknown>) => ctx.request("POST", `/api/v1/companies/${companyId}/onboarding`, body);
const thread = async (taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/thread`)).json()) as { items: { type: string; comment?: { body: string; author: { kind: string; id: string } }; activity?: { kind: string } }[] };

describe("POST /companies/{id}/onboarding", () => {
  it("asks for nothing: an empty request hires the CEO, creates the goal, the Onboarding project and the first task, and greets", async () => {
    const res = await onboard();
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.changed).toBe(true);
    // No name to invent, no harness to pick: the CEO is called CEO and lands on what the instance recommends.
    expect(body.ceo).toMatchObject({ name: "CEO", role: "ceo", title: "Chief Executive Officer", status: "active", harness: { kind: "fake" } });
    expect(body.ceo.charter).toContain("# You are CEO, the CEO of Acme Video");
    expect(body.ceo.charter).toContain("Short videos.");
    expect(body.goal).toMatchObject({ title: "Get Acme Video running", status: "active" });
    expect(body.project).toMatchObject({ name: "Onboarding", key: "ONB", status: "active", goalId: body.goal.id });
    expect(body.task).toMatchObject({
      title: "Getting started",
      status: "todo",
      identifier: "ONB-1",
      projectId: body.project.id,
      goalId: body.goal.id,
      assignee: { kind: "agent", id: body.ceo.id },
    });
    expect(body.task.description).toContain("This is the first task in Acme Video");
    const items = (await thread(body.task.id)).items;
    const comments = items.filter((i) => i.type === "comment");
    expect(comments).toHaveLength(1);
    expect(comments[0]?.comment).toMatchObject({ author: { kind: "agent", id: body.ceo.id } });
    expect(comments[0]?.comment?.body).toContain("I'm CEO, the CEO of Acme Video");
    expect(items.filter((i) => i.type === "activity").map((i) => i.activity?.kind)).toEqual(["created"]);
  });

  it("leaves the CEO already working: the assignment enqueues the wake a run starts from", async () => {
    const body = await (await onboard()).json();
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, body.ceo.id));
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ reason: "assigned", status: "pending", taskId: body.task.id });
    // Nothing for the operator to trigger: the scheduler's next tick turns that wake into a run on the first task.
    await ctx.runtime.tick();
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs`)).json();
    expect(runs.items).toHaveLength(1);
    expect(runs.items[0]).toMatchObject({ agentId: body.ceo.id, taskId: body.task.id });
  });

  it("uses the harness the wizard connected and a name when it is given one", async () => {
    const body = await (await onboard({ harness: { kind: "fake", model: "fast" }, ceoName: "Ada" })).json();
    expect(body.ceo).toMatchObject({ name: "Ada", title: "Chief Executive Officer", harness: { kind: "fake", config: { model: "fast" } } });
    expect(body.ceo.charter).toContain("# You are Ada, the CEO of Acme Video");
    expect((await thread(body.task.id)).items.find((i) => i.type === "comment")?.comment?.body).toContain("I'm Ada, the CEO of Acme Video");
  });

  it("is idempotent: a second Finish returns the same ids with changed=false and creates nothing", async () => {
    const first = await (await onboard()).json();
    const res = await onboard({ ceoName: "Someone Else" });
    expect(res.status).toBe(200);
    const second = await res.json();
    expect(second.changed).toBe(false);
    expect(second.ceo.id).toBe(first.ceo.id);
    expect(second.ceo.name).toBe("CEO");
    expect(second.goal.id).toBe(first.goal.id);
    expect(second.project.id).toBe(first.project.id);
    expect(second.task.id).toBe(first.task.id);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json()).items).toHaveLength(1);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks`)).json()).items).toHaveLength(1);
    expect((await thread(first.task.id)).items.filter((i) => i.type === "comment")).toHaveLength(1);
  });

  it("two Finish clicks at once onboard the company once", async () => {
    const [a, b] = await Promise.all([onboard(), onboard()]);
    const bodies = await Promise.all([a.json(), b.json()]);
    expect(bodies.map((x: { changed: boolean }) => x.changed).sort()).toEqual([false, true]);
    expect(new Set(bodies.map((x: { ceo: { id: string } }) => x.ceo.id)).size).toBe(1);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json()).items).toHaveLength(1);
  });

  it("keeps the API key issued at hire out of the response", async () => {
    const res = await onboard();
    const text = await res.text();
    expect(text).not.toContain("apiKey");
    expect(text).not.toContain("hos_ak_");
    const body = JSON.parse(text);
    const keys = await ctx.db.select().from(agentApiKeys).where(eq(agentApiKeys.agentId, body.ceo.id));
    expect(keys).toHaveLength(1);
  });

  it("rejects a harness no adapter on this instance can run, and an unknown company is 404", async () => {
    const res = await onboard({ harness: { kind: "cursor" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.details.fields[0].path).toBe("harness.kind");
    // Nothing was created by the rejected call.
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json()).items).toHaveLength(0);
    expect((await ctx.request("POST", `/api/v1/companies/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50/onboarding`)).status).toBe(404);
  });
});
