import { HindsightError } from "../src/errors";
import type { ReflectInput } from "../src/banks";
import { createFakeHindsight } from "../src/fake";

const disposition = { skepticism: 2, literalism: 4, empathy: 3 };

describe("createFakeHindsight", () => {
  it("ensureBank creates a bank and a second call resyncs it", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship videos", disposition });
    expect(hs.banks.get("hos-acme")).toMatchObject({ reflectMission: "Ship videos", disposition });
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship better videos", disposition: { ...disposition, empathy: 5 } });
    expect(hs.banks.get("hos-acme")?.reflectMission).toBe("Ship better videos");
    expect(hs.banks.get("hos-acme")?.disposition.empathy).toBe(5);
    expect(hs.calls).toEqual([
      { operation: "ensureBank", bankId: "hos-acme" },
      { operation: "ensureBank", bankId: "hos-acme" },
    ]);
  });

  it("fails every operation with a HindsightError while unreachable, then recovers", async () => {
    const hs = createFakeHindsight();
    hs.setUnreachable("connect ECONNREFUSED 127.0.0.1:8888");
    const err = await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "ensureBank", bankId: "hos-acme" });
    expect((err as Error).message).toContain("ECONNREFUSED");
    expect(hs.banks.size).toBe(0);
    hs.setUnreachable(null);
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    await expect(hs.getBankStats("hos-acme")).resolves.toMatchObject({ totalDocuments: 0 });
  });

  it("counts documents that carry all of the requested tags", async () => {
    const hs = createFakeHindsight();
    hs.addDocument("hos-acme", ["agent:writer-1", "team:content-lead", "company"]);
    hs.addDocument("hos-acme", ["agent:writer-2", "team:content-lead", "company"]);
    expect(await hs.countDocuments("hos-acme", ["agent:writer-1"])).toBe(1);
    expect(await hs.countDocuments("hos-acme", ["team:content-lead"])).toBe(2);
    expect(await hs.countDocuments("hos-acme", ["agent:writer-1", "team:cmo"])).toBe(0);
    await expect(hs.countDocuments("hos-nope", ["company"])).rejects.toMatchObject({ operation: "countDocuments", bankId: "hos-nope", status: 404 });
  });

  it("lists the ids of every document that carries all the tags, retained or added", async () => {
    const hs = createFakeHindsight();
    const added = hs.addDocument("hos-acme", ["fn:x", "company"]);
    hs.addDocument("hos-acme", ["fn:y", "company"]);
    await hs.retain("hos-acme", [
      { content: "Hook first.", tags: ["fn:x", "kind:work"], scopes: [["fn:x"]], documentId: "fn-x/work/1" },
      { content: "No id.", tags: ["fn:x"], scopes: [["fn:x"]], documentId: null },
    ]);
    expect((await hs.listDocumentIds("hos-acme", ["fn:x"])).sort()).toEqual([added, "fn-x/work/1"].sort());
    expect(await hs.countDocuments("hos-acme", ["fn:x"])).toBe(2);
    await expect(hs.listDocumentIds("hos-nope", ["fn:x"])).rejects.toMatchObject({ operation: "listDocumentIds", bankId: "hos-nope", status: 404 });
  });

  it("deleteDocument removes one document by id, and a second delete or an unknown bank is done", async () => {
    const hs = createFakeHindsight();
    const added = hs.addDocument("hos-acme", ["fn:x"]);
    await hs.retain("hos-acme", [{ content: "Hook first.", tags: ["fn:x"], scopes: [["fn:x"]], documentId: "fn-x/work/1" }]);
    await hs.deleteDocument("hos-acme", added);
    await hs.deleteDocument("hos-acme", "fn-x/work/1");
    expect(await hs.listDocumentIds("hos-acme", ["fn:x"])).toEqual([]);
    expect(hs.retained("hos-acme")).toEqual([]);
    await expect(hs.deleteDocument("hos-acme", added)).resolves.toBeUndefined();
    await expect(hs.deleteDocument("hos-nope", added)).resolves.toBeUndefined();
  });

  it("reports zero stats for a fresh bank and live stats once it has content", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    expect(await hs.getBankStats("hos-acme")).toEqual({
      totalNodes: 0,
      totalDocuments: 0,
      totalObservations: 0,
      lastMemoryWriteAt: null,
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 0,
    });
    hs.addDocument("hos-acme", ["company"]);
    hs.setMentalModels("hos-acme", 2);
    expect((await hs.getBankStats("hos-acme")).totalDocuments).toBe(1);
    expect(await hs.countMentalModels("hos-acme")).toBe(2);
  });

  it("stats and counts 404 for an unknown bank, like the real client", async () => {
    const hs = createFakeHindsight();
    for (const run of [() => hs.getBankStats("hos-nope"), () => hs.countMentalModels("hos-nope"), () => hs.countDocuments("hos-nope", ["company"])]) {
      const err = await run().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HindsightError);
      expect(err).toMatchObject({ bankId: "hos-nope", status: 404 });
    }
    expect(hs.calls.map((c) => c.operation)).toEqual(["getBankStats", "countMentalModels", "countDocuments"]);
  });

  it("deleteBank is idempotent", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    await hs.deleteBank("hos-acme");
    await expect(hs.deleteBank("hos-acme")).resolves.toBeUndefined();
    expect(hs.banks.has("hos-acme")).toBe(false);
  });

  it("reset forgets banks and calls and clears the unreachable flag", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    hs.setUnreachable("down");
    hs.reset();
    expect(hs.banks.size).toBe(0);
    expect(hs.calls).toEqual([]);
    await expect(hs.getBankStats("hos-acme")).rejects.toMatchObject({ status: 404 });
    expect(hs.calls).toEqual([{ operation: "getBankStats", bankId: "hos-acme" }]);
  });

  it("getBankConfig reads back what ensureBank wrote and 404s for an unknown bank", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship videos", disposition });
    expect(await hs.getBankConfig("hos-acme")).toEqual({
      reflectMission: "Ship videos",
      disposition,
      retainMission: null,
      memoryDefense: null,
      observationStrategies: [],
      entityLabels: [],
    });
    const err = await hs.getBankConfig("hos-nope").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "getBankConfig", bankId: "hos-nope", status: 404 });
    expect(hs.calls.at(-1)).toEqual({ operation: "getBankConfig", bankId: "hos-nope" });
  });

  it("retain records items with their tags and scopes, and counts document items as documents", async () => {
    const hs = createFakeHindsight();
    await hs.retain("hos-acme", [
      { content: "The ICP dislikes jargon.", tags: ["agent:wren", "company", "kind:feedback"], scopes: [["agent:wren"], ["company"]], context: "operator comment on ACME-7", documentId: null },
      { content: "# Script\n\nHook first.", tags: ["goal:video-1", "company", "kind:work"], scopes: [["company"]], documentId: "goal/video-1/task/ACME-7/script" },
    ]);
    expect(hs.retained("hos-acme")).toHaveLength(2);
    expect(hs.retained("hos-acme")[0]).toMatchObject({ tags: ["agent:wren", "company", "kind:feedback"], scopes: [["agent:wren"], ["company"]] });
    expect((await hs.getBankStats("hos-acme")).totalDocuments).toBe(1);
    expect(hs.calls.at(0)).toEqual({ operation: "retain", bankId: "hos-acme" });
  });

  it("a second retain with the same document id replaces the first, and keeps the entities", async () => {
    const hs = createFakeHindsight();
    const item = { content: "Sent back: name the pricing.", tags: ["kind:verdict"], scopes: [["company"]], documentId: "verdict:t1:r1", entities: ["competitor:mem0"] };
    await hs.retain("hos-acme", [item, { content: "Unrelated.", tags: ["company"], scopes: [["company"]], documentId: null }]);
    await hs.retain("hos-acme", [{ ...item, content: "Sent back: name the 2026 pricing." }]);
    const kept = hs.retained("hos-acme").filter((i) => i.documentId === "verdict:t1:r1");
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ content: "Sent back: name the 2026 pricing.", entities: ["competitor:mem0"] });
    expect(hs.retained("hos-acme")).toHaveLength(2);
  });

  it("recall answers retained items whose tags match each group and whose text shares a word with the query, newest first", async () => {
    const hs = createFakeHindsight();
    await hs.retain("hos-acme", [
      { content: "The ICP dislikes jargon.", tags: ["agent:wren", "company"], scopes: [["agent:wren"], ["company"]], documentId: null },
      { content: "Hooks should name the viewer's problem.", tags: ["agent:wren", "company"], scopes: [["agent:wren"], ["company"]], documentId: null },
      { content: "Hooks for the editor only.", tags: ["agent:kai"], scopes: [["agent:kai"]], documentId: null },
    ]);
    const hits = await hs.recall("hos-acme", { query: "Write some hooks", tagGroups: [{ tags: ["agent:wren", "company"], match: "any_strict" }], maxTokens: 1500 });
    expect(hits.map((h) => h.text)).toEqual(["Hooks should name the viewer's problem."]);
    const all = await hs.recall("hos-acme", { query: "", tagGroups: [{ tags: ["agent:wren"], match: "any_strict" }], maxTokens: 1500 });
    expect(all.map((h) => h.text)).toEqual(["Hooks should name the viewer's problem.", "The ICP dislikes jargon."]);
    await expect(hs.recall("hos-nope", { query: "x", tagGroups: [], maxTokens: 10 })).rejects.toMatchObject({ operation: "recall", bankId: "hos-nope", status: 404 });
  });
  it("recall ANDs the tag groups as Hindsight does, and returns the tags and the date of each item", async () => {
    const hs = createFakeHindsight();
    await hs.retain("hos-acme", [
      { content: "Hooks with a number won.", tags: ["company", "fn:videos", "title:the fall of rome", "kind:lookback"], scopes: [["company"]], documentId: null, timestamp: "2026-10-01T09:00:00.000Z" },
      { content: "Hooks with a joke lost.", tags: ["company", "fn:videos", "kind:lookback"], scopes: [["company"]], documentId: null },
    ]);
    const groups = [{ tags: ["agent:wren", "company"], match: "any_strict" as const }, { tags: ["fn:videos", "title:the fall of rome"], match: "all_strict" as const }];
    const hits = await hs.recall("hos-acme", { query: "hooks", tagGroups: groups, maxTokens: 1500 });
    expect(hits).toEqual([{ id: expect.any(String), text: "Hooks with a number won.", type: "world", tags: ["company", "fn:videos", "title:the fall of rome", "kind:lookback"], occurredAt: "2026-10-01T09:00:00.000Z", mentionedAt: null }]);
  });
  it("stores a mental model with its name, source query, tags, token limit and trigger", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    const created = await hs.createMentalModel("hos-acme", {
      id: "what-works-battlecards",
      name: "What works",
      sourceQuery: "What makes a battlecard win?",
      tags: ["fn:battlecards"],
      maxTokens: 800,
      trigger: { refreshAfterConsolidation: true },
    });
    expect(created.id).toBe("what-works-battlecards");
    expect(hs.banks.get("hos-acme")?.models.get("what-works-battlecards")).toMatchObject({ maxTokens: 800, trigger: { refreshAfterConsolidation: true } });
    expect(await hs.getMentalModel("hos-acme", "what-works-battlecards")).toEqual({
      id: "what-works-battlecards",
      name: "What works",
      sourceQuery: "What makes a battlecard win?",
      tags: ["fn:battlecards"],
      content: null,
      lastRefreshedAt: null,
    });
    expect(await hs.countMentalModels("hos-acme")).toBe(1);
  });

  it("delays getMentalModel when a test asks, and throws after a shorter timeout", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    await hs.createMentalModel("hos-acme", { id: "m1", name: "What works", sourceQuery: "q", tags: [], maxTokens: 500, trigger: { refreshAfterConsolidation: true } });
    hs.setMentalModelDelay(200);
    const started = Date.now();
    const err = await hs.getMentalModel("hos-acme", "m1", { timeoutMs: 20 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(Date.now() - started).toBeLessThan(150);
    expect((await hs.getMentalModel("hos-acme", "m1")).id).toBe("m1");
    hs.reset();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    await expect(hs.getMentalModel("hos-acme", "m1")).rejects.toMatchObject({ status: 404 });
  });

  it("returns the content a test sets, the time of the last refresh and the history, most recent first", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    await hs.createMentalModel("hos-acme", { id: "m1", name: "What works", sourceQuery: "q", tags: ["fn:battlecards"], maxTokens: 500, trigger: { refreshAfterConsolidation: true } });
    hs.setMentalModelContent("hos-acme", "m1", "Lead with features.");
    hs.setMentalModelContent("hos-acme", "m1", "Lead with the price.");
    const model = await hs.getMentalModel("hos-acme", "m1");
    expect(model.content).toBe("Lead with the price.");
    expect(model.lastRefreshedAt).not.toBeNull();
    expect((await hs.getMentalModelHistory("hos-acme", "m1")).map((v) => v.previousContent)).toEqual(["Lead with features.", null]);
    await hs.refreshMentalModel("hos-acme", "m1");
    expect(hs.banks.get("hos-acme")?.models.get("m1")?.refreshes).toBe(1);
    expect((await hs.getMentalModelHistory("hos-acme", "m1")).map((v) => v.previousContent)).toEqual(["Lead with the price.", "Lead with features.", null]);
    expect((await hs.getMentalModel("hos-acme", "m1")).content).toBe("Lead with the price.");
  });

  it("lists the models that carry every requested tag, and deletes one", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    const base = { sourceQuery: "q", maxTokens: 500, trigger: { refreshAfterConsolidation: true } };
    await hs.createMentalModel("hos-acme", { ...base, id: "a", name: "What works", tags: ["fn:battlecards"] });
    await hs.createMentalModel("hos-acme", { ...base, id: "b", name: "What we know about mem0", tags: ["fn:battlecards", "competitor:mem0"] });
    await hs.createMentalModel("hos-acme", { ...base, id: "c", name: "What works", tags: ["fn:video"] });
    expect((await hs.listMentalModels("hos-acme", { tags: ["fn:battlecards"] })).map((m) => m.id)).toEqual(["a", "b"]);
    expect((await hs.listMentalModels("hos-acme", { tags: ["competitor:mem0"] })).map((m) => m.id)).toEqual(["b"]);
    expect(await hs.listMentalModels("hos-acme")).toHaveLength(3);
    await hs.deleteMentalModel("hos-acme", "b");
    expect((await hs.listMentalModels("hos-acme")).map((m) => m.id)).toEqual(["a", "c"]);
  });

  it("every model call 404s for an unknown model, like the real client", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    const runs: [string, () => Promise<unknown>][] = [
      ["getMentalModel", () => hs.getMentalModel("hos-acme", "nope")],
      ["refreshMentalModel", () => hs.refreshMentalModel("hos-acme", "nope")],
      ["getMentalModelHistory", () => hs.getMentalModelHistory("hos-acme", "nope")],
      ["deleteMentalModel", () => hs.deleteMentalModel("hos-acme", "nope")],
      ["listMentalModels", () => hs.listMentalModels("hos-nope")],
    ];
    for (const [operation, run] of runs) {
      const err = await run().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HindsightError);
      expect(err).toMatchObject({ operation, status: 404 });
    }
  });
});

/** Part 5, Task 5.4: the bank's retain mission, its redaction, and one observation strategy per team. */
describe("the fake's bank config", () => {
  const defense = { enabled: true, rules: [{ on: "sensitive_data", action: "redact" as const }] };

  it("updateBankConfig sets only the fields given, and getBankConfig reads them back", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship videos", disposition });
    expect(await hs.getBankConfig("hos-acme")).toEqual({ reflectMission: "Ship videos", disposition, retainMission: null, memoryDefense: null, observationStrategies: [], entityLabels: [] });
    await hs.updateBankConfig("hos-acme", { retainMission: "Keep decisions.", memoryDefense: defense });
    await hs.updateBankConfig("hos-acme", { retainMission: "Keep decisions and results." });
    expect(await hs.getBankConfig("hos-acme")).toMatchObject({ reflectMission: "Ship videos", retainMission: "Keep decisions and results.", memoryDefense: defense });
  });

  it("setObservationStrategy adds one entry per tag set, and replaces only its own", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    await hs.setObservationStrategy("hos-acme", { tags: ["fn:battlecards"], mission: "Cards, first." });
    await hs.setObservationStrategy("hos-acme", { tags: ["fn:channel"], mission: "Videos." });
    await hs.setObservationStrategy("hos-acme", { tags: ["fn:battlecards"], mission: "Cards, second." });
    expect((await hs.getBankConfig("hos-acme")).observationStrategies).toEqual([
      { scopes: [["fn:battlecards"]], mission: "Cards, second." },
      { scopes: [["fn:channel"]], mission: "Videos." },
    ]);
  });

  it("refuses both on an unknown bank with 404", async () => {
    const hs = createFakeHindsight();
    await expect(hs.updateBankConfig("hos-nope", { retainMission: "x" })).rejects.toMatchObject({ operation: "updateBankConfig", status: 404 });
    await expect(hs.setObservationStrategy("hos-nope", { tags: ["fn:x"], mission: "x" })).rejects.toMatchObject({ operation: "setObservationStrategy", status: 404 });
  });
});

/** Plan Part M, Task M1: entity labels, folders and knowledge pages. */
describe("the fake's labels and pages", () => {
  const bankId = "hos-acme-site";
  const ready = async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId, reflectMission: "", disposition });
    return hs;
  };
  const trigger = { refreshAfterConsolidation: true, mode: "delta" as const, factTypes: ["world" as const, "experience" as const] };

  it("updateBankConfig stores the label groups, and getBankConfig returns them", async () => {
    const hs = await ready();
    expect((await hs.getBankConfig(bankId)).entityLabels).toEqual([]);
    const group = { key: "hypothesis", description: "The hypothesis a fact speaks to", type: "multi-values" as const, values: [{ value: "long-pages", description: "Long pages keep readers" }], optional: true, tag: true };
    await hs.updateBankConfig(bankId, { entityLabels: [group] });
    expect((await hs.getBankConfig(bankId)).entityLabels).toEqual([group]);
    // A change of another field keeps the groups.
    await hs.updateBankConfig(bankId, { retainMission: "Keep results." });
    expect((await hs.getBankConfig(bankId)).entityLabels).toEqual([group]);
  });

  it("ensureFolder reads the tree first, and a second call with the same name and parent makes no folder", async () => {
    const hs = await ready();
    const top = await hs.ensureFolder(bankId, { name: "Site", parentId: null });
    const child = await hs.ensureFolder(bankId, { name: "Goals", parentId: top });
    expect(await hs.ensureFolder(bankId, { name: "Site", parentId: null })).toBe(top);
    expect(await hs.ensureFolder(bankId, { name: "Goals", parentId: top })).toBe(child);
    const other = await hs.ensureFolder(bankId, { name: "Goals", parentId: null });
    expect(other).not.toBe(child);
    expect(hs.banks.get(bankId)!.folders.size).toBe(3);
  });

  it("createPage returns the page id and the model id, and getPage reads the name, tags, body and last refresh", async () => {
    const hs = await ready();
    const folder = await hs.ensureFolder(bankId, { name: "Hypotheses", parentId: null });
    const made = await hs.createPage(bankId, { name: "Evidence on: Long pages (long-pages)", sourceQuery: "What shows it?", parentId: folder, tags: ["hypothesis:long-pages"], maxTokens: 1500, trigger });
    expect(made.pageId).toBeTruthy();
    expect(made.modelId).toBeTruthy();
    await hs.retain(bankId, [
      { content: "Long page one kept readers.", tags: ["fn:site", "hypothesis:long-pages"], scopes: [["fn:site"]], documentId: null },
      { content: "A short note.", tags: ["fn:site"], scopes: [["fn:site"]], documentId: null },
    ]);
    const page = await hs.getPage(bankId, made.pageId);
    expect(page).toMatchObject({ pageId: made.pageId, modelId: made.modelId, name: "Evidence on: Long pages (long-pages)", tags: ["hypothesis:long-pages"], lastRefreshedAt: null });
    expect(page.body).toContain("Long page one kept readers.");
    expect(page.body).not.toContain("A short note.");
    await hs.refreshMentalModel(bankId, made.modelId);
    expect((await hs.getPage(bankId, made.pageId)).lastRefreshedAt).not.toBeNull();
    expect(hs.banks.get(bankId)!.pages.get(made.pageId)).toMatchObject({ parentId: folder, sourceQuery: "What shows it?", maxTokens: 1500, trigger });
  });

  it("refuses a second page with one name in a folder with 409, and an unknown page with 404", async () => {
    const hs = await ready();
    const input = { name: "What we tried", sourceQuery: "q", parentId: null, tags: ["fn:site"], maxTokens: 1500, trigger };
    await hs.createPage(bankId, input);
    await expect(hs.createPage(bankId, input)).rejects.toMatchObject({ operation: "createPage", status: 409 });
    await expect(hs.getPage(bankId, "nope")).rejects.toMatchObject({ operation: "getPage", status: 404 });
    await expect(hs.updatePage(bankId, "nope", { tags: [] })).rejects.toMatchObject({ operation: "updatePage", status: 404 });
  });

  it("findPage returns the page with this name in this folder, or null", async () => {
    const hs = await ready();
    const folder = await hs.ensureFolder(bankId, { name: "Goals", parentId: null });
    const made = await hs.createPage(bankId, { name: "What we tried", sourceQuery: "q", parentId: folder, tags: ["fn:site"], maxTokens: 1500, trigger });
    expect(await hs.findPage(bankId, { name: "What we tried", parentId: folder })).toEqual(made);
    expect(await hs.findPage(bankId, { name: "What we tried", parentId: null })).toBeNull();
    expect(await hs.findPage(bankId, { name: "Other", parentId: folder })).toBeNull();
  });

  it("updatePage changes only the fields given, and a parentId moves the page", async () => {
    const hs = await ready();
    const retired = await hs.ensureFolder(bankId, { name: "Retired", parentId: null });
    const { pageId } = await hs.createPage(bankId, { name: "What moves readers", sourceQuery: "q1", parentId: null, tags: ["fn:site", "measure:readers"], maxTokens: 1500, trigger });
    await hs.updatePage(bankId, pageId, { tags: ["fn:site", "measure:minutes"] });
    expect(hs.banks.get(bankId)!.pages.get(pageId)).toMatchObject({ sourceQuery: "q1", tags: ["fn:site", "measure:minutes"], trigger, parentId: null });
    await hs.updatePage(bankId, pageId, { sourceQuery: "q2", trigger: { ...trigger, refreshAfterConsolidation: false }, parentId: retired });
    expect(hs.banks.get(bankId)!.pages.get(pageId)).toMatchObject({ sourceQuery: "q2", tags: ["fn:site", "measure:minutes"], trigger: { refreshAfterConsolidation: false }, parentId: retired });
  });

  it("searchPages returns the pages whose name or body shares a word with the query", async () => {
    const hs = await ready();
    const { pageId, modelId } = await hs.createPage(bankId, { name: "What moves readers", sourceQuery: "q", parentId: null, tags: ["measure:readers"], maxTokens: 1500, trigger });
    await hs.createPage(bankId, { name: "What we tried", sourceQuery: "q", parentId: null, tags: ["kind:hypothesis"], maxTokens: 1500, trigger });
    const hits = await hs.searchPages(bankId, "readers", 5);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ pageId, modelId, name: "What moves readers" });
    expect(typeof hits[0]!.snippet).toBe("string");
    expect(typeof hits[0]!.score).toBe("number");
    expect(await hs.searchPages(bankId, "what", 1)).toHaveLength(1);
  });
  it("reflect returns the answer set for the first matching query and records the call", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    const result = { text: "A rule.", structured: { rule: "x" }, basedOn: { memoryIds: ["m1"], mentalModelIds: [], directiveIds: [] } };
    hs.setReflectAnswer("hos-acme", (q) => q.includes("rule"), result);
    await expect(hs.reflect("hos-acme", { query: "Make a rule" })).resolves.toEqual(result);
    expect(hs.calls.at(-1)).toMatchObject({ operation: "reflect", bankId: "hos-acme", input: { query: "Make a rule" } });
    const input = { query: "Changed later" };
    await hs.reflect("hos-acme", input);
    input.query = "Changed";
    expect((hs.calls.at(-1)?.input as ReflectInput | undefined)?.query).toBe("Changed later");
    await hs.reflect("nope", { query: "Unknown bank" }).catch(() => undefined);
    expect((hs.calls.at(-1)?.input as ReflectInput | undefined)?.query).toBe("Unknown bank");
  });
  it("reflect returns an empty answer when no matcher fits", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    hs.setReflectAnswer("hos-acme", (q) => q.includes("rule"), { text: "A rule.", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
    await expect(hs.reflect("hos-acme", { query: "Other" })).resolves.toEqual({ text: "", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
  });
  it("reflect answers are per bank, and reset clears them", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    await hs.ensureBank({ bankId: "b", reflectMission: "", disposition });
    hs.setReflectAnswer("a", () => true, { text: "from a", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
    expect((await hs.reflect("b", { query: "q" })).text).toBe("");
    hs.reset();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    expect((await hs.reflect("a", { query: "q" })).text).toBe("");
  });
  it("setReflectError makes the next reflect throw, once", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    hs.setReflectError("hos-acme", new HindsightError({ operation: "reflect", bankId: "hos-acme", message: "boom" }));
    await expect(hs.reflect("hos-acme", { query: "q" })).rejects.toThrow("boom");
    await expect(hs.reflect("hos-acme", { query: "q" })).resolves.toMatchObject({ text: "" });
  });
  it("upsertDirective twice by one name keeps one directive with the second content", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    const first = await hs.upsertDirective("hos-acme", { name: "rule:a", content: "One.", priority: 1, isActive: true, tags: [] });
    const second = await hs.upsertDirective("hos-acme", { name: "rule:a", content: "Two.", priority: 2, isActive: true, tags: ["fn:video"] });
    expect(second.id).toBe(first.id);
    expect(await hs.listDirectives("hos-acme")).toEqual([{ id: first.id, name: "rule:a", content: "Two.", priority: 2, isActive: true, tags: ["fn:video"] }]);
  });
  it("deleteDirectiveByName removes the directive and ignores an unknown name", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    await hs.upsertDirective("hos-acme", { name: "rule:a", content: "One.", priority: 1, isActive: true, tags: [] });
    await hs.upsertDirective("hos-acme", { name: "rule:b", content: "Two.", priority: 1, isActive: true, tags: [] });
    await hs.deleteDirectiveByName("hos-acme", "rule:a");
    await hs.deleteDirectiveByName("hos-acme", "rule:none");
    expect((await hs.listDirectives("hos-acme")).map((d) => d.name)).toEqual(["rule:b"]);
  });
  it("directives are per bank", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    await hs.ensureBank({ bankId: "b", reflectMission: "", disposition });
    await hs.upsertDirective("a", { name: "rule:a", content: "One.", priority: 1, isActive: true, tags: [] });
    expect(await hs.listDirectives("b")).toEqual([]);
  });
  it("a returned directive is a copy", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    const made = await hs.upsertDirective("a", { name: "rule:a", content: "One.", priority: 1, isActive: true, tags: ["t"] });
    made.tags.push("changed");
    expect((await hs.listDirectives("a"))[0]!.tags).toEqual(["t"]);
  });
  it("reset clears the directives", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    await hs.upsertDirective("a", { name: "rule:a", content: "One.", priority: 1, isActive: true, tags: [] });
    hs.reset();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    expect(await hs.listDirectives("a")).toEqual([]);
  });
  it("directive writes record their input", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    const directive = { name: "rule:a", content: "One.", priority: 1, isActive: true, tags: ["t"] };
    await hs.upsertDirective("a", directive);
    await hs.deleteDirectiveByName("a", "rule:a");
    // Each one lists first, as the real client does.
    expect(hs.calls.slice(-4)).toEqual([
      { operation: "upsertDirective", bankId: "a", input: directive },
      { operation: "listDirectives", bankId: "a" },
      { operation: "deleteDirectiveByName", bankId: "a", input: { name: "rule:a" } },
      { operation: "listDirectives", bankId: "a" },
    ]);
  });
  it("writeDirective writes by id or makes a new one, and deleteDirective deletes by id, with no list", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    const made = await hs.writeDirective("a", { name: "rule:a", content: "One.", priority: 1, isActive: true, tags: [] }, null);
    const changed = await hs.writeDirective("a", { name: "rule:a", content: "Two.", priority: 2, isActive: true, tags: [] }, made.id);
    expect(changed.id).toBe(made.id);
    expect(await hs.listDirectives("a")).toEqual([changed]);
    await expect(hs.writeDirective("a", { name: "rule:b", content: "x", priority: 1, isActive: true, tags: [] }, "nope")).rejects.toMatchObject({ status: 404 });
    await hs.deleteDirective("a", made.id);
    await hs.deleteDirective("a", made.id);
    expect(await hs.listDirectives("a")).toEqual([]);
    expect(hs.calls.filter((call) => call.operation === "listDirectives")).toHaveLength(2);
  });
  it("directive calls fail for an unknown bank", async () => {
    const hs = createFakeHindsight();
    await expect(hs.listDirectives("nope")).rejects.toMatchObject({ operation: "listDirectives", status: 404 });
  });
});
