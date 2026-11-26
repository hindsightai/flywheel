import { sql } from "drizzle-orm";
import { aCatalog, aPolicy } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe("rate-limit counters", () => {
  it("counts within the window, denies past the limit, and starts again in the next window", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const policy = await aPolicy(ctx, company.id, { name: "Three an hour", policyType: "rate_limit", selector: {}, config: { limit: 3, windowKind: "hour", scope: "agent" } });
    const now = new Date("2026-10-20T12:30:00.000Z");
    const consume = () => ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "hour", now);
    expect(await consume()).toMatchObject({ count: 1, limited: false });
    expect(await consume()).toMatchObject({ count: 2, limited: false });
    expect(await consume()).toMatchObject({ count: 3, limited: false });
    expect(await consume()).toMatchObject({ count: 4, limited: true, resetAt: new Date("2026-10-20T13:00:00.000Z") });
    const next = await ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "hour", new Date("2026-10-20T13:00:01.000Z"));
    expect(next).toMatchObject({ count: 1, limited: false });
  });

  it("two concurrent calls cannot both see the last slot", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const policy = await aPolicy(ctx, company.id, { name: "One a minute", policyType: "rate_limit", selector: {}, config: { limit: 1, windowKind: "minute", scope: "agent" } });
    const now = new Date("2026-10-20T12:30:00.000Z");
    const consume = (key: string) => ctx.services.toolPolicies.consume(company.id, policy.id, key, "minute", now);

    // Warm the pool before racing anything. postgres.js opens connections lazily, so without this the second call
    // queues behind the first on one connection, the writes are serialized by the client rather than by Postgres,
    // and a read-then-write increment passes this test while still handing the same slot to two callers. These four
    // overlapping sleeps leave four connections open, which is the pool's width.
    await Promise.all(Array.from({ length: 4 }, () => ctx.db.execute(sql`select pg_sleep(0.02)`)));

    const [first, second] = await Promise.all([consume("agent:a1"), consume("agent:a1")]);
    expect([first!.limited, second!.limited].sort()).toEqual([false, true]);

    // And at a width where a lost update cannot hide: twelve at once must still hand out exactly one slot, and the
    // counter must land on exactly twelve. One statement does that. A read, a decision and a write either loses
    // counts or collides on the window's unique index, and this assertion is the one that catches it either way.
    const many = await Promise.all(Array.from({ length: 12 }, () => consume("agent:a2")));
    expect(many.filter((v) => !v.limited)).toHaveLength(1);
    expect(Math.max(...many.map((v) => v.count))).toBe(12);
  });

  it("counts separately per scope key, so one agent's spending is not another's", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const policy = await aPolicy(ctx, company.id, { name: "One a day", policyType: "rate_limit", selector: {}, config: { limit: 1, windowKind: "day", scope: "agent" } });
    const now = new Date("2026-10-20T12:30:00.000Z");
    expect((await ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "day", now)).limited).toBe(false);
    expect((await ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a2", "day", now)).limited).toBe(false);
    expect((await ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "day", now)).limited).toBe(true);
  });
});
