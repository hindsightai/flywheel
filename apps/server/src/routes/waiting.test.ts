import type { Case, WaitingQueue } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTask, createTeam, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Waiting on a person.
 *
 * Every work item owed to a person, grouped by the function that owns it, each with its approval chain. A work
 * item owes a person when it carries an ask.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;

const makeFunction = (name: string, slug: string) =>
  createBusinessFunction(ctx, companyId, { teamId, name, slug, status: "setting_up", traits: { owedToAPerson: true } });

const askedItem = (title: string, businessFunctionId: string | null) =>
  json<Case>("POST", "/cases", {
    title,
    ...(businessFunctionId ? { businessFunctionId } : {}),
    asks: { verb: "do", instruction: `Do it: ${title}`, confirmLabel: "Done" },
  });

const queue = () => json<WaitingQueue>("GET", "/waiting");

describe("waiting on a person", () => {
  it("groups the work items a person owes by business function, and leaves out the ones that ask nothing", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    const devrel = await makeFunction("DevRel", "devrel");
    const asked = await askedItem("Connect YouTube", channel.id);
    await askedItem("Verify your phone number", channel.id);
    await askedItem("Pick a conference", devrel.id);
    // Neither of these owes anybody: one asks nothing, the other is answered.
    await json<Case>("POST", "/cases", { title: "Read what this company already pays for", businessFunctionId: channel.id });
    await json<Case>("POST", `/cases/${asked.id}/answer`, { confirmed: true });

    const answer = await queue();
    // The groups follow the function order, which is by name: DevRel, then Generated Genius AI.
    expect(answer.groups.map((group) => group.businessFunctionName)).toEqual(["DevRel", "Generated Genius AI"]);
    expect(answer.groups[0]).toMatchObject({ businessFunctionId: devrel.id, businessFunctionSlug: "devrel", businessFunctionStatus: "setting_up", teamId });
    expect(answer.groups[0]?.items.map((item) => item.case.title)).toEqual(["Pick a conference"]);
    expect(answer.groups[1]?.items.map((item) => item.case.title)).toEqual(["Verify your phone number"]);
    // Every row carries the ask it is waiting on.
    expect(answer.groups[1]?.items[0]?.case.asks).toMatchObject({ verb: "do", confirmLabel: "Done" });
  });

  it("carries the approval chain of the work the item is doing, each approval once and oldest first", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    const item = await askedItem("Approve the video", channel.id);
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Editor" })) as { id: string };
    const first = (await createTask(ctx, companyId, { title: "Cut the video", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const second = (await createTask(ctx, companyId, { title: "Write the description" })) as { id: string };
    await ctx.request("PUT", `${base()}/cases/${item.id}/tasks`, { taskId: first.id, role: "work" });
    await ctx.request("PUT", `${base()}/cases/${item.id}/tasks`, { taskId: second.id, role: "output" });

    // One approval over both tasks, then a second over one of them.
    const signOff = await json<{ id: string }>("POST", "/approvals", { title: "Reviewer signed off", taskIds: [first.id, second.id] });
    const publish = await json<{ id: string }>("POST", "/approvals", { title: "You approve", taskIds: [first.id] });
    await ctx.request("POST", `${base()}/approvals/${signOff.id}/approve`, { decisionNote: "Good." });

    const chain = (await queue()).groups[0]?.items[0]?.chain ?? [];
    expect(chain.map((step) => step.title)).toEqual(["Reviewer signed off", "You approve"]);
    expect(chain[0]).toMatchObject({ approvalId: signOff.id, status: "approved", decidedBy: { kind: "user" } });
    expect(chain[0]?.decidedAt).not.toBeNull();
    expect(chain[1]).toMatchObject({ approvalId: publish.id, status: "pending", decidedBy: null, decidedAt: null });
  });

  it("puts the work items under no function in a group of their own, last", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    await askedItem("Connect YouTube", channel.id);
    await askedItem("Sign the lease", null);
    const answer = await queue();
    expect(answer.groups.map((group) => group.businessFunctionId)).toEqual([channel.id, null]);
    expect(answer.groups[1]).toMatchObject({ businessFunctionName: null, businessFunctionSlug: null, businessFunctionStatus: null, teamId: null });
    expect(answer.groups[1]?.items[0]?.chain).toEqual([]);
  });

  /**
   * P4.3: the queue reads the stored date, and nothing derives one.
   *
   * Longest wait first. A work item nothing outside the company holds has no date, so it comes after every
   * item that has one. The dates here are older than the rows, which is the point: a queue that sorted by
   * when the row was written would answer the other way round.
   */
  it("puts the longest wait first, and the work nobody outside holds last", async () => {
    const cash = await makeFunction("Collect what we are owed", "collect-what-we-are-owed");
    const waiting = (title: string, who: string | null, since: string | null) =>
      json<Case>("POST", "/cases", {
        title,
        businessFunctionId: cash.id,
        asks: { verb: "do", instruction: `Approve ${title}`, confirmLabel: "Approved" },
        ...(who ? { waitingOn: who, waitingSince: since } : {}),
      });
    // Filed youngest first, so the order the queue answers cannot come from the order they were written.
    await waiting("Invoice 2043 to Pennant Rail", null, null);
    await waiting("Invoice 2042 to Harbourline Safety", "Harbourline Safety accounts payable", "2026-10-26T09:00:00.000Z");
    await waiting("Invoice 2041 to Trellis Foods", "Trellis Foods accounts payable", "2026-10-20T09:00:00.000Z");

    const items = (await queue()).groups[0]?.items ?? [];
    expect(items.map((item) => item.case.title)).toEqual(["Invoice 2041 to Trellis Foods", "Invoice 2042 to Harbourline Safety", "Invoice 2043 to Pennant Rail"]);
    expect(items.map((item) => item.case.waitingOn)).toEqual(["Trellis Foods accounts payable", "Harbourline Safety accounts payable", null]);
    expect(items.every((item) => item.case.blockers.length === 0)).toBe(true);
  });

  it("is empty for a company that owes nobody anything, and not found for a company that does not exist", async () => {
    await makeFunction("Generated Genius AI", "generated-genius-ai");
    expect(await queue()).toEqual({ groups: [] });
    expect((await ctx.request("GET", `/api/v1/companies/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50/waiting`)).status).toBe(404);
  });
});
