import { eq } from "drizzle-orm";
import { vi } from "vitest";
import { agents, taskInteractions, teams } from "@hindsight-os/db";
import { createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { fixOf } from "../../src/runtime/runtime-faults";

/**
 * Part E, Task E3b. On 2026-11-21 a Codex agent with network access off could not start its shell. The lead read the
 * raw error and asked the person for a delivery repository. The real fix was one toggle. Now the fault names the fix,
 * the person gets one card with it, and the lead's prompt holds the fault and its fix.
 */
let ctx: TestContext;
let companyId: string;
let writerId: string;
let leadId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const team = await createTeam(ctx, companyId, { name: "Marketing", slug: "marketing" });
  writerId = (await hireAgent(ctx, companyId, { name: "Blog Writer", title: "W", harness: { kind: "fake", config: { networkAccess: false } } })).id;
  leadId = (await hireAgent(ctx, companyId, { name: "Team lead", title: "L", harness: { kind: "fake", config: {} } })).id;
  await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.companyId, companyId));
  await ctx.db.update(teams).set({ leadAgentId: leadId }).where(eq(teams.id, team.id));
});
afterAll(() => ctx.close());

const SHELL_FAILED = { kind: "system" as const, data: { subtype: "sandbox_failed", id: "c1", message: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted" } };
const run = async (now?: Date) => {
  await ctx.runtime.tick(now);
  await ctx.runtime.drain();
};
const runsOf = async (taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${taskId}`)).json()).items;
const fixCards = async () => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind?: string } }).effect?.kind === "turn_on_shell_network");

describe("fixOf", () => {
  const agent = (config: Record<string, unknown>) => ({ id: "a", name: "Blog Writer", harness: { kind: "codex_local", config } });
  const fault = { kind: "shell_start" as const, error: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted" };
  it("names the network setting for a shell that network access off cannot start", () => {
    expect(fixOf(fault, agent({ networkAccess: false }))).toEqual({ agentId: "a", agentName: "Blog Writer", setting: "networkAccess", value: true });
  });
  it("knows no fix when network access is already on, or for another fault", () => {
    expect(fixOf(fault, agent({}))).toBeNull();
    expect(fixOf({ kind: "file_write", error: "Failed to write file /x" }, agent({ networkAccess: false }))).toBeNull();
  });
});

describe("a runtime fault with a known fix", () => {
  it("reaches the person as one card with the fix, the lead reads it, and the yes saves the setting and starts the task again", async () => {
    const first = await createTask(ctx, companyId, { title: "Add the visuals", assignee: { kind: "agent", id: writerId }, status: "todo" });
    ctx.fakeAdapter.behave({ events: [SHELL_FAILED] });
    await run();

    const [failed] = await runsOf(first.id);
    // A retry with the same setting fails the same way, so none is scheduled.
    expect(failed).toMatchObject({ status: "failed", failureCode: "runtime_fault", retryAt: null });
    expect(failed.marks.runtimeFault.fix).toEqual({ agentId: writerId, agentName: "Blog Writer", setting: "networkAccess", value: true });

    // One card in Waiting on you, in plain words. The raw error is in the effect, for the card's Details only.
    const cards = await fixCards();
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ kind: "approve", status: "pending", taskId: first.id, title: "Blog Writer cannot run commands on this server. Turn on network access for its shell?" });
    expect(cards[0]!.title).not.toContain("bwrap");
    expect((cards[0]!.payload as { effect: unknown }).effect).toMatchObject({ kind: "turn_on_shell_network", agentId: writerId, taskId: first.id, error: expect.stringContaining("bwrap: loopback") });
    // The fix is on the card, so the server's health shows no second problem for it.
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runtime-health`)).json())).toEqual({ ok: true, problem: null });

    // A second task of the same agent fails the same way. The person still has one card.
    const second = await createTask(ctx, companyId, { title: "Attach the images", assignee: { kind: "agent", id: writerId }, status: "todo" });
    await run(new Date(Date.now() + 60_000));
    expect((await runsOf(second.id))[0]).toMatchObject({ failureCode: "runtime_fault" });
    expect(await fixCards()).toHaveLength(1);

    // The lead's next prompt holds the fault and its fix.
    ctx.fakeAdapter.behave({});
    await createTask(ctx, companyId, { title: "Check the blog", assignee: { kind: "agent", id: leadId }, status: "todo" });
    await run(new Date(Date.now() + 120_000));
    const leadPrompt = ctx.fakeAdapter.calls.at(-1)!.prompt;
    expect(leadPrompt).toContain("## Runtime faults on your team");
    expect(leadPrompt).toContain(`Blog Writer on`);
    expect(leadPrompt).toContain(`the fix is the setting "Let this agent's shell reach the network" set to on.`);
    expect(leadPrompt).toContain("The run record shows whether a retry is scheduled.");

    // The person turns it on. The setting is saved and the task runs again.
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${cards[0]!.id}/accept`, {});
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    const [writer] = await ctx.db.select().from(agents).where(eq(agents.id, writerId));
    expect(writer!.harness?.config.networkAccess).toBe(true);
    for (let i = 0; i < 4 && (await runsOf(first.id)).length < 2; i++) await run(new Date(Date.now() + 180_000 * (i + 1)));
    expect((await runsOf(first.id))[0]).toMatchObject({ invocationSource: "retry", status: "completed" });
  });

  const aFixCard = async () => {
    await createTask(ctx, companyId, { title: "Add the visuals", assignee: { kind: "agent", id: writerId }, status: "todo" });
    ctx.fakeAdapter.behave({ events: [SHELL_FAILED] });
    await run();
    const [card] = await fixCards();
    return card!;
  };
  const accept = (id: string) => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${id}/accept`, {});
  const writer = async () => (await ctx.db.select().from(agents).where(eq(agents.id, writerId)))[0]!;

  it("needs the capability that changes an agent's settings, so a person without it changes nothing", async () => {
    const card = await aFixCard();
    const role = vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("operator");
    try {
      const refused = await accept(card.id);
      expect(refused.status).toBe(403);
      expect((await refused.json()).error.details).toMatchObject({ capability: "agents:configure", role: "operator" });
    } finally {
      role.mockRestore();
    }
    expect((await writer()).harness?.config.networkAccess).toBe(false);
    expect((await fixCards())[0]).toMatchObject({ status: "pending" });
  });

  it.each([
    ["a person turned the setting on", { kind: "fake", config: { networkAccess: true, sleepMs: 5 } }],
    ["the agent runs on another harness", { kind: "claude_local", config: { networkAccess: false } }],
    ["the harness has no such setting", { kind: "fake", config: {} }],
  ])("changes nothing and says so when %s since the card opened", async (_what, harness) => {
    const card = await aFixCard();
    await ctx.db.update(agents).set({ harness }).where(eq(agents.id, writerId));
    const refused = await accept(card.id);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.message).toBe("This setting changed since the card opened. Change it on the agent's page.");
    expect((await writer()).harness).toEqual(harness);
    expect((await fixCards())[0]).toMatchObject({ status: "pending" });
  });

  it("changes only that agent's network setting", async () => {
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: { networkAccess: false, model: "m-1" } } }).where(eq(agents.id, writerId));
    const card = await aFixCard();
    expect((await accept(card.id)).status).toBe(200);
    expect((await writer()).harness).toEqual({ kind: "fake", config: { networkAccess: true, model: "m-1" } });
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.id, leadId));
    expect(lead!.harness).toEqual({ kind: "fake", config: {} });
  });

  it("a fault with no known fix gets no card", async () => {
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, writerId));
    await createTask(ctx, companyId, { title: "Add the visuals", assignee: { kind: "agent", id: writerId }, status: "todo" });
    ctx.fakeAdapter.behave({ events: [SHELL_FAILED] });
    await run();
    expect(await fixCards()).toHaveLength(0);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runtime-health`)).json())).toEqual({ ok: false, problem: "cannot_save_files" });
  });
});
