import { serve } from "@hono/node-server";
import type { AddressInfo } from "node:net";
import { createTestDatabase, type TestDatabase } from "@hindsight-os/db/testing";
import { createFakeHindsight, type FakeHindsight, type HindsightBanks } from "@hindsight-os/hindsight-client";
import type { User } from "@hindsight-os/shared";
import { createFakeAdapter } from "../adapters/fake";
import { createAdapterRegistry } from "../adapters/registry";
import { createApp, createServices, type App } from "../app";
import { localOperatorResolver } from "../auth/current-user";
import type { Config } from "../config";
import type { Logger } from "../log";
import { findOperator } from "../repos/users";
import type { Runtime } from "../runtime";

export const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

export interface TestContext {
  app: App;
  db: TestDatabase["db"];
  /** The raw postgres.js handle, for a test that needs its own connection (a held row lock, say). */
  sql: TestDatabase["sql"];
  hindsight: FakeHindsight;
  /** The seeded operator as the API returns it; refreshed by reset(). */
  operator: User;
  /** The runtime handle: `tick()`, `drain()`, the run service, the bus, and the services a request cannot reach. */
  runtime: Runtime;
  /** The steerable fake harness every hire lands on: `behave()` before a tick, `releaseAll()` to let sleeping runs finish, `calls` to inspect what agents saw. */
  fakeAdapter: ReturnType<typeof createFakeAdapter>;
  /** Truncate every table, re-seed the operator, and clear the fake Hindsight. Call in beforeEach. */
  reset(): Promise<void>;
  close(): Promise<void>;
  /** JSON request against the in-process app; `headers` carries an agent key (`authorization`) or a run binding (`x-hos-run-id`). */
  request(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
  /**
   * Serve the app on a loopback port for a child process (the stdio MCP server) that must reach it over HTTP.
   * The port is ephemeral unless one is given; the live adapter test picks one first, because `config.publicUrl`
   * (what agents are told to call back on) is fixed when the context is built.
   */
  listen(port?: number): Promise<{ url: string; close(): Promise<void> }>;
}

export interface TestContextOptions {
  /** Replaces the fake for the app under test (the gated live test passes the real client). `ctx.hindsight` stays the unused fake. */
  hindsight?: HindsightBanks;
  /**
   * `manual` (the default): an enqueued wake stays pending until the suite calls `ctx.runtime.tick()`, so no run ever starts on
   * its own. `auto` is the product behaviour: an enqueue and a finished run kick the scheduler.
   */
  runtime?: "manual" | "auto";
  /** The scheduler's claim lock_timeout; the admission_lock test passes 200 so three refusals take well under a second. */
  claimLockTimeoutMs?: number;
}

export async function createTestContext(configOverrides: Partial<Config> = {}, options: TestContextOptions = {}): Promise<TestContext> {
  const t = await createTestDatabase();
  const config: Config = {
    serverPort: 0,
    databaseUrl: "postgresql://unused",
    hindsightUrl: "http://hs.test",
    hindsightApiKey: undefined,
    hindsightUiUrl: undefined,
    hindsightMode: "fake",
    logLevel: "error",
    runLogMaxBytes: 8_388_608,
    runtime: "off",
    runtimeTickMs: 30_000,
    fakeAdapter: true,
    publicUrl: "http://hos.test",
    agentMcpBin: undefined,
    instanceDir: undefined,
    secretsKeyFile: undefined,
    secretsKey: undefined,
    ...configOverrides,
  };
  const hindsight = createFakeHindsight();
  // Outside a request there is no Hono context, so the harness reads the seeded operator directly.
  const operator = async (): Promise<User> => {
    const user = await findOperator(t.db);
    if (!user) throw new Error("test database has no seeded operator");
    return user;
  };
  // The fake adapter calls the agent API the way a real harness does, through HTTP against this very app (no port needed).
  const appRef: { app: App | null } = { app: null };
  const fakeAdapter = createFakeAdapter(async (input, init) => {
    if (!appRef.app) throw new Error("the app is not built yet");
    return appRef.app.request(input, init);
  });
  // No PATH probe, no CLI ever spawned: the CLIs report `missing`, nothing is recommended, and the fake is steerable.
  const registry = createAdapterRegistry({ includeFake: true, fake: fakeAdapter, detect: false });
  const deps = {
    log: silentLog,
    db: t.db,
    hindsight: options.hindsight ?? hindsight,
    currentUser: localOperatorResolver(t.db),
    registry,
    pingPostgres: async () => ({ ok: true as const, latencyMs: 1 }),
    pingHindsight: async () => ({ ok: true as const, latencyMs: 1 }),
    runtime: {
      // Manual: nothing ticks unless the suite calls ctx.runtime.tick(). Auto: the product behaviour.
      autoKick: options.runtime === "auto",
      // With the fake adapter on (the default), hires land on it, so a suite that drives the runtime never spawns a real CLI;
      // `fakeAdapter: false` leaves the hire default to the registry (`process` here, since nothing is detected).
      defaultHarness: config.fakeAdapter ? () => ({ kind: "fake", config: {} }) : undefined,
      claimLockTimeoutMs: options.claimLockTimeoutMs,
    },
  };
  const services = createServices({ config, deps });
  const app = createApp({ config, deps, services });
  appRef.app = app;

  /**
   * Let every sleeping fake run finish and every launch settle, so no run outlives the test that started it. A run launched a
   * moment ago may not have reached its sleep yet (it logs and marks its start first), so release again until nothing is in flight.
   */
  const settle = async () => {
    for (;;) {
      await fakeAdapter.releaseAll();
      const drained = await Promise.race([services.runtime.drain().then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 25))]);
      if (drained) return;
    }
  };

  const ctx: TestContext = {
    app,
    db: t.db,
    sql: t.sql,
    hindsight,
    operator: await operator(),
    runtime: services.runtime,
    fakeAdapter,
    async reset() {
      await settle();
      fakeAdapter.behave({});
      await t.reset();
      hindsight.reset();
      ctx.operator = await operator();
    },
    async close() {
      services.runtime.stop();
      await settle();
      await t.close();
    },
    async request(method, path, body, headers) {
      const init: RequestInit = { method };
      const merged: Record<string, string> = { ...(headers ?? {}) };
      if (body !== undefined) {
        merged["content-type"] = "application/json";
        init.body = JSON.stringify(body);
      }
      if (Object.keys(merged).length > 0) init.headers = merged;
      return app.request(path, init);
    },
    async listen(requestedPort = 0) {
      const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
        const s = serve({ fetch: app.fetch, port: requestedPort, hostname: "127.0.0.1" }, () => resolve(s));
      });
      const { port } = server.address() as AddressInfo;
      return {
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((resolve, reject) => {
            if ("closeAllConnections" in server) server.closeAllConnections();
            server.close((err) => (err ? reject(err) : resolve()));
          }),
      };
    },
  };
  return ctx;
}
