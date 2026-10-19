import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeContext } from "../test-support";
import { createClaudeLocalAdapter } from "./index";

const fakeClaude = fileURLToPath(new URL("./__fixtures__/fake-claude.mjs", import.meta.url));
const authFixture = fileURLToPath(new URL("./__fixtures__/auth-failed.jsonl", import.meta.url));
const SESSION = "2a48f336-5708-440b-ac15-e465e9c77e10";

describe("claude_local execute", () => {
  it("runs the binary in print mode, feeds the prompt on stdin, passes the MCP config as a 0600 file (removed after) and HOS env, parses the stream, and reports usage", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-claude-")), "record.json");
    const ctx = makeContext({ prompt: "Write the hook", systemPrompt: "You are Wren.", config: { command: fakeClaude }, env: { FAKE_CLAUDE_RECORD: record } });
    const r = await createClaudeLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, sessionId: SESSION, costCents: 4, usage: { inputTokens: 900, cacheWriteTokens: 300, outputTokens: 80 }, result: { resumeAttempted: false, resumeFallback: false } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string; mcpConfig: string; env: Record<string, string> };
    expect(seen.stdin).toBe("Write the hook");
    expect(seen.argv.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    const mcpPath = seen.argv[seen.argv.indexOf("--mcp-config") + 1]!;
    expect(mcpPath).toMatch(/hos-mcp-.*mcp\.json$/);
    expect(JSON.parse(seen.mcpConfig)).toEqual({ mcpServers: { hindsight_os: { command: ctx.mcp.command, args: ctx.mcp.args, env: ctx.env } } });
    expect(seen.argv.join(" ")).not.toContain(ctx.env.HOS_API_KEY); // the key is in the file, never on argv
    expect(existsSync(mcpPath)).toBe(false); // gone once the run ends
    expect(seen.argv[seen.argv.indexOf("--append-system-prompt") + 1]).toBe("You are Wren.");
    expect(seen.env.HOS_RUN_ID).toBe(ctx.runId);
    expect(seen.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(ctx.sessions).toEqual([{ sessionId: SESSION, model: "claude-fable-5-1" }]);
    expect(ctx.events.map((e) => e.kind)).toEqual(["system", "assistant", "tool_use", "tool_result", "assistant", "usage"]);
  });
  it("an auth failure in the stream is auth_required", async () => {
    const ctx = makeContext({ config: { command: fakeClaude }, env: { FAKE_CLAUDE_FIXTURE: authFixture, FAKE_CLAUDE_EXIT: "1" } });
    const r = await createClaudeLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ failureCode: "auth_required", failureMessage: "Not logged in · Please run /login" });
  });
  it("a non-zero exit after a successful result record is still adapter_failed, with the exit code", async () => {
    const ctx = makeContext({ config: { command: fakeClaude }, env: { FAKE_CLAUDE_EXIT: "3" } });
    const r = await createClaudeLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 3, failureCode: "adapter_failed", failureMessage: "claude exited with code 3 after reporting its result", sessionId: SESSION });
  });
  it("a session the CLI no longer has (--resume exits 1 with stderr only) is retried once fresh and tagged resumeFallback", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-claude-")), "record.json");
    const ctx = makeContext({ systemPrompt: "You are Wren.", config: { command: fakeClaude }, session: { id: "11111111-1111-4111-8111-111111111111", cwd: null }, env: { FAKE_CLAUDE_RECORD: record, FAKE_CLAUDE_STALE_RESUME: "1" } });
    const r = await createClaudeLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, sessionId: SESSION, result: { resumeAttempted: true, resumeFallback: true } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[] }; // the second (fresh) spawn overwrote the record
    expect(seen.argv).not.toContain("--resume");
    expect(seen.argv).toContain("--append-system-prompt"); // a fresh conversation gets the charter again
    expect(ctx.logs.stderr.join("")).toContain("No conversation found with session ID: 11111111-1111-4111-8111-111111111111");
    expect(ctx.events.some((e) => e.kind === "adapter" && e.data.phase === "resume_fallback")).toBe(true);
    expect(ctx.pids).toHaveLength(2);
  });
  it("an abort mid-replay is cancelled and the process is gone", async () => {
    const controller = new AbortController();
    const ctx = makeContext({ config: { command: fakeClaude }, env: { FAKE_CLAUDE_DELAY_MS: "200" }, signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    const r = await createClaudeLocalAdapter().execute(ctx);
    expect(r.failureCode).toBe("cancelled");
  });
});

describe("claude_local detect", () => {
  /** A ~/.claude/local/claude wrapper that answers --version itself and otherwise runs the fake with the given knobs (detect() passes no run env, so the wrapper carries them). */
  function localInstall(knobs: Record<string, string>) {
    const home = mkdtempSync(join(tmpdir(), "claude-home-"));
    mkdirSync(join(home, ".claude", "local"), { recursive: true });
    const wrapper = join(home, ".claude", "local", "claude");
    const exports = Object.entries(knobs).map(([k, v]) => `export ${k}=${JSON.stringify(v)}`).join("\n");
    writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "9.9.9 (fake)"; exit 0; fi\n${exports}\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fakeClaude)} "$@"\n`);
    chmodSync(wrapper, 0o755);
    return { home, wrapper };
  }
  const env = { PATH: "/nonexistent", HOME: "/nonexistent" };

  it("prefers ~/.claude/local/claude over PATH and reports its path and version; a signed-in probe is ready", async () => {
    const { home, wrapper } = localInstall({});
    expect(await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 5_000 }).detect()).toEqual({ status: "ready", path: wrapper, version: "9.9.9 (fake)", account: null, detail: null });
  });
  it("a probe that answers Not logged in is needs_login, with the CLI's words", async () => {
    const { home, wrapper } = localInstall({ FAKE_CLAUDE_FIXTURE: authFixture, FAKE_CLAUDE_EXIT: "1" });
    expect(await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 5_000 }).detect()).toEqual({ status: "needs_login", path: wrapper, version: "9.9.9 (fake)", account: null, detail: "Not logged in · Please run /login" });
  });
  /**
   * The sentence is read during onboarding, where there is no agent yet, and on an agent's own page. It says only what
   * detection knows; `detailCode` is what lets each of those two say the next step that is true where it is read.
   */
  it("a probe that does not answer in time is unknown (never ready), says what it knows, and names no place to go", async () => {
    const { home, wrapper } = localInstall({ FAKE_CLAUDE_DELAY_MS: "2000" });
    const d = await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 300 }).detect();
    expect(d).toMatchObject({ status: "unknown", path: wrapper, version: "9.9.9 (fake)", detailCode: "probe_timeout" });
    expect(d.detail).toMatch(/did not answer within 0 s|did not answer within/);
    expect(d.detail).not.toMatch(/agent|page/i);
  });
  it("is missing when no install is found anywhere", async () => {
    expect(await createClaudeLocalAdapter({ home: mkdtempSync(join(tmpdir(), "empty-")), env }).detect()).toEqual({ status: "missing", path: null, version: null, account: null, detail: null });
  });
});
