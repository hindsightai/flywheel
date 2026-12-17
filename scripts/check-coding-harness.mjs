#!/usr/bin/env node
/**
 * Runs each coding harness for real, once, in a temporary git repository.
 *
 * The contract test in apps/server/test/adapters/contract.test.ts uses a fake binary. It cannot show that the real
 * CLI creates a file, reaches the network and commits. This script shows it. It needs a signed-in CLI and it uses
 * tokens, so CI does not run it. Run it by hand after you change a coding adapter.
 *
 *   node scripts/check-coding-harness.mjs
 *
 * It prints one line for each harness and exits 1 when a harness that claims coding fails.
 */
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PROMPT = "Create hello.txt. Run `curl -s -o /dev/null -w '%{http_code}' https://github.com > net.txt`. Commit hello.txt with git.";

/** The same tools as CODE_TOOLS in apps/server/src/adapters/claude-local/args.ts. Keep the two lists equal. */
export const CLAUDE_CODE_TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep"];

function onPath(name) {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not in this directory
    }
  }
  return null;
}

/** The binary the adapter picks: the local install first, then PATH. */
function claudeBinary() {
  const local = join(homedir(), ".claude", "local", "claude");
  try {
    accessSync(local, constants.X_OK);
    return local;
  } catch {
    return onPath("claude");
  }
}

function git(cwd, ...args) {
  return spawnSync("git", args, { cwd, encoding: "utf8" });
}

/** One real Claude run, then the checks. Returns the failure text, or null when it passes. */
function checkClaude(binary, dir) {
  const args = [
    "-p", "--output-format", "stream-json", "--verbose",
    "--permission-mode", "acceptEdits",
    "--allowedTools", CLAUDE_CODE_TOOLS.join(","),
    "--setting-sources", "project",
    "--max-turns", "12",
  ];
  const run = spawnSync(binary, args, { cwd: dir, input: PROMPT, encoding: "utf8", timeout: 240_000 });
  if (run.error) return `could not run: ${run.error.message}`;
  if (run.status !== 0) return `exit code ${run.status}: ${(run.stderr || run.stdout).trim().slice(0, 300)}`;
  if (!existsSync(join(dir, "hello.txt"))) return "hello.txt does not exist";
  let net = "";
  try {
    net = readFileSync(join(dir, "net.txt"), "utf8").trim();
  } catch {
    return "net.txt does not exist, so the network step did not run";
  }
  if (!/^[23]\d\d$/.test(net)) return `net.txt holds "${net}", not an HTTP 2xx or 3xx code`;
  const tracked = git(dir, "ls-files", "hello.txt");
  if (tracked.status !== 0 || tracked.stdout.trim() !== "hello.txt") return "hello.txt is not committed";
  return null;
}

function main() {
  const results = [];
  const claude = claudeBinary();
  results.push({ name: "claude", claims: true, binary: claude, check: checkClaude });
  results.push({ name: "codex", claims: false, binary: onPath("codex"), check: null });

  let failed = false;
  for (const { name, claims, binary, check } of results) {
    if (!binary) {
      // Claude is the one harness that claims coding today, so a missing binary is a failure for it.
      console.log(`${claims ? "fail" : "skip"} ${name}: not installed`);
      if (claims) failed = true;
      continue;
    }
    if (!claims || !check) {
      console.log(`skip ${name}: installed, but it does not claim coding yet`);
      continue;
    }
    const dir = mkdtempSync(join(tmpdir(), "flywheel-coding-check-"));
    try {
      git(dir, "init", "-q");
      git(dir, "config", "commit.gpgsign", "false");
      git(dir, "config", "user.name", "Coding Check");
      git(dir, "config", "user.email", "coding-check@example.invalid");
      const problem = check(binary, dir);
      console.log(problem ? `fail ${name}: ${problem}` : `pass ${name}: file, network and commit`);
      if (problem) failed = true;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
