import { asc, eq } from "drizzle-orm";
import { commitments, newId, tasks, workProducts } from "@hindsight-os/db";
import type { ScheduleResult } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

vi.setConfig({ testTimeout: 30_000 });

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

const DAY_MS = 86_400_000;

/**
 * A lead puts 2 pages on the schedule of a team on the fake harness. Each item creates its work product. The
 * commitment is 2 work products in 7 days, with a cap of 1. No agent calls `create_work_product`.
 */
describe("scheduled items create their work products", () => {
  it("the rate refuses a third item, each item is the first task of its work product, and the second starts when the first is out", async () => {
    const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    const [lead, drafter, publisher] = [await hire("Lead"), await hire("Drafter"), await hire("Publisher")];
    const teamId = (await createTeam(ctx, companyId, { name: "Pages", slug: "pages-team", leadAgentId: lead.id, agentIds: [lead.id, drafter.id, publisher.id] })).id;
    const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Pages", slug: "pages", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [{ name: "subject", kind: "text", required: true, identity: true }] }] });
    const typeId = made.deliverableTypes[0]!.id;
    const stages = await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: drafter.id }, { key: "published", name: "Published", ownerAgentId: publisher.id }]);
    await ctx.db.insert(commitments).values({ id: newId(), companyId, businessFunctionId: made.id, kind: "rate", count: 2, periodMinutes: 7 * 24 * 60, wipCap: 1 });

    const key = boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, null)).id);
    const start = (day: number) => new Date(Date.now() + day * DAY_MS).toISOString();
    const item = (day: number, subject: string) => ({ title: `Page on ${subject}`, description: `1. Read what the team knows about ${subject}.`, assignee: { kind: "agent", id: drafter.id }, deliverableType: "page", fields: { subject }, startsAt: start(day) });
    const schedule = (items: unknown[]) => ctx.request("POST", "/api/v1/agents/me/schedule", { businessFunctionId: made.id, items }, key);
    const pages = () => ctx.db.select().from(workProducts).where(eq(workProducts.typeId, typeId)).orderBy(asc(workProducts.createdAt), asc(workProducts.id));
    const tasksOf = (workProductId: string) => ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProductId)).orderBy(asc(tasks.createdAt), asc(tasks.identifier));

    // 1. 3 items in 3 days break the rate. The whole list is refused, and no work product exists.
    const refused = await schedule([item(1, "pricing"), item(2, "memory"), item(3, "agents")]);
    expect(refused.status).toBe(400);
    const refusal = ((await refused.json()) as { error: { message: string; details: { field: string } } }).error;
    expect(refusal.message).toMatch(/^The commitment is 2 work products in 7 days\. \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2} already has 2\.$/);
    expect(refusal.details.field).toBe("items.2.startsAt");
    expect(await pages()).toHaveLength(0);

    // 2. 2 items are inside the rate. Each one creates its work product in Draft, with the item as its scheduled task.
    const accepted = await schedule([item(1, "pricing"), item(2, "memory")]);
    expect(accepted.status, await accepted.clone().text()).toBe(201);
    const [first, second] = ((await accepted.json()) as ScheduleResult).items;
    const made2 = await pages();
    expect(made2.map((page) => [page.title, page.stageId, page.fields.subject])).toEqual([["Page on pricing", stages.get("draft"), "pricing"], ["Page on memory", stages.get("draft"), "memory"]]);
    for (const [n, page] of made2.entries()) {
      expect((await tasksOf(page.id)).map((task) => [task.id, task.status, task.assigneeId, task.createdById])).toEqual([[[first, second][n]!.id, "scheduled", drafter.id, lead.id]]);
    }

    // 3. The first item starts at its time. The agents work it until it is out.
    ctx.fakeAdapter.behave({ markDone: true });
    expect(await ctx.services.schedule.startDue(new Date(Date.parse(first!.startsAt!) + 1000))).toBe(1);
    const page = async (n: number) => (await pages())[n]!;
    for (let turn = 0; turn < 10 && (await page(0)).sentOutAt === null; turn++) {
      await ctx.runtime.tick();
      await ctx.runtime.drain();
    }
    expect((await page(0)).sentOutAt).not.toBeNull();
    const worked = await tasksOf(made2[0]!.id);
    expect(worked.map((task) => [task.status, task.assigneeId, task.createdByKind, task.createdById])).toEqual([["done", drafter.id, "agent", lead.id], ["done", publisher.id, "agent", drafter.id]]);
    expect(worked[0]).toMatchObject({ title: "Page on pricing", description: "1. Read what the team knows about pricing." });
    expect(worked[1]!.title).not.toBe("");
    expect(worked[1]!.description).not.toBe("");

    // 4. The second item starts at its time: the first is out, so the cap of 1 has room.
    expect(await ctx.services.schedule.startDue(new Date(Date.parse(second!.startsAt!) + 1000))).toBe(1);
    expect((await tasksOf(made2[1]!.id))[0]).toMatchObject({ status: "todo", blockedReasonCode: null });

    // 5. The schedule made each work product. No task has a planned type, and no agent created a work product.
    expect(await pages()).toHaveLength(2);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId))).every((task) => task.plannedTypeId === null)).toBe(true);
  });
});
