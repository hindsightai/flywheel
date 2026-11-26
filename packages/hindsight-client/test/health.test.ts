import { health } from "../src/health";

function fakeFetch(status: number, body = "{}"): typeof fetch {
  return (async () => new Response(body, { status })) as unknown as typeof fetch;
}

describe("health", () => {
  it("reports ok on 200", async () => {
    const r = await health("http://hs.test", { fetch: fakeFetch(200), timeoutMs: 100 });
    expect(r.ok).toBe(true);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("reports not ok with a reason on 503", async () => {
    const r = await health("http://hs.test", { fetch: fakeFetch(503, '{"status":"unhealthy"}'), timeoutMs: 100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("503");
  });

  it("reports not ok on a transport error", async () => {
    const failing = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    const r = await health("http://hs.test", { fetch: failing, timeoutMs: 100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("fetch failed");
  });

  it("reports not ok on timeout", async () => {
    const slow = ((_: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as unknown as typeof fetch;
    const r = await health("http://hs.test", { fetch: slow, timeoutMs: 20 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/timed out/i);
  });

  it("surfaces the cause behind undici's generic fetch failed", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8888") });
    }) as unknown as typeof fetch;
    const r = await health("http://hs.test", { fetch: failing, timeoutMs: 100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("ECONNREFUSED");
  });

  it("joins the errors of an AggregateError", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed", {
        cause: new AggregateError([Object.assign(new Error(""), { code: "ECONNREFUSED" }), new Error("ENETUNREACH")], ""),
      });
    }) as unknown as typeof fetch;
    const r = await health("http://hs.test", { fetch: failing, timeoutMs: 100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("Hindsight request failed: ECONNREFUSED; ENETUNREACH");
  });
});
