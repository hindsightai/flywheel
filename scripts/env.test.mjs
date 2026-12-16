import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDotEnv, withDefaults } from "./env.mjs";

test("derives FLYWHEEL_DATABASE_URL from FLYWHEEL_PG_PORT", () => {
  assert.equal(withDefaults({}).FLYWHEEL_DATABASE_URL, "postgresql://flywheel:flywheel@localhost:5440/flywheel");
  assert.equal(withDefaults({ FLYWHEEL_PG_PORT: "5555" }).FLYWHEEL_DATABASE_URL, "postgresql://flywheel:flywheel@localhost:5555/flywheel");
});

test("an explicit value wins over a default", () => {
  assert.equal(withDefaults({ FLYWHEEL_DATABASE_URL: "postgresql://x/y" }).FLYWHEEL_DATABASE_URL, "postgresql://x/y");
  assert.equal(withDefaults({ FLYWHEEL_SERVER_PORT: "5000" }).FLYWHEEL_SERVER_PORT, "5000");
});

test("loadDotEnv fills only keys that are not already set", () => {
  const file = join(mkdtempSync(join(tmpdir(), "flywheel-env-")), ".env");
  writeFileSync(file, "FLYWHEEL_PG_PORT=5555\nFLYWHEEL_LOG_LEVEL=debug\n# a comment\n");
  const env = loadDotEnv(file, { FLYWHEEL_PG_PORT: "5440" });
  assert.equal(env.FLYWHEEL_PG_PORT, "5440");
  assert.equal(env.FLYWHEEL_LOG_LEVEL, "debug");
});

test("derives FLYWHEEL_API_URL from FLYWHEEL_SERVER_PORT so the web proxy follows the server", () => {
  assert.equal(withDefaults({}).FLYWHEEL_API_URL, "http://localhost:4800");
  assert.equal(withDefaults({ FLYWHEEL_SERVER_PORT: "5000" }).FLYWHEEL_API_URL, "http://localhost:5000");
  assert.equal(withDefaults({ FLYWHEEL_API_URL: "http://api.local:1" }).FLYWHEEL_API_URL, "http://api.local:1");
});
