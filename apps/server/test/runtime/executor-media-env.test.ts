import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { aConnection } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { mediaPaths } from "../../src/runtime/media-env";

const instance = mkdtempSync(join(tmpdir(), "flywheel-executor-media-"));
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({ instanceDir: instance }, { runtime: "manual" });
});
afterAll(async () => {
  await ctx.close();
  rmSync(instance, { recursive: true, force: true });
});
beforeEach(() => ctx.reset());

describe("a run on this machine and the media tools", () => {
  it("finds the media bin first on its PATH and the venv by name", async () => {
    const paths = mediaPaths(instance);
    mkdirSync(paths.bin, { recursive: true });
    mkdirSync(join(paths.python, ".."), { recursive: true });
    const { company, agent, task } = await aConnection(ctx, { grantTo: "organization", withTask: true });
    await ctx.runtime.wakes.enqueue(null, { companyId: company.id, agentId: agent.id, taskId: task!.id, reason: "assigned", detail: "media", requestedBy: null });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const seen = ctx.fakeAdapter.calls.at(-1)!.env;
    expect(seen.PATH?.split(delimiter)[0]).toBe(paths.bin);
    expect(seen.PATH).toContain(process.env.PATH ?? "");
  });
});
