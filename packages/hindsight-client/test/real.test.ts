import { HindsightError } from "../src/errors";
import { health } from "../src/health";
import { createRealHindsight } from "../src/real";

// Spec §11: one contract test hits a live Hindsight when HOS_HINDSIGHT_URL is set, and is skipped otherwise.
const url = process.env.HOS_HINDSIGHT_URL;
const probe = url ? await health(url, { timeoutMs: 2000 }) : null;
if (!url) console.log("real.test.ts: HOS_HINDSIGHT_URL is not set; the live contract test is skipped");
else if (probe && !probe.ok) console.log(`real.test.ts: Hindsight at ${url} is not reachable (${probe.error}); the live contract test is skipped`);

describe.skipIf(!url || !probe?.ok)(`createRealHindsight against ${url ?? ""} (contract)`, () => {
  const bankId = `hos-contract-${Date.now().toString(36)}-${process.pid}`;
  const hs = createRealHindsight({ baseUrl: url ?? "", apiKey: process.env.HOS_HINDSIGHT_API_KEY });
  const disposition = { skepticism: 4, literalism: 2, empathy: 5 };
  const zeros = { totalNodes: 0, totalDocuments: 0, totalObservations: 0, lastMemoryWriteAt: null, lastConsolidatedAt: null, pendingOperations: 0, failedOperations: 0 };

  afterAll(async () => {
    await hs.deleteBank(bankId);
  });

  it("provisions, reads back, counts, resyncs, and deletes idempotently", async () => {
    await hs.ensureBank({ bankId, reflectMission: "Ship one great video a week", disposition });
    expect(await hs.getBankConfig(bankId)).toMatchObject({ reflectMission: "Ship one great video a week", disposition });
    expect(await hs.getBankStats(bankId)).toEqual(zeros);
    expect(await hs.countMentalModels(bankId)).toBe(0);
    expect(await hs.countDocuments(bankId, ["agent:writer"])).toBe(0);

    await hs.ensureBank({ bankId, reflectMission: "Ship two great videos a week", disposition: { ...disposition, empathy: 1 } });
    expect(await hs.getBankConfig(bankId)).toMatchObject({ reflectMission: "Ship two great videos a week", disposition: { ...disposition, empathy: 1 } });

    await hs.deleteBank(bankId);
    await expect(hs.deleteBank(bankId)).resolves.toBeUndefined();
    const gone = await configOnceEvicted();
    expect(gone).toBeInstanceOf(HindsightError);
    expect((gone as HindsightError).status).toBe(404);
  }, 45_000);

  // Plan Part M, Task M1: a label group with `tag: true` puts its label into the tags of the fact it fits.
  it("a fact that fits a label value is recalled by the label's tag", async () => {
    const labelled = `${bankId}-labels`;
    try {
      await hs.ensureBank({ bankId: labelled, reflectMission: "Keep what the team learns.", disposition });
      await hs.updateBankConfig(labelled, {
        entityLabels: [{ key: "hypothesis", description: "The hypothesis of the team that a fact speaks to.", type: "multi-values", values: [{ value: "long-pages", description: "Pages over 2,000 words keep readers on the site longer." }], optional: true, tag: true }],
      });
      await hs.retain(labelled, [{ content: "The page of 3,000 words kept readers on the site for six minutes, twice the time of the short pages.", tags: ["fn:site"], scopes: [["fn:site"]], documentId: null }]);
      const deadline = Date.now() + 60_000;
      let hits: Awaited<ReturnType<typeof hs.recall>> = [];
      while (hits.length === 0 && Date.now() < deadline) {
        hits = await hs.recall(labelled, { query: "long pages readers", tagGroups: [{ tags: ["hypothesis:long-pages"], match: "all_strict" }], maxTokens: 1000 });
        if (hits.length === 0) await new Promise((r) => setTimeout(r, 2000));
      }
      expect(hits.length).toBeGreaterThan(0);
    } finally {
      await hs.deleteBank(labelled);
    }
  }, 90_000);

  // Hindsight caches the bank row per process (engine/bank_info_cache, HINDSIGHT_API_BANK_INFO_CACHE_TTL_SECONDS,
  // 30 s by default) and delete_bank evicts only the stats cache, so GET /config keeps answering 200 for a deleted
  // bank until that entry expires (measured: exactly 30 s). Poll until the 404 arrives, bounded by the TTL plus a margin.
  async function configOnceEvicted(): Promise<unknown> {
    const deadline = Date.now() + 40_000;
    for (;;) {
      const result = await hs.getBankConfig(bankId).catch((e: unknown) => e);
      if (result instanceof HindsightError || Date.now() > deadline) return result;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
});
