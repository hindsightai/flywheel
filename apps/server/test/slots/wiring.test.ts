import { join } from "node:path";
import { eq } from "drizzle-orm";
import { newId, taskBlockers, teams, users } from "@hindsight-os/db";
import { createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
import { usageCalls } from "../support/fixtures/slots";
import { createTestContext, type TestContext } from "../support/harness";

const fixtures = join(__dirname, "../support/fixtures/slots.ts");

describe("the slots with no variable set", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({}, { databaseSuffix: "slots_default" });
  });
  afterAll(() => ctx.close());
  beforeEach(() => ctx.reset());

  it("tells the web that no slot gives a screen", async () => {
    const res = await ctx.request("GET", "/api/v1/instance");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ provides: { signIn: false, organizationSwitch: false, members: false, billing: false }, version: "development", update: null, updated: null, releaseCheck: null });
  });

  it("runs a request as the Boss, gives the organization no bank, and gives each team the bank hos-<org>-<team>", async () => {
    const me = await (await ctx.request("GET", "/api/v1/me")).json();
    expect(me.user.id).toBe(ctx.operator.id);
    const company = (await createCompany(ctx)) as unknown as { id: string; hindsightBankId: string | null };
    expect(company.hindsightBankId).toBeNull();
    expect(ctx.hindsight.banks.has("hos-acme")).toBe(false);
    await createTeam(ctx, company.id, { name: "Video", slug: "video" });
    expect(ctx.hindsight.banks.has("hos-acme-video")).toBe(true);
  });

  it("answers 404 under /api/v1/ext, because the default HTTP slot has no routes", async () => {
    expect((await ctx.request("GET", "/api/v1/ext/webhook")).status).toBe(404);
  });
});

describe("an IDENTITY slot named by a variable", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({}, { databaseSuffix: "slots_identity", slotEnv: { HOS_IDENTITY_EXTENSION: `${fixtures}#secondPerson`, HOS_IDENTITY_EMAIL: "second@example.com" } });
  });
  afterAll(() => ctx.close());
  beforeEach(() => ctx.reset());

  it("runs a person's request as the person the slot returns, found by the slot's own config", async () => {
    const id = newId();
    await ctx.db.insert(users).values({ id, slug: "second", displayName: "Second person", email: "second@example.com", avatarSeed: id });
    const me = await (await ctx.request("GET", "/api/v1/me")).json();
    expect(me.user).toMatchObject({ id, displayName: "Second person" });
    expect(me.user.id).not.toBe(ctx.operator.id);
    // The slot says it gives a sign-in screen.
    expect((await (await ctx.request("GET", "/api/v1/instance")).json()).provides.signIn).toBe(true);
  });

  it("answers 401 when the slot returns nobody", async () => {
    expect((await ctx.request("GET", "/api/v1/me")).status).toBe(401);
  });
});

describe("a USAGE slot named by a variable", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext(
      {},
      { databaseSuffix: "slots_usage", runtime: "manual", slotEnv: { HOS_USAGE_EXTENSION: `${fixtures}#RefusingUsage`, HOS_USAGE_REFUSE: "1", HOS_USAGE_STATUS: "402", HOS_USAGE_MESSAGE: "The organization has no credits left." } },
    );
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await ctx.reset();
    usageCalls().before.length = 0;
    usageCalls().after.length = 0;
  });

  it("stops a run that the slot refuses, and records the slot's status and sentence on the task", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const result = await ctx.runtime.tick();
    expect(result.admitted).toBe(0);
    expect(usageCalls().before).toContainEqual({ organizationId: company.id, agentId: agent.id, taskId: task.id, reason: "assigned" });
    const detail = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(detail.blockedReason).toMatchObject({ code: "usage_refused", params: { status: 402, message: "The organization has no credits left." } });
    const [blocker] = await ctx.db.select().from(taskBlockers).where(eq(taskBlockers.taskId, task.id));
    expect(blocker?.cause).toBe("usage_refused");
  });
});

describe("a USAGE slot that allows", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({}, { databaseSuffix: "slots_usage_end", runtime: "manual", slotEnv: { HOS_USAGE_EXTENSION: `${fixtures}#RefusingUsage`, HOS_USAGE_REFUSE: "0" } });
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await ctx.reset();
    usageCalls().after.length = 0;
  });

  it("hears the cost of each run when the run ends", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    expect((await ctx.runtime.tick()).admitted).toBe(1);
    await ctx.runtime.drain();
    expect(usageCalls().after).toHaveLength(1);
    const end = usageCalls().after[0]!;
    expect(end).toMatchObject({ organizationId: company.id, agentId: agent.id, taskId: task.id });
    expect(end.billedCents).toBeGreaterThan(0);
  });
});

describe("a MEMORY slot named by a variable", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({}, { databaseSuffix: "slots_memory", slotEnv: { HOS_MEMORY_EXTENSION: `${fixtures}#prefixedBanks`, HOS_MEMORY_PREFIX: "cloud-" } });
  });
  afterAll(() => ctx.close());
  beforeEach(() => ctx.reset());

  it("changes the bank that the services create, store and read", async () => {
    const company = (await createCompany(ctx)) as unknown as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const team = (await createTeam(ctx, company.id, { name: "Video", slug: "video", agentIds: [agent.id] })) as { id: string };
    expect(ctx.hindsight.banks.has("cloud-acme-video")).toBe(true);
    expect(ctx.hindsight.banks.has("hos-acme-video")).toBe(false);
    const [row] = await ctx.db.select().from(teams).where(eq(teams.id, team.id));
    expect(row?.hindsightBankId).toBe("cloud-acme-video");
    const memory = await (await ctx.request("GET", `/api/v1/companies/${company.id}/memory`)).json();
    expect(memory.bankIds).toEqual(["cloud-acme-video"]);
    const agentMemory = await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/memory`)).json();
    expect(agentMemory.bankId).toBe("cloud-acme-video");
  });
});
