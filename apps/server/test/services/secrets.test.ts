import { and, eq } from "drizzle-orm";
import { companySecrets, companySecretVersions, newId } from "@hindsight-os/db";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const current = async (companyId: string, key: string) => {
  const [secret] = await ctx.db
    .select()
    .from(companySecrets)
    .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key)));
  const versions = await ctx.db.select().from(companySecretVersions).where(eq(companySecretVersions.secretId, secret!.id));
  return { secret: secret!, versions };
};

describe("the vault's version history", () => {
  it("a first write creates version 1 and the secret's ciphertext is that version's", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "first");
    const { secret, versions } = await current(company.id, "NOTION_TOKEN");
    expect(secret.latestVersion).toBe(1);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, status: "current" });
    expect(versions[0]!.ciphertext).toBe(secret.ciphertext);
    expect(secret.fingerprint).toHaveLength(8);
  });

  it("a rotation keeps the old version readable, marks it superseded, and moves the current ciphertext", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "first");
    const before = await current(company.id, "NOTION_TOKEN");
    await ctx.services.secrets.rotate(company.id, "NOTION_TOKEN", "second", null);
    const after = await current(company.id, "NOTION_TOKEN");
    expect(after.secret.latestVersion).toBe(2);
    expect(after.versions.map((v) => `${v.version}:${v.status}`).sort()).toEqual(["1:superseded", "2:current"]);
    expect(after.secret.ciphertext).not.toBe(before.secret.ciphertext);
    expect(after.secret.ciphertext).toBe(after.versions.find((v) => v.version === 2)!.ciphertext);
    expect(await ctx.services.secrets.readValue(company.id, "NOTION_TOKEN")).toBe("second");
    expect(after.secret.lastRotatedAt).not.toBeNull();
  });

  it("the same value written twice is one rotation, not two: the fingerprint decides", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "same");
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "same");
    const { secret, versions } = await current(company.id, "NOTION_TOKEN");
    expect(secret.latestVersion).toBe(1);
    expect(versions).toHaveLength(1);
  });

  it("there is exactly one current version per secret, enforced by the database", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "a");
    const { secret } = await current(company.id, "NOTION_TOKEN");
    // Drizzle's own message is the failed SQL; the index that refused it is named on the driver error underneath.
    const failure = await ctx.db
      .insert(companySecretVersions)
      .values({ id: newId(), companyId: company.id, secretId: secret.id, version: 9, ciphertext: "x", fingerprintSha256: "y", status: "current" })
      .catch((error: unknown) => error);
    expect((failure as { cause?: { constraint_name?: string } }).cause?.constraint_name).toBe("company_secret_versions_one_current_uq");
  });

  it("every resolution is recorded, including the ones that found nothing", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.recordAccess({ companyId: company.id, key: "NOTION_TOKEN", version: null, consumer: "tool_connection:none", outcome: "missing", actor: null });
    const events = await ctx.services.secrets.accessEvents(company.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ key: "NOTION_TOKEN", outcome: "missing", version: null });
    expect(JSON.stringify(events)).not.toContain("ciphertext");
  });

  it("the P1 call sites still work unchanged: a put with no version argument, and readValue", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "CLAUDE_CODE_OAUTH_TOKEN", "oauth-token");
    expect(await ctx.services.secrets.keys(company.id)).toEqual(["CLAUDE_CODE_OAUTH_TOKEN"]);
    expect(await ctx.services.secrets.readValue(company.id, "CLAUDE_CODE_OAUTH_TOKEN")).toBe("oauth-token");
  });

  it("put's ON CONFLICT still resolves now that the uniqueness rule is a partial index", async () => {
    // Task 2 replaced the `(company_id, key)` table constraint with two partial unique indexes. Without the
    // matching `targetWhere`, this second put raises "no unique or exclusion constraint matching the ON CONFLICT
    // specification" — a Postgres error, not a type error, so only a test catches it.
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "one");
    await expect(ctx.services.secrets.put(company.id, "NOTION_TOKEN", "two")).resolves.toBeUndefined();
    expect((await current(company.id, "NOTION_TOKEN")).secret.latestVersion).toBe(2);
  });
});
