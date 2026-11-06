import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_MCP_SERVER_NAME } from "../mcp-config";
import { buildClaudeArgs, buildClaudeEnv, resolveClaudeBinary, shouldResumeClaude } from "./args";

const mcpConfigPath = "/tmp/hos-mcp-x/mcp.json";
const session = { id: "11111111-1111-4111-8111-111111111111", cwd: null };

const base = { config: {}, mcpConfigPath, systemPrompt: null, session: null, cwd: "/work", forceFreshSession: false };

describe("buildClaudeArgs", () => {
  it("is print mode, stream-json with --verbose, strict MCP from a config file path, acceptEdits, and the charter appended", () => {
    const args = buildClaudeArgs({ config: {}, mcpConfigPath, systemPrompt: "You are Wren.", session: null, cwd: "/work", forceFreshSession: false });
    expect(args.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--mcp-config") + 1]).toBe(mcpConfigPath); // the key lives in the file, never on argv
    expect(args).toContain("--permission-mode");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
    expect(args[args.indexOf("--append-system-prompt") + 1]).toBe("You are Wren.");
    // Without this the CLI denies the agent's own callbacks ("Claude requested permissions to use mcp__hindsight_os__…").
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__hindsight_os");
    expect(args).not.toContain("--bare");
    expect(args).not.toContain("--permission-prompts"); // not an option in claude 2.1.269; print mode denies anything that would prompt
    expect(args).not.toContain("--dangerously-skip-permissions");
  });
  it("allows the file tools and Bash with codeAccess", async () => {
    const args = buildClaudeArgs({ ...base, config: { codeAccess: true } });
    expect(args[args.indexOf("--allowedTools") + 1]!.split(",")).toEqual([`mcp__${AGENT_MCP_SERVER_NAME}`, "Bash", "Read", "Edit", "Write", "Glob", "Grep"]);
    // The real-harness script keeps its own copy of the list. The two must stay equal.
    // @ts-expect-error The script is plain JavaScript and has no type declaration.
    const { CLAUDE_CODE_TOOLS } = await import("../../../../../scripts/check-coding-harness.mjs");
    expect(CLAUDE_CODE_TOOLS).toEqual(["Bash", "Read", "Edit", "Write", "Glob", "Grep"]);
  });

  it("allows no shell without codeAccess", () => {
    const args = buildClaudeArgs({ ...base, config: {} });
    expect(args[args.indexOf("--allowedTools") + 1]).not.toContain("Bash");
  });

  /**
   * A researcher said it plainly on MARKET-2: "No web access in my run — WebSearch, WebFetch, shell curl and the
   * last30days skill are all permission-gated, so I cannot source a single citable quote or statistic… this needs
   * a run with web permissions granted, not a different assignee."
   *
   * It was right, and until this switch the only way to grant that was `bypassPermissions`, which also hands over
   * the shell. A sentence naming something the operator cannot do is the failure this product exists to prevent.
   */
  it("grants the web only when asked, and only the two read tools", () => {
    const off = buildClaudeArgs({ config: {}, mcpConfigPath, systemPrompt: null, session: null, cwd: "/work", forceFreshSession: false });
    expect(off[off.indexOf("--allowedTools") + 1]).toBe("mcp__hindsight_os");

    const on = buildClaudeArgs({ config: { webAccess: true }, mcpConfigPath, systemPrompt: null, session: null, cwd: "/work", forceFreshSession: false });
    expect(on[on.indexOf("--allowedTools") + 1]).toBe("mcp__hindsight_os,WebSearch,WebFetch");
    // The switch is about reading the web and nothing else: it must not quietly widen the permission mode.
    expect(on[on.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
    expect(on).not.toContain("--dangerously-skip-permissions");
    expect(on.join(" ")).not.toContain("Bash");
  });

  it("resumes a session, skips the system prompt on resume, and honours model, effort, max turns, budget, and bypass", () => {
    const args = buildClaudeArgs({ config: { model: "sonnet", effort: "high", maxTurns: 40, maxBudgetUsd: 2.5, permissionMode: "bypassPermissions" }, mcpConfigPath, systemPrompt: "x", session, cwd: "/work", forceFreshSession: false });
    expect(args[args.indexOf("--resume") + 1]).toBe(session.id);
    expect(args).not.toContain("--append-system-prompt");
    expect(args[args.indexOf("--model") + 1]).toBe("sonnet");
    expect(args[args.indexOf("--effort") + 1]).toBe("high");
    expect(args[args.indexOf("--max-turns") + 1]).toBe("40");
    expect(args[args.indexOf("--max-budget-usd") + 1]).toBe("2.5");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("bypassPermissions");
    expect(args).toContain("--dangerously-skip-permissions");
  });
  it("ignores a non-UUID session id, a forced fresh session, and a session recorded in another cwd (the charter comes back then)", () => {
    expect(buildClaudeArgs({ config: {}, mcpConfigPath, systemPrompt: null, session: { id: "not-a-uuid", cwd: null }, cwd: "/work", forceFreshSession: false })).not.toContain("--resume");
    expect(buildClaudeArgs({ config: {}, mcpConfigPath, systemPrompt: null, session, cwd: "/work", forceFreshSession: true })).not.toContain("--resume");
    const elsewhere = buildClaudeArgs({ config: {}, mcpConfigPath, systemPrompt: "x", session: { ...session, cwd: "/other" }, cwd: "/work", forceFreshSession: false });
    expect(elsewhere).not.toContain("--resume");
    expect(elsewhere).toContain("--append-system-prompt");
    expect(shouldResumeClaude({ ...session, cwd: "/work" }, "/work", false)).toBe(true);
    expect(shouldResumeClaude({ ...session, cwd: "/other" }, "/work", false)).toBe(false);
  });
  it("drops extraArgs that would undo the login, the session, the MCP server, or the permission posture", () => {
    const args = buildClaudeArgs({ config: { extraArgs: ["--bare", "--resume", "abc", "--mcp-config", "/evil.json", "--dangerously-skip-permissions", "--verbose-tools"] }, mcpConfigPath, systemPrompt: null, session: null, cwd: "/work", forceFreshSession: false });
    expect(args.filter((a) => a === "--mcp-config")).toHaveLength(1);
    expect(args).not.toContain("--bare");
    expect(args).not.toContain("--resume");
    expect(args).not.toContain("abc");
    expect(args).not.toContain("/evil.json");
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(args.at(-1)).toBe("--verbose-tools");
  });
});

describe("resolveClaudeBinary", () => {
  it("takes config.command first, then ~/.claude/local/claude, then PATH; missing everywhere is null", () => {
    const home = mkdtempSync(join(tmpdir(), "claude-home-"));
    const bin = mkdtempSync(join(tmpdir(), "claude-path-"));
    const onPath = join(bin, "claude");
    writeFileSync(onPath, "#!/bin/sh\n");
    chmodSync(onPath, 0o755);
    const env = { PATH: bin, HOME: home };
    expect(resolveClaudeBinary({}, { home, env })).toBe(onPath);
    mkdirSync(join(home, ".claude", "local"), { recursive: true });
    const local = join(home, ".claude", "local", "claude");
    writeFileSync(local, "#!/bin/sh\n");
    expect(resolveClaudeBinary({}, { home, env })).toBe(onPath); // present but not executable: not it
    chmodSync(local, 0o755);
    expect(resolveClaudeBinary({}, { home, env })).toBe(local);
    expect(resolveClaudeBinary({ command: onPath }, { home, env })).toBe(onPath);
    expect(resolveClaudeBinary({ command: "nope-not-here" }, { home, env })).toBeNull();
    expect(resolveClaudeBinary({}, { home: mkdtempSync(join(tmpdir(), "empty-")), env: { PATH: "/nonexistent" } })).toBeNull();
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

describe("a key the company chose", () => {
  it("arrives through the run environment and survives, while the server's own key is still dropped", () => {
    const env = buildClaudeEnv({ HOME: "/Users/me", PATH: "/bin", ANTHROPIC_API_KEY: "sk-server" }, { ANTHROPIC_API_KEY: "sk-company", CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-company" }, {});
    expect(env.ANTHROPIC_API_KEY).toBe("sk-company");
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe("sk-ant-oat01-company");
    expect(buildClaudeEnv({ HOME: "/Users/me", ANTHROPIC_API_KEY: "sk-server" }, {}, {}).ANTHROPIC_API_KEY).toBeUndefined();
  });
  /**
   * `--strict-mcp-config` covers MCP servers and nothing else. The operator's own `~/.claude/settings.json` carries
   * `enabledPlugins` and `hooks`, and those were loading on every run — an agent hired to write marketing copy was
   * running this machine's figma, supabase, superpowers and gitkraken plugins, and firing its session hooks. Found
   * in the stored output of a real run, not by a test.
   *
   * The user scope goes; the project scope stays, so a repository an agent is deliberately pointed at keeps its own
   * conventions. `--bare` would also work and is refused, because it reads neither OAuth nor the keychain and would
   * break the sign-in the operator already made.
   */
  it("loads no part of the operator's personal Claude environment, and still keeps their sign-in", () => {
    const args = buildClaudeArgs({ config: {}, mcpConfigPath: "/tmp/mcp.json", systemPrompt: null, session: null, cwd: "/w", forceFreshSession: false });
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("project");
    expect(args).not.toContain("--bare");
  });

  it("will not let the operator's environment back in through extraArgs", () => {
    const args = buildClaudeArgs({ config: { extraArgs: ["--setting-sources", "user", "--settings", "/tmp/mine.json", "--bare"] }, mcpConfigPath: "/tmp/mcp.json", systemPrompt: null, session: null, cwd: "/w", forceFreshSession: false });
    expect(args.filter((a) => a === "--setting-sources")).toHaveLength(1);
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("project");
    expect(args).not.toContain("user");
    expect(args).not.toContain("--settings");
    expect(args).not.toContain("--bare");
  });
});
