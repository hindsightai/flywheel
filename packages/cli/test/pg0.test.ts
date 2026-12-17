import { test } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { tempHome } from "./helpers";
import { instancePaths } from "../src/home";
import { databaseUrl, defaultConfig } from "../src/config";
import { findFreePort } from "../src/ports";
import { migrateAndSeed } from "../src/migrate";
import { Pg0Cluster } from "../src/pg0";
import { waitForDatabasesDown } from "../src/upgrade-steps";

// This test downloads the pinned release. The packaged installation journey also starts pg0.
test("pg0 migrates the control database and preserves it across a restart", { skip: !process.env.FLYWHEEL_TEST_PG0_DOWNLOAD }, async () => {
  const { home, cleanup } = tempHome();
  const paths = instancePaths(home, "trial");
  const config = defaultConfig("trial");
  const port = await findFreePort(54590);
  config.database = { mode: "embedded", engine: "pg0", port };
  const url = databaseUrl(config);
  const cluster = new Pg0Cluster(paths, port);
  try {
    assert.equal((await cluster.start()).initialised, true);
    await migrateAndSeed(url);
    const db = postgres(url);
    try {
      const [row] = await db`select current_database() as db, current_user as owner, current_setting('listen_addresses') as host`;
      assert.deepEqual({ ...row }, { db: "flywheel", owner: "flywheel", host: "127.0.0.1" });
      await db`create extension vector`;
      await db`create table pg0_smoke as select 42 as value`;
    } finally { await db.end(); }
    // An upgrade may acquire this instance after the original supervisor has exited.
    let now = 0;
    await waitForDatabasesDown(paths, { ...config, hindsight: { mode: "fake" } }, {
      limitMs: 60_000, now: () => now, sleep: async ms => { now += ms; },
    });
    assert.equal((await cluster.start()).initialised, false);
    const reopened = postgres(url);
    try { assert.equal((await reopened`select value from pg0_smoke`)[0]?.value, 42); }
    finally { await reopened.end(); }
  } finally {
    await cluster.stop();
    cleanup();
  }
});
