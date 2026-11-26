import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { createSecretBox, newId } from "@hindsight-os/db";
import { tempHome } from "./helpers";
import { defaultConfig } from "../src/config";
import { instancePaths } from "../src/home";
import { chooseMemoryProvider, createSecretReader, credentialSignal, memoryHasModel, resolveMemoryCredential, watchCredentialSignal } from "../src/memory-credential";
import { migrateAndSeed } from "../src/migrate";
import { findFreePort } from "../src/ports";
import { EmbeddedCluster } from "../src/postgres";

const { home, cleanup } = tempHome();
after(cleanup);

test("the provider follows the sign-in that exists: onboarding chose one before anyone had signed in anywhere", () => {
  // Nothing signed in on the machine, so `onboard` defaulted to openai; the wizard's Claude sign-in is what there is.
  assert.equal(chooseMemoryProvider("openai", ["CLAUDE_CODE_OAUTH_TOKEN"]), "claude-code");
  // A provider whose own credential is stored is left alone, and so is one that needs none.
  assert.equal(chooseMemoryProvider("openai", ["OPENAI_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]), "openai");
  assert.equal(chooseMemoryProvider("openai-codex", ["CLAUDE_CODE_OAUTH_TOKEN"]), "openai-codex");
  assert.equal(chooseMemoryProvider("claude-code", []), "claude-code");
  assert.equal(chooseMemoryProvider("claude-code", ["ANTHROPIC_API_KEY"]), "anthropic");
});

test("a database that cannot be read leaves the configured provider alone instead of failing the start", async () => {
  const lines: string[] = [];
  const result = await resolveMemoryCredential(
    defaultConfig("default"),
    {
      keys: async () => {
        throw new Error("connection refused");
      },
      value: async () => null,
    },
    (l) => lines.push(l),
  );
  assert.deepEqual(result, { provider: "openai", env: {} });
  assert.ok(lines.some((l) => l.includes("could not read the stored sign-ins")));
});

test("the signal file is what tells a running supervisor a sign-in arrived", async () => {
  const paths = instancePaths(home, "signal");
  mkdirSync(paths.run, { recursive: true });
  assert.equal(credentialSignal(paths), 0);
  let changes = 0;
  const watcher = watchCredentialSignal(paths, () => (changes += 1), 10);
  writeFileSync(paths.credentialSignal, `${new Date().toISOString()} CLAUDE_CODE_OAUTH_TOKEN\n`);
  await new Promise((r) => setTimeout(r, 80));
  watcher.stop();
  assert.equal(changes, 1, "the change is reported once");
  assert.ok(credentialSignal(paths) > 0);
});

test("the supervisor opens the sign-in the wizard stored, with the key the server sealed it under", async () => {
  const paths = instancePaths(home, "default");
  const cluster = new EmbeddedCluster({ dataDir: paths.postgres, port: await findFreePort(54460), log: () => {} });
  await cluster.start();
  const url = cluster.url("hindsight_os");
  try {
    await migrateAndSeed(url);
    const hexKey = "a".repeat(64);
    const companyId = newId();
    const sql = postgres(url, { max: 1 });
    await sql`insert into hindsight_os.companies (id, slug, name, task_key, settings) values (${companyId}, 'acme', 'Acme', 'ACME', '{}'::jsonb)`;
    // Exactly what the server writes: AES-256-GCM, bound to the company and key.
    const sealed = createSecretBox(hexKey).seal("sk-ant-oat01-secret", `company:${companyId}:CLAUDE_CODE_OAUTH_TOKEN`);
    await sql`insert into hindsight_os.company_secrets (id, company_id, key, ciphertext) values (${newId()}, ${companyId}, 'CLAUDE_CODE_OAUTH_TOKEN', ${sealed})`;
    await sql.end();

    const reader = createSecretReader(url, hexKey);
    try {
      const lines: string[] = [];
      // The config still says openai: nothing was signed in when `onboard` wrote it.
      const credential = await resolveMemoryCredential(defaultConfig("default"), reader, (l) => lines.push(l));
      assert.equal(credential.provider, "claude-code");
      assert.deepEqual(credential.env, { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-secret" });
      assert.ok(lines.every((l) => !l.includes("sk-ant-oat01-secret")), "the value is never logged");
    } finally {
      await reader.close();
    }
  } finally {
    await cluster.stop();
  }
});

test("the memory service has no model only when its provider needs a key and has none", () => {
  assert.equal(memoryHasModel({ provider: "openai", env: {} }, {}), false);
  assert.equal(memoryHasModel({ provider: "gemini", env: {} }, {}), false);
  assert.equal(memoryHasModel({ provider: "openai", env: { OPENAI_API_KEY: "k" } }, {}), true);
  assert.equal(memoryHasModel({ provider: "openai", env: {} }, { OPENAI_API_KEY: "k" }), true);
  assert.equal(memoryHasModel({ provider: "openai", env: {} }, { HINDSIGHT_API_LLM_API_KEY: "k" }), true);
  assert.equal(memoryHasModel({ provider: "claude-code", env: {} }, {}), true);
  assert.equal(memoryHasModel({ provider: "openai-codex", env: {} }, {}), true);
  assert.equal(memoryHasModel({ provider: "ollama", env: {} }, {}), true);
});
