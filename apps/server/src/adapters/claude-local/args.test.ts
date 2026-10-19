import { buildClaudeArgs, buildClaudeEnv } from "./args";

const mcp = { name: "hindsight_os", command: "/usr/bin/node", args: ["/x/hos-agent-mcp.mjs"], env: { HOS_API_KEY: "k" } };

describe("buildClaudeArgs", () => {
  it("is print mode, stream-json with --verbose, strict MCP from a JSON string, acceptEdits, and the charter appended", () => {
    const args = buildClaudeArgs({ config: {}, mcp, systemPrompt: "You are Wren.", session: null, forceFreshSession: false });
    expect(args.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--mcp-config") + 1]).toBe(JSON.stringify({ mcpServers: { hindsight_os: { command: "/usr/bin/node", args: ["/x/hos-agent-mcp.mjs"], env: { HOS_API_KEY: "k" } } } }));
    expect(args).toContain("--permission-mode");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
    expect(args[args.indexOf("--append-system-prompt") + 1]).toBe("You are Wren.");
    expect(args).not.toContain("--bare");
    expect(args).not.toContain("--permission-prompts"); // not an option in claude 2.1.269; print mode denies anything that would prompt
    expect(args).not.toContain("--dangerously-skip-permissions");
  });
  it("resumes a session, skips the system prompt on resume, and honours model, effort, max turns, budget, and bypass", () => {
    const args = buildClaudeArgs({ config: { model: "sonnet", effort: "high", maxTurns: 40, maxBudgetUsd: 2.5, permissionMode: "bypassPermissions" }, mcp, systemPrompt: "x", session: { id: "11111111-1111-4111-8111-111111111111", cwd: null }, forceFreshSession: false });
    expect(args[args.indexOf("--resume") + 1]).toBe("11111111-1111-4111-8111-111111111111");
    expect(args).not.toContain("--append-system-prompt");
    expect(args[args.indexOf("--model") + 1]).toBe("sonnet");
    expect(args[args.indexOf("--effort") + 1]).toBe("high");
    expect(args[args.indexOf("--max-turns") + 1]).toBe("40");
    expect(args[args.indexOf("--max-budget-usd") + 1]).toBe("2.5");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("bypassPermissions");
    expect(args).toContain("--dangerously-skip-permissions");
  });
  it("ignores a non-UUID session id and a forced fresh session", () => {
    expect(buildClaudeArgs({ config: {}, mcp, systemPrompt: null, session: { id: "not-a-uuid", cwd: null }, forceFreshSession: false })).not.toContain("--resume");
    expect(buildClaudeArgs({ config: {}, mcp, systemPrompt: null, session: { id: "11111111-1111-4111-8111-111111111111", cwd: null }, forceFreshSession: true })).not.toContain("--resume");
  });
});

describe("buildClaudeEnv", () => {
  it("keeps HOME and PATH, drops ANTHROPIC_API_KEY unless asked, never leaks a parent HOS_API_KEY, adds the run env", () => {
    const env = buildClaudeEnv({ HOME: "/Users/me", PATH: "/bin", ANTHROPIC_API_KEY: "sk", HOS_API_KEY: "parent", CLAUDECODE: "1" }, { HOS_API_KEY: "child", HOS_RUN_ID: "r" }, {});
    expect(env).toMatchObject({ HOME: "/Users/me", PATH: "/bin", HOS_API_KEY: "child", HOS_RUN_ID: "r" });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.CLAUDECODE).toBeUndefined();
    expect(buildClaudeEnv({ ANTHROPIC_API_KEY: "sk" }, {}, { useApiKeyFromEnvironment: true }).ANTHROPIC_API_KEY).toBe("sk");
  });
});
