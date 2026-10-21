import { eq } from "drizzle-orm";
import { aggregatorAccounts } from "@hindsight-os/db";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { createAggregatorsService } from "./aggregators";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

interface Call {
  url: string;
  headers: Record<string, string>;
}

/** A provider that answers whatever the test says, and records exactly what it was asked. */
function stubProvider(answer: () => Promise<Response> | Response) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), headers: { ...((init?.headers ?? {}) as Record<string, string>) } });
    return answer();
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const service = (fetchImpl: typeof fetch) =>
  createAggregatorsService({
    db: ctx.db,
    log: { info: () => undefined, warn: () => undefined },
    secrets: { put: ctx.services.secrets.put, readValue: ctx.services.secrets.readValue, remove: ctx.services.secrets.remove },
    fetchImpl,
  });

const row = async (companyId: string) => (await ctx.db.select().from(aggregatorAccounts).where(eq(aggregatorAccounts.companyId, companyId)))[0];

describe("connecting an aggregator account", () => {
  it("lists both providers before either is connected, so the page shows what could be connected", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const accounts = await service(stubProvider(() => json(200, {})).fetchImpl).list(company.id);
    expect(accounts.map((a) => a.provider)).toEqual(["composio", "arcade"]);
    expect(accounts.every((a) => a.status === "not_connected" && a.messageCode === "not_connected")).toBe(true);
    expect(accounts.map((a) => a.secretKey)).toEqual(["COMPOSIO_API_KEY", "ARCADE_API_KEY"]);
  });

  it("asks Composio for its toolkits with the key in x-api-key, and reports the count", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const provider = stubProvider(() => json(200, { items: [{ slug: "github" }], total_items: 312, total_pages: 312, current_page: 1 }));
    const account = await service(provider.fetchImpl).connect(company.id, "composio", "ck_live_example");

    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]!.url).toBe("https://backend.composio.dev/api/v3.1/toolkits?limit=1");
    expect(provider.calls[0]!.headers["x-api-key"]).toBe("ck_live_example");
    expect(account).toMatchObject({ status: "connected", messageCode: "connected", catalogCount: 312, messageParams: { services: 312 } });
  });

  /** Arcade has no toolkits route and authenticates with a bearer token. Both were got wrong before the docs were read. */
  it("asks Arcade for its apps with a bearer token", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const provider = stubProvider(() => json(200, { items: [], limit: 1, offset: 0, total_count: 48 }));
    const account = await service(provider.fetchImpl).connect(company.id, "arcade", "arc_example");

    expect(provider.calls[0]!.url).toBe("https://api.arcade.dev/v1/apps?limit=1");
    expect(provider.calls[0]!.headers.authorization).toBe("Bearer arc_example");
    expect(account).toMatchObject({ status: "connected", catalogCount: 48 });
  });

  /**
   * The security property this file exists for. Composio's 401 body echoes a masked fragment of the key you sent
   * (`"Invalid API key: bog**c123"`). Nothing a provider says about a credential may reach our database, so the
   * stored row is checked field by field rather than trusting that we happen not to have written it.
   */
  it("keeps nothing the provider said about the key, and nothing of the key itself", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const provider = stubProvider(() => json(401, { error: { message: "Invalid API key: sec**9999", code: 801, slug: "APIKey_InvalidAPIKey", status: 401 } }));
    const account = await service(provider.fetchImpl).connect(company.id, "composio", "secret_key_9999");

    expect(account).toMatchObject({ status: "rejected", messageCode: "key_rejected", messageParams: {} });
    const stored = JSON.stringify(await row(company.id));
    expect(stored).not.toContain("secret_key_9999");
    expect(stored).not.toContain("sec**9999");
    expect(stored).not.toContain("APIKey_InvalidAPIKey");
    expect(stored).not.toContain("Invalid API key");
  });

  /** A refused key is still the operator's key: it stays stored so they can look at it, recheck it, or replace it. */
  it("stores the key even when the check refuses it, so a recheck is possible", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await service(stubProvider(() => json(401, {})).fetchImpl).connect(company.id, "composio", "wrong-at-first");
    expect(await ctx.services.secrets.readValue(company.id, "COMPOSIO_API_KEY")).toBe("wrong-at-first");

    const good = stubProvider(() => json(200, { total_items: 7 }));
    const account = await service(good.fetchImpl).recheck(company.id, "composio");
    expect(good.calls[0]!.headers["x-api-key"]).toBe("wrong-at-first");
    expect(account).toMatchObject({ status: "connected", catalogCount: 7 });
  });

  /**
   * "We could not reach Composio" and "you have nothing" are different claims. A failed check must not blank a
   * count that was true when it was written, or a flaky network reads as a catalogue that emptied itself.
   */
  it("a later failure keeps the last good count rather than zeroing it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const svc = service(stubProvider(() => json(200, { total_items: 312 })).fetchImpl);
    await svc.connect(company.id, "composio", "k");

    const down = service(
      stubProvider(() => {
        throw new TypeError("fetch failed");
      }).fetchImpl,
    );
    const account = await down.recheck(company.id, "composio");
    expect(account).toMatchObject({ status: "unreachable", messageCode: "unreachable", catalogCount: 312 });
  });

  /** A provider that is up but unhappy is not a key that is wrong, and the operator must not be sent to rotate one. */
  it("tells a 503 apart from a refused key", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const account = await service(stubProvider(() => json(503, { error: "down" })).fetchImpl).connect(company.id, "arcade", "k");
    expect(account).toMatchObject({ status: "unreachable", messageCode: "provider_error", messageParams: { status: 503 } });
  });

  it("disconnecting takes the key out of the vault and the row with it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const svc = service(stubProvider(() => json(200, { total_items: 3 })).fetchImpl);
    await svc.connect(company.id, "composio", "k");

    const account = await svc.disconnect(company.id, "composio");
    expect(account).toMatchObject({ status: "not_connected", messageCode: "not_connected", catalogCount: null });
    expect(await ctx.services.secrets.readValue(company.id, "COMPOSIO_API_KEY")).toBeNull();
    expect(await row(company.id)).toBeUndefined();
  });

  it("connecting again replaces the key rather than making a second account", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const svc = service(stubProvider(() => json(200, { total_items: 1 })).fetchImpl);
    await svc.connect(company.id, "composio", "first");
    await svc.connect(company.id, "composio", "second");
    expect(await ctx.db.select().from(aggregatorAccounts).where(eq(aggregatorAccounts.companyId, company.id))).toHaveLength(1);
    expect(await ctx.services.secrets.readValue(company.id, "COMPOSIO_API_KEY")).toBe("second");
  });
});
