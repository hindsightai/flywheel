import { after, test } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { tempHome } from "./helpers";
import { instancePaths } from "../src/home";
import { migrateAndSeed } from "../src/migrate";
import { findFreePort } from "../src/ports";
import { EmbeddedCluster } from "../src/postgres";

const { home, cleanup } = tempHome();
after(cleanup);

test("migrateAndSeed applies the migrations and seeds the operator against a fresh cluster", async () => {
  const cluster = new EmbeddedCluster({ dataDir: instancePaths(home, "default").postgres, port: await findFreePort(54450), log: () => {} });
  await cluster.start();
  try {
    const result = await migrateAndSeed(cluster.url("flywheel"));
    assert.equal(result.operatorCreated, true);
    const sql = postgres(cluster.url("flywheel"), { max: 1 });
    const [row] = await sql`select count(*)::int as n from flywheel.users`;
    assert.equal(row?.n, 1);
    await sql.end();
    assert.equal((await migrateAndSeed(cluster.url("flywheel"))).operatorCreated, false);
  } finally {
    await cluster.stop();
  }
});
