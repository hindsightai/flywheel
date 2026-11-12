import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  redact,
  isSecretName,
  isTextBuffer,
  countWords,
  buildManifest,
  unknownOrganizations,
  prettyJson,
  skillPath,
  agentPath,
} from "./snapshot.mjs";

test("redact replaces the value of an env secret and keeps its name", () => {
  const env = ["GEMINI_API_KEY=AIzaSyA1234567890abcdefghijklmnopqrstuv", "export OPENAI_API_KEY='sk-live-123'", "QC_VENV=/home/x/qc-venv"].join("\n");
  const out = redact(env);
  assert.match(out, /^GEMINI_API_KEY=<secret>$/m);
  assert.match(out, /^export OPENAI_API_KEY=<secret>$/m);
  assert.match(out, /^QC_VENV=\/home\/x\/qc-venv$/m);
  assert.doesNotMatch(out, /AIzaSy|sk-live/);
});

test("redact replaces a compose password that reads from the environment", () => {
  const compose = ["services:", "  db:", "    environment:", "      PASSWORD: ${DB_PASSWORD}", "      POSTGRES_PASSWORD: \"hunter2\"", "      TZ: UTC"].join("\n");
  const out = redact(compose);
  assert.match(out, /^ {6}PASSWORD: <secret>$/m);
  assert.match(out, /^ {6}POSTGRES_PASSWORD: <secret>$/m);
  assert.match(out, /^ {6}TZ: UTC$/m);
  assert.doesNotMatch(out, /hunter2|DB_PASSWORD/);
});

test("redact replaces a token in JSON and keeps the key", () => {
  const json = prettyJson({ name: "seller", accessToken: "abc.def.ghi", nested: { client_secret: "s3cr3t", inputTokens: 1200, key: "plan" } });
  const out = redact(json);
  const parsed = JSON.parse(out);
  assert.equal(parsed.accessToken, "<secret>");
  assert.equal(parsed.nested.client_secret, "<secret>");
  assert.equal(parsed.nested.inputTokens, 1200);
  assert.equal(parsed.nested.key, "plan");
  assert.equal(parsed.name, "seller");
});

test("redact replaces a TOML secret and a bearer header", () => {
  const toml = ['model = "gpt-5"', 'api_key = "sk-proj-abcdef1234567890"', 'headers = { Authorization = "Bearer abcdefghijklmnop1234" }'].join("\n");
  const out = redact(toml);
  assert.match(out, /^model = "gpt-5"$/m);
  assert.match(out, /^api_key = "<secret>"$/m);
  assert.doesNotMatch(out, /abcdefghijklmnop1234|sk-proj/);
});

test("redact replaces token shapes that have no name", () => {
  const text = [
    "run with sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 now",
    "clone https://bob:pa55word@github.com/x/y.git",
    "gh token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    "b3BlbnNzaC1rZXktdjEAAAAA",
    "-----END OPENSSH PRIVATE KEY-----",
  ].join("\n");
  const out = redact(text);
  assert.doesNotMatch(out, /sk-ant-api03|pa55word|ghp_abc|b3BlbnNzaC1rZXktdjEAAAAA/);
  assert.match(out, /https:\/\/bob:<secret>@github\.com/);
  assert.match(out, /<secret>/);
});

test("isSecretName matches names of secrets and leaves counts and ids", () => {
  for (const n of ["GEMINI_API_KEY", "PAPERCLIP_API_KEY", "password", "accessToken", "client_secret", "ANTHROPIC_CUSTOM_HEADERS", "Authorization", "STRIPE_KEY", "privateKey"]) {
    assert.equal(isSecretName(n), true, n);
  }
  for (const n of ["inputTokens", "key", "issueKey", "routineKey", "QC_VENV", "PAPERCLIP_GITHUB_AUTH_MODE", "tokenCount", "name"]) {
    assert.equal(isSecretName(n), false, n);
  }
});

test("isTextBuffer refuses a buffer with a NUL byte", () => {
  assert.equal(isTextBuffer(Buffer.from("hello\n")), true);
  assert.equal(isTextBuffer(Buffer.from([0x89, 0x50, 0x00, 0x47])), false);
});

test("countWords counts tokens split on whitespace", () => {
  assert.equal(countWords("one two\n three\t four "), 4);
  assert.equal(countWords(""), 0);
});

test("prettyJson writes one key per line", () => {
  const out = prettyJson({ a: 1, b: { c: [1, 2] } });
  assert.equal(out.split("\n").filter((l) => l.includes('"a"') || l.includes('"b"') || l.includes('"c"')).length, 3);
  assert.ok(out.endsWith("\n"));
});

test("buildManifest lists each file with its sha256 and words", () => {
  const dir = mkdtempSync(join(tmpdir(), "parity-manifest-"));
  try {
    mkdirSync(join(dir, "text", "agents"), { recursive: true });
    writeFileSync(join(dir, "text", "agents", "a1.md"), "Two words");
    writeFileSync(join(dir, "manifest.json"), "{}");
    const m = buildManifest(dir, { organizations: [{ id: "o1" }], skippedRoutes: [], date: "2026-11-12" });
    assert.equal(m.date, "2026-11-12");
    assert.deepEqual(m.organizations, [{ id: "o1" }]);
    assert.equal(m.files.length, 1);
    assert.equal(m.files[0].path, "text/agents/a1.md");
    assert.equal(m.files[0].words, 2);
    assert.match(m.files[0].sha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unknownOrganizations names each organization the previous manifest does not list", () => {
  const previous = { organizations: [{ id: "o1" }, { id: "o2" }] };
  assert.deepEqual(unknownOrganizations(previous, [{ id: "o1" }, { id: "o3", name: "New" }]), [{ id: "o3", name: "New" }]);
  assert.deepEqual(unknownOrganizations(null, [{ id: "o9" }]), []);
});

test("skillPath drops the hash and keeps the media network at the top", () => {
  const media = "146b895a-96d1-4eb7-8042-5709ac969235";
  assert.equal(skillPath(`${media}/__catalog__/script-craft--a86249f330/SKILL.md`, media), "script-craft/SKILL.md");
  assert.equal(skillPath("o2/__catalog__/hiring--a42c471c33/refs/x.md", media), "orgs/o2/hiring/refs/x.md");
});

test("agentPath puts AGENTS.md at the agent id and other files under it", () => {
  assert.equal(agentPath("o1/agents/a1/instructions/AGENTS.md"), "a1.md");
  assert.equal(agentPath("o1/agents/a1/instructions/PRACTICES.md"), "a1/PRACTICES.md");
});

test("redact keeps a label under a weak secret name and hides a real value", () => {
  const src = [
    'FIRST_PASS = "first_pass_minutes"  # start to the first hand-in',
    'PREVIEW_KEY = "preview-url"',
    'NOTE_KEY = "the note of the run"',
    'DB_PASS = "hunter2"',
    'STRIPE_KEY = "rk_9fQ2xLmP0aZ"',
    'API_KEY = "first_pass_minutes"',
    'PASSWORD = "correct horse battery"',
  ].join("\n");
  const out = redact(src).split("\n");
  assert.equal(out[0], 'FIRST_PASS = "first_pass_minutes"  # start to the first hand-in');
  assert.equal(out[1], 'PREVIEW_KEY = "preview-url"');
  assert.equal(out[2], 'NOTE_KEY = "the note of the run"');
  assert.equal(out[3], 'DB_PASS = "<secret>"');
  assert.equal(out[4], 'STRIPE_KEY = "<secret>"');
  assert.equal(out[5], 'API_KEY = "<secret>"');
  assert.equal(out[6], 'PASSWORD = "<secret>"');
});

test("envLines hides secrets and per-run values, and keeps the harness", async () => {
  const { envLines } = await import("./snapshot.mjs");
  const lines = envLines(
    {
      command: "claude",
      commandArgs: ["--print", "--append-system-prompt-file", "/runs/r-123/prompt.md", "--max-turns", "1000"],
      env: { GEMINI_API_KEY: "AIzaXXXX", PAPERCLIP_RUN_ID: "r-123", PAPERCLIP_WAKE_REASON: "assigned", RUN_SCRATCH_DIR: "/tmp/r-123", NODE_PATH: "/opt/engine/node_modules" },
    },
    "r-123",
  );
  assert.deepEqual(lines, [
    "# command: claude",
    '# commandArgs: ["--print","--append-system-prompt-file","/runs/<run>/prompt.md","--max-turns","1000"]',
    "GEMINI_API_KEY=<secret>",
    "NODE_PATH=/opt/engine/node_modules",
    "PAPERCLIP_RUN_ID=<per-run>",
    "PAPERCLIP_WAKE_REASON=<per-run>",
    "RUN_SCRATCH_DIR=<per-run>",
  ]);
});
