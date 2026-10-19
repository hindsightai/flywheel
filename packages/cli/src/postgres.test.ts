import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { tempHome } from "../test/helpers";
import { instancePaths } from "./home";
import { findFreePort } from "./ports";
import { EmbeddedCluster, hydratePostgresBinaries } from "./postgres";

const { home, cleanup } = tempHome();
after(cleanup);

test("hydratePostgresBinaries leaves the platform package's unversioned library symlinks in place", () => {
  // The platform package ships only versioned dylibs plus native/pg-symlinks.json; the binaries load the
  // unversioned names through @loader_path/../lib, so a skipped postinstall makes initdb unrunnable.
  const first = hydratePostgresBinaries();
  assert.equal(first.hydrated, true);
  assert.ok(first.missing === 0 || first.created >= 0);
  const second = hydratePostgresBinaries();
  assert.equal(second.hydrated, true);
  assert.equal(second.missing, 0, "every symlink in the manifest exists after hydration");
});

test("initialises a cluster on first start, creates hindsight_os, and is idempotent on the second start", async () => {
  const paths = instancePaths(home, "default");
  const port = await findFreePort(54400);
  const cluster = new EmbeddedCluster({ dataDir: paths.postgres, port, log: () => {} });
  const first = await cluster.start();
  assert.equal(first.initialised, true);
  assert.ok(existsSync(join(paths.postgres, "PG_VERSION")));
  const sql = postgres(cluster.url("hindsight_os"), { max: 1 });
  const [row] = await sql`select current_database() as db`;
  assert.equal(row?.db, "hindsight_os");
  await sql.end();
  await cluster.stop();
  const second = await cluster.start();
  assert.equal(second.initialised, false);
  await cluster.stop();
});
