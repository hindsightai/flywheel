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
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c", costCents: null, summary: "Posted the hook as a comment.", usage: { inputTokens: 1200, outputTokens: 80, cachedInputTokens: 300 } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string; env: Record<string, string> };
    expect(seen.argv.slice(0, 3)).toEqual(["exec", "--json", "--skip-git-repo-check"]);
    expect(seen.argv.at(-1)).toBe("-");
    expect(seen.argv).toContain('mcp_servers.hindsight_os.env={' + Object.entries(ctx.env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(",") + "}");
    expect(seen.stdin).toBe("You are Wren.\n\nWrite the hook");
    expect(seen.env.HOS_RUN_ID).toBe(ctx.runId);
    expect(ctx.sessions).toEqual([{ sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c", model: null }]);
    expect(ctx.events.map((e) => e.kind)).toEqual(["system", "tool_use", "tool_result", "tool_use", "tool_result", "assistant", "usage"]);
  });
  it("a non-zero exit after thread.started with no terminal event is a harness crash", async () => {
    const ctx = makeContext({ config: { command: fakeCodex }, env: { FAKE_CODEX_FIXTURE: crashedFixture, FAKE_CODEX_EXIT: "1" } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 1, failureCode: "adapter_failed", failureMessage: "codex exited before completing the turn", sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c" });
  });
  it("an abort mid-replay is cancelled", async () => {
    const controller = new AbortController();
    const ctx = makeContext({ config: { command: fakeCodex }, env: { FAKE_CODEX_DELAY_MS: "200" }, signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r.failureCode).toBe("cancelled");
  });
});
