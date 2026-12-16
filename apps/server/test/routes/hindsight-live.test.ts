import { defaultBankId } from "../../src/slots/defaults";
import { createRealHindsight, health } from "@hindsightai/hindsight-client";
import { createTestContext, type TestContext } from "../support/harness";

// Spec §11: verifies the provisioning calls over a live Hindsight; skipped unless FLYWHEEL_HINDSIGHT_URL is set and answers.
const url = process.env.FLYWHEEL_HINDSIGHT_URL ?? "";
const probe = url ? await health(url, { timeoutMs: 2000 }) : null;
if (!url) console.log("hindsight-live.test.ts: FLYWHEEL_HINDSIGHT_URL is not set; the live server test is skipped");
else if (probe && !probe.ok) console.log(`hindsight-live.test.ts: Hindsight at ${url} is not reachable (${probe.error}); skipped`);

describe.skipIf(!url || !probe?.ok)(`companies and agents over a live Hindsight at ${url}`, () => {
  const slug = `live-${Date.now().toString(36)}-${process.pid}`;
  /** Part A: the bank of the team "Video". */
  let bankId: string;
  const apiKey = process.env.FLYWHEEL_HINDSIGHT_API_KEY;
  // The raw fetches below bypass the client, so they carry the same key it would send.
  const headers: HeadersInit = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext({ hindsightUrl: url }, { hindsight: createRealHindsight({ baseUrl: url, apiKey }) });
  });
  afterAll(async () => {
    if (bankId) await fetch(`${url}/v1/default/banks/${bankId}`, { method: "DELETE", headers }).catch(() => undefined);
    await ctx?.close();
  });

  const config = async () => (await fetch(`${url}/v1/default/banks/${bankId}/config`, { headers })).json() as Promise<{ config: Record<string, unknown> }>;

  it("provisions the team bank on team create, resyncs on patch, and deletes the bank on request", async () => {
    const created = await ctx.request("POST", "/api/v1/companies", { name: "Live", slug });
    expect(created.status).toBe(201);
    const company = await created.json();
    // Part A: the organization keeps no bank. Each team has its own.
    expect(company.hindsightBankId).toBeNull();
    const hired = await ctx.request("POST", `/api/v1/companies/${company.id}/agents`, { name: "Wren Ito", title: "Staff writer" });
    expect(hired.status).toBe(201);
    const agent = await hired.json();
    const team = await ctx.request("POST", `/api/v1/companies/${company.id}/teams`, { name: "Video", slug: "video", agentIds: [agent.id] });
    expect(team.status).toBe(201);
    bankId = defaultBankId(slug, "video", (await team.json()).id);
    expect((await config()).config.reflect_mission).toBe("");

    const patched = await ctx.request("PATCH", `/api/v1/companies/${company.id}`, { settings: { disposition: { skepticism: 5, literalism: 1, empathy: 2 } } });
    expect(patched.status).toBe(200);
    const after = (await config()).config;
    expect([after.disposition_skepticism, after.disposition_literalism, after.disposition_empathy]).toEqual([5, 1, 2]);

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
