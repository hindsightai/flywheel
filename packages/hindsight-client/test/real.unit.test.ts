import { HindsightError } from "../src/errors";
import { createRealHindsight, DEFAULT_REFLECT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS } from "../src/real";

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
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [] } }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).listDirectives("hos-acme");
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
    const err = await hs.listDirectives("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "listDirectives", bankId: "hos-acme" });
    expect((err as HindsightError).status).toBeUndefined();
    expect((err as Error).message).toBe("Hindsight listDirectives failed: connect ECONNREFUSED 127.0.0.1:8888");
    expect((err as Error).cause).toBeInstanceOf(TypeError);
  });

  it("times out through the per-call signal", async () => {
    const hanging = ((input: RequestInfo | URL) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = (input as Request).signal;
        signal.addEventListener("abort", () => reject(signal.reason));
      })) as typeof fetch;
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch: hanging, timeoutMs: 20 });
    const err = await hs.listDirectives("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect((err as Error).message).toBe("Hindsight listDirectives failed: timed out after 20ms");
    expect(DEFAULT_TIMEOUT_MS).toBe(5000);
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

  it("maps a 404 to a HindsightError with status 404", async () => {
    const { fetch } = scriptedFetch([{ status: 404, body: { detail: "Bank not found" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).listDirectives("hos-nope").catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "listDirectives", bankId: "hos-nope", status: 404 });
  });

  it("rejects an unexpected body with a HindsightError that names the field and carries the Zod error", async () => {
    const { fetch } = scriptedFetch([{ status: 200, body: { bank_id: "hos-acme" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).listDirectives("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect((err as Error).message).toMatch(/unexpected body: items/);
    expect((err as Error).cause).toMatchObject({ name: "ZodError" });
  });

  it("maps a non-JSON error body (an HTML 502 from a proxy) to HindsightError with the status and the page's text", async () => {
    const html = "<html><head><title>502 Bad Gateway</title></head><body>\n<center><h1>502 Bad Gateway</h1></center>\n<hr><center>nginx</center>\n</body></html>";
    const proxy = (async () => new Response(html, { status: 502, headers: { "content-type": "text/html" } })) as typeof fetch;
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch: proxy }).listDirectives("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "listDirectives", bankId: "hos-acme", status: 502 });
    expect((err as Error).message).toBe("Hindsight listDirectives failed with HTTP 502: 502 Bad Gateway 502 Bad Gateway nginx");
    expect((err as Error).cause).toBe(html);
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
    const result = await hs.reflect("hos-acme", { query: "What rule?", budget: "low", maxTokens: 800, responseSchema: schema });
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/reflect");
    expect(calls[0]?.body).toEqual({ query: "What rule?", budget: "low", max_tokens: 800, response_schema: schema, include: { facts: {} } });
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
  it("reflect uses its own deadline of 30 seconds and ignores the deadline of the client", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const { fetch } = scriptedFetch([{ status: 200, body: { text: "ok" } }]);
      const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch, timeoutMs: 5000 });
      await hs.reflect("hos-acme", { query: "q" });
      expect(timeout.mock.calls.map((c) => c[0])).toEqual([DEFAULT_REFLECT_TIMEOUT_MS]);
      expect(DEFAULT_REFLECT_TIMEOUT_MS).toBe(30_000);
    } finally {
      timeout.mockRestore();
    }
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
  it("importTemplate POSTs the directives in snake case", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { bank_id: "hos-acme", directives_created: [], directives_updated: ["person-outranks"] } }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).importTemplate("hos-acme", { directives: [{ name: "person-outranks", content: "C.", priority: 1000, isActive: true, tags: [] }] });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["POST /v1/default/banks/hos-acme/import"]);
    expect(calls[0]?.body).toEqual({ version: "1", directives: [{ name: "person-outranks", content: "C.", priority: 1000, is_active: true, tags: [] }] });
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
});
