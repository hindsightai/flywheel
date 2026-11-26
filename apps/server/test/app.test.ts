import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { drizzle } from "drizzle-orm/postgres-js";
import { HTTPException } from "hono/http-exception";
import { schema } from "@hindsight-os/db";
import { createFakeHindsight } from "@hindsight-os/hindsight-client";
import type { User } from "@hindsight-os/shared";
import { createApp } from "../src/app";
import type { Config } from "../src/config";
import type { AppEnv } from "../src/env";
import { LOCK_CONFLICT, NotFoundError } from "../src/errors";
import type { Logger } from "../src/log";

const config: Config = {
  serverPort: 0,
  serverHost: "127.0.0.1",
  databaseUrl: "postgresql://x",
  hindsightUrl: "http://hs.test",
  hindsightApiKey: undefined,
  accessToken: undefined,
  hindsightUiUrl: undefined,
  hindsightMode: "fake",
  logLevel: "error",
  runLogMaxBytes: 8_388_608,
  runtime: "off",
  runtimeTickMs: 30_000,
  fakeAdapter: false,
  stubMcp: false,
  chromiumNoSandbox: false,
  publicUrl: "http://localhost:0",
  agentApiUrl: "http://localhost:0",
  webUrl: "http://localhost:0",
  instanceDir: undefined,
  secretsKeyFile: undefined,
  secretsKey: undefined,
  agentMcpBin: undefined,
  browserRelayUrl: undefined,
  browserRelayToken: undefined,
  version: "development",
  releaseFile: undefined,
  releaseNotesFile: undefined,
  decideUrl: "http://decide.test",
  decideApiKey: undefined,
  decideMode: "fake",
  decideThresholdsFile: undefined,
};

const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

const operator: User = {
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50",
  slug: "operator",
  displayName: "Operator",
  email: null,
  avatarSeed: "op",
  title: "",
  bio: "",
  timezone: null,
  lastSeenAt: null,
  archivedAt: null,
  createdAt: "2026-10-18T00:00:00.000Z",
};

function deps(overrides: Partial<Parameters<typeof createApp>[0]["deps"]> = {}) {
  return {
    pingPostgres: async () => ({ ok: true as const, latencyMs: 2 }),
    pingHindsight: async () => ({ ok: true as const, latencyMs: 9 }),
    log: silentLog,
    // No query runs in this file; drizzle.mock throws if one does.
    db: drizzle.mock({ schema }),
    // Same for the raw client: nothing here reaches a plugin schema.
    sql: {} as unknown as Parameters<typeof createApp>[0]["deps"]["sql"],
    hindsight: createFakeHindsight(),
    currentUser: async () => operator,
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

  it("GET /api/v1/health degrades (still 200) when a ping rejects", async () => {
    const app = createApp({
      config,
      deps: deps({
        pingHindsight: async () => {
          throw new Error("ping exploded");
        },
      }),
    });
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("degraded");
    expect(body.hindsight.ok).toBe(false);
    expect(body.hindsight.error).toContain("ping exploded");
  });

  it("maps a health payload that fails its own schema to 500 internal, not 400", async () => {
    const app = createApp({
      config,
      deps: deps({ pingPostgres: async () => ({ ok: true as const, latencyMs: -1 }) }),
    });
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("internal");
    expect(body.error.message).toBe("Internal server error");
    expect(JSON.stringify(body)).not.toContain("fields");
  });

  it("serves the OpenAPI document with named component schemas", async () => {
    const app = createApp({ config, deps: deps() });
    const res = await app.request("/openapi.json");
    expect(res.status).toBe(200);
    const doc = await res.json();
    expect(doc.paths["/api/v1/health"]).toBeDefined();
    expect(doc.components.schemas.HealthResponse).toBeDefined();
    expect(doc.paths["/api/v1/health"].get.responses["200"].content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/HealthResponse",
    });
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
    app.get("/boom", () => {
      throw new NotFoundError("Company not found");
    });
    const res = await app.request("/boom");
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Company not found");
  });

  it("maps an HTTPException status to its error code", async () => {
    const app = createApp({ config, deps: deps() });
    app.get("/dupe", () => {
      throw new HTTPException(409, { message: "dupe" });
    });
    const res = await app.request("/dupe");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("conflict");
    expect(body.error.message).toBe("dupe");
  });

  it("maps an unknown thrown error to 500 without leaking its message or stack", async () => {
    const app = createApp({ config, deps: deps() });
    app.get("/kaboom", () => {
      throw new Error("kaboom");
    });
    const res = await app.request("/kaboom");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("internal");
    expect(body.error.message).toBe("Internal server error");
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("kaboom");
    expect(raw).not.toContain("stack");
  });

  /** Part 9 pass test, M7: a deadlock in Postgres answered 500. The caller can send the request again, so it is a 409. */
  it("maps a deadlock to 409 with a sentence that says to send the request again", async () => {
    const app = createApp({ config, deps: deps() });
    app.get("/deadlock", () => {
      throw Object.assign(new Error("Failed query: insert into task_relations"), { cause: Object.assign(new Error("deadlock detected"), { code: "40P01" }) });
    });
    const res = await app.request("/deadlock");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("conflict");
    expect(body.error.message).toBe(LOCK_CONFLICT);
    expect(JSON.stringify(body)).not.toContain("task_relations");
  });

  it("echoes a caller-supplied request id in the header and the error body", async () => {
    const app = createApp({ config, deps: deps() });
    const res = await app.request("/api/v1/nope", { headers: { "x-request-id": "abc-123" } });
    expect(res.status).toBe(404);
    expect(res.headers.get("x-request-id")).toBe("abc-123");
    expect((await res.json()).error.requestId).toBe("abc-123");
  });

  it("applies the defaultHook to a mounted sub-router", async () => {
    const app = createApp({ config, deps: deps() });
    const sub = new OpenAPIHono<AppEnv>();
    const countRoute = createRoute({
      method: "get",
      path: "/api/v1/count",
      request: { query: z.object({ n: z.coerce.number() }) },
      responses: {
        200: { description: "A count", content: { "application/json": { schema: z.object({ n: z.number() }) } } },
      },
    });
    sub.openapi(countRoute, (c) => c.json({ n: c.req.valid("query").n }, 200));
    app.route("/", sub);

    const res = await app.request("/api/v1/count?n=abc");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.details.fields[0].path).toBe("n");
  });
});
