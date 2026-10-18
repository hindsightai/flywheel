import { createDb } from "./client";

const url = process.env.HOS_DATABASE_URL ?? "postgresql://hos:hos@localhost:5440/hindsight_os";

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
    const db = createDb("postgresql://hos:hos@localhost:1/hindsight_os", { connectTimeoutSeconds: 1 });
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
