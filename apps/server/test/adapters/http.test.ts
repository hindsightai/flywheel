import { createHttpAdapter } from "../../src/adapters/http";
import { makeContext } from "../../src/adapters/test-support";

describe("http adapter", () => {
  it("POSTs the run envelope and reads an optional summary/usage from the response", async () => {
    const seen: { url: string; body: unknown; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, key) => {
        headers[key] = value;
      });
      seen.push({ url: String(url), body: JSON.parse(String(init?.body)), headers });
      return new Response(JSON.stringify({ summary: "done", usage: { inputTokens: 3, outputTokens: 4 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const ctx = makeContext({ prompt: "p", config: { url: "https://agent.example/run", headers: { "x-token": "t" } } });
    const r = await createHttpAdapter(fetchImpl).execute(ctx);
    expect(seen[0]).toMatchObject({ url: "https://agent.example/run", headers: { "x-token": "t", "content-type": "application/json" }, body: { runId: ctx.runId, agentId: ctx.agent.id, taskId: ctx.task?.id, prompt: "p", api: { url: ctx.env.FLYWHEEL_API_URL } } });
    expect(r).toMatchObject({ exitCode: 0, summary: "done", usage: { inputTokens: 3, outputTokens: 4, cachedInputTokens: 0 } });
  });
  it("a reply that does not fit the contract is adapter_failed; an empty reply is fine; unparseable headers are configuration", async () => {
    const reply = (body: string) => (async () => new Response(body, { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    const bad = await createHttpAdapter(reply(JSON.stringify({ usage: { inputTokens: "lots", outputTokens: -1 } }))).execute(makeContext({ config: { url: "https://a/b" } }));
    expect(bad).toMatchObject({ failureCode: "adapter_failed", failureMessage: "Malformed agent response" });
    expect((await createHttpAdapter(reply(JSON.stringify({ summary: 1 }))).execute(makeContext({ config: { url: "https://a/b" } }))).failureCode).toBe("adapter_failed");
    expect((await createHttpAdapter(reply("")).execute(makeContext({ config: { url: "https://a/b" } }))).failureCode).toBeNull();
    const headers = await createHttpAdapter(reply("{}")).execute(makeContext({ config: { url: "https://a/b", headers: "{not json" } }));
    expect(headers).toMatchObject({ failureCode: "configuration" });
  });
  it("maps 429 to provider_quota with Retry-After, 5xx to transient_upstream, 4xx to adapter_failed, a timeout to adapter_failed", async () => {
    const mk = (status: number, headers: Record<string, string> = {}) => (async () => new Response("x", { status, headers })) as typeof fetch;
    expect((await createHttpAdapter(mk(429, { "retry-after": "120" })).execute(makeContext({ config: { url: "https://a/b" } }))).retryNotBefore).not.toBeNull();
    expect((await createHttpAdapter(mk(503)).execute(makeContext({ config: { url: "https://a/b" } }))).failureCode).toBe("transient_upstream");
    expect((await createHttpAdapter(mk(400)).execute(makeContext({ config: { url: "https://a/b" } }))).failureCode).toBe("adapter_failed");
    const slow = (async (_u: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))) as typeof fetch;
    expect((await createHttpAdapter(slow).execute(makeContext({ config: { url: "https://a/b", timeoutSec: 0.05 } }))).failureMessage).toMatch(/timed out/);
  });
  it("ends the request at once as cancelled when the run's signal was aborted before the adapter was called", async () => {
    const slow = (async (_u: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_r, reject) => {
        if (init?.signal?.aborted) reject(new DOMException("aborted", "AbortError"));
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as typeof fetch;
    const controller = new AbortController();
    controller.abort();
    const r = await createHttpAdapter(slow).execute(makeContext({ signal: controller.signal, config: { url: "https://a/b", timeoutSec: 60 } }));
    expect(r.failureCode).toBe("cancelled");
  });
});
