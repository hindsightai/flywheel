import { randomUUID } from "node:crypto";
import { createRealHindsight } from "../src/real";

it.skipIf(process.env.FLYWHEEL_RUN_RECALL_CONTRACT !== "1")("replaces scoped facts and deletes every passage in a disposable live bank", async () => {
  const baseUrl = process.env.FLYWHEEL_HINDSIGHT_URL;
  if (!baseUrl) throw new Error("Set FLYWHEEL_HINDSIGHT_URL for the live contract");
  const hs = createRealHindsight({ baseUrl, apiKey: process.env.FLYWHEEL_HINDSIGHT_API_KEY });
  const bankId = `flywheel-contract-recall-${randomUUID()}`;
  const scope = ["kind:work_product", "team:contract", "business_function:editorial"];
  const documentId = "work_product:case-1";
  const query = "What is the current Vela project disposition and its mechanism?";
  const recall = (tags: string[]) => hs.recallDocuments({ bankId, query, tags, maxTokens: 512 });
  const retain = (id: string, content: string, tags: string[], revision = "1") => hs.retainDocument({
    bankId, documentId: id, content, tags, timestamp: new Date().toISOString(), metadata: { summary_revision: revision },
  });
  const until = async (label: string, check: () => Promise<boolean>) => {
    const start = Date.now();
    while (!(await check())) {
      if (Date.now() - start > 90_000) throw new Error(`Timed out waiting for ${label}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    console.log(`${label}: ${Date.now() - start}ms after write acknowledgement`);
  };
  try {
    await hs.ensureBank({ bankId, reflectMission: "Disposable retrieval test", disposition: { skepticism: 3, literalism: 3, empathy: 3 } });
    await retain("untagged", "The Vela project uses a copper flywheel.", []);
    expect((await recall(scope)).map((fact) => fact.documentId)).not.toContain("untagged");
    await retain(documentId, "The Vela project commissioned a turbine demonstration.", [...scope, "outcome:committed"]);
    expect(await hs.getDocumentRevision({ bankId, documentId })).toEqual({ revision: "1" });
    await until("committed", async () => (await recall([...scope, "outcome:committed"])).some((r) => r.documentId === documentId && /turbine/i.test(r.text)));
    await retain(documentId, "The Vela project published a gearbox demonstration. Lookback: the lead added a vibration inspection before assembly.", [...scope, "outcome:published", "kind:lookback", "stage:assembly"], "2");
    expect(await hs.getDocumentRevision({ bankId, documentId })).toEqual({ revision: "2" });
    await until("replaced", async () => {
      const current = await recall(scope);
      return current.some((r) => /gearbox/i.test(r.text)) && current.every((r) => r.documentId === documentId && !/turbine/i.test(r.text))
        && (await recall([...scope, "outcome:published"])).some((r) => r.documentId === documentId)
        && !(await recall([...scope, "outcome:committed"])).length;
    });
    const reflection = await hs.reflect({ bankId, question: "What did the Vela lead add before assembly?", tags: [...scope, "kind:lookback", "stage:assembly"] });
    expect(reflection.text).toMatch(/vibration/i);
    expect(reflection.sources.map(source => source.documentId)).toContain(documentId);
    await hs.removeDocument({ bankId, documentId });
    expect(await hs.getDocumentRevision({ bankId, documentId })).toBeNull();
    await until("removed", async () => !(await recall(scope)).length);
    await hs.removeDocument({ bankId, documentId });
  } finally {
    await hs.deleteBank(bankId);
  }
}, 600_000);
