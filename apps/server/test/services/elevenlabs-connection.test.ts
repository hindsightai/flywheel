import { eq } from "drizzle-orm";
import { toolCatalogEntries, toolConnections } from "@hindsightai/db";
import { aConnection } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(() => ctx.reset());
afterEach(() => vi.unstubAllGlobals());
afterAll(() => ctx.close());

async function legacyConnection() {
  const { company, connection } = await aConnection(ctx, { applicationKey: "elevenlabs", applicationType: "rest_api", transport: "rest_api", credentialKeys: ["VOICE_KEY"] });
  await ctx.db.update(toolConnections).set({ config: { url: "https://api.elevenlabs.io/v1", method: "api_key" } }).where(eq(toolConnections.id, connection.id));
  await ctx.services.secrets.put(company.id, "VOICE_KEY", "old-key");
  await ctx.services.secrets.bind(company.id, {
key: "VOICE_KEY", scope: "company", targetType: "tool_connection", targetId: connection.id,
    configPath: "headers.xi-api-key", versionSelector: "latest", required: true, label: "voice key"
}, null);
  return { company, connection };
}

it("upgrades the existing account and preserves its unverified health on later catalog reads", async () => {
  const { company, connection } = await legacyConnection();
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(init.method + " " + url);
    return Response.json({ detail: { status: "missing_permissions" } }, { status: 401 });
  });
  await ctx.services.toolCatalogStart.run();
  await ctx.services.toolConnections.refreshCatalog(company.id, connection.id);
  await ctx.services.toolCatalogStart.run();
  expect(calls).toEqual(["GET https://api.elevenlabs.io/v1/user"]);
  const entries = await ctx.db.select().from(toolCatalogEntries).where(eq(toolCatalogEntries.connectionId, connection.id));
  expect(entries.map(e => e.name).sort()).toEqual(["elevenlabs__list_voices", "elevenlabs__narrate"]);
  const [row] = await ctx.db.select().from(toolConnections).where(eq(toolConnections.id, connection.id));
  expect(row).toMatchObject({ health: "degraded", config: { elevenLabsAccountCheck: { status: "account_read_unavailable", key: "VOICE_KEY", version: 1 } } });
});

it("discards a late account check for a replaced credential version", async () => {
  const { company, connection } = await legacyConnection();
  vi.stubGlobal("fetch", async () => {
    await ctx.services.secrets.rotate(company.id, "VOICE_KEY", "replacement", null);
    return Response.json({ user_id: "old-account" });
  });
  const result = await ctx.services.toolConnections.healthCheck(company.id, connection.id);
  expect(result.config.elevenLabsAccountCheck).toBeUndefined();
  expect(result.health).toBe("unchecked");
});

it("keeps a configured key bound to the canonical endpoint when the account is edited", async () => {
  const { company, connection } = await legacyConnection();
  const patch = (config: Record<string, unknown>) => ctx.services.toolConnections.patchConnection(company.id, connection.id, { config });
  await expect(patch({ url: "https://example.org", method: "custom" })).rejects.toThrow();
  await expect(patch({ url: "https://api.elevenlabs.io/v1", method: "api_key", elevenLabsAccountCheck: { status: "connected", key: "VOICE_KEY", version: 1 } })).rejects.toThrow();
});
