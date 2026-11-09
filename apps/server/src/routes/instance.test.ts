import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { createTestContext, type TestContext } from "../test/harness";

const contexts: TestContext[] = [];
afterAll(async () => {
  for (const ctx of contexts) await ctx.close();
});

describe("GET /api/v1/instance", () => {
  it("names the version the server runs", async () => {
    const ctx = await createTestContext({ version: "0.3.0" }, { runtime: "manual" });
    contexts.push(ctx);
    const res = await ctx.request("GET", "/api/v1/instance");
    expect(res.status).toBe(200);
    expect((await res.json()).version).toBe("0.3.0");
  });

  it("names the version development when the CLI did not set HOS_VERSION", async () => {
    const config = loadConfig({ HOS_DATABASE_URL: "postgresql://hos:hos@localhost:5440/hindsight_os" });
    expect(config.version).toBe("development");
    const ctx = await createTestContext({ version: config.version }, { runtime: "manual" });
    contexts.push(ctx);
    expect((await (await ctx.request("GET", "/api/v1/instance")).json()).version).toBe("development");
  });

  it("reads HOS_VERSION", () => {
    expect(loadConfig({ HOS_DATABASE_URL: "postgresql://hos:hos@localhost:5440/hindsight_os", HOS_VERSION: "0.2.0-next.1" }).version).toBe("0.2.0-next.1");
  });
});
