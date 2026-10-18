import { createApp } from "./app";
import type { Config } from "./config";
import { NotFoundError } from "./errors";

const config: Config = {
  serverPort: 0,
  databaseUrl: "postgresql://x",
  hindsightUrl: "http://hs.test",
  hindsightApiKey: undefined,
  hindsightUiUrl: undefined,
  logLevel: "error",
};

function deps(overrides: Partial<Parameters<typeof createApp>[0]["deps"]> = {}) {
  return {
    pingPostgres: async () => ({ ok: true as const, latencyMs: 2 }),
    pingHindsight: async () => ({ ok: true as const, latencyMs: 9 }),
    ...overrides,
  };
}

describe("app", () => {
  it("GET /api/v1/health is ok when both dependencies are up", async () => {
    const app = createApp({ config, deps: deps() });
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      status: "ok",
      postgres: { ok: true, latencyMs: 2 },
      hindsight: { ok: true, url: "http://hs.test", latencyMs: 9 },
    });
  });

  it("GET /api/v1/health is degraded (still 200) when Hindsight is down", async () => {
    const app = createApp({
      config,
      deps: deps({ pingHindsight: async () => ({ ok: false as const, latencyMs: 2000, error: "timed out" }) }),
    });
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("degraded");
    expect(body.hindsight).toEqual({ ok: false, url: "http://hs.test", latencyMs: 2000, error: "timed out" });
  });

  it("serves the OpenAPI document", async () => {
    const app = createApp({ config, deps: deps() });
    const res = await app.request("/openapi.json");
    expect(res.status).toBe(200);
    const doc = await res.json();
    expect(doc.paths["/api/v1/health"]).toBeDefined();
  });

  it("maps unknown routes to the error shape", async () => {
    const app = createApp({ config, deps: deps() });
    const res = await app.request("/api/v1/nope");
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("not_found");
    expect(typeof body.error.requestId).toBe("string");
  });

  it("maps thrown domain errors to the error shape", async () => {
    const app = createApp({ config, deps: deps() });
    app.get("/boom", () => { throw new NotFoundError("Company not found"); });
    const res = await app.request("/boom");
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Company not found");
  });
});
