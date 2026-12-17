import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { workProductMemoryCases as cases } from "@hindsightai/db";
import { createRealHindsight } from "@hindsightai/hindsight-client";
import { BusinessFunction, WorkMemorySettings } from "@hindsightai/shared";
import { createBusinessFunction, createCompany, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

type Item = { document_id: string; content: string; timestamp: string; tags: string[]; metadata: Record<string, string> };

async function receiver(initialKey: string) {
  const state = { key: initialKey, failNextRetain: false };
  const documents = new Map<string, Map<string, Item>>();
  const requests: { method: string; key: string }[] = [];
  const api = new Hono();
  api.use("*", async (c, next) => {
    const key = c.req.header("authorization");
    requests.push({ method: c.req.method, key: key ?? "" });
    if (key !== "Bearer " + state.key) return c.json({}, 401);
    await next();
  });
  const bank = "/v1/default/banks/:bank";
  api.put(bank, c => {
    if (!documents.has(c.req.param("bank"))) documents.set(c.req.param("bank"), new Map());
    return c.json({});
  });
  api.patch(bank + "/config", c => c.json({}));
  api.post(bank + "/memories", async c => {
    if (state.failNextRetain) { state.failNextRetain = false; return c.json({}, 503); }
    const items = documents.get(c.req.param("bank")!);
    const body = await c.req.json<{ async: boolean; items: Item[] }>();
    if (!items || body.async !== false || body.items.length !== 1) return c.json({}, 400);
    const item = body.items[0]!;
    items.set(item.document_id, item);
    return c.json({ success: true, async: false, items_count: 1 });
  });
  api.get(bank + "/documents/:id", c => {
    const item = documents.get(c.req.param("bank")!)?.get(c.req.param("id")!);
    return item ? c.json({ id: item.document_id, bank_id: c.req.param("bank"), original_text: item.content,
      tags: item.tags, document_metadata: item.metadata }) : c.json({}, 404);
  });
  api.delete(bank + "/documents/:id", c => {
    const removed = documents.get(c.req.param("bank")!)?.delete(c.req.param("id")!);
    return removed ? c.json({}) : c.json({}, 404);
  });
  const server = serve({ fetch: api.fetch, hostname: "127.0.0.1", port: 0 });
  await once(server, "listening");
  return { state, documents, requests, url: "http://127.0.0.1:" + (server.address() as AddressInfo).port,
    close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}

it.each(["same_bank", "replacement"] as const)("delivers through the real client after %s recovery", async mode => {
  const original = await receiver("first-test-key");
  const other = await receiver("replacement-test-key");
  let ctx: TestContext | undefined;
  try {
    const config = { hindsightMode: "real" as const, hindsightUrl: original.url, hindsightApiKey: original.state.key };
    const app = ctx = await createTestContext(config, {
      hindsight: createRealHindsight({ baseUrl: original.url, apiKey: original.state.key }), runtime: "manual",
    });
    const companyId = (await createCompany(app)).id;
    const team = await createTeam(app, companyId, { name: "Service recovery", slug: "recovery", agentIds: [] });
    const fn = await createBusinessFunction(app, companyId, { teamId: team.id, name: "Incident review", slug: "incident-review" });
    const base = `/api/v1/companies/${companyId}/business-functions/${fn.id}`;
    const made = await app.request("POST", base + "/deliverable-types", { key: "incident", label: "Incident", fields: [], isDeliverable: false });
    expect(made.status).toBe(201);
    const type = BusinessFunction.parse(await made.json()).deliverableTypes.find(t => t.key === "incident")!;
    const path = base + "/work-memory/" + type.id;
    const settings = async () => WorkMemorySettings.parse(await (await app.request("GET", path)).json());
    const stage = (await settings()).terminalStages[0]!;
    expect((await app.request("PUT", path, { mode: "all", terminals: [{ stageId: stage.id, outcome: "resolved", evidence: "approved_summary" }] })).status).toBe(200);
    const by = { kind: "user" as const, id: app.operator.id };
    async function finish(title: string) {
      const work = await app.services.workProducts.create(companyId, { typeId: type.id, functionId: fn.id, title, fields: {} }, by);
      await app.db.transaction(tx => app.services.stageMoves.moveWithin(tx, { companyId, workProductId: work.id, toStageKey: stage.key, by }));
      return work.id;
    }
    const rows = (id: string) => app.db.select().from(cases).where(eq(cases.workProductId, id));
    const worker = app.services.workMemoryDelivery;
    const witness = await finish("Witness for recovery");
    expect(await worker.deliverPending()).toBe(1);
    const [first] = await rows(witness);
    const bankId = first!.bankId;
    expect(original.documents.get(bankId)?.get("work_product:" + witness)?.metadata.work_product_id).toBe(witness);

    const pending = await finish("Second repaired incident");
    const next = mode === "same_bank" ? original : other;
    const nextKey = mode === "same_bank" ? "rotated-test-key" : next.state.key;
    next.state.key = nextKey;
    let due = new Date();
    if (mode === "same_bank") {
      // The provider revoked the key while the worker was still configured with it.
      expect(await worker.deliverPending()).toBe(0);
      const [denied] = await rows(pending);
      expect(denied).toMatchObject({ acknowledgedRevision: 0, lastDeliveryError: "Work memory delivery could not be confirmed" });
      expect(original.requests.at(-1)).toEqual({ method: "POST", key: "Bearer first-test-key" });
      expect(original.documents.get(bankId)?.has("work_product:" + pending)).toBe(false);
      due = denied!.nextDeliveryAt;
    }
    let changed = true;
    const slot = app.slots.MEMORY.forOrganization.bind(app.slots.MEMORY);
    app.slots.MEMORY.forOrganization = async (...args) => ({
      ...await slot(...args), ...(changed && { url: next.url, apiKey: nextKey }),
    });
    const requestsBefore = next.requests.length;
    expect(await worker.deliverPending(due)).toBe(0);
    expect(next.requests).toHaveLength(requestsBefore);
    const [held] = await rows(pending);
    expect(held?.lastDeliveryError).toContain("original connection");
    expect(held!.acknowledgedRevision).toBeLessThan(held!.desiredRevision);
    const change = (await settings()).connectionChange!;
    expect(change).toMatchObject({ bankId, origin: next.url });
    const reconnect = (choice = mode, confirmation = change.confirmation) => app.request("POST", path + "/reconnect", { mode: choice, confirmation });
    for (const privilege of ["viewer", "admin"] as const) {
      const role = vi.spyOn(app.slots.TENANCY, "role").mockResolvedValue(privilege);
      try { expect((await reconnect()).status).toBe(403); } finally { role.mockRestore(); }
    }
    expect((await reconnect(mode, "a".repeat(64))).status).toBe(409);
    if (mode === "replacement") expect((await reconnect("same_bank")).status).toBe(409);
    expect((await reconnect()).status).toBe(200);
    expect((await reconnect()).status).toBe(409);
    expect((await settings()).connectionChange).toBeNull();

    next.state.failNextRetain = true;
    await worker.deliverPending();
    const retained = (await app.db.select().from(cases)).filter(r => r.desiredOperation === "retain");
    const failed = retained.find(r => r.lastDeliveryError)!;
    expect(failed.acknowledgedRevision).toBeLessThan(failed.desiredRevision);
    expect(failed.nextDeliveryAt.getTime()).toBeGreaterThan(Date.now());
    expect(await worker.deliverPending(failed.nextDeliveryAt)).toBe(1);
    const delivered = (await rows(pending)).find(r => r.desiredOperation === "retain")!;
    expect(delivered).toMatchObject({ status: "delivered", lastDeliveryError: null, acknowledgedRevision: delivered.desiredRevision });
    const received = next.documents.get(delivered.bankId)?.get("work_product:" + pending);
    expect(received).toMatchObject({
      content: expect.stringContaining("Second repaired incident"),
      metadata: { work_product_id: pending, work_product_type_id: type.id, summary_revision: String(delivered.desiredRevision) },
      tags: expect.arrayContaining(["team:" + team.id, "business_function:" + fn.id, "work_product_type:incident"]),
    });
    expect(next.requests.slice(requestsBefore).every(request => request.key === "Bearer " + nextKey)).toBe(true);
    if (mode === "same_bank") {
      expect(delivered.bankId).toBe(bankId);
      expect((await fetch(original.url + "/v1/default/banks/" + bankId + "/documents/work_product:" + pending, {
        headers: { authorization: "Bearer first-test-key" },
      })).status).toBe(401);
    } else {
      expect(delivered.bankId).not.toBe(bankId);
      expect(other.documents.has(bankId)).toBe(false);
      expect(original.documents.get(bankId)?.has("work_product:" + witness)).toBe(true);
      const withdrawal = (await rows(witness)).find(r => r.bankId === bankId)!;
      expect(withdrawal.desiredOperation).toBe("remove");
      expect(withdrawal.acknowledgedRevision).toBeLessThan(withdrawal.desiredRevision);
      changed = false;
      await worker.deliverPending(withdrawal.nextDeliveryAt);
      expect(original.documents.get(bankId)?.has("work_product:" + witness)).toBe(false);
      expect(other.documents.get(delivered.bankId)?.has("work_product:" + witness)).toBe(true);
    }
  } finally {
    await ctx?.close();
    await Promise.all([original.close(), other.close()]);
  }
});
