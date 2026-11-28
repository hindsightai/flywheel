import { eq } from "drizzle-orm";
import { tasks } from "@hindsight-os/db";
import { TaskCreate, type SetupChangeList, type Task } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTask, createTeam, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let teamId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "setupchanges" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
});
afterAll(() => ctx.close());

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
