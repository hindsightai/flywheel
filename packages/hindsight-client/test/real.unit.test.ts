import { HindsightError } from "../src/errors";
import { createRealHindsight, DEFAULT_REFLECT_TIMEOUT_MS, DEFAULT_RETAIN_TIMEOUT_MS, DEFAULT_TIMEOUT_MS } from "../src/real";

interface Recorded {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}
interface Scripted {
  status: number;
  body?: unknown;
}

/** A fetch that records every request and answers from a script, in order. */
function scriptedFetch(script: Scripted[]) {
  const calls: Recorded[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const request = input instanceof Request ? input : new Request(input);
    const text = await request.text();
    calls.push({ method: request.method, url: new URL(request.url), headers: request.headers, body: text ? JSON.parse(text) : undefined });
    const next = script.shift();
    if (!next) throw new Error(`unexpected request ${request.method} ${request.url}`);
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

const disposition = { skepticism: 4, literalism: 2, empathy: 5 };
const stats = {
  bank_id: "hos-acme",
  total_nodes: 12,
  total_links: 3,
  total_documents: 2,
  total_observations: 1,
  nodes_by_fact_type: {},
  links_by_link_type: {},
  links_by_fact_type: {},
  links_breakdown: {},
  pending_operations: 0,
  failed_operations: 1,
  operations_by_status: {},
  last_consolidated_at: null,
  last_memory_write_at: "2026-10-18T19:54:38.123456+00:00",
};

describe("createRealHindsight", () => {
  it("ensureBank PUTs the bank with the reflect mission, then PATCHes the config with the traits", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { bank_id: "hos-acme" } }, { status: 200, body: { bank_id: "hos-acme", config: {}, overrides: {} } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test/", apiKey: "secret", fetch });
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship videos", disposition });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["PUT /v1/default/banks/hos-acme", "PATCH /v1/default/banks/hos-acme/config"]);
    expect(calls[0]?.body).toEqual({ reflect_mission: "Ship videos" });
    expect(calls[1]?.body).toEqual({
      updates: { reflect_mission: "Ship videos", disposition_skepticism: 4, disposition_literalism: 2, disposition_empathy: 5 },
    });
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer secret");
    expect(calls[0]?.headers.get("user-agent")).toBe("hindsight-os");
  });

  it("sends no Authorization header without an API key", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: stats }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).getBankStats("hos-acme");
    expect(calls[0]?.headers.has("authorization")).toBe(false);
  });

  it("maps an HTTP failure to HindsightError with the status and FastAPI's detail", async () => {
    const { fetch } = scriptedFetch([{ status: 200, body: {} }, { status: 500, body: { detail: "config api disabled" } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    const err = await hs.ensureBank({ bankId: "hos-acme", reflectMission: "m", disposition }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "ensureBank", bankId: "hos-acme", status: 500 });
    expect((err as Error).message).toBe("Hindsight ensureBank failed with HTTP 500: config api disabled");
  });

  it("maps a transport failure to HindsightError without a status and surfaces the cause", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8888") });
    }) as typeof fetch;
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch: failing });
    const err = await hs.getBankStats("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "getBankStats", bankId: "hos-acme" });
    expect((err as HindsightError).status).toBeUndefined();
    expect((err as Error).message).toBe("Hindsight getBankStats failed: connect ECONNREFUSED 127.0.0.1:8888");
    expect((err as Error).cause).toBeInstanceOf(TypeError);
  });

  it("times out through the per-call signal", async () => {
    const hanging = ((input: RequestInfo | URL) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = (input as Request).signal;
        signal.addEventListener("abort", () => reject(signal.reason));
      })) as typeof fetch;
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch: hanging, timeoutMs: 20 });
    const err = await hs.countMentalModels("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect((err as Error).message).toBe("Hindsight countMentalModels failed: timed out after 20ms");
    expect(DEFAULT_TIMEOUT_MS).toBe(5000);
  });

  it("getMentalModel takes its own timeout in place of the client's", async () => {
    const hanging = ((input: RequestInfo | URL) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = (input as Request).signal;
        signal.addEventListener("abort", () => reject(signal.reason));
      })) as typeof fetch;
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch: hanging, timeoutMs: 5000 });
    const err = await hs.getMentalModel("hos-acme", "m1", { timeoutMs: 20 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect((err as Error).message).toBe("Hindsight getMentalModel failed: timed out after 20ms");
  });

  it("deleteBank succeeds on 200 and on 404, and fails otherwise", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { success: true } }, { status: 404, body: { detail: "not found" } }, { status: 503, body: { detail: "db down" } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    await expect(hs.deleteBank("hos-acme")).resolves.toBeUndefined();
    await expect(hs.deleteBank("hos-acme")).resolves.toBeUndefined();
    const err = await hs.deleteBank("hos-acme").catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "deleteBank", bankId: "hos-acme", status: 503 });
    expect(calls.every((c) => c.method === "DELETE" && c.url.pathname === "/v1/default/banks/hos-acme")).toBe(true);
  });

  it("getBankStats camel-cases the body, normalizes timestamps to UTC ISO, and defaults observations to 0", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: stats }, { status: 200, body: { ...stats, total_observations: undefined, last_memory_write_at: null } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    expect(await hs.getBankStats("hos-acme")).toEqual({
      totalNodes: 12,
      totalDocuments: 2,
      totalObservations: 1,
      lastMemoryWriteAt: "2026-10-18T19:54:38.123Z",
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 1,
    });
    expect((await hs.getBankStats("hos-acme")).totalObservations).toBe(0);
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/stats");
  });

  it("getBankStats maps 404 to a HindsightError with status 404", async () => {
    const { fetch } = scriptedFetch([{ status: 404, body: { detail: "Bank not found" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).getBankStats("hos-nope").catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "getBankStats", bankId: "hos-nope", status: 404 });
  });

  it("rejects an unexpected body with a HindsightError that names the field and carries the Zod error", async () => {
    const { fetch } = scriptedFetch([{ status: 200, body: { bank_id: "hos-acme" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).getBankStats("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect((err as Error).message).toMatch(/unexpected body: total_nodes/);
    expect((err as Error).cause).toMatchObject({ name: "ZodError" });
  });

  it("maps a non-JSON error body (an HTML 502 from a proxy) to HindsightError with the status and the page's text", async () => {
    const html = "<html><head><title>502 Bad Gateway</title></head><body>\n<center><h1>502 Bad Gateway</h1></center>\n<hr><center>nginx</center>\n</body></html>";
    const proxy = (async () => new Response(html, { status: 502, headers: { "content-type": "text/html" } })) as typeof fetch;
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch: proxy }).getBankStats("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "getBankStats", bankId: "hos-acme", status: 502 });
    expect((err as Error).message).toBe("Hindsight getBankStats failed with HTTP 502: 502 Bad Gateway 502 Bad Gateway nginx");
    expect((err as Error).cause).toBe(html);
  });

  it("countMentalModels asks for one metadata row and reads total", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [], total: 7, limit: 1, offset: 0 } }]);
    expect(await createRealHindsight({ baseUrl: "http://hs.test", fetch }).countMentalModels("hos-acme")).toBe(7);
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/mental-models");
    expect(calls[0]?.url.searchParams.get("limit")).toBe("1");
    expect(calls[0]?.url.searchParams.get("detail")).toBe("metadata");
  });

  it("countDocuments sends every tag with all_strict matching and reads total", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [], total: 3, limit: 1, offset: 0 } }]);
    expect(await createRealHindsight({ baseUrl: "http://hs.test", fetch }).countDocuments("hos-acme", ["agent:writer", "team:cmo"])).toBe(3);
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/documents");
    expect(calls[0]?.url.searchParams.getAll("tags")).toEqual(["agent:writer", "team:cmo"]);
    expect(calls[0]?.url.searchParams.get("tags_match")).toBe("all_strict");
    expect(calls[0]?.url.searchParams.get("limit")).toBe("1");
  });

  it("listDocumentIds pages with limit and offset until a page is short, and returns every id", async () => {
    const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `doc-${from + i}` }));
    const { fetch, calls } = scriptedFetch([
      { status: 200, body: { items: page(0, 100), total: 150, limit: 100, offset: 0 } },
      { status: 200, body: { items: page(100, 50), total: 150, limit: 100, offset: 100 } },
    ]);
    const ids = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).listDocumentIds("hos-acme", ["fn:x"]);
    expect(ids).toEqual(page(0, 150).map((d) => d.id));
    expect(calls.map((c) => [c.url.searchParams.get("limit"), c.url.searchParams.get("offset")])).toEqual([
      ["100", "0"],
      ["100", "100"],
    ]);
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/documents");
    expect(calls[0]?.url.searchParams.getAll("tags")).toEqual(["fn:x"]);
    expect(calls[0]?.url.searchParams.get("tags_match")).toBe("all_strict");
  });

  it("listDocumentIds asks for one more page when a full page ends the list", async () => {
    const { fetch, calls } = scriptedFetch([
      { status: 200, body: { items: Array.from({ length: 100 }, (_, i) => ({ id: `doc-${i}` })), total: 100, limit: 100, offset: 0 } },
      { status: 200, body: { items: [], total: 100, limit: 100, offset: 100 } },
    ]);
    expect(await createRealHindsight({ baseUrl: "http://hs.test", fetch }).listDocumentIds("hos-acme", ["fn:x"])).toHaveLength(100);
    expect(calls).toHaveLength(2);
  });

  it("deleteDocument sends DELETE to the document path, and a 404 counts as done", async () => {
    const { fetch, calls } = scriptedFetch([
      { status: 200, body: { success: true, document_id: "fn-x/work 1", memory_units_deleted: 3 } },
      { status: 404, body: { detail: "Document not found" } },
    ]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    await expect(hs.deleteDocument("hos-acme", "fn-x/work 1")).resolves.toBeUndefined();
    await expect(hs.deleteDocument("hos-acme", "fn-x/work 1")).resolves.toBeUndefined();
    expect(`${calls[0]?.method} ${calls[0]?.url.pathname}`).toBe("DELETE /v1/default/banks/hos-acme/documents/fn-x%2Fwork%201");
  });

  it("deleteDocument throws HindsightError on a server failure", async () => {
    const { fetch } = scriptedFetch([{ status: 500, body: { detail: "boom" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).deleteDocument("hos-acme", "doc-1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "deleteDocument", bankId: "hos-acme", status: 500 });
  });

  it("getBankConfig reads the resolved config and nulls what is unset", async () => {
    const { fetch } = scriptedFetch([
      { status: 200, body: { bank_id: "hos-acme", config: { reflect_mission: "Ship videos", disposition_skepticism: 4, disposition_literalism: 2, disposition_empathy: 5 }, overrides: {} } },
      { status: 200, body: { bank_id: "hos-acme", config: { reflect_mission: null, disposition_skepticism: null }, overrides: {} } },
    ]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    expect(await hs.getBankConfig("hos-acme")).toEqual({ reflectMission: "Ship videos", disposition, retainMission: null, memoryDefense: null, observationStrategies: [], entityLabels: [] });
    expect(await hs.getBankConfig("hos-acme")).toEqual({ reflectMission: null, disposition: { skepticism: null, literalism: null, empathy: null }, retainMission: null, memoryDefense: null, observationStrategies: [], entityLabels: [] });
  });

  /** Part 5, Task 5.4: what the organization's bank keeps, its redaction, and one strategy per team. */
  it("getBankConfig reads the retain mission, the memory defense and the consolidation strategies", async () => {
    const { fetch } = scriptedFetch([
      {
        status: 200,
        body: {
          bank_id: "hos-acme",
          config: {
            retain_mission: "Keep decisions.",
            memory_defense: { enabled: true, rules: [{ on: "sensitive_data", action: "redact" }] },
            consolidation_strategies: [{ scopes: [{ tags: ["fn:battlecards"], tags_match: "all" }], observations_mission: "Cards." }, { scopes: [{ tags: ["fn:channel"] }] }],
          },
          overrides: {},
        },
      },
    ]);
    expect(await createRealHindsight({ baseUrl: "http://hs.test", fetch }).getBankConfig("hos-acme")).toMatchObject({
      retainMission: "Keep decisions.",
      memoryDefense: { enabled: true, rules: [{ on: "sensitive_data", action: "redact" }] },
      observationStrategies: [
        { scopes: [["fn:battlecards"]], mission: "Cards." },
        { scopes: [["fn:channel"]], mission: null },
      ],
    });
  });

  it("updateBankConfig PATCHes only the fields given, and sends nothing when none are", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { bank_id: "hos-acme", config: {}, overrides: {} } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    await hs.updateBankConfig("hos-acme", { retainMission: "Keep decisions.", memoryDefense: { enabled: true, rules: [{ on: "sensitive_data", action: "redact" }] } });
    await hs.updateBankConfig("hos-acme", {});
    expect(calls).toHaveLength(1);
    expect(`${calls[0]?.method} ${calls[0]?.url.pathname}`).toBe("PATCH /v1/default/banks/hos-acme/config");
    expect(calls[0]?.body).toEqual({ updates: { retain_mission: "Keep decisions.", memory_defense: { enabled: true, rules: [{ on: "sensitive_data", action: "redact" }] } } });
  });

  it("setObservationStrategy replaces only the entry for its own tags, and keeps every other entry as it was", async () => {
    const other = { scopes: [{ tags: ["fn:channel"], tags_match: "all" }], observations_mission: "Videos.", max_observations_per_scope: 20 };
    const mine = { scopes: [{ tags: ["fn:battlecards"], tags_match: "all" }], observations_mission: "Cards, first.", max_observations_per_scope: 5 };
    const { fetch, calls } = scriptedFetch([
      { status: 200, body: { bank_id: "hos-acme", config: { consolidation_strategies: [other, mine] }, overrides: {} } },
      { status: 200, body: { bank_id: "hos-acme", config: {}, overrides: {} } },
    ]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).setObservationStrategy("hos-acme", { tags: ["fn:battlecards"], mission: "Cards, second." });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["GET /v1/default/banks/hos-acme/config", "PATCH /v1/default/banks/hos-acme/config"]);
    expect(calls[1]?.body).toEqual({ updates: { consolidation_strategies: [other, { ...mine, observations_mission: "Cards, second." }] } });
  });

  it("setObservationStrategy adds an entry at the end for tags no entry claims alone", async () => {
    const shared = { scopes: [{ tags: ["fn:battlecards"] }, { tags: ["fn:channel"] }], observations_mission: "Both." };
    const { fetch, calls } = scriptedFetch([
      { status: 200, body: { bank_id: "hos-acme", config: { consolidation_strategies: [shared] }, overrides: {} } },
      { status: 200, body: { bank_id: "hos-acme", config: {}, overrides: {} } },
    ]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).setObservationStrategy("hos-acme", { tags: ["fn:battlecards"], mission: "Cards." });
    expect(calls[1]?.body).toEqual({ updates: { consolidation_strategies: [shared, { scopes: [{ tags: ["fn:battlecards"], tags_match: "all" }], observations_mission: "Cards." }] } });
  });

  it("setObservationStrategy maps a 404 to a HindsightError and writes nothing", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 404, body: { detail: "bank not found" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).setObservationStrategy("hos-nope", { tags: ["fn:x"], mission: "x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "setObservationStrategy", bankId: "hos-nope", status: 404 });
    expect(calls).toHaveLength(1);
  });

  it("retain POSTs items with tags and observation scopes to /memories, synchronously by default", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { success: true, bank_id: "hos-acme", items_count: 1, async: false } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    await hs.retain("hos-acme", [{ content: "The ICP dislikes jargon.", tags: ["agent:wren", "team:cmo", "company", "goal:video-1", "task:ACME-7", "kind:feedback"], scopes: [["agent:wren"], ["team:cmo"], ["company"]], context: "operator comment on ACME-7", documentId: null }]);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/memories");
    expect(calls[0]?.body).toEqual({ items: [{ content: "The ICP dislikes jargon.", tags: ["agent:wren", "team:cmo", "company", "goal:video-1", "task:ACME-7", "kind:feedback"], observation_scopes: [["agent:wren"], ["team:cmo"], ["company"]], context: "operator comment on ACME-7" }], async: false });
  });
  it("retain sends a document id with update_mode replace, and entity labels kept as written", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { success: true, bank_id: "hos-acme", items_count: 1, async: false } }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).retain("hos-acme", [
      { content: "A person approved it.", tags: ["team:battlecards", "kind:verdict"], scopes: [["team:battlecards"]], documentId: "verdict:t1:r1", entities: ["competitor:mem0"] },
    ]);
    expect(calls[0]?.body).toEqual({
      items: [
        {
          content: "A person approved it.",
          tags: ["team:battlecards", "kind:verdict"],
          observation_scopes: [["team:battlecards"]],
          document_id: "verdict:t1:r1",
          update_mode: "replace",
          entities: [{ text: "competitor:mem0" }],
          resolve_entities: false,
        },
      ],
      async: false,
    });
  });
  it("retain sends the metadata of an item", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { success: true, bank_id: "hos-acme", items_count: 1, async: false } }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).retain("hos-acme", [
      { content: "The Boss wants shorter videos.", tags: ["kind:feedback"], scopes: [["company"]], documentId: null, metadata: { authority: "person", speaker: "Boss" } },
    ]);
    expect(calls[0]?.body).toMatchObject({ items: [{ metadata: { authority: "person", speaker: "Boss" } }] });
  });
  it("a synchronous retain waits retainTimeoutMs (Hindsight extracts before answering); an async retain keeps the request deadline", async () => {
    const hanging = ((input: RequestInfo | URL) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = (input as Request).signal;
        signal.addEventListener("abort", () => reject(signal.reason));
      })) as typeof fetch;
    const item = { content: "x", tags: ["company"], scopes: [["company"]], documentId: null };
    const sync = await createRealHindsight({ baseUrl: "http://hs.test", fetch: hanging, timeoutMs: 1000, retainTimeoutMs: 20 }).retain("hos-acme", [item]).catch((e: unknown) => e);
    expect((sync as Error).message).toBe("Hindsight retain failed: timed out after 20ms");
    const async = await createRealHindsight({ baseUrl: "http://hs.test", fetch: hanging, timeoutMs: 20, retainTimeoutMs: 1000 }).retain("hos-acme", [item], { async: true }).catch((e: unknown) => e);
    expect((async as Error).message).toBe("Hindsight retain failed: timed out after 20ms");
    expect(DEFAULT_RETAIN_TIMEOUT_MS).toBe(60_000);
  });
  it("recall POSTs the query with tag groups and a token budget and returns texts", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { results: [{ id: "m1", text: "The ICP dislikes jargon.", type: "world" }] } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    const hits = await hs.recall("hos-acme", { query: "Write the hook", tagGroups: [{ tags: ["agent:wren", "company"], match: "any_strict" }], maxTokens: 1500 });
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/memories/recall");
    expect(calls[0]?.body).toEqual({ query: "Write the hook", tag_groups: [{ tags: ["agent:wren", "company"], match: "any_strict" }], max_tokens: 1500, budget: "mid" });
    expect(hits).toEqual([{ id: "m1", text: "The ICP dislikes jargon.", type: "world", tags: [], occurredAt: null, mentionedAt: null }]);
  });
  it("reflect POSTs the snake-case body and maps the structured output and the evidence", async () => {
    const answer = {
      text: "Write short hooks.",
      structured_output: { rule: "Write short hooks." },
      based_on: { memories: [{ id: "m1", text: "a" }], mental_models: [{ id: "mm1", text: "b" }], directives: [{ id: "d1", name: "n", content: "c" }] },
    };
    const { fetch, calls } = scriptedFetch([{ status: 200, body: answer }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    const schema = { type: "object", properties: { rule: { type: "string" } } };
    const result = await hs.reflect("hos-acme", { query: "What rule?", tagGroups: [{ tags: ["agent:wren"], match: "any_strict" }], budget: "low", maxTokens: 800, responseSchema: schema });
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/reflect");
    expect(calls[0]?.body).toEqual({ query: "What rule?", tag_groups: [{ tags: ["agent:wren"], match: "any_strict" }], budget: "low", max_tokens: 800, response_schema: schema, include: { facts: {} } });
    expect(result).toEqual({ text: "Write short hooks.", structured: { rule: "Write short hooks." }, basedOn: { memoryIds: ["m1"], mentalModelIds: ["mm1"], directiveIds: ["d1"] } });
  });
  it("reflect sends only the query and the facts option when nothing else is set, and maps a bare answer", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { text: "Hello." } }]);
    const result = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).reflect("hos-acme", { query: "Hi" });
    expect(calls[0]?.body).toEqual({ query: "Hi", include: { facts: {} } });
    expect(result).toEqual({ text: "Hello.", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
  });
  it("reflect throws HindsightError when Hindsight reports a structured output error", async () => {
    const { fetch } = scriptedFetch([{ status: 200, body: { text: "x", structured_output_error: "provider timeout" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).reflect("hos-acme", { query: "q", responseSchema: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "reflect", bankId: "hos-acme" });
    expect((err as Error).message).toContain("provider timeout");
  });
  it("reflect throws HindsightError on an HTTP error", async () => {
    const { fetch } = scriptedFetch([{ status: 500, body: { detail: "boom" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).reflect("hos-acme", { query: "q" }).catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "reflect", bankId: "hos-acme", status: 500 });
  });
  it("reflect uses the default deadline of 30 seconds when timeoutMs is absent", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const { fetch } = scriptedFetch([{ status: 200, body: { text: "ok" } }, { status: 200, body: { text: "ok" } }]);
      const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch, timeoutMs: 5000 });
      await hs.reflect("hos-acme", { query: "q" });
      await hs.reflect("hos-acme", { query: "q", timeoutMs: 20 });
      expect(timeout.mock.calls.map((c) => c[0])).toEqual([DEFAULT_REFLECT_TIMEOUT_MS, 20]);
      expect(DEFAULT_REFLECT_TIMEOUT_MS).toBe(30_000);
    } finally {
      timeout.mockRestore();
    }
  });
  it("reflect times out after timeoutMs", async () => {
    const hanging = ((input: RequestInfo | URL, init?: RequestInit) => new Promise((_, reject) => (init?.signal ?? (input as Request).signal).addEventListener("abort", () => reject((init?.signal ?? (input as Request).signal)?.reason)))) as unknown as typeof fetch;
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch: hanging, timeoutMs: 5000 }).reflect("hos-acme", { query: "q", timeoutMs: 20 }).catch((e: unknown) => e);
    expect((err as Error).message).toBe("Hindsight reflect failed: timed out after 20ms");
  });
  it("recall POSTs the query with tag groups and a token budget and returns texts", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { results: [{ id: "m1", text: "The ICP dislikes jargon.", type: "world" }] } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    const hits = await hs.recall("hos-acme", { query: "Write the hook", tagGroups: [{ tags: ["agent:wren", "company"], match: "any_strict" }], maxTokens: 1500 });
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/memories/recall");
    expect(calls[0]?.body).toEqual({ query: "Write the hook", tag_groups: [{ tags: ["agent:wren", "company"], match: "any_strict" }], max_tokens: 1500, budget: "mid" });
    expect(hits).toEqual([{ id: "m1", text: "The ICP dislikes jargon.", type: "world", tags: [], occurredAt: null, mentionedAt: null }]);
  });
  it("reflect POSTs the snake-case body and maps the structured output and the evidence", async () => {
    const answer = {
      text: "Write short hooks.",
      structured_output: { rule: "Write short hooks." },
      based_on: { memories: [{ id: "m1", text: "a" }], mental_models: [{ id: "mm1", text: "b" }], directives: [{ id: "d1", name: "n", content: "c" }] },
    };
    const { fetch, calls } = scriptedFetch([{ status: 200, body: answer }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    const schema = { type: "object", properties: { rule: { type: "string" } } };
    const result = await hs.reflect("hos-acme", { query: "What rule?", tagGroups: [{ tags: ["agent:wren"], match: "any_strict" }], budget: "low", maxTokens: 800, responseSchema: schema });
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/reflect");
    expect(calls[0]?.body).toEqual({ query: "What rule?", tag_groups: [{ tags: ["agent:wren"], match: "any_strict" }], budget: "low", max_tokens: 800, response_schema: schema, include: { facts: {} } });
    expect(result).toEqual({ text: "Write short hooks.", structured: { rule: "Write short hooks." }, basedOn: { memoryIds: ["m1"], mentalModelIds: ["mm1"], directiveIds: ["d1"] } });
  });
  it("reflect sends only the query and the facts option when nothing else is set, and maps a bare answer", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { text: "Hello." } }]);
    const result = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).reflect("hos-acme", { query: "Hi" });
    expect(calls[0]?.body).toEqual({ query: "Hi", include: { facts: {} } });
    expect(result).toEqual({ text: "Hello.", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
  });
  it("reflect throws HindsightError when Hindsight reports a structured output error", async () => {
    const { fetch } = scriptedFetch([{ status: 200, body: { text: "x", structured_output_error: "provider timeout" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).reflect("hos-acme", { query: "q", responseSchema: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "reflect", bankId: "hos-acme" });
    expect((err as Error).message).toContain("provider timeout");
  });
  it("reflect throws HindsightError on an HTTP error", async () => {
    const { fetch } = scriptedFetch([{ status: 500, body: { detail: "boom" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).reflect("hos-acme", { query: "q" }).catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "reflect", bankId: "hos-acme", status: 500 });
  });
  it("reflect waits 30 seconds by default and obeys timeoutMs", async () => {
    const hanging = ((input: RequestInfo | URL, init?: RequestInit) => new Promise((_, reject) => (init?.signal ?? (input as Request).signal).addEventListener("abort", () => reject((init?.signal ?? (input as Request).signal)?.reason)))) as unknown as typeof fetch;
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch: hanging, timeoutMs: 5000 }).reflect("hos-acme", { query: "q", timeoutMs: 20 }).catch((e: unknown) => e);
    expect((err as Error).message).toBe("Hindsight reflect failed: timed out after 20ms");
    expect(DEFAULT_REFLECT_TIMEOUT_MS).toBe(30_000);
  });
  it("listDirectives GETs every page and maps each directive", async () => {
    const item = (n: number) => ({ id: `d${n}`, bank_id: "hos-acme", name: `rule:${n}`, content: "c", priority: 5, is_active: true, tags: ["fn:video"] });
    const first = Array.from({ length: 100 }, (_, n) => item(n));
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: first, total: 101 } }, { status: 200, body: { items: [item(100)], total: 101 } }]);
    const list = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).listDirectives("hos-acme");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(Array(2).fill("GET /v1/default/banks/hos-acme/directives"));
    expect(calls.map((c) => c.url.searchParams.get("offset"))).toEqual(["0", "100"]);
    expect(calls.map((c) => c.url.searchParams.get("active_only"))).toEqual(["false", "false"]);
    expect(list).toHaveLength(101);
    expect(list[0]).toEqual({ id: "d0", name: "rule:0", content: "c", priority: 5, isActive: true, tags: ["fn:video"] });
  });
  it("upsertDirective POSTs a new directive when no directive has the name", async () => {
    const created = { id: "d9", bank_id: "hos-acme", name: "rule:a", content: "Be short.", priority: 3, is_active: true, tags: ["fn:video"] };
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [], total: 0 } }, { status: 201, body: created }]);
    const result = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).upsertDirective("hos-acme", { name: "rule:a", content: "Be short.", priority: 3, isActive: true, tags: ["fn:video"] });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["GET /v1/default/banks/hos-acme/directives", "POST /v1/default/banks/hos-acme/directives"]);
    expect(calls[1]?.body).toEqual({ name: "rule:a", content: "Be short.", priority: 3, is_active: true, tags: ["fn:video"] });
    expect(result).toEqual({ id: "d9", name: "rule:a", content: "Be short.", priority: 3, isActive: true, tags: ["fn:video"] });
  });
  it("upsertDirective PATCHes the directive that has the name", async () => {
    const old = { id: "d1", bank_id: "hos-acme", name: "rule:a", content: "Old.", priority: 1, is_active: true, tags: [] };
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [old], total: 1 } }, { status: 200, body: { ...old, content: "New.", priority: 4 } }]);
    const result = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).upsertDirective("hos-acme", { name: "rule:a", content: "New.", priority: 4, isActive: false, tags: ["fn:video"] });
    expect(calls[1]?.method).toBe("PATCH");
    expect(calls[1]?.url.pathname).toBe("/v1/default/banks/hos-acme/directives/d1");
    expect(calls[1]?.body).toEqual({ name: "rule:a", content: "New.", priority: 4, is_active: false, tags: ["fn:video"] });
    expect(result).toMatchObject({ id: "d1", content: "New.", priority: 4 });
  });
  it("deleteDirectiveByName sends DELETE for the id it found, and sends nothing for an unknown name", async () => {
    const old = { id: "d1", bank_id: "hos-acme", name: "rule:a", content: "x", priority: 1, is_active: true, tags: [] };
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [old], total: 1 } }, { status: 200, body: { success: true } }, { status: 200, body: { items: [old], total: 1 } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    await hs.deleteDirectiveByName("hos-acme", "rule:a");
    expect(calls[1]?.method).toBe("DELETE");
    expect(calls[1]?.url.pathname).toBe("/v1/default/banks/hos-acme/directives/d1");
    await hs.deleteDirectiveByName("hos-acme", "rule:none");
    expect(calls).toHaveLength(3);
  });
  it("upsertDirective PATCHes the first directive of a name and DELETEs the others", async () => {
    const d = (id: string) => ({ id, bank_id: "hos-acme", name: "rule:a", content: "Old.", priority: 1, is_active: false, tags: [] });
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [d("d1"), d("d2"), d("d3")], total: 3 } }, { status: 200, body: d("d1") }, { status: 200, body: {} }, { status: 200, body: {} }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).upsertDirective("hos-acme", { name: "rule:a", content: "New.", priority: 1, isActive: true, tags: [] });
    expect(calls.slice(1).map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      "PATCH /v1/default/banks/hos-acme/directives/d1",
      "DELETE /v1/default/banks/hos-acme/directives/d2",
      "DELETE /v1/default/banks/hos-acme/directives/d3",
    ]);
  });
  it("deleteDirectiveByName deletes every directive of the name and keeps the others", async () => {
    const d = (id: string, name: string) => ({ id, bank_id: "hos-acme", name, content: "x", priority: 1, is_active: true, tags: [] });
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [d("d1", "rule:a"), d("d2", "rule:b"), d("d3", "rule:a")], total: 3 } }, { status: 200, body: {} }, { status: 200, body: {} }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).deleteDirectiveByName("hos-acme", "rule:a");
    expect(calls.slice(1).map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["DELETE /v1/default/banks/hos-acme/directives/d1", "DELETE /v1/default/banks/hos-acme/directives/d3"]);
  });
  it("importTemplate POSTs the manifest in snake case and reads what Hindsight created and updated", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { bank_id: "hos-acme", config_applied: true, mental_models_created: ["m1"], mental_models_updated: [], directives_created: [], directives_updated: ["person-outranks"], operation_ids: ["op1"] } }]);
    const result = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).importTemplate("hos-acme", {
      bank: { observationsMission: "Keep lessons.", maxObservationsPerScope: 200 },
      mentalModels: [{ id: "m1", name: "M", sourceQuery: "Q?", tags: ["kind:feedback"], maxTokens: 1500, trigger: { refreshAfterConsolidation: true } }],
      directives: [{ name: "person-outranks", content: "C.", priority: 1000, isActive: true, tags: [] }],
    });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["POST /v1/default/banks/hos-acme/import"]);
    expect(calls[0]?.body).toEqual({
      version: "1",
      bank: { observations_mission: "Keep lessons.", max_observations_per_scope: 200 },
      mental_models: [{ id: "m1", name: "M", source_query: "Q?", tags: ["kind:feedback"], max_tokens: 1500, trigger: { refresh_after_consolidation: true } }],
      directives: [{ name: "person-outranks", content: "C.", priority: 1000, is_active: true, tags: [] }],
    });
    expect(result).toEqual({ mentalModelsCreated: ["m1"], mentalModelsUpdated: [], directivesCreated: [], directivesUpdated: ["person-outranks"] });
  });
  it("writeDirective PATCHes the directive with the id and lists nothing", async () => {
    const old = { id: "d1", bank_id: "hos-acme", name: "rule:a", content: "New.", priority: 4, is_active: true, tags: [] };
    const { fetch, calls } = scriptedFetch([{ status: 200, body: old }]);
    const result = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).writeDirective("hos-acme", { name: "rule:a", content: "New.", priority: 4, isActive: true, tags: [] }, "d1");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["PATCH /v1/default/banks/hos-acme/directives/d1"]);
    expect(calls[0]?.body).toEqual({ name: "rule:a", content: "New.", priority: 4, is_active: true, tags: [] });
    expect(result).toMatchObject({ id: "d1", content: "New." });
  });
  it("writeDirective lists again after a 404 on the PATCH, and writes once more by the id of the name", async () => {
    const now = { id: "d2", bank_id: "hos-acme", name: "rule:a", content: "New.", priority: 4, is_active: true, tags: [] };
    const { fetch, calls } = scriptedFetch([{ status: 404, body: { detail: "gone" } }, { status: 200, body: { items: [now], total: 1 } }, { status: 200, body: now }]);
    const result = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).writeDirective("hos-acme", { name: "rule:a", content: "New.", priority: 4, isActive: true, tags: [] }, "d1");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["PATCH /v1/default/banks/hos-acme/directives/d1", "GET /v1/default/banks/hos-acme/directives", "PATCH /v1/default/banks/hos-acme/directives/d2"]);
    expect(result).toMatchObject({ id: "d2" });
  });
  it("writeDirective POSTs after a 404 on the PATCH when the list holds no directive of the name, and tries once only", async () => {
    const made = { id: "d9", bank_id: "hos-acme", name: "rule:a", content: "New.", priority: 4, is_active: true, tags: [] };
    const { fetch, calls } = scriptedFetch([{ status: 404, body: { detail: "gone" } }, { status: 200, body: { items: [], total: 0 } }, { status: 201, body: made }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).writeDirective("hos-acme", { name: "rule:a", content: "New.", priority: 4, isActive: true, tags: [] }, "d1");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["PATCH /v1/default/banks/hos-acme/directives/d1", "GET /v1/default/banks/hos-acme/directives", "POST /v1/default/banks/hos-acme/directives"]);
    const second = scriptedFetch([{ status: 404, body: { detail: "gone" } }, { status: 200, body: { items: [{ ...made, id: "d2" }], total: 1 } }, { status: 404, body: { detail: "gone" } }]);
    await expect(createRealHindsight({ baseUrl: "http://hs.test", fetch: second.fetch }).writeDirective("hos-acme", { name: "rule:a", content: "New.", priority: 4, isActive: true, tags: [] }, "d1")).rejects.toMatchObject({ status: 404 });
    expect(second.calls).toHaveLength(3);
  });
  it("writeDirective POSTs a directive with no id and lists nothing", async () => {
    const made = { id: "d9", bank_id: "hos-acme", name: "rule:a", content: "Be short.", priority: 3, is_active: true, tags: [] };
    const { fetch, calls } = scriptedFetch([{ status: 201, body: made }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).writeDirective("hos-acme", { name: "rule:a", content: "Be short.", priority: 3, isActive: true, tags: [] }, null);
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["POST /v1/default/banks/hos-acme/directives"]);
  });
  it("deleteDirective sends one DELETE for the id, and a 404 is no error", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: {} }, { status: 404, body: { detail: "gone" } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    await hs.deleteDirective("hos-acme", "d1");
    await hs.deleteDirective("hos-acme", "d1");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(Array(2).fill("DELETE /v1/default/banks/hos-acme/directives/d1"));
  });
  it("a directive call throws HindsightError on an HTTP error", async () => {
    const { fetch } = scriptedFetch([{ status: 500, body: { detail: "boom" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).listDirectives("hos-acme").catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "listDirectives", bankId: "hos-acme", status: 500 });
  });
  it("recall returns the tags and the dates of each memory", async () => {
    const result = { id: "m1", text: "The ICP dislikes jargon.", type: "world", tags: ["company", "kind:feedback"], occurred_start: "2026-10-01T09:00:00+00:00", mentioned_at: "2026-10-02T09:00:00+00:00" };
    const { fetch } = scriptedFetch([{ status: 200, body: { results: [result] } }]);
    const hits = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).recall("hos-acme", { query: "q", tagGroups: [], maxTokens: 10 });
    expect(hits).toEqual([{ id: "m1", text: "The ICP dislikes jargon.", type: "world", tags: ["company", "kind:feedback"], occurredAt: "2026-10-01T09:00:00+00:00", mentionedAt: "2026-10-02T09:00:00+00:00" }]);
  });
  describe("mental models", () => {
    const model = {
      id: "what-works-battlecards",
      bank_id: "hos-acme",
      name: "What works",
      source_query: "What makes a battlecard win?",
      content: "Lead with the price.",
      tags: ["team:battlecards"],
      max_tokens: 800,
      last_refreshed_at: "2026-10-31T09:00:00.5+00:00",
    };

    it("createMentalModel POSTs the name, source query, tags, token limit and trigger", async () => {
      const { fetch, calls } = scriptedFetch([{ status: 200, body: { mental_model_id: "what-works-battlecards", operation_id: "op-1" } }]);
      const created = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).createMentalModel("hos-acme", {
        id: "what-works-battlecards",
        name: "What works",
        sourceQuery: "What makes a battlecard win?",
        tags: ["team:battlecards"],
        maxTokens: 800,
        trigger: { refreshAfterConsolidation: true },
      });
      expect(created).toEqual({ id: "what-works-battlecards", operationId: "op-1" });
      expect(calls[0]?.method).toBe("POST");
      expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/mental-models");
      expect(calls[0]?.body).toEqual({
        id: "what-works-battlecards",
        name: "What works",
        source_query: "What makes a battlecard win?",
        tags: ["team:battlecards"],
        max_tokens: 800,
        trigger: { refresh_after_consolidation: true },
      });
    });

    it("getMentalModel reads the content, the name, the tags and the refresh time in UTC", async () => {
      const { fetch, calls } = scriptedFetch([{ status: 200, body: model }]);
      expect(await createRealHindsight({ baseUrl: "http://hs.test", fetch }).getMentalModel("hos-acme", "what-works-battlecards")).toEqual({
        id: "what-works-battlecards",
        name: "What works",
        sourceQuery: "What makes a battlecard win?",
        tags: ["team:battlecards"],
        content: "Lead with the price.",
        lastRefreshedAt: "2026-10-31T09:00:00.500Z",
      });
      expect(calls[0]?.method).toBe("GET");
      expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/mental-models/what-works-battlecards");
      expect(calls[0]?.url.searchParams.get("detail")).toBe("content");
    });

    it("listMentalModels filters by every tag and reads the items", async () => {
      const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [model], total: 1, limit: 100, offset: 0 } }, { status: 200, body: { items: [], total: 0, limit: 100, offset: 0 } }]);
      const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
      expect((await hs.listMentalModels("hos-acme", { tags: ["team:battlecards"] })).map((m) => m.id)).toEqual(["what-works-battlecards"]);
      expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/mental-models");
      expect(calls[0]?.url.searchParams.getAll("tags")).toEqual(["team:battlecards"]);
      expect(calls[0]?.url.searchParams.get("tags_match")).toBe("all");
      expect(await hs.listMentalModels("hos-acme")).toEqual([]);
      expect(calls[1]?.url.searchParams.has("tags")).toBe(false);
    });

    it("refreshMentalModel POSTs to the refresh path and returns the operation", async () => {
      const { fetch, calls } = scriptedFetch([{ status: 200, body: { operation_id: "op-2" } }]);
      expect(await createRealHindsight({ baseUrl: "http://hs.test", fetch }).refreshMentalModel("hos-acme", "what-works-battlecards")).toEqual({ operationId: "op-2" });
      expect(`${calls[0]?.method} ${calls[0]?.url.pathname}`).toBe("POST /v1/default/banks/hos-acme/mental-models/what-works-battlecards/refresh");
    });

    it("getMentalModelHistory reads each earlier content and its time", async () => {
      const { fetch, calls } = scriptedFetch([{ status: 200, body: [{ previous_content: "Lead with features.", changed_at: "2026-10-31T09:00:00+00:00" }, { previous_content: null, changed_at: "2026-10-30T09:00:00+00:00" }] }]);
      expect(await createRealHindsight({ baseUrl: "http://hs.test", fetch }).getMentalModelHistory("hos-acme", "what-works-battlecards")).toEqual([
        { previousContent: "Lead with features.", changedAt: "2026-10-31T09:00:00.000Z" },
        { previousContent: null, changedAt: "2026-10-30T09:00:00.000Z" },
      ]);
      expect(`${calls[0]?.method} ${calls[0]?.url.pathname}`).toBe("GET /v1/default/banks/hos-acme/mental-models/what-works-battlecards/history");
    });

    it("deleteMentalModel sends DELETE to the model path", async () => {
      const { fetch, calls } = scriptedFetch([{ status: 200, body: {} }]);
      await expect(createRealHindsight({ baseUrl: "http://hs.test", fetch }).deleteMentalModel("hos-acme", "what-works-battlecards")).resolves.toBeUndefined();
      expect(`${calls[0]?.method} ${calls[0]?.url.pathname}`).toBe("DELETE /v1/default/banks/hos-acme/mental-models/what-works-battlecards");
    });

    it("maps a 404 on every model call to HindsightError with status 404", async () => {
      const notFound = { status: 404, body: { detail: "Mental model not found" } };
      const { fetch } = scriptedFetch([notFound, notFound, notFound, notFound, notFound]);
      const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
      const runs: [string, () => Promise<unknown>][] = [
        ["getMentalModel", () => hs.getMentalModel("hos-acme", "nope")],
        ["listMentalModels", () => hs.listMentalModels("hos-nope")],
        ["refreshMentalModel", () => hs.refreshMentalModel("hos-acme", "nope")],
        ["getMentalModelHistory", () => hs.getMentalModelHistory("hos-acme", "nope")],
        ["deleteMentalModel", () => hs.deleteMentalModel("hos-acme", "nope")],
      ];
      for (const [operation, run] of runs) {
        const err = await run().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(HindsightError);
        expect(err).toMatchObject({ operation, status: 404 });
        expect((err as Error).message).toBe(`Hindsight ${operation} failed with HTTP 404: Mental model not found`);
      }
    });
  });
});

/** Plan Part M, Task M1: the real client maps labels and pages to the API's snake_case. */
describe("createRealHindsight labels and pages", () => {
  const trigger = { refreshAfterConsolidation: true, mode: "delta" as const, factTypes: ["world" as const, "experience" as const] };
  const group = { key: "hypothesis", description: "The hypothesis", type: "multi-values" as const, values: [{ value: "long-pages", description: "Long pages keep readers" }], optional: true, tag: true };

  it("updateBankConfig writes entity_labels, and getBankConfig reads them back", async () => {
    const wire = { key: "hypothesis", description: "The hypothesis", type: "multi-values", values: [{ value: "long-pages", description: "Long pages keep readers" }], optional: true, tag: true };
    const { fetch, calls } = scriptedFetch([{ status: 200, body: {} }, { status: 200, body: { bank_id: "b", config: { entity_labels: [wire] }, overrides: {} } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    await hs.updateBankConfig("b", { entityLabels: [group] });
    expect(calls[0]).toMatchObject({ method: "PATCH", body: { updates: { entity_labels: [wire] } } });
    expect((await hs.getBankConfig("b")).entityLabels).toEqual([group]);
  });

  it("ensureFolder reads the tree and makes the folder only when it is missing", async () => {
    const tree = { roots: [{ id: "f-site", kind: "folder", name: "Site", parent_id: null, children: [{ id: "f-goals", kind: "folder", name: "Goals", parent_id: "f-site", children: [] }] }] };
    const { fetch, calls } = scriptedFetch([{ status: 200, body: tree }, { status: 200, body: tree }, { status: 201, body: { id: "f-new", kind: "folder", name: "Hypotheses", parent_id: "f-site" } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    expect(await hs.ensureFolder("b", { name: "Goals", parentId: "f-site" })).toBe("f-goals");
    expect(await hs.ensureFolder("b", { name: "Hypotheses", parentId: "f-site" })).toBe("f-new");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["GET /v1/default/banks/b/knowledge-base/tree", "GET /v1/default/banks/b/knowledge-base/tree", "POST /v1/default/banks/b/knowledge-base/folders"]);
    expect(calls[2]?.body).toEqual({ name: "Hypotheses", parent_id: "f-site" });
  });

  it("createPage, getPage, updatePage and searchPages use the knowledge-base routes", async () => {
    const { fetch, calls } = scriptedFetch([
      { status: 201, body: { page_id: "p1", mental_model_id: "m1", operation_id: "op" } },
      { status: 200, body: { id: "p1", name: "What we tried", type: "page", tags: ["kind:hypothesis"], timestamp: "2026-11-17T10:00:00+00:00", body: "Two facts.", markdown: "# x" } },
      { status: 200, body: { id: "p1", kind: "page", name: "What we tried" } },
      { status: 200, body: { results: [{ id: "p1", name: "What we tried", mental_model_id: "m1", snippet: "Two", score: 0.5 }], total: 1 } },
    ]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    expect(await hs.createPage("b", { name: "What we tried", sourceQuery: "q", parentId: "f1", tags: ["kind:hypothesis"], maxTokens: 1500, trigger })).toEqual({ pageId: "p1", modelId: "m1" });
    expect(calls[0]).toMatchObject({ method: "POST", body: { name: "What we tried", source_query: "q", parent_id: "f1", tags: ["kind:hypothesis"], max_tokens: 1500, trigger: { refresh_after_consolidation: true, mode: "delta", fact_types: ["world", "experience"] } } });
    expect(calls[0]!.url.pathname).toBe("/v1/default/banks/b/knowledge-base/pages");
    expect(await hs.getPage("b", "p1")).toEqual({ pageId: "p1", modelId: null, name: "What we tried", tags: ["kind:hypothesis"], body: "Two facts.", lastRefreshedAt: "2026-11-17T10:00:00.000Z" });
    await hs.updatePage("b", "p1", { trigger: { ...trigger, refreshAfterConsolidation: false } });
    expect(calls[2]).toMatchObject({ method: "PATCH", body: { trigger: { refresh_after_consolidation: false, mode: "delta", fact_types: ["world", "experience"] } } });
    expect(calls[2]!.body).not.toHaveProperty("tags");
    expect(calls[2]!.url.pathname).toBe("/v1/default/banks/b/knowledge-base/nodes/p1");
    expect(await hs.searchPages("b", "tried", 3)).toEqual([{ pageId: "p1", modelId: "m1", name: "What we tried", snippet: "Two", score: 0.5 }]);
    expect(calls[3]!.url.searchParams.get("q")).toBe("tried");
    expect(calls[3]!.url.searchParams.get("limit")).toBe("3");
  });
});
