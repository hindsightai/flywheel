import { createRealHindsight, health } from "@hindsight-os/hindsight-client";
import { createTestContext, type TestContext } from "../test/harness";

// Spec §11: verifies the memory routes and the provisioning calls over a live Hindsight; skipped unless HOS_HINDSIGHT_URL is set and answers.
const url = process.env.HOS_HINDSIGHT_URL ?? "";
const probe = url ? await health(url, { timeoutMs: 2000 }) : null;
if (!url) console.log("hindsight-live.test.ts: HOS_HINDSIGHT_URL is not set; the live server test is skipped");
else if (probe && !probe.ok) console.log(`hindsight-live.test.ts: Hindsight at ${url} is not reachable (${probe.error}); skipped`);

describe.skipIf(!url || !probe?.ok)(`companies and agents over a live Hindsight at ${url}`, () => {
  const slug = `live-${Date.now().toString(36)}-${process.pid}`;
  const bankId = `hos-${slug}`;
  const apiKey = process.env.HOS_HINDSIGHT_API_KEY;
  // The raw fetches below bypass the client, so they carry the same key it would send.
  const headers: HeadersInit = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext({ hindsightUrl: url }, { hindsight: createRealHindsight({ baseUrl: url, apiKey }) });
  });
  afterAll(async () => {
    await fetch(`${url}/v1/default/banks/${bankId}`, { method: "DELETE", headers }).catch(() => undefined);
    await ctx?.close();
  });

  const config = async () => (await fetch(`${url}/v1/default/banks/${bankId}/config`, { headers })).json() as Promise<{ config: Record<string, unknown> }>;

  it("provisions the bank on create, serves live memory stats, resyncs on patch, and deletes the bank on request", async () => {
    const created = await ctx.request("POST", "/api/v1/companies", { name: "Live", slug, mission: "Ship one great video a week" });
    expect(created.status).toBe(201);
    const company = await created.json();
    expect(company.hindsightBankId).toBe(bankId);
    expect((await config()).config.reflect_mission).toBe("Ship one great video a week");

    const memory = await ctx.request("GET", `/api/v1/companies/${company.id}/memory`);
    expect(memory.status).toBe(200);
    expect(await memory.json()).toEqual({
      bankId,
      memories: 0,
      documents: 0,
      observations: 0,
      mentalModels: 0,
      lastMemoryWriteAt: null,
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 0,
    });

    const patched = await ctx.request("PATCH", `/api/v1/companies/${company.id}`, {
      mission: "Ship two",
      settings: { disposition: { skepticism: 5, literalism: 1, empathy: 2 } },
    });
    expect(patched.status).toBe(200);
    const after = (await config()).config;
    expect(after.reflect_mission).toBe("Ship two");
    expect([after.disposition_skepticism, after.disposition_literalism, after.disposition_empathy]).toEqual([5, 1, 2]);

    const hired = await ctx.request("POST", `/api/v1/companies/${company.id}/agents`, { name: "Wren Ito", title: "Staff writer" });
    expect(hired.status).toBe(201);
    const agent = await hired.json();
    const scope = await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/memory`);
    expect(scope.status).toBe(200);
    expect(await scope.json()).toEqual({ bankId, scope: { readTags: ["agent:wren-ito", "company"], writeTargets: ["agent:wren-ito", "company"], defaultWriteTag: "agent:wren-ito" }, documents: 0 });

    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}?deleteBank=true`)).status).toBe(204);
    expect(await configStatusOnceEvicted()).toBe(404);
  }, 45_000);

  // Hindsight caches the bank row per process (engine/bank_info_cache, HINDSIGHT_API_BANK_INFO_CACHE_TTL_SECONDS,
  // 30 s by default) and delete_bank evicts only the stats cache, so GET /config keeps answering 200 for a deleted
  // bank until that entry expires. Poll until the 404 arrives, bounded by the TTL plus a margin.
  async function configStatusOnceEvicted(): Promise<number> {
    const deadline = Date.now() + 40_000;
    for (;;) {
      const { status } = await fetch(`${url}/v1/default/banks/${bankId}/config`, { headers });
      if (status === 404 || Date.now() > deadline) return status;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
});
