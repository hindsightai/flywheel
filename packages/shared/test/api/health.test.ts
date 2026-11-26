import { HealthResponse } from "../../src/api/health";

describe("HealthResponse", () => {
  it("accepts a healthy payload", () => {
    const parsed = HealthResponse.parse({
      status: "ok",
      postgres: { ok: true, latencyMs: 3 },
      hindsight: { ok: true, url: "http://localhost:8888", latencyMs: 12 },
    });
    expect(parsed.status).toBe("ok");
  });

  it("requires an error message when a dependency is down", () => {
    expect(() =>
      HealthResponse.parse({
        status: "degraded",
        postgres: { ok: true, latencyMs: 3 },
        hindsight: { ok: false, url: "http://localhost:8888", latencyMs: 5000 },
      }),
    ).toThrow();
  });
});
