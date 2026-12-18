import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempHome } from "./helpers";
import { instancePaths } from "../src/home";
import { Pg0Cluster, pg0Asset, PG0_RELEASE } from "../src/pg0";

/**
 * `pg0 start` exits once Postgres runs, and Postgres keeps running. On Windows the server inherits pg0's output handles,
 * so a caller that waits for that output to close waits for its own timeout. The fake pg0 below leaves a child holding
 * its output, the same way, then exits.
 */
function fakePg0(bin: string, body: string): void {
  mkdirSync(bin, { recursive: true });
  const file = join(bin, `${PG0_RELEASE}-${pg0Asset()}`);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

test("start returns when pg0 exits, while a server it started still holds pg0's output", { skip: process.platform === "win32" }, async () => {
  const { home, cleanup } = tempHome();
  try {
    const paths = instancePaths(home, "default");
    fakePg0(paths.bin, "sleep 30 &\necho started\nexit 0");
    const started = Date.now();
    await new Pg0Cluster(paths, 54999).start();
    assert.ok(Date.now() - started < 10_000, `start waited ${Date.now() - started} ms`);
  } finally {
    cleanup();
  }
});

test("a failed pg0 command reports pg0's own output", { skip: process.platform === "win32" }, async () => {
  const { home, cleanup } = tempHome();
  try {
    const paths = instancePaths(home, "default");
    fakePg0(paths.bin, "echo 'port 54999 is in use' >&2\nexit 3");
    await assert.rejects(new Pg0Cluster(paths, 54999).start(), /pg0 start failed \(3\): port 54999 is in use/);
  } finally {
    cleanup();
  }
});
