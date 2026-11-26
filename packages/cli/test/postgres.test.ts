import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { tempHome } from "./helpers";
import { instancePaths } from "../src/home";
import { findFreePort } from "../src/ports";
import { EmbeddedCluster, hydratePostgresBinaries } from "../src/postgres";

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

/**
 * embedded-postgres adds an exit hook on SIGTERM. The hook stops the clusters and then calls `process.exit`. A start
 * that is still stopping its children loses them: the server outlives the stop and holds its port. This child
 * process loads the hook, takes the signals, and needs 300 ms to stop. It must write its file before it exits.
 */
for (const signal of ["SIGTERM", "SIGHUP"] as const) test(`a process that takes the shutdown signals finishes its own stop on ${signal} before the exit hook of embedded-postgres can exit`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "hos-signals-"));
  const done = join(dir, "stopped");
  const script = join(dir, "child.mts");
  writeFileSync(
    script,
    [
      `import { writeFileSync } from "node:fs";`,
      `import { takeShutdownSignals } from ${JSON.stringify(join(import.meta.dirname, "..", "src", "postgres.ts"))};`,
      `takeShutdownSignals(async () => {`,
      `  await new Promise((r) => setTimeout(r, 300));`,
      `  writeFileSync(${JSON.stringify(done)}, "yes");`,
      `  process.exit(0);`,
      `});`,
      `console.log("ready");`,
      `setInterval(() => {}, 1000);`,
    ].join("\n"),
  );
  const child = spawn(process.execPath, ["--import", "tsx", script], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve) => child.stdout.on("data", (chunk: Buffer) => chunk.toString().includes("ready") && resolve()));
  const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  child.kill(signal);
  assert.equal(await exited, 0, "the process exits with the code of its own stop");
  assert.equal(existsSync(done), true, "the stop ran to its end");
  rmSync(dir, { recursive: true, force: true });
});
