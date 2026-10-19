import { companySecrets } from "@hindsight-os/db";
import { createCompany, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
