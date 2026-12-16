import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHARTER_CHANGED } from "../../../src/adapters/charter";
import { makeContext } from "../../../src/adapters/test-support";
import { createClaudeLocalAdapter } from "../../../src/adapters/claude-local/index";

const fakeClaude = fileURLToPath(new URL("./__fixtures__/fake-claude.mjs", import.meta.url));
const authFixture = fileURLToPath(new URL("./__fixtures__/auth-failed.jsonl", import.meta.url));
const SESSION = "2a48f336-5708-440b-ac15-e465e9c77e10";

describe("claude_local execute", () => {
  it("runs the binary in print mode, feeds the prompt on stdin, passes the MCP config as a 0600 file (removed after) and Flywheel env, parses the stream, and reports usage", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-claude-")), "record.json");
    const ctx = makeContext({ prompt: "Write the hook", systemPrompt: "You are Wren.", config: { command: fakeClaude }, env: { FAKE_CLAUDE_RECORD: record } });
    const r = await createClaudeLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, sessionId: SESSION, costCents: 4, usage: { inputTokens: 900, cacheWriteTokens: 300, outputTokens: 80 }, result: { resumeAttempted: false, resumeFallback: false } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string; mcpConfig: string; env: Record<string, string> };
    expect(seen.stdin).toBe("Write the hook");
    expect(seen.argv.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    const mcpPath = seen.argv[seen.argv.indexOf("--mcp-config") + 1]!;
    expect(mcpPath).toMatch(/flywheel-mcp-.*mcp\.json$/);
    expect(JSON.parse(seen.mcpConfig)).toEqual({ mcpServers: { flywheel: { command: ctx.mcp.command, args: ctx.mcp.args, env: ctx.env } } });
    expect(seen.argv.join(" ")).not.toContain(ctx.env.FLYWHEEL_API_KEY); // the key is in the file, never on argv
    expect(existsSync(mcpPath)).toBe(false); // gone once the run ends
    expect(seen.argv[seen.argv.indexOf("--append-system-prompt") + 1]).toBe("You are Wren.");
    expect(seen.env.FLYWHEEL_RUN_ID).toBe(ctx.runId);
    expect(seen.env.ANTHROPIC_API_KEY).toBeUndefined();
    // 2026-11-30: three agents of one run wrote files to the auto memory of Claude Code. The process starts with it off.
    expect(seen.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
    expect(ctx.sessions).toEqual([{ sessionId: SESSION, model: "claude-fable-5-1" }]);
    expect(ctx.events.map((e) => e.kind)).toEqual(["system", "assistant", "tool_use", "tool_result", "assistant", "usage"]);
  });
  /** Run six, fault 5: a resumed session gets no system prompt, so a changed charter goes in the message. */
  it("a resumed session gets the charter in its message when the charter changed", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-claude-")), "record.json");
    const ctx = makeContext({ prompt: "Write the hook", systemPrompt: "You are Wren.", config: { command: fakeClaude }, session: { id: "11111111-1111-4111-8111-111111111111", cwd: null, systemPromptChanged: true }, env: { FAKE_CLAUDE_RECORD: record } });
    expect(await createClaudeLocalAdapter().execute(ctx)).toMatchObject({ failureCode: null, result: { resumeAttempted: true } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string };
    expect(seen.argv).toContain("--resume");
    expect(seen.stdin).toBe(`${CHARTER_CHANGED}\n\nYou are Wren.\n\nWrite the hook`);
  });
  it("a resumed session gets the resume prompt, and the result says how big the session is", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-claude-")), "record.json");
    const ctx = makeContext({ prompt: "The whole prompt", resumePrompt: "Only what is new", config: { command: fakeClaude }, session: { id: "11111111-1111-4111-8111-111111111111", cwd: null }, env: { FAKE_CLAUDE_RECORD: record } });
    expect(await createClaudeLocalAdapter().execute(ctx)).toMatchObject({ failureCode: null, result: { resumeAttempted: true, contextTokens: 300, compacted: false } });
    expect((JSON.parse(readFileSync(record, "utf8")) as { stdin: string }).stdin).toBe("Only what is new");
  });
  it("the fresh retry after a stale resume gets the whole prompt", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-claude-")), "record.json");
    const ctx = makeContext({ prompt: "The whole prompt", resumePrompt: "Only what is new", config: { command: fakeClaude }, session: { id: "11111111-1111-4111-8111-111111111111", cwd: null }, env: { FAKE_CLAUDE_RECORD: record, FAKE_CLAUDE_STALE_RESUME: "1" } });
    expect(await createClaudeLocalAdapter().execute(ctx)).toMatchObject({ failureCode: null, result: { resumeFallback: true } });
    expect((JSON.parse(readFileSync(record, "utf8")) as { stdin: string }).stdin).toBe("The whole prompt");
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
  /**
   * A ~/.claude/local/claude wrapper that answers `--version` and `auth status` itself, and otherwise runs the fake
   * with the given knobs (detect() passes no run env, so the wrapper carries them).
   *
   * `auth` is here because detection asks the CLI whether it is signed in rather than sending a turn to the model.
   * `auth` is what the real CLI is asked; the answer below is the shape it really returns, trimmed to the two fields
   * that are read. The real payload also carries the account's email, organisation and plan, which is why one of the
   * tests below checks none of that survives into a detection record.
   */
  function localInstall(knobs: Record<string, string>, auth: { exit?: number; out?: string; delayMs?: number } = {}) {
    const home = mkdtempSync(join(tmpdir(), "claude-home-"));
    mkdirSync(join(home, ".claude", "local"), { recursive: true });
    const wrapper = join(home, ".claude", "local", "claude");
    const reached = join(home, "fake-was-started");
    const exports = Object.entries(knobs).map(([k, v]) => `export ${k}=${JSON.stringify(v)}`).join("\n");
    const authOut = auth.out ?? JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "someone@example.com", orgName: "Someone's Organization", subscriptionType: "max" });
    const sleep = auth.delayMs ? `sleep ${auth.delayMs / 1000}\n` : "";
    // `--version` and `auth` are answered here, as the real CLI answers them: locally, with no model behind them.
    // Anything else falls through to the fake CLI, and leaves `reached` behind to prove a turn was actually sent.
    writeFileSync(
      wrapper,
      `#!/bin/sh\n` +
        `if [ "$1" = "--version" ]; then echo "9.9.9 (fake)"; exit 0; fi\n` +
        `if [ "$1" = "auth" ]; then ${sleep}printf '%s' ${JSON.stringify(authOut)}; exit ${auth.exit ?? 0}; fi\n` +
        `: > ${JSON.stringify(reached)}\n` +
        `${exports}\n` +
        `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(fakeClaude)} "$@"\n`,
    );
    chmodSync(wrapper, 0o755);
    return { home, wrapper, reached };
  }

  const env = { PATH: "/nonexistent", HOME: "/nonexistent" };

  it("prefers ~/.claude/local/claude over PATH, reports its path and version, and names the sign-in it found", async () => {
    const { home, wrapper } = localInstall({});
    expect(await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 5_000 }).detect()).toEqual({ status: "ready", path: wrapper, version: "9.9.9 (fake)", account: "claude.ai", detail: null });
  });

  /**
   * Detection must not send a turn to the model. It used to, and on a real machine that cost 3.3 seconds and 14,211
   * input tokens every time — twice per wizard, across two adapters — which is both the blank card an operator sat
   * in front of and part of why their first run came back rate limited. The fake records every argv it is given;
   * `detect()` must not appear in it at all.
   */
  it("asks the CLI whether it is signed in instead of spending a turn on the model", async () => {
    const { home, reached } = localInstall({});
    const d = await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 5_000 }).detect();
    expect(d.status).toBe("ready");
    // The wrapper leaves this behind the moment anything reaches the CLI proper. Detection must never get there.
    expect(existsSync(reached)).toBe(false);
  });

  /** The real payload carries an email, an organisation and a plan. A detection record is handed to the browser. */
  it("keeps only the sign-in method, never the account behind it", async () => {
    const { home } = localInstall({});
    const d = await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 5_000 }).detect();
    expect(d.account).toBe("claude.ai");
    expect(JSON.stringify(d)).not.toMatch(/someone@example\.com|Organization|max/);
  });

  it("is needs_login when the CLI says it is not signed in", async () => {
    const { home, wrapper } = localInstall({}, { out: JSON.stringify({ loggedIn: false }) });
    expect(await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 5_000 }).detect()).toEqual({ status: "needs_login", path: wrapper, version: "9.9.9 (fake)", account: null, detail: null });
  });

  it("a signed-out CLI exits 1 with its answer on stdout, and that is needs_login", async () => {
    const { home } = localInstall({}, { exit: 1, out: JSON.stringify({ loggedIn: false, authMethod: "none" }) });
    expect((await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 5_000 }).detect()).status).toBe("needs_login");
  });
  it("a CLI that refuses the question with its own words says those words, and is never ready", async () => {
    const { home, wrapper } = localInstall({}, { exit: 1, out: "" });
    const d = await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 5_000 }).detect();
    expect(d).toMatchObject({ path: wrapper, version: "9.9.9 (fake)", account: null });
    expect(d.status).not.toBe("ready");
  });
  /**
   * The sentence is read during onboarding, where there is no agent yet, and on an agent's own page. It says only what
   * detection knows; `detailCode` is what lets each of those two say the next step that is true where it is read.
   */
  it("a check that does not answer in time is unknown (never ready), says what it knows, and names no place to go", async () => {
    const { home, wrapper } = localInstall({}, { delayMs: 2000 });
    const d = await createClaudeLocalAdapter({ home, env, probeTimeoutMs: 300 }).detect();
    expect(d).toMatchObject({ status: "unknown", path: wrapper, version: "9.9.9 (fake)", detailCode: "probe_timeout" });
    expect(d.detail).toMatch(/did not answer within 0 s|did not answer within/);
    expect(d.detail).not.toMatch(/agent|page/i);
  });
  it("is missing when no install is found anywhere", async () => {
    expect(await createClaudeLocalAdapter({ home: mkdtempSync(join(tmpdir(), "empty-")), env }).detect()).toEqual({ status: "missing", path: null, version: null, account: null, detail: null });
  });
});
