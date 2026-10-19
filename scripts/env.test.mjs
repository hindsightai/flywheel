import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDotEnv, withDefaults } from "./env.mjs";

test("derives HOS_DATABASE_URL from HOS_PG_PORT", () => {
  assert.equal(withDefaults({}).HOS_DATABASE_URL, "postgresql://hos:hos@localhost:5440/hindsight_os");
  assert.equal(withDefaults({ HOS_PG_PORT: "5555" }).HOS_DATABASE_URL, "postgresql://hos:hos@localhost:5555/hindsight_os");
});

test("an explicit value wins over a default", () => {
  assert.equal(withDefaults({ HOS_DATABASE_URL: "postgresql://x/y" }).HOS_DATABASE_URL, "postgresql://x/y");
  assert.equal(withDefaults({ HOS_SERVER_PORT: "5000" }).HOS_SERVER_PORT, "5000");
});

test("loadDotEnv fills only keys that are not already set", () => {
  const file = join(mkdtempSync(join(tmpdir(), "hos-env-")), ".env");
  writeFileSync(file, "HOS_PG_PORT=5555\nHOS_LOG_LEVEL=debug\n# a comment\n");
  const env = loadDotEnv(file, { HOS_PG_PORT: "5440" });
  assert.equal(env.HOS_PG_PORT, "5440");
  assert.equal(env.HOS_LOG_LEVEL, "debug");
});

test("derives HOS_API_URL from HOS_SERVER_PORT so the web proxy follows the server", () => {
  assert.equal(withDefaults({}).HOS_API_URL, "http://localhost:4800");
  assert.equal(withDefaults({ HOS_SERVER_PORT: "5000" }).HOS_API_URL, "http://localhost:5000");
  assert.equal(withDefaults({ HOS_API_URL: "http://api.local:1" }).HOS_API_URL, "http://api.local:1");
});
