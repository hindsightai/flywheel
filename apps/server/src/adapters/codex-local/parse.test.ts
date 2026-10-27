import { readFileSync } from "node:fs";
import { createCodexStreamParser, unwrapCodexError } from "./parse";

const fixture = readFileSync(new URL("./__fixtures__/events.jsonl", import.meta.url), "utf8");

describe("codex JSONL parser", () => {
  it("reads the thread id, the last agent message, tool items, and the usage triple with cache hits taken out of input", () => {
    const events: [string, Record<string, unknown>][] = [];
    const p = createCodexStreamParser((kind, data) => events.push([kind, data]));
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    const r = p.result();
    expect(r.sessionId).toBe("01a153c1-ec55-7c11-a90e-fb0eda657b1c");
    expect(r.summary).toBe("Posted the hook as a comment.");
    expect(r.usage).toEqual({ inputTokens: 1200, outputTokens: 80, cachedInputTokens: 300, cacheWriteTokens: 0, model: null, provider: "openai", billing: null });
    expect(r.started).toBe(true);
    expect(r.terminal).toBe(true);
    expect(r.failureCode).toBeNull();
    expect(events.map((e) => e[0])).toEqual(["system", "tool_use", "tool_result", "tool_use", "tool_result", "assistant", "usage"]);
    expect(events[1]![1]).toMatchObject({ tool: "command_execution", input: "cat README.md" });
    expect(events[3]![1]).toMatchObject({ tool: "comment_on_task" });
  });

  /**
   * The model was hardcoded null here, so every Codex run reached `priceUsage` unpriceable and a Codex-only
   * company could never trip its budget cap: one walk counted 26 Claude runs at $70.16 and ignored 153 Codex
   * runs. Codex's own stream never says which model ran, so the adapter's configured one is the only source.
   */
  it("prices against the model the adapter asked for, which the stream itself never names", () => {
    expect(fixture).not.toContain("model");
    const p = createCodexStreamParser(() => {}, "gpt-5-codex");
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ model: "gpt-5-codex", provider: "openai" });
  });

  /** An operator who left the model empty got the CLI's default, which is a thing nobody here can know. */
  it("leaves the model null when nobody chose one", () => {
    const p = createCodexStreamParser(() => {}, null);
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ model: null });
  });

  /**
   * Codex's stream never says who pays, the same way it never names the model. `codex login status` is the only
   * source, so the adapter passes the billing to the parser beside the model.
   */
  it("takes the billing the adapter learned from the login, because the stream never says", () => {
    expect(fixture).not.toContain("ChatGPT");
    const p = createCodexStreamParser(() => {}, "gpt-5-codex", "subscription");
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ model: "gpt-5-codex", billing: "subscription" });
  });

  it("reports api billing when the login used a key", () => {
    const p = createCodexStreamParser(() => {}, "gpt-5-codex", "api");
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ billing: "api" });
  });

  /** The login check can fail or time out. Then nobody knows who pays, and the run says so. */
  it("leaves the billing null when the login method was not established", () => {
    const p = createCodexStreamParser(() => {}, null, null);
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ billing: null });
  });
  it("handles chunk boundaries inside a line", () => {
    const p = createCodexStreamParser(() => {});
    p.feed('{"type":"thread.started","thr');
    p.feed('ead_id":"t1"}\n');
    expect(p.result().sessionId).toBe("t1");
  });
  it("classifies failures: login → auth_required, rate limit with 'try again at' → provider_quota and a reset time, overloaded → transient, a refused model → setup_invalid, anything else → adapter_failed", () => {
    const err = (line: string) => {
      const p = createCodexStreamParser(() => {});
      p.feed(`${line}\n`);
      return p.result();
    };
    const login = err('{"type":"error","message":"Not logged in. Run `codex login` first."}');
    expect(login).toMatchObject({ terminal: true, failureCode: "auth_required", failureMessage: "Not logged in. Run `codex login` first." });
    const quota = err('{"type":"turn.failed","error":{"message":"You have hit your usage limit. Try again at 7pm (UTC)."}}');
    expect(quota.failureCode).toBe("provider_quota");
    expect(quota.retryNotBefore).not.toBeNull();
    expect(err('{"type":"error","message":"The server is overloaded (503)."}').failureCode).toBe("transient_upstream");
    expect(err('{"type":"error","message":"codex crashed while writing the patch."}').failureCode).toBe("adapter_failed");
    // Worded, with no envelope to read a status from: still the agent's setup, not the moment.
    expect(err('{"type":"turn.failed","error":{"message":"The \'gpt-5.5\' model is not supported when using Codex with a ChatGPT account."}}')).toMatchObject({ failureCode: "setup_invalid", retryNotBefore: null });
  });

  it("unwraps the provider envelope codex puts in `message`: the status classifies the failure and the message inside is what the run keeps", () => {
    const p = createCodexStreamParser(() => {});
    p.feed('{"type":"turn.failed","error":{"message":"{\\"type\\":\\"error\\",\\"status\\":400,\\"error\\":{\\"type\\":\\"invalid_request_error\\",\\"message\\":\\"The \'gpt-5.5\' model is not supported when using Codex with a ChatGPT account.\\"}}"}}\n');
    expect(p.result()).toMatchObject({
      terminal: true,
      failureCode: "setup_invalid",
      failureMessage: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account.",
      retryNotBefore: null,
    });
    expect(unwrapCodexError('{"type":"error","status":429,"error":{"message":"Rate limited."}}')).toEqual({ message: "Rate limited.", status: 429 });
    expect(unwrapCodexError("plain text")).toEqual({ message: "plain text", status: null });
    expect(unwrapCodexError("{not json")).toEqual({ message: "{not json", status: null });
  });
  it("keeps the turn.failed message when error and turn.failed both arrive, and a stream cut after thread.started is started but not terminal", () => {
    const p = createCodexStreamParser(() => {});
    p.feed('{"type":"thread.started","thread_id":"t1"}\n{"type":"item.completed","item":{"id":"item_0","type":"error","message":"Model metadata for `gpt-5.5` not found."}}\n{"type":"turn.started"}\n');
    expect(p.result()).toMatchObject({ started: true, terminal: false, failureCode: null });
    p.feed('{"type":"error","message":"{\\"type\\":\\"error\\",\\"status\\":400}"}\n{"type":"turn.failed","error":{"message":"{\\"type\\":\\"error\\",\\"status\\":400}"}}\n');
    // An envelope with no message inside it: the status still classifies, and the envelope stays the run's record (never a sentence; see runtime/detail).
    expect(p.result()).toMatchObject({ terminal: true, failureCode: "setup_invalid", failureMessage: '{"type":"error","status":400}' });
  });
});
