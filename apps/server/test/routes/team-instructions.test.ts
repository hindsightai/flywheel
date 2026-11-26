import { eq } from "drizzle-orm";
import { tasks } from "@hindsight-os/db";
import { TaskCreate, type SetupChangeList, type Task, type TeamInstruction, type TeamInstructionList } from "@hindsight-os/shared";
import { asAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Plan Task B4: the team's instructions. A person lists, adds, edits and removes a line. A line keeps the person's
 * quote, the person and the date. A viewer reads and writes nothing. An agent key writes nothing. The texts are
 * placeholders. They say nothing about how any team works.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "teaminstructions" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => ctx.close());

const path = (team = teamId, company = companyId) => `/api/v1/companies/${company}/teams/${team}/instructions`;
const list = async () => ((await (await ctx.request("GET", path())).json()) as TeamInstructionList).items;
const add = async (text: string) => {
  const res = await ctx.request("POST", path(), { text });
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as TeamInstruction;
};

describe("the team's instructions", () => {
  it("adds a line with the person and the date, and lists the lines oldest first", async () => {
    const first = await add("Line one");
    await add("Line two");
    expect(first).toMatchObject({ teamId, text: "Line one", quote: null, personName: ctx.operator.displayName, link: null });
    expect(Date.parse(first.createdAt)).toBeGreaterThan(Date.now() - 60_000);
    expect((await list()).map((line) => line.text)).toEqual(["Line one", "Line two"]);
  });

  /** Plan Task F3: the run prompt reads the newest lines that fit in its cap. Each line says if an agent reads it. */
  it("marks each line an agent reads, and an older line that does not fit in the prompt", async () => {
    // Five lines of 490 characters fit in the 3,000 characters of the section. The two oldest do not.
    const long = (n: number) => `Line ${n} ${"x".repeat(483)}`;
    const numbers = [1, 2, 3, 4, 5, 6, 7];
    for (const n of numbers) await add(long(n));
    const lines = await list();
    expect(lines.map((line) => line.text)).toEqual(numbers.map(long));
    expect(lines.map((line) => line.read)).toEqual([false, false, true, true, true, true, true]);
    expect((await add("Line 8")).read).toBe(true);
  });

  it("edits the text, and keeps the quote and the date", async () => {
    // Task C5 adds a line from a comment, with the person's words as its quote.
    const line = await ctx.services.teamInstructions.add(companyId, teamId, { text: "Line one", quote: "The words of the person" }, ctx.operator.id);
    const res = await ctx.request("PATCH", `${path()}/${line.id}`, { text: "Line one, changed" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ ...line, text: "Line one, changed" });
  });

  it("removes a line, so no read shows it", async () => {
    const line = await add("Line one");
    expect((await ctx.request("DELETE", `${path()}/${line.id}`)).status).toBe(204);
    expect(await list()).toEqual([]);
    expect(await ctx.services.teamInstructions.activeTexts(companyId, teamId)).toEqual([]);
    expect((await ctx.request("PATCH", `${path()}/${line.id}`, { text: "again" })).status).toBe(404);
  });

  it("refuses an empty line", async () => {
    expect((await ctx.request("POST", path(), { text: " " })).status).toBe(400);
  });

  it("keeps the lines of one team apart from another", async () => {
    const other = (await createTeam(ctx, companyId, { name: "Other", slug: "other" })).id;
    const line = await add("Line one");
    expect(((await (await ctx.request("GET", path(other))).json()) as TeamInstructionList).items).toEqual([]);
    expect((await ctx.request("PATCH", `${path(other)}/${line.id}`, { text: "changed" })).status).toBe(404);
  });

  it("is not found for an unknown team or another organization", async () => {
    expect((await ctx.request("GET", path(UNKNOWN_ID))).status).toBe(404);
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await ctx.request("GET", path(teamId, other))).status).toBe(404);
  });

  it("lets a viewer read and write nothing", async () => {
    const line = await add("Line one");
    vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("viewer");
    expect((await ctx.request("GET", path())).status).toBe(200);
    expect((await ctx.request("POST", path(), { text: "Line two" })).status).toBe(403);
    expect((await ctx.request("PATCH", `${path()}/${line.id}`, { text: "changed" })).status).toBe(403);
    expect((await ctx.request("DELETE", `${path()}/${line.id}`)).status).toBe(403);
    vi.restoreAllMocks();
    expect((await list()).map((row) => row.text)).toEqual(["Line one"]);
  });

  it("lets an agent key write nothing", async () => {
    const agent = (await hireAgent(ctx, companyId, { name: "Writer" })) as { apiKey: { token: string } };
    const res = await ctx.request("POST", path(), { text: "Line one" }, asAgent(agent.apiKey.token));
    expect([401, 403]).toContain(res.status);
    expect(await list()).toEqual([]);
  });
});

/**
 * Plan Task C5: a setup change that the lead closed shows in the team's settings, with the person's words and the
 * date. An open one, a cancelled one and one of another team do not show.
 */
describe("the setup changes from the person's words", () => {
  const changes = async (team = teamId) => {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/teams/${team}/setup-changes`);
    expect(res.status, await res.clone().text()).toBe(200);
    return ((await res.json()) as SetupChangeList).items;
  };

  it("shows a closed setup change with its title, the quote, the person, the date and what the lead changed", async () => {
    const lead = (await hireAgent(ctx, companyId, { name: "Lead" })) as { id: string };
    const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work" });
    const other = await createBusinessFunction(ctx, companyId, { teamId: (await createTeam(ctx, companyId, { name: "Other", slug: "other" })).id, name: "Other work", slug: "other-work" });
    const noted = (await createTask(ctx, companyId, { title: "A task", businessFunctionId: fn.id })) as Task;
    const said = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${noted.id}/comments`, { body: "The words of the person" });
    const commentId = ((await said.json()) as { id: string }).id;
    const open = (title: string, functionId: string) =>
      ctx.db.transaction(async (tx) => (await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title, assignee: { kind: "agent", id: lead.id }, businessFunctionId: functionId }), null, { silentAssign: true, openedWith: "setup_change", noteSourceId: `comment:${commentId}` })) as Task);
    const done = await open("Setup change one", fn.id);
    await open("Setup change still open", fn.id);
    const cancelled = await open("Setup change cancelled", fn.id);
    const elsewhere = await open("Setup change of another team", other.id);
    // A lead that closed the task and said nothing gives the person no change to read, so the row does not show.
    const silent = await open("Setup change with no resolution", fn.id);
    await ctx.db.update(tasks).set({ status: "done", resolution: "  ", completedAt: new Date() }).where(eq(tasks.id, silent.id));
    await ctx.db.update(tasks).set({ status: "done", resolution: "The routine now runs on the first day.", completedAt: new Date() }).where(eq(tasks.id, done.id));
    await ctx.db.update(tasks).set({ status: "done", resolution: "Not mine." }).where(eq(tasks.id, elsewhere.id));
    await ctx.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, cancelled.id));

    const items = await changes();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: done.id, identifier: done.identifier, title: "Setup change one", change: "The routine now runs on the first day.", quote: "The words of the person", personName: ctx.operator.displayName, link: { kind: "task", identifier: noted.identifier } });
    expect(Date.parse(items[0]!.saidAt!)).toBeGreaterThan(Date.now() - 60_000);
    expect(Date.parse(items[0]!.doneAt)).toBeGreaterThan(Date.now() - 60_000);
  });

  it("is empty for a team with no setup change, and not found for an unknown team", async () => {
    expect(await changes()).toEqual([]);
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/teams/${UNKNOWN_ID}/setup-changes`)).status).toBe(404);
  });
});
