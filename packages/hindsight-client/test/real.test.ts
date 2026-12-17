import { health } from "../src/health";
import { createRealHindsight } from "../src/real";

// Spec §11: one contract test hits a live Hindsight when FLYWHEEL_HINDSIGHT_URL is set, and is skipped otherwise.
const url = process.env.FLYWHEEL_HINDSIGHT_URL;
const probe = url ? await health(url, { timeoutMs: 2000 }) : null;
if (!url) console.log("real.test.ts: FLYWHEEL_HINDSIGHT_URL is not set; the live contract test is skipped");
else if (probe && !probe.ok) console.log(`real.test.ts: Hindsight at ${url} is not reachable (${probe.error}); the live contract test is skipped`);

describe.skipIf(!url || !probe?.ok)(`createRealHindsight against ${url ?? ""} (contract)`, () => {
  const bankId = `flywheel-contract-${Date.now().toString(36)}-${process.pid}`;
  const hs = createRealHindsight({ baseUrl: url ?? "", apiKey: process.env.FLYWHEEL_HINDSIGHT_API_KEY });
  const disposition = { skepticism: 4, literalism: 2, empathy: 5 };

  afterAll(async () => {
    await hs.deleteBank(bankId);
  });

  it("provisions, resyncs, and deletes idempotently", async () => {
    await hs.ensureBank({ bankId, reflectMission: "Ship one great video a week", disposition });
    await expect(hs.ensureBank({ bankId, reflectMission: "Ship two great videos a week", disposition: { ...disposition, empathy: 1 } })).resolves.toBeUndefined();
    await hs.deleteBank(bankId);
    await expect(hs.deleteBank(bankId)).resolves.toBeUndefined();
  }, 45_000);
});
