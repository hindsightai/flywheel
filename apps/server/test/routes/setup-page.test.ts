import { drizzle } from "drizzle-orm/postgres-js";
import { schema } from "@hindsight-os/db";
import { createFakeHindsight } from "@hindsight-os/hindsight-client";
import type { User } from "@hindsight-os/shared";
import { createApp } from "../../src/app";
import type { Config } from "../../src/config";
import type { Logger } from "../../src/log";
import { SETUP_PAGE_ROUTES } from "../../src/services/setup-page";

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
  publicUrl: "http://api.test:4800",
  agentApiUrl: "http://api.test:4800",
  webUrl: "http://web.test:3200",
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

function app() {
  return createApp({
    config,
    deps: {
      pingPostgres: async () => ({ ok: true as const, latencyMs: 2 }),
      pingHindsight: async () => ({ ok: true as const, latencyMs: 9 }),
      log: silentLog,
      // drizzle.mock throws on a query, so a page that read organization rows would fail here.
      db: drizzle.mock({ schema }),
      sql: {} as unknown as Parameters<typeof createApp>[0]["deps"]["sql"],
      hindsight: createFakeHindsight(),
      currentUser: async () => operator,
    },
  });
}

describe("the setup page for an assistant", () => {
  it("GET /setup.md is Markdown with the configured addresses, and reads no organization data", async () => {
    const res = await app().request("/setup.md");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    const body = await res.text();
    expect(body).toContain("API: http://api.test:4800");
    expect(body).toContain("Web app: http://web.test:3200");
  });

  it("names every route in SETUP_PAGE_ROUTES, and each one is a route in /openapi.json", async () => {
    const server = app();
    const page = await (await server.request("/setup.md")).text();
    const doc = (await (await server.request("/openapi.json")).json()) as { paths: Record<string, Record<string, unknown>> };
    for (const { method, path } of Object.values(SETUP_PAGE_ROUTES)) {
      expect(page).toContain(`${method.toUpperCase()} http://api.test:4800${path}`);
      expect(doc.paths[path]?.[method]).toBeDefined();
    }
  });

  it("names the person's steps: the pick, every answer, every tool", async () => {
    const page = await (await app().request("/setup.md")).text();
    expect(page).toContain("The person picks the entry.");
    expect(page).toContain("Never invent an answer.");
    expect(page).toContain("Never type a password, a key or a token for them.");
  });

  it("GET /setup shows the same steps as HTML, escaped", async () => {
    const res = await app().request("/setup");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const body = await res.text();
    expect(body).toContain("Set up Hindsight OS for a person");
    expect(body).toContain("&quot;questionId&quot;");
  });

  it("GET /api/v1/setup-prompt gives the page address from the configuration, never from the request", async () => {
    const res = await app().request("/api/v1/setup-prompt", { headers: { host: "evil.test", "x-forwarded-host": "evil.test" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ setupUrl: "http://api.test:4800/setup.md" });
  });
});
