import { ClaudeLoginCode, ClaudeLoginSession, DetectedHarness, DetectedHarnessKind, DetectedHarnessList } from "../../src/api/instance";

const harness = {
  kind: "claude_local" as const,
  label: "Claude Code",
  binary: "claude",
  status: "ready" as const,
  path: "/usr/local/bin/claude",
  version: "2.1.269",
  account: "a@b.c",
  detail: null,
  adapter: true,
  install: "npm install -g @anthropic-ai/claude-code",
  apiKeyEnv: "ANTHROPIC_API_KEY",
  models: [{ id: "sonnet", detail: "Balanced." }, { id: "opus", detail: "" }, { id: "haiku", detail: "" }],
  defaultModel: "sonnet",
  fields: [],
};

describe("DetectedHarness schemas", () => {
  it("accepts a detected harness and a null recommendation", () => {
    expect(DetectedHarness.parse(harness)).toEqual(harness);
    expect(DetectedHarnessList.parse({ items: [harness], recommended: null }).recommended).toBeNull();
  });

  it("rejects an unknown kind", () => {
    expect(DetectedHarness.safeParse({ ...harness, kind: "hermes" }).success).toBe(false);
  });

  it("carries the coding agents that have no adapter yet, so detection can report them", () => {
    expect(DetectedHarnessKind.options).toEqual(["claude_local", "codex_local", "opencode_local", "gemini_local", "cursor", "process", "http", "fake"]);
  });
});

describe("Claude sign-in schemas", () => {
  it("accepts a live session and rejects a short code", () => {
    expect(ClaudeLoginSession.parse({ id: "11111111-1111-7111-8111-111111111111", status: "waiting_for_code", url: "https://claude.ai/oauth/authorize?x=1", error: null }).status).toBe("waiting_for_code");
    expect(ClaudeLoginCode.safeParse({ code: "short" }).success).toBe(false);
    expect(ClaudeLoginCode.parse({ code: "  abcdefghij  " }).code).toBe("abcdefghij");
  });
});
