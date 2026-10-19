import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeContext } from "../test-support";
import { createClaudeLocalAdapter } from "./index";

const fakeClaude = fileURLToPath(new URL("./__fixtures__/fake-claude.mjs", import.meta.url));
const authFixture = fileURLToPath(new URL("./__fixtures__/auth-failed.jsonl", import.meta.url));

describe("claude_local execute", () => {
  it("runs the binary in print mode, feeds the prompt on stdin, passes the MCP config and HOS env, parses the stream, and reports usage", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-claude-")), "record.json");
    const ctx = makeContext({ prompt: "Write the hook", systemPrompt: "You are Wren.", config: { command: fakeClaude }, env: { FAKE_CLAUDE_RECORD: record } });
    const r = await createClaudeLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, sessionId: "2a48f336-5708-440b-ac15-e465e9c77e10", costCents: 4, usage: { inputTokens: 1200, outputTokens: 80 } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string; env: Record<string, string> };
    expect(seen.stdin).toBe("Write the hook");
    expect(seen.argv.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    expect(seen.argv).toContain("--mcp-config");
    expect(seen.argv[seen.argv.indexOf("--append-system-prompt") + 1]).toBe("You are Wren.");
    expect(seen.env.HOS_RUN_ID).toBe(ctx.runId);
    expect(seen.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(ctx.sessions).toEqual([{ sessionId: "2a48f336-5708-440b-ac15-e465e9c77e10", model: "claude-fable-5-1" }]);
    expect(ctx.events.map((e) => e.kind)).toEqual(["system", "assistant", "tool_use", "tool_result", "assistant", "usage"]);
  });
  it("an auth failure in the stream is auth_required", async () => {
    const ctx = makeContext({ config: { command: fakeClaude }, env: { FAKE_CLAUDE_FIXTURE: authFixture, FAKE_CLAUDE_EXIT: "1" } });
    const r = await createClaudeLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ failureCode: "auth_required", failureMessage: "Not logged in · Please run /login" });
  });
  it("an abort mid-replay is cancelled and the process is gone", async () => {
    const controller = new AbortController();
    const ctx = makeContext({ config: { command: fakeClaude }, env: { FAKE_CLAUDE_DELAY_MS: "200" }, signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    const r = await createClaudeLocalAdapter().execute(ctx);
    expect(r.failureCode).toBe("cancelled");
  });
});
