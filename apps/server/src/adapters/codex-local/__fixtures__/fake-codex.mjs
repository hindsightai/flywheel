#!/usr/bin/env node
// Replays a `codex exec --json` fixture as codex would and records what it was given, for execute.test.ts.
// FAKE_CODEX_FIXTURE: the .jsonl to replay (default events.jsonl beside this file). FAKE_CODEX_RECORD: where to write {argv, stdin, env}.
// FAKE_CODEX_EXIT: exit code (default 0). FAKE_CODEX_DELAY_MS: pause between lines (default 0), so an abort can land mid-replay.
// FAKE_CODEX_STALE_RESUME=1: when argv carries `resume`, behave like a CLI that no longer has the thread (stderr only, exit 1, no stream).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = process.env.FAKE_CODEX_FIXTURE ?? join(here, "events.jsonl");
const delay = Number(process.env.FAKE_CODEX_DELAY_MS ?? "0");
let stdin = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (stdin += chunk));
process.stdin.on("end", async () => {
  if (process.env.FAKE_CODEX_RECORD) writeFileSync(process.env.FAKE_CODEX_RECORD, JSON.stringify({ argv: process.argv.slice(2), stdin, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("HOS_") || k === "OPENAI_API_KEY")) }));
  if (process.env.FAKE_CODEX_STALE_RESUME === "1" && process.argv.includes("resume")) {
    process.stderr.write("No session found for the given id\n");
    process.exit(1);
  }
  for (const line of readFileSync(fixture, "utf8").split("\n")) {
    if (!line) continue;
    process.stdout.write(`${line}\n`);
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
  }
  process.exit(Number(process.env.FAKE_CODEX_EXIT ?? "0"));
});
