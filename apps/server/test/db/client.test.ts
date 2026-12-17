import { createDb } from "../../src/db/client";

/**
 * The server from `FLYWHEEL_DATABASE_URL`, but its **maintenance** database rather than the one the URL names.
 *
 * This file tests the client's own mechanics — does `ping()` report ok, a latency, a refusal, a timeout — and
 * needs a reachable server, not a particular schema. Pointing it at the URL verbatim made it fail for the wrong
 * reason every time anybody isolated a test run: the convention for avoiding the shared-database contention is
 * to point `FLYWHEEL_DATABASE_URL` at a throwaway *base* name, and `createTestDatabase` only ever creates
 * `<base>_test…` — so the base itself does not exist and this test reported the server as unreachable.
 *
 * It cost four false readings in one session and caught out two agents independently, each of whom diagnosed it
 * from scratch. `postgres` exists on every PostgreSQL server by default, so there is nothing left to get wrong.
 */
const serverUrl = (): string => {
  const raw = process.env.FLYWHEEL_DATABASE_URL ?? "postgresql://flywheel:flywheel@localhost:5440/flywheel";
  try {
    const url = new URL(raw);
    url.pathname = "/postgres";
    return url.toString();
  } catch {
    return raw;
  }
};

const url = serverUrl();

describe("db client", () => {
  it("pings the database and reports latency", async () => {
    const db = createDb(url);
    try {
      const r = await db.ping();
      expect(r.ok).toBe(true);
      expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    } finally {
      await db.close();
    }
  });

  it("reports failure for an unreachable database", async () => {
    const db = createDb("postgresql://flywheel:flywheel@localhost:1/flywheel", { connectTimeoutSeconds: 1 });
    try {
      const r = await db.ping();
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    } finally {
      await db.close();
    }
  });

  it("reports a timeout when the ping budget is exhausted", async () => {
    const db = createDb(url, { pingTimeoutMs: 0 });
    try {
      const r = await db.ping();
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/timed out/);
    } finally {
      await db.close();
    }
  });
});
