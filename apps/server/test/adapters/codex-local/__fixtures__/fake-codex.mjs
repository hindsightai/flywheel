#!/usr/bin/env node
// Replays a `codex exec --json` fixture as codex would and records what it was given, for execute.test.ts.
// FAKE_CODEX_FIXTURE: the .jsonl to replay (default events.jsonl beside this file). FAKE_CODEX_RECORD: where to write {argv, stdin, env}.
// FAKE_CODEX_EXIT: exit code (default 0). FAKE_CODEX_DELAY_MS: pause between lines (default 0), so an abort can land mid-replay.
// FAKE_CODEX_STALE_RESUME=1: when argv carries `resume`, behave like a CLI that no longer has the thread (stderr only, exit 1, no stream).
// FAKE_CODEX_LOGIN: the method `login status` reports (default ChatGPT; "none" answers signed out; "hang" never answers). FAKE_CODEX_LOGIN_COUNT: a file that counts the asks.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

// `codex login status` reads no stdin and must answer before the replay below waits for one. The real CLI writes
// the line to stderr, so this does too. FAKE_CODEX_LOGIN names the method ("none" is a CLI that is signed out);
// FAKE_CODEX_LOGIN_COUNT is a file this appends to once per ask. Both come from the parent env, because execFile
// passes no env of its own.
if (process.argv[2] === "login") {
  if (process.env.FAKE_CODEX_LOGIN_COUNT) appendFileSync(process.env.FAKE_CODEX_LOGIN_COUNT, "1");
  const method = process.env.FAKE_CODEX_LOGIN ?? "ChatGPT";
  if (method === "none") {
    process.stderr.write("Not logged in. Run codex login.\n");
    process.exit(1);
  }
  // "hang": a CLI that never answers. The timer holds the process open (a pending promise alone does not: Node
  // drains the loop and exits 13), and the await stops anything below from running. The caller's timeout ends it.
  if (method === "hang") {
    setTimeout(() => process.exit(0), 60_000);
    await new Promise(() => {});
  }
  process.stderr.write(`Logged in using ${method}\n`);
  process.exit(0);
}

const fixture = process.env.FAKE_CODEX_FIXTURE ?? join(here, "events.jsonl");
const delay = Number(process.env.FAKE_CODEX_DELAY_MS ?? "0");
let stdin = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (stdin += chunk));
process.stdin.on("end", async () => {
  if (process.env.FAKE_CODEX_RECORD) writeFileSync(process.env.FAKE_CODEX_RECORD, JSON.stringify({ argv: process.argv.slice(2), stdin, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("FLYWHEEL_") || k === "OPENAI_API_KEY" || k === "CODEX_API_KEY")) }));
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
