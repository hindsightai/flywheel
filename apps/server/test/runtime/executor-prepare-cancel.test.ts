import type * as CodeWorkspaces from "../../src/services/code-workspaces";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { runs } from "@hindsight-os/db";
import { aCodeRepository, aCodeWorkProduct, nameRepository, type CodeRepository } from "../support/code-repository";
import { lastRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** A hook that runs after the last git command of a prepare. A cancel lands there. */
const afterPrepare = vi.hoisted(() => ({ run: async (): Promise<void> => undefined }));

vi.mock("../../src/services/code-workspaces", async (original) => {
  const real = await original<typeof CodeWorkspaces>();
  return {
    ...real,
    prepareClone: async (input: Parameters<typeof real.prepareClone>[0]) => {
      const clone = await real.prepareClone(input);
      await afterPrepare.run();
      return clone;
    },
  };
});

let ctx: TestContext;
let instanceDir: string;
let repository: CodeRepository;

beforeAll(async () => {
  instanceDir = mkdtempSync(join(tmpdir(), "hos-exec-cancel-"));
  ctx = await createTestContext({ instanceDir }, { runtime: "manual" });
}, 120_000);
afterEach(() => repository.remove());
afterAll(async () => {
  await ctx.close();
  rmSync(instanceDir, { recursive: true, force: true });
});

describe("a cancel after the last git command of a prepare", () => {
  it("ends the run as cancelled, and the adapter is never called", async () => {
    await ctx.reset();
    const setup = await aCodeWorkProduct(ctx);
    repository = await aCodeRepository(ctx, setup.company.id, setup.engineer.id);
    await nameRepository(ctx, setup.task.id, repository.id);
    afterPrepare.run = async () => {
      await ctx.db.update(runs).set({ cancelRequestedAt: new Date() }).where(eq(runs.companyId, setup.company.id));
      await new Promise((resolve) => setTimeout(resolve, 500));
    };
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ failureCode: "cancelled" });
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
  });
});
