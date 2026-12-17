import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { companySecrets } from "@hindsightai/db";
import { asAgent, createCompany, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

describe("company secrets", () => {
  it("stores, lists without values, replaces, and deletes", async () => {
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/ANTHROPIC_API_KEY`, { value: "sk-1" })).status).toBe(204);
    const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/secrets`)).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ key: "ANTHROPIC_API_KEY" });
    expect(JSON.stringify(list)).not.toContain("sk-1");
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/ANTHROPIC_API_KEY`, { value: "sk-2" })).status).toBe(204);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/secrets`)).json()).items).toHaveLength(1);
    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/secrets/ANTHROPIC_API_KEY`)).status).toBe(204);
    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/secrets/ANTHROPIC_API_KEY`)).status).toBe(404);
  });

  it("keeps the value encrypted at rest, readable only server-side", async () => {
    await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/OPENAI_API_KEY`, { value: "sk-plaintext" });
    const rows = await ctx.db.select().from(companySecrets);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ciphertext.startsWith("v1:")).toBe(true);
    expect(rows[0]?.ciphertext).not.toContain("sk-plaintext");
  });

  it("rejects a key that is not environment-variable shaped, and a missing company", async () => {
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/bad-key`, { value: "x" })).status).toBe(400);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/KEY_X`, { value: "" })).status).toBe(400);
    expect((await ctx.request("PUT", `/api/v1/companies/${UNKNOWN_ID}/secrets/KEY_X`, { value: "x" })).status).toBe(404);
  });
});

describe("an instance with no secrets key", () => {
  it("answers 503 with the fix instead of storing the value", async () => {
    const keyless = await createTestContext({ secretsKey: undefined });
    try {
      const company = (await createCompany(keyless, { name: "Keyless", slug: "keyless" })).id;
      const res = await keyless.request("PUT", `/api/v1/companies/${company}/secrets/ANTHROPIC_API_KEY`, { value: "sk-1" });
      expect(res.status).toBe(503);
      expect((await res.json()).error.code).toBe("secrets_unavailable");
      expect(await keyless.db.select().from(companySecrets)).toHaveLength(0);
    } finally {
      await keyless.close();
    }
  });
});

/**
 * The memory service is one process per instance, started before anyone has signed in anywhere, and a process reads
 * its environment once. Without this the first sign-in of a brand-new company would be picked up only on the next
 * start: the wizard would finish green and the first memory write would fail.
 */
describe("a stored sign-in tells the supervisor there is something new to pick up", () => {
  it("touches the instance's signal file with the key, and never the value", async () => {
    const instanceDir = mkdtempSync(join(tmpdir(), "flywheel-instance-"));
    const signalled = await createTestContext({ instanceDir });
    try {
      const company = (await createCompany(signalled, { name: "Signal", slug: "signal" })).id;
      const signal = join(instanceDir, "run", "credentials.changed");
      expect(existsSync(signal)).toBe(false);
      expect((await signalled.request("PUT", `/api/v1/companies/${company}/secrets/CLAUDE_CODE_OAUTH_TOKEN`, { value: "sk-ant-oat01-secret" })).status).toBe(204);
      const written = readFileSync(signal, "utf8");
      expect(written).toContain("CLAUDE_CODE_OAUTH_TOKEN");
      expect(written).not.toContain("sk-ant-oat01-secret");
      // Deleting one is a change too: the memory service must stop using what is gone.
      const before = statSync(signal).mtimeMs;
      await new Promise((r) => setTimeout(r, 5));
      expect((await signalled.request("DELETE", `/api/v1/companies/${company}/secrets/CLAUDE_CODE_OAUTH_TOKEN`)).status).toBe(204);
      expect(statSync(signal).mtimeMs).toBeGreaterThan(before);
    } finally {
      await signalled.close();
      rmSync(instanceDir, { recursive: true, force: true });
    }
  });

  it("is a no-op when nothing told the server where the instance lives", async () => {
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/OPENAI_API_KEY`, { value: "sk-1" })).status).toBe(204);
  });
});

/**
 * P5a: the vault's own API. `companyId` is the company the beforeEach already created — a second `createCompany(ctx)`
 * with the default body would collide on the slug, so every test here reuses it.
 */
describe("the vault's API", () => {
  it("lists a secret with its version and a short fingerprint, and never a value", async () => {
    await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/NOTION_TOKEN`, { value: "super-secret-value" });
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/secrets`);
    const body = (await res.json()) as { items: Array<{ key: string; latestVersion: number; fingerprint: string }> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ key: "NOTION_TOKEN", latestVersion: 1, name: "NOTION_TOKEN", bindingCount: 0 });
    expect(body.items[0]!.fingerprint).toHaveLength(8);
    expect(JSON.stringify(body)).not.toContain("super-secret-value");
  });

  it("rotates through its own verb, and the history shows both versions without either value", async () => {
    await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/NOTION_TOKEN`, { value: "one" });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/secrets/NOTION_TOKEN/rotate`, { value: "two" })).status).toBe(204);
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/secrets/NOTION_TOKEN/versions`);
    const body = (await res.json()) as { items: Array<{ version: number; status: string }> };
    expect(body.items.map((v) => `${v.version}:${v.status}`)).toEqual(["2:current", "1:superseded"]);
    expect(JSON.stringify(body)).not.toMatch(/\bone\b|\btwo\b/);
  });

  it("rotating a secret that does not exist is 404, not a silent create", async () => {
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/secrets/NOPE/rotate`, { value: "x" })).status).toBe(404);
  });

  it("reports the one built-in provider and its health", async () => {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/secret-providers`);
    const body = (await res.json()) as { items: Array<{ provider: string; health: string; isDefault: boolean }> };
    expect(body.items).toEqual([expect.objectContaining({ provider: "local_encrypted", isDefault: true, health: "healthy" })]);
  });

  it("declares what each member must supply, and says whether this one has", async () => {
    await ctx.request("POST", `/api/v1/companies/${companyId}/user-secrets`, { key: "FIGMA_TOKEN", name: "Figma token" });
    const before = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/user-secrets`)).json()) as { items: Array<{ filledIn: boolean }> };
    expect(before.items[0]!.filledIn).toBe(false);
    await ctx.request("PUT", `/api/v1/companies/${companyId}/user-secrets/FIGMA_TOKEN/value`, { value: "fig-x" });
    const after = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/user-secrets`)).json()) as { items: Array<{ filledIn: boolean }> };
    expect(after.items[0]!.filledIn).toBe(true);
    expect(JSON.stringify(after)).not.toContain("fig-x");
  });

  it("every secrets route stays the operator's: an agent key gets operator_only", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Probe" })) as { apiKey: { token: string } };
    for (const [method, path] of [["GET", "/secrets"], ["GET", "/secret-providers"], ["GET", "/user-secrets"]] as const) {
      const res = await ctx.request(method, `/api/v1/companies/${companyId}${path}`, undefined, asAgent(agent.apiKey.token));
      expect(await res.json()).toMatchObject({ error: { code: "operator_only" } });
    }
  });
});
