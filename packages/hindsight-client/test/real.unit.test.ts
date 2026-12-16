import { HindsightError } from "../src/errors";
import { createRealHindsight, DEFAULT_TIMEOUT_MS } from "../src/real";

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
describe("createRealHindsight", () => {
  it("ensureBank PUTs the bank with the reflect mission, then PATCHes the config with the traits", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { bank_id: "flywheel-acme" } }, { status: 200, body: { bank_id: "flywheel-acme", config: {}, overrides: {} } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test/", apiKey: "secret", fetch });
    await hs.ensureBank({ bankId: "flywheel-acme", reflectMission: "Ship videos", disposition });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["PUT /v1/default/banks/flywheel-acme", "PATCH /v1/default/banks/flywheel-acme/config"]);
    expect(calls[0]?.body).toEqual({ reflect_mission: "Ship videos" });
    expect(calls[1]?.body).toEqual({
      updates: { reflect_mission: "Ship videos", disposition_skepticism: 4, disposition_literalism: 2, disposition_empathy: 5 },
    });
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer secret");
    expect(calls[0]?.headers.get("user-agent")).toBe("flywheel");
  });

  it("sends no Authorization header without an API key", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { success: true } }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).deleteBank("flywheel-acme");
    expect(calls[0]?.headers.has("authorization")).toBe(false);
  });

  it("maps an HTTP failure to HindsightError with the status and FastAPI's detail", async () => {
    const { fetch } = scriptedFetch([{ status: 200, body: {} }, { status: 500, body: { detail: "config api disabled" } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    const err = await hs.ensureBank({ bankId: "flywheel-acme", reflectMission: "m", disposition }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "ensureBank", bankId: "flywheel-acme", status: 500 });
    expect((err as Error).message).toBe("Hindsight ensureBank failed with HTTP 500: config api disabled");
  });

  it("maps a transport failure to HindsightError without a status and surfaces the cause", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8888") });
    }) as typeof fetch;
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch: failing });
    const err = await hs.deleteBank("flywheel-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "deleteBank", bankId: "flywheel-acme" });
    expect((err as HindsightError).status).toBeUndefined();
    expect((err as Error).message).toBe("Hindsight deleteBank failed: connect ECONNREFUSED 127.0.0.1:8888");
    expect((err as Error).cause).toBeInstanceOf(TypeError);
  });

  it("times out through the per-call signal", async () => {
    const hanging = ((input: RequestInfo | URL) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = (input as Request).signal;
        signal.addEventListener("abort", () => reject(signal.reason));
      })) as typeof fetch;
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch: hanging, timeoutMs: 20 });
    const err = await hs.deleteBank("flywheel-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect((err as Error).message).toBe("Hindsight deleteBank failed: timed out after 20ms");
    expect(DEFAULT_TIMEOUT_MS).toBe(5000);
  });

  it("deleteBank succeeds on 200 and on 404, and fails otherwise", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { success: true } }, { status: 404, body: { detail: "not found" } }, { status: 503, body: { detail: "db down" } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    await expect(hs.deleteBank("flywheel-acme")).resolves.toBeUndefined();
    await expect(hs.deleteBank("flywheel-acme")).resolves.toBeUndefined();
    const err = await hs.deleteBank("flywheel-acme").catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "deleteBank", bankId: "flywheel-acme", status: 503 });
    expect(calls.every((c) => c.method === "DELETE" && c.url.pathname === "/v1/default/banks/flywheel-acme")).toBe(true);
  });

  it("maps a 404 on ensureBank to a HindsightError with status 404", async () => {
    const { fetch } = scriptedFetch([{ status: 404, body: { detail: "Bank not found" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).ensureBank({ bankId: "flywheel-nope", reflectMission: "", disposition }).catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "ensureBank", bankId: "flywheel-nope", status: 404 });
  });

  it("maps a non-JSON error body (an HTML 502 from a proxy) to HindsightError with the status and the page's text", async () => {
    const html = "<html><head><title>502 Bad Gateway</title></head><body>\n<center><h1>502 Bad Gateway</h1></center>\n<hr><center>nginx</center>\n</body></html>";
    const proxy = (async () => new Response(html, { status: 502, headers: { "content-type": "text/html" } })) as typeof fetch;
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch: proxy }).deleteBank("flywheel-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "deleteBank", bankId: "flywheel-acme", status: 502 });
    expect((err as Error).message).toBe("Hindsight deleteBank failed with HTTP 502: 502 Bad Gateway 502 Bad Gateway nginx");
    expect((err as Error).cause).toBe(html);
  });
});

it("retains a complete document synchronously and reflects with strict tags and sources", async () => {
  const tags = ["kind:lookback", "team:a", "business_function:b", "stage:script", "stage:build"];
  const { fetch, calls } = scriptedFetch([
    { status: 200, body: { success: true, async: false, items_count: 1 } },
    { status: 200, body: { text: "Record once.", based_on: { memories: [{ document_id: "lookback:p", text: "Two takes." }] } } },
  ]);
  const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
  const document = { documentId: "lookback:p", content: "Two takes.", timestamp: "2026-12-04T00:24:54.716Z", metadata: { revision: "1" }, tags };
  await hs.retainDocument({ bankId: "flywheel-acme", ...document });
  await expect(hs.reflect({ bankId: "flywheel-acme", question: "What happened?", tags })).resolves.toEqual({
    text: "Record once.", sources: [{ documentId: "lookback:p", text: "Two takes." }],
  });
  expect(calls.map(c => [c.method, c.url.pathname])).toEqual([
    ["POST", "/v1/default/banks/flywheel-acme/memories"], ["POST", "/v1/default/banks/flywheel-acme/reflect"],
  ]);
  expect(calls[0]?.body).toEqual({ async: false, items: [{
    document_id: document.documentId, content: document.content, tags, timestamp: document.timestamp, metadata: document.metadata,
  }] });
  expect(calls[1]?.body).toEqual({
    query: "What happened?", tags, tags_match: "all_strict", budget: "low", include: { facts: {} },
    exclude_mental_models: true, fact_types: ["world", "experience"],
  });
});

it("rejects an accepted async retain before delivery can be acknowledged", async () => {
  const { fetch } = scriptedFetch([{ status: 200, body: { success: true, async: true, items_count: 1 } }]);
  const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
  await expect(hs.retainDocument({
    bankId: "team", documentId: "lookback:p", content: "Two takes.", timestamp: "2026-12-04T00:00:00Z", tags: ["kind:lookback"], metadata: {},
  })).rejects.toMatchObject({ operation: "retainDocument", bankId: "team" });
});

it("cancels synchronous retention when the worker shuts down", async () => {
  let began!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  const fetch = ((request: Request) => {
    began();
    return new Promise<Response>((_resolve, reject) => {
      request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
    });
  }) as typeof globalThis.fetch;
  const shutdown = new AbortController();
  const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
  const write = hs.retainDocument({
    bankId: "team", documentId: "lookback:p", content: "Two takes.", timestamp: "2026-12-04T00:00:00Z", tags: ["kind:lookback"], metadata: {},
  }, shutdown.signal);
  await started;
  shutdown.abort();
  await expect(write).rejects.toMatchObject({ operation: "retainDocument", bankId: "team" });
});

it("requests a bounded strict Recall and preserves the order of sourced facts", async () => {
  const { fetch, calls } = scriptedFetch([{ status: 200, body: { results: [
    { document_id: "b", text: "first" }, { text: "unattributed" }, { document_id: "a", text: "second" },
  ] } }]);
  const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
  expect(await hs.recallDocuments({ bankId: "t", tags: ["team:t"], maxTokens: 300, query: "food" })).toEqual([
    { documentId: "b", text: "first" }, { documentId: "a", text: "second" },
  ]);
  expect(calls[0]?.body).toMatchObject({ query: "food", tags: ["team:t"], tags_match: "all_strict", max_tokens: 300 });
});

it("removes a single document and accepts an already absent source", async () => {
  const { fetch, calls } = scriptedFetch([{ status: 404 }]);
  await createRealHindsight({ baseUrl: "http://hs.test", fetch }).removeDocument({ bankId: "t", documentId: "work:1" });
  expect(decodeURIComponent(calls[0]!.url.pathname)).toBe("/v1/default/banks/t/documents/work:1");
  expect(calls[0]?.method).toBe("DELETE");
});

it("reads only a confirmed document's revision and distinguishes unversioned from absent", async () => {
  const { fetch, calls } = scriptedFetch([
    { status: 200, body: { id: "work:1", bank_id: "t", document_metadata: { summary_revision: "9" } } },
    { status: 200, body: { id: "work:1", bank_id: "t" } }, { status: 404 },
    { status: 200, body: {} }, { status: 503 },
  ]);
  const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
  const doc = { bankId: "t", documentId: "work:1" };
  expect(await hs.getDocumentRevision(doc)).toEqual({ revision: "9" });
  expect(await hs.getDocumentRevision(doc)).toEqual({ revision: null });
  expect(await hs.getDocumentRevision(doc)).toBeNull();
  await expect(hs.getDocumentRevision(doc)).rejects.toThrow();
  await expect(hs.getDocumentRevision(doc)).rejects.toThrow();
  expect(calls[0]?.method).toBe("GET");
});

it("can verify the actual stored content, audience tags and local report identity before reconciling an older document", async () => {
  const metadata = { local_report_revision: "report-r1", summary_revision: "3" };
  const { fetch } = scriptedFetch([{ status: 200, body: { bank_id: "team", id: "work_product:1",
    original_text: "The report", tags: ["team:7", "kind:lookback"], document_metadata: metadata } }]);
  const client = createRealHindsight({ baseUrl: "http://hs.test", fetch });
  expect(await client.getDocumentRevision({ bankId: "team", documentId: "work_product:1", includeProof: true }))
    .toEqual({ revision: "3", proof: { content: "The report", tags: ["team:7", "kind:lookback"], metadata } });
});
