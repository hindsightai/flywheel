import { createRealHindsight, health, type RecallHit } from "@hindsight-os/hindsight-client";
import { pacingOf } from "@hindsight-os/shared";
import { labelsOf } from "../../src/services/memory-labels";

// Plan Part M, Task M3, Step 4 and PRD AC 25. Skipped unless HOS_HINDSIGHT_URL is set and answers.
const url = process.env.HOS_HINDSIGHT_URL ?? "";
const probe = url ? await health(url, { timeoutMs: 2000 }) : null;
if (!url) console.log("memory-labels-live.test.ts: HOS_HINDSIGHT_URL is not set; the live label test is skipped");
else if (probe && !probe.ok) console.log(`memory-labels-live.test.ts: Hindsight at ${url} is not reachable (${probe.error}); skipped`);

describe.skipIf(!url || !probe?.ok)(`the label groups over a live Hindsight at ${url}`, () => {
  const bankId = `hos-labels-${Date.now().toString(36)}-${process.pid}`;
  const hs = createRealHindsight({ baseUrl: url, apiKey: process.env.HOS_HINDSIGHT_API_KEY });

  afterAll(async () => {
    await hs.deleteBank(bankId);
  });

  it("a comment that speaks to a hypothesis, retained with no hypothesis tag, is recalled by hypothesis:<slug>", async () => {
    await hs.ensureBank({ bankId, reflectMission: "Keep what the team learns.", disposition: { skepticism: 3, literalism: 3, empathy: 3 } });
    const today = new Date().toISOString().slice(0, 10);
    const groups = labelsOf(
      {
        hypotheses: [{ slug: "long-pages", title: "Pages over 2,000 words keep readers longer", expected: { direction: "up", size: "twice the time on the page", showsBy: today }, status: "testing", decidedOn: null }],
        measures: [{ key: "minutes", name: "Minutes on the page", unit: "count", fromName: "Analytics" }],
        tests: [],
      },
      today,
      pacingOf({}),
    );
    await hs.updateBankConfig(bankId, { entityLabels: groups });
    await hs.retain(bankId, [{ content: "The person said: the page of 3,000 words kept readers for six minutes, twice as long as the short pages.", tags: ["fn:site", "kind:feedback"], scopes: [["fn:site"]], documentId: null }]);
    const deadline = Date.now() + 60_000;
    let hits: RecallHit[] = [];
    while (hits.length === 0 && Date.now() < deadline) {
      hits = await hs.recall(bankId, { query: "long pages readers minutes", tagGroups: [{ tags: ["hypothesis:long-pages"], match: "all_strict" }], maxTokens: 1000 });
      if (hits.length === 0) await new Promise((r) => setTimeout(r, 2000));
    }
    expect(hits.length).toBeGreaterThan(0);
  }, 90_000);
});
