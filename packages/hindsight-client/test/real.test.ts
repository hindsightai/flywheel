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

  afterAll(async () => {
    await hs.deleteBank(bankId);
  });

  it("provisions, takes the template and a directive, resyncs, and deletes idempotently", async () => {
    const outranks = { name: "person-outranks", content: "A rule from the person comes first.", priority: 1000, isActive: true, tags: [] };
    const rule = { name: "rule:contract", content: "Give the price in each answer.", priority: 500, isActive: true, tags: [] };
    await hs.ensureBank({ bankId, reflectMission: "Ship one great video a week", disposition });
    await hs.importTemplate(bankId, { directives: [outranks] });
    await hs.importTemplate(bankId, { directives: [outranks] });
    expect((await hs.listDirectives(bankId)).map((d) => d.name)).toEqual(["person-outranks"]);

    const made = await hs.writeDirective(bankId, rule, null);
    const changed = await hs.writeDirective(bankId, { ...rule, content: "Give the price and the date in each answer." }, made.id);
    expect(changed.id).toBe(made.id);
    expect((await hs.listDirectives(bankId)).find((d) => d.id === made.id)?.content).toBe("Give the price and the date in each answer.");
    await hs.deleteDirective(bankId, made.id);
    await expect(hs.deleteDirective(bankId, made.id)).resolves.toBeUndefined();
    expect((await hs.listDirectives(bankId)).map((d) => d.name)).toEqual(["person-outranks"]);

    await expect(hs.ensureBank({ bankId, reflectMission: "Ship two great videos a week", disposition: { ...disposition, empathy: 1 } })).resolves.toBeUndefined();
    await hs.deleteBank(bankId);
    await expect(hs.deleteBank(bankId)).resolves.toBeUndefined();
  }, 45_000);
});
