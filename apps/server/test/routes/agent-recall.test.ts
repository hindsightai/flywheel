import { asAgent, createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** Part D1: the agent reads its team's memory with `recall`. */
let ctx: TestContext;
let companyId: string;
let writer: { id: string; apiKey: { token: string } };
let outsider: { id: string; apiKey: { token: string } };

const BANK = "hos-acme-media-network";
const SENTENCE =
  "Give tags of your team: fn:videos, kind:<kind>, a routine of your team as routine:<routine id>, a deliverable type of your team as type:<key>, the outcome as goal:<goal id>, hypothesis:<slug>, measure:<key>, test:<test id>, effect:<value>, cause:<value>, choice:<field>=<value> or pace:<status>, or a piece of work as title:<value>.";
const OTHER_BANK = "hos-acme-search";

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "agentrecall", runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as typeof writer;
  outsider = (await hireAgent(ctx, companyId, { name: "Outsider", title: "Outsider" })) as typeof outsider;
  const teamId = (await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network", agentIds: [writer.id] })).id;
  const otherTeamId = (await createTeam(ctx, companyId, { name: "Search", slug: "search", agentIds: [outsider.id] })).id;
  await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Videos",
    slug: "videos",
    deliverableTypes: [{ key: "video", label: "Video", isDeliverable: true, fields: [{ name: "title", kind: "text", required: true, identity: true }] }],
  });
  await createBusinessFunction(ctx, companyId, { teamId: otherTeamId, name: "Pages", slug: "pages" });
  await ctx.hindsight.retain(BANK, [
    { content: "Hooks that open with a number held viewers past 30 seconds.", tags: ["company", "fn:videos", "title:the fall of rome", "kind:lookback"], scopes: [["company"]], documentId: null, timestamp: "2026-10-01T09:00:00.000Z" },
    { content: "Hooks that open with a joke lost viewers.", tags: ["company", "fn:videos", "title:the moon landing", "kind:lookback"], scopes: [["company"]], documentId: null },
  ]);
  await ctx.hindsight.retain(OTHER_BANK, [{ content: "Hooks on a page do not matter.", tags: ["company", "fn:pages"], scopes: [["company"]], documentId: null }]);
});
afterAll(() => ctx.close());

const recall = (agent: { apiKey: { token: string } }, body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/recall", body, asAgent(agent.apiKey.token));

describe("recall", () => {
  it("finds the memories of the agent's team, with their dates and tags, and never a memory of another team", async () => {
    const res = await recall(writer, { query: "hooks" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ text: string; date: string | null; tags: string[] }> };
    expect(body.items.map((item) => item.text)).toEqual(["Hooks that open with a joke lost viewers.", "Hooks that open with a number held viewers past 30 seconds."]);
    expect(body.items[1]).toMatchObject({ date: "2026-10-01T09:00:00.000Z", tags: ["company", "fn:videos", "title:the fall of rome", "kind:lookback"] });
    const call = ctx.hindsight.calls.filter((c) => c.operation === "recall").at(-1)!;
    expect(call.bankId).toBe(BANK);
  });

  it("finds a memory by its entity tag", async () => {
    const res = await recall(writer, { query: "hooks", tags: ["title:the fall of rome"] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ text: string }> };
    expect(body.items.map((item) => item.text)).toEqual(["Hooks that open with a number held viewers past 30 seconds."]);
  });

  it("narrows by a function tag and a kind tag together", async () => {
    const body = (await (await recall(writer, { query: "hooks", tags: ["fn:videos", "kind:lookback"] })).json()) as { items: unknown[] };
    expect(body.items).toHaveLength(2);
    const none = (await (await recall(writer, { query: "hooks", tags: ["kind:correction"] })).json()) as { items: unknown[] };
    expect(none.items).toHaveLength(0);
  });

  it("refuses a tag outside the agent's read tags, with a sentence, so the agent cannot widen its search", async () => {
    for (const tag of ["fn:pages", "agent:outsider", "person:someone", "task:ACME-1", "routine:not-a-routine", "competitor:mem0"]) {
      const res = await recall(writer, { query: "hooks", tags: [tag] });
      expect(res.status, tag).toBe(400);
      expect((await res.json()).error.message, tag).toBe(`You cannot search by ${tag}. ${SENTENCE}`);
    }
  });

  it("allows the type tag of a deliverable type of the agent's team, and refuses another type", async () => {
    expect((await recall(writer, { query: "hooks", tags: ["type:video"] })).status).toBe(200);
    expect((await recall(writer, { query: "hooks", tags: ["type:page"] })).status).toBe(400);
  });

  it("allows a routine tag of a routine of the agent's team", async () => {
    const routine = await (await ctx.request("POST", `/api/v1/companies/${companyId}/routines`, { name: "Daily hook", taskTitle: "Hook for {date}", agentId: writer.id })).json();
    expect((await recall(writer, { query: "hooks", tags: [`routine:${routine.id}`] })).status).toBe(200);
    expect((await recall(outsider, { query: "hooks", tags: [`routine:${routine.id}`] })).status).toBe(400);
  });

  /** PRD 4.15.5: recall takes the keys of the outcome tags, so the skills can recall by a goal or a hypothesis. */
  it("accepts a tag of each outcome key with a value, and refuses one with no value", async () => {
    for (const tag of ["hypothesis:long-pages", "goal:01a1-goal", "measure:readers", "test:01a1-test", "effect:helped", "cause:seasonal", "choice:hook=number", "pace:behind"]) {
      expect((await recall(writer, { query: "hooks", tags: [tag] })).status, tag).toBe(200);
    }
    for (const tag of ["hypothesis:", "goal:", "measure:"]) {
      const res = await recall(writer, { query: "hooks", tags: [tag] });
      expect(res.status, tag).toBe(400);
      expect((await res.json()).error.message, tag).toContain("hypothesis:<slug>");
    }
  });

  it("finds a memory by its hypothesis tag", async () => {
    await ctx.hindsight.retain(BANK, [{ content: "Hooks on long pages kept readers.", tags: ["company", "fn:videos", "hypothesis:long-pages"], scopes: [["company"]], documentId: null }]);
    const body = (await (await recall(writer, { query: "hooks", tags: ["hypothesis:long-pages"] })).json()) as { items: Array<{ text: string }> };
    expect(body.items.map((item) => item.text)).toEqual(["Hooks on long pages kept readers."]);
  });

  it("refuses an empty query", async () => {
    expect((await recall(writer, { query: " " })).status).toBe(400);
  });
});
