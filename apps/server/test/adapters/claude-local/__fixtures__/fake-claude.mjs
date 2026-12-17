#!/usr/bin/env node
// Replays a stream-json fixture as `claude` would and records what it was given, for execute.test.ts.
// FAKE_CLAUDE_FIXTURE: the .jsonl to replay (default stream.jsonl beside this file). FAKE_CLAUDE_RECORD: where to write {argv, cwd, stdin, env}.
// FAKE_CLAUDE_EXIT: exit code (default 0). FAKE_CLAUDE_DELAY_MS: pause between lines (default 0), so an abort can land mid-replay.
// FAKE_CLAUDE_STALE_RESUME=1: when argv carries --resume, behave like a CLI that no longer has the session (stderr only, exit 1, no stream).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = process.env.FAKE_CLAUDE_FIXTURE ?? join(here, "stream.jsonl");
const delay = Number(process.env.FAKE_CLAUDE_DELAY_MS ?? "0");
let stdin = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (stdin += chunk));
process.stdin.on("end", async () => {
  const argv = process.argv.slice(2);
  const mcpAt = argv.indexOf("--mcp-config");
  let mcpConfig = null;
  try {
    mcpConfig = mcpAt >= 0 ? readFileSync(argv[mcpAt + 1], "utf8") : null; // what the real CLI would read: the file's content, not argv
  } catch {
    mcpConfig = "unreadable";
  }
  if (process.env.FAKE_CLAUDE_RECORD) writeFileSync(process.env.FAKE_CLAUDE_RECORD, JSON.stringify({ argv, cwd: process.cwd(), stdin, mcpConfig, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("FLYWHEEL_") || k === "ANTHROPIC_API_KEY" || k === "CLAUDE_CODE_DISABLE_AUTO_MEMORY")) }));
  if (process.env.FAKE_CLAUDE_STALE_RESUME === "1" && argv.includes("--resume")) {
    process.stderr.write(`No conversation found with session ID: ${argv[argv.indexOf("--resume") + 1]}\n`);
    process.exit(1);
  }
  for (const line of readFileSync(fixture, "utf8").split("\n")) {
    if (!line) continue;
    process.stdout.write(`${line}\n`);
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
  }
  process.exit(Number(process.env.FAKE_CLAUDE_EXIT ?? "0"));
});
