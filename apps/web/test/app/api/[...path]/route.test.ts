/** @jest-environment node */
import { GET, POST, proxyTarget } from "../../../../src/app/api/[...path]/route";

describe("API proxy", () => {
  const originalEnv = process.env.FLYWHEEL_API_URL;
  afterEach(() => {
    process.env.FLYWHEEL_API_URL = originalEnv;
  });

  it("targets FLYWHEEL_API_URL at request time, keeping path and query", () => {
    process.env.FLYWHEEL_API_URL = "http://127.0.0.1:4812/";
    expect(proxyTarget(new URL("http://localhost:3200/api/v1/companies?limit=2"))).toBe("http://127.0.0.1:4812/api/v1/companies?limit=2");
  });

  it("forwards method, headers, and body and returns the upstream status and body", async () => {
    process.env.FLYWHEEL_API_URL = "http://api.test";
    const upstream = jest.fn(async (url: string, init: RequestInit) => new Response(JSON.stringify({ url, method: init.method, body: init.body ? await new Response(init.body as BodyInit).text() : null, ct: (init.headers as Headers).get("content-type") }), { status: 201, headers: { "content-type": "application/json", "x-request-id": "r1" } }));
    global.fetch = upstream as unknown as typeof fetch;
    const req = new Request("http://localhost:3200/api/v1/companies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Acme" }) });
    const res = await POST(req);
    expect(res.status).toBe(201);
    expect(res.headers.get("x-request-id")).toBe("r1");
    expect(await res.json()).toEqual({ url: "http://api.test/api/v1/companies", method: "POST", body: '{"name":"Acme"}', ct: "application/json" });
  });

  it("answers 502 with the API error shape when the server is unreachable", async () => {
    process.env.FLYWHEEL_API_URL = "http://api.test";
    global.fetch = jest.fn(async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    const res = await GET(new Request("http://localhost:3200/api/v1/health"));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: { code: "api_unreachable" } });
  });
});
