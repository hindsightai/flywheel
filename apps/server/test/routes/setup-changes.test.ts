import { eq, inArray } from "drizzle-orm";
import { tasks, teams } from "@hindsight-os/db";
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
 * A task that the server opened for the lead shows in the team's settings, with its kind, the person's words and the
 * dates. An open one shows with its status. A cancelled one and one of another team do not show.
 */
describe("the setup changes from the person's words", () => {
  const changes = async (team = teamId) => {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/teams/${team}/setup-changes`);
    expect(res.status, await res.clone().text()).toBe(200);
    return ((await res.json()) as SetupChangeList).items;
  };

  it("shows a closed setup change with what the lead changed, and an open one with its status, newest first", async () => {
    const lead = (await hireAgent(ctx, companyId, { name: "Lead" })) as { id: string };
    const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work" });
    const other = await createBusinessFunction(ctx, companyId, { teamId: (await createTeam(ctx, companyId, { name: "Other", slug: "other" })).id, name: "Other work", slug: "other-work" });
    const noted = (await createTask(ctx, companyId, { title: "A task", businessFunctionId: fn.id })) as Task;
    const said = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${noted.id}/comments`, { body: "The words of the person" });
    const commentId = ((await said.json()) as { id: string }).id;
    const open = (title: string, functionId: string) =>
      ctx.db.transaction(async (tx) => (await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title, assignee: { kind: "agent", id: lead.id }, businessFunctionId: functionId }), null, { silentAssign: true, openedWith: "setup_change", noteSourceId: `comment:${commentId}` })) as Task);
    const done = await open("Setup change one", fn.id);
    const stillOpen = await open("Setup change still open", fn.id);
    const cancelled = await open("Setup change cancelled", fn.id);
    const elsewhere = await open("Setup change of another team", other.id);
    // A lead that closed the task and said nothing gives the person no change to read, so the row does not show.
    const silent = await open("Setup change with no resolution", fn.id);
    await ctx.db.update(tasks).set({ status: "done", resolution: "  ", completedAt: new Date() }).where(eq(tasks.id, silent.id));
    await ctx.db.update(tasks).set({ status: "done", resolution: "The routine now runs on the first day.", completedAt: new Date() }).where(eq(tasks.id, done.id));
    await ctx.db.update(tasks).set({ status: "done", resolution: "Not mine." }).where(eq(tasks.id, elsewhere.id));
    await ctx.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, cancelled.id));

    await ctx.db.update(tasks).set({ status: "in_progress", createdAt: new Date(Date.UTC(2020, 0, 1)) }).where(eq(tasks.id, stillOpen.id));

    const items = await changes();
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ id: done.id, identifier: done.identifier, title: "Setup change one", kind: "note", status: "done", change: "The routine now runs on the first day.", quote: "The words of the person", personName: ctx.operator.displayName, link: { kind: "task", identifier: noted.identifier } });
    expect(Date.parse(items[0]!.saidAt!)).toBeGreaterThan(Date.now() - 60_000);
    expect(Date.parse(items[0]!.doneAt!)).toBeGreaterThan(Date.now() - 60_000);
    expect(items[1]).toMatchObject({ id: stillOpen.id, title: "Setup change still open", kind: "note", status: "in_progress", change: null, doneAt: null, quote: "The words of the person" });

    // An open task that is newer than the close of a done task comes first.
    await ctx.db.update(tasks).set({ createdAt: new Date(Date.now() + 60_000) }).where(eq(tasks.id, stillOpen.id));
    expect((await changes()).map((item) => item.id)).toEqual([stillOpen.id, done.id]);
  });

  it("shows the task of each rule that the person made, changed and removed, with the kind and the text of the rule", async () => {
    const lead = (await hireAgent(ctx, companyId, { name: "Lead" })) as { id: string };
    await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
    const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work" });
    const person = { kind: "user" as const, id: ctx.operator.id };
    const rule = await ctx.services.rules.create(companyId, { text: "Rule one.", businessFunctionId: fn.id }, person);
    await ctx.services.rules.change(companyId, rule.id, { text: "Rule one, changed." }, person);
    const [current] = (await ctx.services.rules.list(companyId)).filter((row) => row.text === "Rule one, changed.");
    await ctx.services.rules.drop(companyId, current!.id, person);
    const opened = await ctx.db.select().from(tasks).where(inArray(tasks.openedWith, ["rule_made", "rule_changed", "rule_removed"])).orderBy(tasks.createdAt, tasks.identifier);
    expect(opened).toHaveLength(3);
    for (const [at, task] of opened.entries()) await ctx.db.update(tasks).set({ status: "done", resolution: `Change ${at + 1}.`, completedAt: new Date(Date.UTC(2026, 10, 1 + at)) }).where(eq(tasks.id, task.id));

    const items = await changes();
    expect(items.map((item) => [item.kind, item.change, item.quote, item.personName, item.link])).toEqual([
      ["rule_removed", "Change 3.", "Rule one, changed.", null, null],
      ["rule_changed", "Change 2.", "Rule one, changed.", null, null],
      ["rule_made", "Change 1.", "Rule one.", null, null],
    ]);
    expect(items[2]).toMatchObject({ id: opened[0]!.id, saidAt: opened[0]!.createdAt.toISOString() });
  });

  it("is empty for a team with no setup change, and not found for an unknown team", async () => {
    expect(await changes()).toEqual([]);
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/teams/${UNKNOWN_ID}/setup-changes`)).status).toBe(404);
  });
});
