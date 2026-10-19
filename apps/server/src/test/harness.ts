import { createTestDatabase, type TestDatabase } from "@hindsight-os/db/testing";
import { createFakeHindsight, type FakeHindsight, type HindsightBanks } from "@hindsight-os/hindsight-client";
import type { User } from "@hindsight-os/shared";
import { createApp, createServices, type App } from "../app";
import { localOperatorResolver } from "../auth/current-user";
import type { Config } from "../config";
import type { Logger } from "../log";
import { findOperator } from "../repos/users";
import type { RunEventBus } from "../runtime/event-bus";
import type { RunService } from "../runtime/runs";
import type { AgentService } from "../services/agents";
import type { WakeService } from "../services/wakes";

export const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

export interface TestContext {
  app: App;
  db: TestDatabase["db"];
  hindsight: FakeHindsight;
  /** The seeded operator as the API returns it; refreshed by reset(). */
  operator: User;
  /** Service handles for what a request cannot reach: the runtime's own writes. `tick()` arrives with the scheduler in Task 6. */
  runtime: { agents: AgentService; wakes: WakeService; runs: RunService; bus: RunEventBus; tick(): Promise<void> };
  /** Truncate every table, re-seed the operator, and clear the fake Hindsight. Call in beforeEach. */
  reset(): Promise<void>;
  close(): Promise<void>;
  /** JSON request against the in-process app; `headers` carries an agent key (`authorization`) or a run binding (`x-hos-run-id`). */
  request(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
}

export interface TestContextOptions {
  /** Replaces the fake for the app under test (the gated live test passes the real client). `ctx.hindsight` stays the unused fake. */
  hindsight?: HindsightBanks;
  /**
   * `manual` (the default): an enqueued wake stays pending until the suite calls `ctx.runtime.tick()`, so no run ever starts on
   * its own. `auto` is the product behaviour (the enqueue kicks the scheduler) once Task 6 adds it; until then both are manual.
   */
  runtime?: "manual" | "auto";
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
    ...configOverrides,
  };
  const hindsight = createFakeHindsight();
  // Outside a request there is no Hono context, so the harness reads the seeded operator directly.
  const operator = async (): Promise<User> => {
    const user = await findOperator(t.db);
    if (!user) throw new Error("test database has no seeded operator");
    return user;
  };
  const deps = {
    log: silentLog,
    db: t.db,
    hindsight: options.hindsight ?? hindsight,
    currentUser: localOperatorResolver(t.db),
    pingPostgres: async () => ({ ok: true as const, latencyMs: 1 }),
    pingHindsight: async () => ({ ok: true as const, latencyMs: 1 }),
    runtime: {
      // No suite's enqueue ticks on its own (Task 6 wires the scheduler kick for `auto`).
      onWakeEnqueued: () => {},
      // Hires land on the fake adapter, so a suite that drives the runtime never spawns a real CLI.
      defaultHarness: () => ({ kind: "fake", config: {} }),
    },
  };
  const services = createServices({ config, deps });
  const app = createApp({ config, deps, services });

  const ctx: TestContext = {
    app,
    db: t.db,
    hindsight,
    operator: await operator(),
    runtime: {
      agents: services.agents,
      wakes: services.wakes,
      runs: services.runs,
      bus: services.bus,
      async tick() {
        throw new Error("ctx.runtime.tick() arrives with the scheduler in Task 6");
      },
    },
    async reset() {
      await t.reset();
      hindsight.reset();
      ctx.operator = await operator();
    },
    async close() {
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
  };
  return ctx;
}
