import { aTypedTask, asAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;

/** A deliverable task: a task with a deliverable type. Search names it a work item. */
async function aDeliverableTask(title: string): Promise<{ id: string; identifier: string }> {
  const team = await createTeam(ctx, companyId);
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Watch competitors", slug: "watch-competitors", deliverableTypes: [{ key: "battlecard", label: "Battlecard" }] });
  return (await aTypedTask(ctx, companyId, { title, deliverableTypeId: fn.deliverableTypes[0]!.id })) as { id: string; identifier: string };
}
const search = async (q: string) => {
  const res = await ctx.request("GET", `${base()}/search?q=${encodeURIComponent(q)}`);
  expect(res.status).toBe(200);
  return (await res.json()).items as { kind: string; id: string; title: string; identifier: string | null; detail: string | null; owner: { kind: string; id: string; identifier: string | null } | null }[];
};

describe("GET .../search", () => {
  it("finds tasks, work items, documents and agents, and names the kind of each", async () => {
    const task = (await createTask(ctx, companyId, { title: "Research Mem0 pricing" })) as { id: string; identifier: string };
    const item = await aDeliverableTask("Mem0 battlecard");
    const doc = await (await ctx.request("POST", `${base()}/documents`, { ownerKind: "task", ownerId: task.id, key: "baseline", title: "Competitor baseline", body: "Mem0 and Zep." })).json();
    const agent = (await hireAgent(ctx, companyId, { role: "researcher", name: "Mem0 Analyst" })) as { id: string };
    await createTask(ctx, companyId, { title: "Something else" });

    const found = await search("mem0");
    const byKind = Object.fromEntries(found.map((row) => [row.kind, row]));
    expect(found.map((row) => row.kind).sort()).toEqual(["agent", "document", "task", "work_item"]);
    expect(byKind.task).toMatchObject({ id: task.id, title: "Research Mem0 pricing", identifier: task.identifier });
    expect(byKind.work_item).toMatchObject({ id: item.id, title: "Mem0 battlecard", identifier: item.identifier });
    // A deliverable task is a work item, and only that.
    expect(found.filter((row) => row.id === item.id)).toHaveLength(1);
    expect(byKind.agent).toMatchObject({ id: agent.id, title: "Mem0 Analyst", identifier: null });
    // The title does not hold "Mem0". The current body does.
    expect(byKind.document).toMatchObject({ id: doc.id, title: "Competitor baseline" });

    const docs = await search("baseline");
    expect(docs).toEqual([{ kind: "document", id: doc.id, title: "Competitor baseline", identifier: null, detail: "baseline", owner: { kind: "task", id: task.id, identifier: task.identifier } }]);
  });

  it("reads only the current body of a document", async () => {
    const task = (await createTask(ctx, companyId, { title: "One" })) as { id: string };
    const doc = await (await ctx.request("POST", `${base()}/documents`, { ownerKind: "task", ownerId: task.id, key: "notes", title: "Notes", body: "About Zep." })).json();
    await ctx.request("PUT", `${base()}/documents/${doc.id}`, { body: "About Letta." });
    expect(await search("zep")).toEqual([]);
    expect((await search("letta")).map((row) => row.title)).toEqual(["Notes"]);
  });

  it("finds a work item and a task by identifier", async () => {
    const task = (await createTask(ctx, companyId, { title: "One" })) as { identifier: string };
    const item = await aDeliverableTask("Two");
    expect((await search(task.identifier)).map((row) => [row.kind, row.title])).toEqual([["task", "One"]]);
    expect((await search(item.identifier)).map((row) => [row.kind, row.title])).toEqual([["work_item", "Two"]]);
  });

  it("answers nothing for a query under two characters, and matches % literally", async () => {
    await createTask(ctx, companyId, { title: "Raise the price 50%" });
    await createTask(ctx, companyId, { title: "Raise the price 500" });
    expect(await search("R")).toEqual([]);
    expect((await search("50%")).map((row) => row.title)).toEqual(["Raise the price 50%"]);
  });

  /** Search reads every document title in the organization. The agent surface does not list it, so an agent key is refused. */
  it("refuses an agent key", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { apiKey: { token: string } };
    const res = await ctx.request("GET", `${base()}/search?q=mem0`, undefined, asAgent(agent.apiKey.token));
    expect(res.status).toBe(403);
  });
});
