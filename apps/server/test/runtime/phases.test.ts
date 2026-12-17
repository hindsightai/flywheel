import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());

describe("runtime phases", () => {
  it("runs a registered phase no more often than its interval", async () => {
    let runs = 0;
    ctx.runtime.registerPhase("test", { everyMs: 60_000, run: async () => void runs++ });
    const t0 = new Date("2026-10-21T10:00:00.000Z");
    await ctx.runtime.tick(t0);
    await ctx.runtime.tick(new Date(t0.getTime() + 30_000));
    expect(runs).toBe(1);
    await ctx.runtime.tick(new Date(t0.getTime() + 61_000));
    expect(runs).toBe(2);
  });

  it("a phase that throws does not fail the tick", async () => {
    ctx.runtime.registerPhase("boom", {
      everyMs: 1,
      run: async () => {
        throw new Error("nope");
      },
    });
    await expect(ctx.runtime.tick(new Date())).resolves.toMatchObject({ claimed: 0 });
  });
});
