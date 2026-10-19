import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeContext } from "../test-support";
import { createCodexLocalAdapter } from "./index";

const fakeCodex = fileURLToPath(new URL("./__fixtures__/fake-codex.mjs", import.meta.url));
const crashedFixture = fileURLToPath(new URL("./__fixtures__/crashed.jsonl", import.meta.url));

describe("codex_local execute", () => {
  it("runs `exec --json` with the prompt on stdin, passes the MCP overrides and HOS env, announces the thread, and reports usage", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-codex-")), "record.json");
    const ctx = makeContext({ prompt: "Write the hook", systemPrompt: "You are Wren.", config: { command: fakeCodex }, env: { FAKE_CODEX_RECORD: record } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c", costCents: null, summary: "Posted the hook as a comment.", usage: { inputTokens: 1200, outputTokens: 80, cachedInputTokens: 300 }, result: { resumeAttempted: false, resumeFallback: false } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string; env: Record<string, string> };
    expect(seen.argv.slice(0, 3)).toEqual(["exec", "--json", "--skip-git-repo-check"]);
    expect(seen.argv.at(-1)).toBe("-");
    // The run's variables are forwarded by name from the child env; their values (the per-run key) never reach argv.
    expect(seen.argv).toContain(`mcp_servers.hindsight_os.env_vars=[${Object.keys(ctx.env).map((k) => JSON.stringify(k)).join(",")}]`);
    expect(seen.argv.join(" ")).not.toContain(ctx.env.HOS_API_KEY);
    expect(seen.stdin).toBe("You are Wren.\n\nWrite the hook");
    expect(seen.env.HOS_RUN_ID).toBe(ctx.runId);
    expect(seen.env.HOS_API_KEY).toBe(ctx.env.HOS_API_KEY);
    expect(ctx.sessions).toEqual([{ sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c", model: null }]);
    expect(ctx.events.map((e) => e.kind)).toEqual(["system", "tool_use", "tool_result", "tool_use", "tool_result", "assistant", "usage"]);
  });
  it("a non-zero exit after thread.started with no terminal event is a harness crash", async () => {
    const ctx = makeContext({ config: { command: fakeCodex }, env: { FAKE_CODEX_FIXTURE: crashedFixture, FAKE_CODEX_EXIT: "1" } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 1, failureCode: "adapter_failed", failureMessage: "codex exited before completing the turn", sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c" });
  });
  it("a thread codex no longer has (resume exits 1 with stderr only) is retried once fresh, with the charter, and tagged resumeFallback", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-codex-")), "record.json");
    const ctx = makeContext({ systemPrompt: "You are Wren.", prompt: "Write the hook", config: { command: fakeCodex }, session: { id: "thr_gone", cwd: null }, env: { FAKE_CODEX_RECORD: record, FAKE_CODEX_STALE_RESUME: "1" } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c", result: { resumeAttempted: true, resumeFallback: true } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string };
    expect(seen.argv).not.toContain("resume");
    expect(seen.stdin).toBe("You are Wren.\n\nWrite the hook"); // the fresh thread gets the charter again
    expect(ctx.logs.stderr.join("")).toContain("No session found");
    expect(ctx.pids).toHaveLength(2);
  });
  it("a session recorded in another cwd is not resumed, and the charter leads that fresh prompt", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-codex-")), "record.json");
    const ctx = makeContext({ systemPrompt: "You are Wren.", prompt: "Write the hook", config: { command: fakeCodex, cwd: process.cwd() }, session: { id: "thr_1", cwd: "/somewhere/else" }, env: { FAKE_CODEX_RECORD: record } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ failureCode: null, result: { resumeAttempted: false, resumeFallback: false } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string };
    expect(seen.argv).not.toContain("resume");
    expect(seen.stdin).toBe("You are Wren.\n\nWrite the hook");
  });
  it("an abort mid-replay is cancelled", async () => {
    const controller = new AbortController();
    const ctx = makeContext({ config: { command: fakeCodex }, env: { FAKE_CODEX_DELAY_MS: "200" }, signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r.failureCode).toBe("cancelled");
  });
});
