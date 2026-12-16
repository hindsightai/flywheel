import { HindsightError } from "../src/errors";
import { createFakeHindsight } from "../src/fake";

const disposition = { skepticism: 2, literalism: 4, empathy: 3 };

describe("createFakeHindsight", () => {
  it("ensureBank creates a bank and a second call resyncs it", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "flywheel-acme", reflectMission: "Ship videos", disposition });
    expect(hs.banks.get("flywheel-acme")).toMatchObject({ reflectMission: "Ship videos", disposition });
    await hs.ensureBank({ bankId: "flywheel-acme", reflectMission: "Ship better videos", disposition: { ...disposition, empathy: 5 } });
    expect(hs.banks.get("flywheel-acme")?.reflectMission).toBe("Ship better videos");
    expect(hs.banks.get("flywheel-acme")?.disposition.empathy).toBe(5);
    expect(hs.calls).toEqual([
      { operation: "ensureBank", bankId: "flywheel-acme" },
      { operation: "ensureBank", bankId: "flywheel-acme" },
    ]);
  });

  it("fails every operation with a HindsightError while unreachable, then recovers", async () => {
    const hs = createFakeHindsight();
    hs.setUnreachable("connect ECONNREFUSED 127.0.0.1:8888");
    const err = await hs.ensureBank({ bankId: "flywheel-acme", reflectMission: "", disposition }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "ensureBank", bankId: "flywheel-acme" });
    expect((err as Error).message).toContain("ECONNREFUSED");
    expect(hs.banks.size).toBe(0);
    hs.setUnreachable(null);
    await hs.ensureBank({ bankId: "flywheel-acme", reflectMission: "", disposition });
    expect(hs.banks.has("flywheel-acme")).toBe(true);
  });

  it("deleteBank is idempotent", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "flywheel-acme", reflectMission: "", disposition });
    await hs.deleteBank("flywheel-acme");
    await expect(hs.deleteBank("flywheel-acme")).resolves.toBeUndefined();
    expect(hs.banks.has("flywheel-acme")).toBe(false);
  });

  it("reset forgets banks and calls and clears the unreachable flag", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "flywheel-acme", reflectMission: "", disposition });
    hs.setUnreachable("down");
    hs.reset();
    expect(hs.banks.size).toBe(0);
    expect(hs.calls).toEqual([]);
    await expect(hs.deleteBank("flywheel-acme")).resolves.toBeUndefined();
    expect(hs.calls).toEqual([{ operation: "deleteBank", bankId: "flywheel-acme" }]);
  });
});

it("upserts within a bank, filters on every selected tag and clears documents on removal", async () => {
  const hs = createFakeHindsight();
  const input = { bankId: "team", documentId: "lookback:a", content: "old", timestamp: "2026-12-04T00:00:00Z", tags: ["team:a", "fn:b", "stage:script", "stage:build"], metadata: { revision: "1" } };
  await hs.retainDocument(input);
  await hs.retainDocument({ ...input, content: "new", metadata: { revision: "2" } });
  await hs.retainDocument({ ...input, bankId: "another" });
  await hs.retainDocument({ ...input, documentId: "lookback:b", tags: ["team:a", "fn:b", "stage:script"] });
  await hs.retainDocument({ ...input, documentId: "lookback:c", tags: ["team:a", "fn:c", "stage:script", "stage:build"] });
  const query = { bankId: "team", question: "Prior?", tags: input.tags };
  expect((await hs.reflect(query)).sources).toEqual([{ documentId: "lookback:a", text: "new" }]);
  expect((await hs.reflect({ ...query, tags: ["team:a", "fn:b"] })).sources).toHaveLength(2);
  expect(hs.documents.get("team")?.get(input.documentId)?.metadata.revision).toBe("2");
  await hs.deleteBank("team");
  expect((await hs.reflect(query)).sources).toEqual([]);
  hs.reset();
  expect(hs.documents.size).toBe(0);
});

it("recalls ranked scoped passages within budget and honors cancellation on removal", async () => {
  const hs = createFakeHindsight();
  const tags = ["kind:work_product", "team:t"];
  const common = { bankId: "t", tags, metadata: {}, timestamp: "2026-12-01T00:00:00Z" };
  await hs.retainDocument({ ...common, documentId: "generic", content: "generic item" });
  await hs.retainDocument({ ...common, documentId: "wanted", content: "wanted story" });
  await hs.retainDocument({ ...common, tags: [], documentId: "untagged", content: "wanted wanted" });
  const input = { bankId: "t", tags, query: "wanted", maxTokens: 3 };
  expect(await hs.recallDocuments(input)).toEqual([{ documentId: "wanted", text: "wanted story" }, { documentId: "generic", text: "generic" }]);
  const document = { bankId: "t", documentId: "wanted" };
  await expect(hs.removeDocument(document, AbortSignal.abort())).rejects.toThrow();
  await hs.removeDocument(document);
  await hs.removeDocument(document);
  expect(await hs.recallDocuments(input)).toEqual([{ documentId: "generic", text: "generic item" }]);
  await expect(hs.recallDocuments({ ...input, tags: [] })).rejects.toThrow();
  await expect(hs.recallDocuments({ ...input, maxTokens: Infinity })).rejects.toThrow();
});
