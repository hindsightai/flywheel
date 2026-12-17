import { createFakeHindsight } from "@hindsightai/hindsight-client";
import {
  businessFunctions,
  tasks,
  deliverableTypes,
  documents,
  newId,
  teams,
  workProductMemoryCases as cases,
  workProducts,
} from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { createWorkProductMemoryDelivery } from "../../src/services/work-product-memory-delivery";
import { createWorkProductMemorySearch } from "../../src/services/work-product-memory-search";
import { refreshWorkMemoryWithin, setWorkMemoryPolicyWithin, submitWorkMemoryWithin } from "../../src/services/work-product-memory";
import { setUpArticleStages } from "../support/article-stages";
import { boundAgent, createBusinessFunction, startRun } from "../support/fixtures";

const t = setUpArticleStages();
const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const summary = {
  problem: "Meat spoils in transit to distant buyers.",
  details: "Ice bins and insulated walls cool a rail car.",
  observedOutcome: "Verified the refrigeration conditions.",
};
const worker = () => createWorkProductMemoryDelivery(t.ctx.db, t.ctx.services.teamBanks, log);
const search = () => createWorkProductMemorySearch(t.ctx.db, t.ctx.services.teamBanks);
const rowFor = async (id: string) => (await t.ctx.db.select().from(cases).where(eq(cases.workProductId, id)))[0]!;
async function setup() {
  const ids = await t.stagesFor(
    t.ticketTypeId,
    "ticket-stages",
    [{ key: "open" }, { key: "resolved", isTerminal: true }],
    [["open", "resolved"]],
  );
  await t.ctx.db.transaction((tx) =>
    setWorkMemoryPolicyWithin(tx, t.companyId, t.ticketTypeId, {
      mode: "all",
      captureStopped: true,
      terminals: [{ stageId: ids.get("resolved")!, outcome: "resolved", evidence: "approved_summary" }],
    }),
  );
  await t.articleStages();
  const { openedTask } = await t.anArticle();
  return {
    kind: "agent" as const,
    agentId: t.writer.id,
    companyId: t.companyId,
    taskId: openedTask!.id,
    keyId: newId(),
    runId: newId(),
    claims: [],
  };
}
async function ticket(title: string, stop = false) {
  const work = await t.ctx.db.transaction((tx) =>
    t.ctx.services.workProducts.createWithin(tx, {
      companyId: t.companyId,
      functionId: t.functionId,
      typeId: t.ticketTypeId,
      title,
      fields: {},
      source: "person",
      by: t.by(),
      task: null,
      scheduled: null,
    }),
  );
  const id = work.workProduct.id;
  const doc = await t.ctx.db.transaction((tx) =>
    t.ctx.services.documents.createWithin(
      tx,
      t.companyId,
      {
        ownerKind: "work_product",
        ownerId: id,
        key: "team-case-summary",
        title,
        body: [title, ...Object.values(summary), "Do not export this extra line."].join("\n"),
      },
      t.by(),
    ),
  );
  if (stop)
    await t.ctx.db.transaction((tx) =>
      t.ctx.services.stageMoves.stopWithin(tx, {
        companyId: t.companyId,
        workProductId: id,
        reason: "Duplicate topic",
        by: t.by(),
        taskId: null,
      }),
    );
  else await t.moveTo(id, "resolved");
  const pending = await rowFor(id);
  await t.ctx.db.transaction((tx) =>
    submitWorkMemoryWithin(
      tx,
      { companyId: t.companyId, workProductId: id, actorId: t.writer.id, isLead: true },
      { expectedRevision: pending.desiredRevision, sourceRevisionId: doc.currentRevisionId!, ...summary },
    ),
  );
  return { row: await rowFor(id), doc };
}

it("retries an accepted write after worker restart and obtains the current safe account from Flywheel", async () => {
  const p = await setup();
  const { row, doc: original } = await ticket("Meat on the rails");
  const bank = t.ctx.hindsight;
  const retain = bank.retainDocument.bind(bank);
  const writes = vi.spyOn(bank, "retainDocument").mockImplementationOnce(async (input) => {
    await retain(input);
    throw new Error("Lost acknowledgement");
  });
  try {
    expect(await worker().deliverPending()).toBe(0);
    expect((await search().find(p, { description: "transporting fish" })).state).toBe("incomplete_coverage");
    expect(await worker().deliverPending((await rowFor(row.workProductId)).nextDeliveryAt)).toBe(1);
    expect(writes.mock.calls[0]?.[0]).toEqual(writes.mock.calls[1]?.[0]);
    const doc = writes.mock.calls[1]![0];
    expect(doc.tags).toEqual([
      "kind:work_product",
      `team:${row.teamId}`,
      `business_function:${t.functionId}`,
      "work_product_type:ticket",
      "outcome:resolved",
    ]);
    expect(doc.content).toContain("Ice bins");
    expect(doc.content).not.toContain("extra line");
    expect(doc.metadata.canonical_url).toBeUndefined();
    expect(JSON.parse(doc.metadata.disposition_sources!)).toContainEqual({
      kind: "closure",
      id: row.workProductId,
      at: expect.any(String),
    });
    expect(await search().coverage(t.companyId, t.functionId, t.ticketTypeId)).toEqual({
      eligible: 1,
      pending: 0,
      lastUpdatedAt: expect.any(String),
    });
    const opened = await search().open(p, row.workProductId);
    expect(opened.content).toContain(summary.details);
    expect(opened.original.documentId).toBe(original.id);
    const run = await startRun(t.ctx, t.companyId, p.agentId, p.taskId);
    const headers = boundAgent((t.writer as { apiKey?: { token: string } }).apiKey!.token, run.id);
    const revision = await t.ctx.request("GET", opened.original.revisionUrl, undefined, headers);
    expect(revision.status).toBe(200);
    expect((await revision.json()).id).toBe(original.currentRevisionId);
  } finally {
    writes.mockRestore();
  }
});

it("persists old-bank removal and suppresses a restricted source before worker reconciliation", async () => {
  const p = await setup();
  const { row, doc } = await ticket("Renamed rail car");
  expect(await worker().deliverPending()).toBe(1);
  await t.ctx.db
    .update(documents)
    .set({ sourceTrust: { state: "quarantined", sourceAgentId: t.writer.id, sourceRunId: null, promotedBy: null, promotedAt: null } })
    .where(eq(documents.id, doc.id));
  expect((await search().find(p, { description: "ice" })).matches).toHaveLength(0);
  await expect(search().open(p, row.workProductId)).rejects.toThrow("unavailable");
  await t.ctx.db.update(teams).set({ hindsightBankId: "replacement-bank" }).where(eq(teams.id, row.teamId));
  await worker().deliverPending((await rowFor(row.workProductId)).nextDeliveryAt);
  await worker().deliverPending(new Date(Date.now() + 20 * 60_000));
  expect(t.ctx.hindsight.documents.get(row.bankId)?.has(`work_product:${row.workProductId}`)).toBe(false);
});

it("fences simultaneous workers and reconciles deletion during an in-flight retain", async () => {
  await setup();
  const { row } = await ticket("Deleted in flight");
  const retained = t.ctx.hindsight.retainDocument.bind(t.ctx.hindsight);
  let begin!: () => void, finish!: () => void;
  const started = new Promise<void>((resolve) => {
    begin = resolve;
  });
  const release = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const writes = vi.spyOn(t.ctx.hindsight, "retainDocument").mockImplementationOnce(async (input) => {
    begin();
    await release;
    await retained(input);
  });
  const sending = worker().deliverPending();
  try {
    await started;
    expect(await worker().deliverPending()).toBe(0);
    await t.ctx.db.transaction(async (tx) => {
      await tx.delete(workProducts).where(eq(workProducts.id, row.workProductId));
      await refreshWorkMemoryWithin(tx, row.workProductId);
    });
    finish();
    expect(await sending).toBe(1);
    const newer = await rowFor(row.workProductId);
    expect(newer.desiredRevision).toBeGreaterThan(newer.acknowledgedRevision);
    expect(await worker().deliverPending()).toBe(1);
    expect(t.ctx.hindsight.documents.get(row.bankId)?.size).toBe(0);
  } finally {
    finish();
    await sending;
    writes.mockRestore();
  }
});

it("merges strict outcome searches, skips duplicate, stale and foreign IDs, and fills all five slots", async () => {
  const p = await setup();
  const candidates: Awaited<ReturnType<typeof ticket>>[] = [];
  for (let i = 0; i < 7; i++) candidates.push(await ticket(`Rail case ${i}`, i % 2 === 1));
  await worker().deliverPending();
  const first = candidates[0]!;
  const other = await createBusinessFunction(t.ctx, t.companyId, {
    teamId: first.row.teamId,
    name: "Other",
    slug: "other",
    deliverableTypes: [],
  });
  await t.ctx.db.update(workProducts).set({ businessFunctionId: other.id }).where(eq(workProducts.id, first.row.workProductId));
  const hit = (id: string) => ({ documentId: `work_product:${id}`, text: "Provider passage that must never be disclosed" });
  const recall = vi
    .spyOn(t.ctx.hindsight, "recallDocuments")
    .mockImplementation(async (input) => [
      hit(newId()),
      hit(first.row.workProductId),
      ...candidates
        .filter((c) => input.tags.includes(`outcome:${c.row.outcome}`))
        .flatMap((c) => [hit(c.row.workProductId), hit(c.row.workProductId)]),
    ]);
  try {
    const result = await search().find(p, { description: "cooling freight", workType: "ticket", outcomes: ["resolved", "stopped"] });
    expect(result.matches).toHaveLength(5);
    expect(new Set(result.matches.map((c) => c.workProductId)).size).toBe(5);
    expect(result.matches.map((c) => c.outcome)).toEqual(expect.arrayContaining(["resolved", "stopped"]));
    expect(JSON.stringify(result)).not.toContain("Provider passage");
    expect(result.matches.map((c) => c.workProductId)).not.toContain(first.row.workProductId);
    await expect(search().open(p, first.row.workProductId)).rejects.toThrow("unavailable");
    for (const [call] of recall.mock.calls)
      expect(call.tags).toEqual(
        expect.arrayContaining([
          "kind:work_product",
          `team:${first.row.teamId}`,
          `business_function:${t.functionId}`,
          "work_product_type:ticket",
        ]),
      );
    recall.mockResolvedValue([]);
    expect((await search().find(p, { description: "unrelated" })).state).toBe("no_match");
    recall.mockRejectedValue(new Error("Offline"));
    expect((await search().find(p, { description: "a common symptom" })).state).toBe("provider_unavailable");
    await t.ctx.db.update(deliverableTypes).set({ workMemoryPolicy: null }).where(eq(deliverableTypes.id, t.ticketTypeId));
    expect((await search().find(p, { description: "a common symptom" })).state).toBe("provider_unavailable");
  } finally {
    recall.mockRestore();
  }
});

it("excludes the lead's current product and denies a reassigned stage task on source open", async () => {
  const p = await setup();
  const current = await ticket("Investigate freight packaging");
  await worker().deliverPending();
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: p.agentId }).where(eq(businessFunctions.id, t.functionId));
  await t.ctx.db.update(tasks).set({ workProductId: current.row.workProductId }).where(eq(tasks.id, p.taskId));
  expect((await search().find(p, { description: "ice bins" })).matches).toEqual([]);
  await t.ctx.db.update(tasks).set({ assigneeId: t.editor.id }).where(eq(tasks.id, p.taskId));
  await expect(search().open(p, current.row.workProductId)).rejects.toThrow("active assignment");
});

it("repairs a late obsolete remote revision and a document resurrected after confirmed deletion", async () => {
  const p = await setup();
  const { row } = await ticket("Old acknowledgement");
  await worker().deliverPending();
  const bank = t.ctx.hindsight;
  const documentId = `work_product:${row.workProductId}`;
  const original = bank.documents.get(row.bankId)!.get(documentId)!;
  const late = { ...original, content: "Superseded remote account", metadata: { ...original.metadata, summary_revision: "0" } };
  await bank.retainDocument(late);
  expect((await search().find(p, { description: "rail car" })).matches).toEqual([]);
  expect(await worker().deliverPending((await rowFor(row.workProductId)).nextDeliveryAt)).toBe(1);
  expect(bank.documents.get(row.bankId)!.get(documentId)).toEqual(original);
  await t.ctx.db.transaction(async (tx) => {
    await tx.delete(workProducts).where(eq(workProducts.id, row.workProductId));
    await refreshWorkMemoryWithin(tx, row.workProductId);
  });
  await worker().deliverPending();
  expect(bank.documents.get(row.bankId)?.has(documentId)).toBe(false);
  await bank.retainDocument(late);
  expect(await worker().deliverPending((await rowFor(row.workProductId)).nextDeliveryAt)).toBe(1);
  expect(bank.documents.get(row.bankId)?.has(documentId)).toBe(false);
});

it("releases the scheduler during I/O and drains an interrupted write on shutdown", async () => {
  await setup();
  const { row } = await ticket("Delayed case");
  let began!: () => void;
  const started = new Promise<void>((resolve) => {
    began = resolve;
  });
  const write = vi.spyOn(t.ctx.hindsight, "retainDocument").mockImplementationOnce(async (_input, signal) => {
    began();
    await new Promise<void>((_resolve, reject) => signal!.addEventListener("abort", () => reject(signal!.reason), { once: true }));
  });
  const delivery = worker();
  try {
    await delivery.startDelivery(new Date());
    await started;
    await delivery.startDelivery(new Date());
    expect(write).toHaveBeenCalledTimes(1);
    await delivery.stopDelivery();
    const pending = await rowFor(row.workProductId);
    expect(pending.desiredRevision).toBeGreaterThan(pending.acknowledgedRevision);
    expect(await worker().deliverPending(pending.nextDeliveryAt)).toBe(1);
  } finally {
    await delivery.stopDelivery();
    write.mockRestore();
  }
});

it("keeps a deletion pending if a new credential resolves the same bank ID in another tenant", async () => {
  const p = await setup();
  const { row } = await ticket("Tenant-bound history");
  await worker().deliverPending();
  const old = t.ctx.hindsight;
  const other = createFakeHindsight();
  const id = `work_product:${row.workProductId}`;
  await other.retainDocument(old.documents.get(row.bankId)!.get(id)!);
  const changed = { bankId: row.bankId, providerFingerprint: "different-tenant", hindsight: other };
  const existing = vi.spyOn(t.ctx.services.teamBanks, "existing").mockResolvedValue(changed);
  const destination = vi.spyOn(t.ctx.services.teamBanks, "destination").mockResolvedValue(changed);
  try {
    const before = other.calls.length;
    expect(await search().coverage(t.companyId, t.functionId, t.ticketTypeId)).toEqual({ eligible: 1, pending: 1, lastUpdatedAt: null });
    expect((await search().find(p, { description: "Keep meat cold" })).state).toBe("provider_unavailable");
    await expect(search().open(p, row.workProductId)).rejects.toThrow("unavailable");
    await t.ctx.db.transaction(async (tx) => {
      await tx.delete(workProducts).where(eq(workProducts.id, row.workProductId));
      await refreshWorkMemoryWithin(tx, row.workProductId);
    });
    expect(await worker().deliverPending()).toBe(0);
    const pending = await rowFor(row.workProductId);
    expect(pending.lastDeliveryError).toContain("original connection");
    expect(pending.acknowledgedRevision).toBeLessThan(pending.desiredRevision);
    expect(other.calls).toHaveLength(before);
    expect(old.documents.get(row.bankId)?.has(id)).toBe(true);
  } finally {
    existing.mockRestore();
    destination.mockRestore();
  }
  expect(await worker().deliverPending((await rowFor(row.workProductId)).nextDeliveryAt)).toBe(1);
  expect(old.documents.get(row.bankId)?.has(id)).toBe(false);
  expect(other.documents.get(row.bankId)?.has(id)).toBe(true);
});

it.each(["same_bank", "replacement"] as const)("recovers a confirmed %s destination for a custom team's ticket accounts", async mode => {
  await setup();
  const { row } = await ticket("Delivery after a connection change");
  await worker().deliverPending();
  const slot = t.ctx.slots.MEMORY;
  const original = slot.forOrganization.bind(slot);
  const override = vi.spyOn(slot, "forOrganization").mockImplementation(async (...args) => ({
    ...await original(...args), ...(mode === "replacement" ? { url: "https://replacement.test" } : { apiKey: "rotated-key" }),
  }));
  const path = `/api/v1/companies/${t.companyId}/business-functions/${t.functionId}/work-memory/${t.ticketTypeId}`;
  try {
    const get = await t.ctx.app.request(path);
    expect(get.status).toBe(200);
    const { connectionChange } = await get.json();
    expect(connectionChange.bankId).toBe(row.bankId);
    const post = (confirmation: string) => t.ctx.app.request(path + "/reconnect", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode, confirmation }),
    });
    expect((await post("a".repeat(64))).status).toBe(409);
    const role = vi.spyOn(t.ctx.slots.TENANCY, "role").mockResolvedValueOnce("viewer");
    try { expect((await post(connectionChange.confirmation)).status).toBe(403); } finally { role.mockRestore(); }
    if (mode === "same_bank") {
      const missing = vi.spyOn(t.ctx.hindsight, "getDocumentRevision").mockResolvedValueOnce(null);
      try { expect((await post(connectionChange.confirmation)).status).toBe(409); } finally { missing.mockRestore(); }
    }
    if (mode === "replacement") {
      // Even a matching live document cannot authorize a different connection to acknowledge an original withdrawal.
      const removal = await ticket("A withdrawn record");
      await t.ctx.db.transaction(async tx => {
        await tx.delete(workProducts).where(eq(workProducts.id, removal.row.workProductId));
        await refreshWorkMemoryWithin(tx, removal.row.workProductId);
      });
      const unsafe = await t.ctx.app.request(path + "/reconnect", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "same_bank", confirmation: connectionChange.confirmation }) });
      expect(unsafe.status).toBe(409);
    }
    const response = await post(connectionChange.confirmation);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.connectionChange).toBeNull();
    expect(result.formerBanks).toEqual(mode === "replacement" ? [{ bankId: row.bankId, pendingDeletions: 2 }] : []);
    expect((await post(connectionChange.confirmation)).status).toBe(409);
    await worker().deliverPending();
    const rows = await t.ctx.db.select().from(cases).where(eq(cases.workProductId, row.workProductId));
    const live = rows.find(r => r.desiredOperation === "retain")!;
    expect(live.status).toBe("delivered");
    expect(t.ctx.hindsight.documents.get(live.bankId)?.has(`work_product:${row.workProductId}`)).toBe(true);
    if (mode === "same_bank") {
      expect(live.bankId).toBe(row.bankId);
      expect(rows).toHaveLength(1);
    } else {
      expect(live.bankId).not.toBe(row.bankId);
      const removal = rows.find(r => r.bankId === row.bankId)!;
      expect(removal.desiredOperation).toBe("remove");
      expect(removal.acknowledgedRevision).toBeLessThan(removal.desiredRevision);
      expect(t.ctx.hindsight.documents.get(row.bankId)?.has(`work_product:${row.workProductId}`)).toBe(true);
      override.mockRestore();
      await worker().deliverPending(removal.nextDeliveryAt);
      expect(t.ctx.hindsight.documents.get(row.bankId)?.has(`work_product:${row.workProductId}`)).toBe(false);
    }
  } finally { override.mockRestore(); }
});
