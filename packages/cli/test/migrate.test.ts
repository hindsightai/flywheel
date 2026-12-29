import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { tempHome } from "./helpers";
import { instancePaths } from "../src/home";
import { migrateAndSeed, rehearseMigrations } from "../src/migrate";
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

test("a real rehearsal runs staged SQL only on a disposable clone, including on failure", async () => {
  const backup = join(home, "backup");
  const dataDir = join(backup, "control");
  const dir = join(home, "candidate");
  mkdirSync(join(dir, "meta"), { recursive: true });
  mkdirSync(backup, { recursive: true });
  const port = await findFreePort(54450);
  const original = new EmbeddedCluster({ dataDir, port, log: () => {} });
  await original.start();
  await original.stop();
  const entries = [{ idx: 0, tag: "0000_trial", when: 100, breakpoints: true }];
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify({ entries }));
  const file = join(dir, "0000_trial.sql");
  writeFileSync(file, "create table rehearsal_only(id int)");
  await rehearseMigrations(backup, dir);
  writeFileSync(file, "do $$ begin raise exception 'Blocked by task 123'; end $$");
  await assert.rejects(rehearseMigrations(backup, dir), /Blocked by task 123/);
  assert.deepEqual(readdirSync(home).filter(name => name.startsWith(".rehearsal-")), []);
  const restored = new EmbeddedCluster({ dataDir, port, log: () => {} });
  await restored.start();
  const client = postgres(restored.url("flywheel"));
  try {
    const [row] = await client`select to_regclass('public.rehearsal_only') as probe, to_regclass('drizzle.__drizzle_migrations') as ledger`;
    assert.deepEqual({ ...row }, { probe: null, ledger: null });
  } finally {
    await client.end();
    await restored.stop();
  }
});
