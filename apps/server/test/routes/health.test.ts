import { hindsightPing } from "../../src/routes/health";

describe("the probe of the memory service", () => {
  /** On 2026-11-27 each screen of a server in fake mode showed "Memory service unreachable". The probe called a service that fake mode does not use. */
  it("calls no service in fake mode, and answers that memory works", async () => {
    const called: string[] = [];
    const ping = hindsightPing({ hindsightMode: "fake", hindsightUrl: "http://127.0.0.1:9" }, async (url) => (called.push(url), { ok: false, latencyMs: 2000, error: "connection refused" }));
    expect(await ping()).toEqual({ ok: true, latencyMs: 0 });
    expect(called).toEqual([]);
  });

  it("calls the service in real mode, with a limit of 2 seconds", async () => {
    const called: Array<[string, number]> = [];
    const ping = hindsightPing({ hindsightMode: "real", hindsightUrl: "http://127.0.0.1:9" }, async (url, options) => (called.push([url, options.timeoutMs]), { ok: false, latencyMs: 3, error: "connection refused" }));
    expect(await ping()).toEqual({ ok: false, latencyMs: 3, error: "connection refused" });
    expect(called).toEqual([["http://127.0.0.1:9", 2000]]);
  });
});
