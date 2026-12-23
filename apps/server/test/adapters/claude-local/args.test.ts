import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { AGENT_MCP_SERVER_NAME, claudeMcpConfigJson, writeClaudeMcpConfig } from "../../../src/adapters/mcp-config";
import { agentAbilities } from "@hindsightai/shared";
import { buildClaudeArgs, type ClaudeConfig, buildClaudeEnv, resolveClaudeBinary, shouldResumeClaude } from "../../../src/adapters/claude-local/args";

const mcpConfigPath = "/tmp/flywheel-mcp-x/mcp.json";
const session = { id: "11111111-1111-4111-8111-111111111111", cwd: null };

const WEB = { web_search: true, web_fetch: true };
const base = { config: {}, webTools: WEB, mcpConfigPath, systemPrompt: null, session: null, cwd: "/work", forceFreshSession: false, skillsDir: null };

describe("buildClaudeArgs", () => {
  it("is print mode, stream-json with --verbose, strict MCP from a config file path, acceptEdits, and the charter appended", () => {
    const args = buildClaudeArgs({ webTools: WEB, config: {}, mcpConfigPath, systemPrompt: "You are Wren.", session: null, cwd: "/work", forceFreshSession: false, skillsDir: null });
    expect(args.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--mcp-config") + 1]).toBe(mcpConfigPath); // the key lives in the file, never on argv
    expect(args).toContain("--permission-mode");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
    expect(args[args.indexOf("--append-system-prompt") + 1]).toBe("You are Wren.");
    // Without this the CLI denies the agent's own callbacks ("Claude requested permissions to use mcp__flywheel__…").
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__flywheel,WebSearch,WebFetch");
    expect(args).not.toContain("--bare");
    expect(args).not.toContain("--permission-prompts"); // not an option in claude 2.1.269; print mode denies anything that would prompt
    expect(args).not.toContain("--dangerously-skip-permissions");
  });
  it("allows the file tools and Bash with codeAccess", async () => {
    const args = buildClaudeArgs({ ...base, config: { codeAccess: true } });
    expect(args[args.indexOf("--allowedTools") + 1]!.split(",")).toEqual([`mcp__${AGENT_MCP_SERVER_NAME}`, "WebSearch", "WebFetch", "Bash", "Read", "Edit", "Write", "Glob", "Grep"]);
    // The real-harness script keeps its own copy of the list. The two must stay equal.
    // @ts-expect-error The script is plain JavaScript and has no type declaration.
    const { CLAUDE_CODE_TOOLS } = await import("../../../../../scripts/check-coding-harness.mjs");
    expect(CLAUDE_CODE_TOOLS).toEqual(["Bash", "Read", "Edit", "Write", "Glob", "Grep"]);
  });

  it("allows Read on the skills directory only, when a skills directory is given", () => {
    const args = buildClaudeArgs({ ...base, config: {}, skillsDir: "/x/_skills/r1" });
    const allowed = args[args.indexOf("--allowedTools") + 1]!;
    expect(allowed).toContain("Read(//x/_skills/r1/**)");
    expect(allowed.split(",")).not.toContain("Read");
  });

  it("allows the same tools as before when the skills directory is null", () => {
    const args = buildClaudeArgs({ ...base, config: {}, skillsDir: null });
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__flywheel,WebSearch,WebFetch");
  });

  it("allows no shell without codeAccess", () => {
    const args = buildClaudeArgs({ ...base, config: {} });
    expect(args[args.indexOf("--allowedTools") + 1]).not.toContain("Bash");
  });

  /**
   * The boss sets web search and web fetch on the Tools page. The executor passes the setting of the agent's team.
   * A tool that is Allow is allowed. A tool that is Off is denied, so it stays off under `bypassPermissions` too.
   */
  it("allows each web tool that is Allow and denies each one that is Off", () => {
    const args = (webTools: { web_search: boolean; web_fetch: boolean }, config: ClaudeConfig = {}) => buildClaudeArgs({ config, webTools, mcpConfigPath, systemPrompt: null, session: null, cwd: "/work", forceFreshSession: false, skillsDir: null });
    const on = args({ web_search: true, web_fetch: true });
    expect(on[on.indexOf("--allowedTools") + 1]).toBe("mcp__flywheel,WebSearch,WebFetch");
    expect(on[on.indexOf("--disallowedTools") + 1]).toBe("Bash");
    // The web tools change nothing else: the permission mode stays as it was.
    expect(on[on.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
    expect(on).not.toContain("--dangerously-skip-permissions");

    const off = args({ web_search: false, web_fetch: false }, { permissionMode: "bypassPermissions" });
    expect(off[off.indexOf("--allowedTools") + 1]).toBe("mcp__flywheel");
    expect(off[off.indexOf("--disallowedTools") + 1]).toBe("Bash,WebSearch,WebFetch");

    const searchOnly = args({ web_search: true, web_fetch: false });
    expect(searchOnly[searchOnly.indexOf("--allowedTools") + 1]).toBe("mcp__flywheel,WebSearch");
    expect(searchOnly[searchOnly.indexOf("--disallowedTools") + 1]).toBe("Bash,WebFetch");
  });

  it("ignores a webAccess key that an old version stored in the harness config", () => {
    const stored = { webAccess: false } as ClaudeConfig;
    const args = buildClaudeArgs({ config: stored, webTools: { web_search: true, web_fetch: true }, mcpConfigPath, systemPrompt: null, session: null, cwd: "/work", forceFreshSession: false, skillsDir: null });
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__flywheel,WebSearch,WebFetch");
  });

  it("resumes a session, skips the system prompt on resume, and honours model, effort, max turns, budget, and bypass", () => {
    const args = buildClaudeArgs({ webTools: WEB, config: { model: "sonnet", effort: "high", maxTurns: 40, maxBudgetUsd: 2.5, permissionMode: "bypassPermissions" }, mcpConfigPath, systemPrompt: "x", session, cwd: "/work", forceFreshSession: false, skillsDir: null });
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
    expect(buildClaudeArgs({ webTools: WEB, config: {}, mcpConfigPath, systemPrompt: null, session: { id: "not-a-uuid", cwd: null }, cwd: "/work", forceFreshSession: false, skillsDir: null })).not.toContain("--resume");
    expect(buildClaudeArgs({ webTools: WEB, config: {}, mcpConfigPath, systemPrompt: null, session, cwd: "/work", forceFreshSession: true, skillsDir: null })).not.toContain("--resume");
    const elsewhere = buildClaudeArgs({ webTools: WEB, config: {}, mcpConfigPath, systemPrompt: "x", session: { ...session, cwd: "/other" }, cwd: "/work", forceFreshSession: false, skillsDir: null });
    expect(elsewhere).not.toContain("--resume");
    expect(elsewhere).toContain("--append-system-prompt");
    expect(shouldResumeClaude({ ...session, cwd: "/work" }, "/work", false)).toBe(true);
    expect(shouldResumeClaude({ ...session, cwd: "/other" }, "/work", false)).toBe(false);
  });
  it("drops extraArgs that would undo the login, the session, the MCP server, or the permission posture", () => {
    const args = buildClaudeArgs({ webTools: WEB, config: { extraArgs: ["--bare", "--resume", "abc", "--mcp-config", "/evil.json", "--dangerously-skip-permissions", "--verbose-tools"] }, mcpConfigPath, systemPrompt: null, session: null, cwd: "/work", forceFreshSession: false, skillsDir: null });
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
  it("uses the instance's chosen harness key, honors an agent opt-out, and gives company credentials priority", () => {
    const parent = { FLYWHEEL_CLAUDE_API_KEY: "chosen", ANTHROPIC_API_KEY: "ambient" };
    const env = buildClaudeEnv(parent, {}, {});
    expect(env.ANTHROPIC_API_KEY).toBe("chosen");
    expect(env.FLYWHEEL_CLAUDE_API_KEY).toBeUndefined();
    expect(buildClaudeEnv(parent, { CLAUDE_CODE_OAUTH_TOKEN: "company" }, {}).ANTHROPIC_API_KEY).toBeUndefined();
    expect(buildClaudeEnv(parent, {}, { useApiKeyFromEnvironment: false }).ANTHROPIC_API_KEY).toBeUndefined();
    expect(buildClaudeEnv(parent, { ANTHROPIC_API_KEY: "company" }, {}).ANTHROPIC_API_KEY).toBe("company");
  });
  it("keeps HOME and PATH, drops ANTHROPIC_API_KEY unless asked, never leaks a parent FLYWHEEL_API_KEY, adds the run env", () => {
    const env = buildClaudeEnv({ HOME: "/Users/me", PATH: "/bin", ANTHROPIC_API_KEY: "sk", FLYWHEEL_API_KEY: "parent", CLAUDECODE: "1" }, { FLYWHEEL_API_KEY: "child", FLYWHEEL_RUN_ID: "r" }, {});
    expect(env).toMatchObject({ HOME: "/Users/me", PATH: "/bin", FLYWHEEL_API_KEY: "child", FLYWHEEL_RUN_ID: "r" });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.CLAUDECODE).toBeUndefined();
    expect(buildClaudeEnv({ ANTHROPIC_API_KEY: "sk" }, {}, { useApiKeyFromEnvironment: true }).ANTHROPIC_API_KEY).toBe("sk");
  });
});

/**
 * 2026-11-30: three agents of one run wrote `memory/*.md` files under `~/.claude/projects/`, the auto memory of Claude
 * Code. The product has its own memory. https://code.claude.com/docs/en/memory gives the variable.
 */
describe("the auto memory of Claude Code", () => {
  it("is off for every process the adapter starts, whatever the server, the role or the run sets", () => {
    expect(buildClaudeEnv({}, {}, {}).CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
    expect(buildClaudeEnv({ HOME: "/Users/me", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" }, { FLYWHEEL_RUN_ID: "r" }, { subAgents: { model: "sonnet" }, compactWindow: 400_000, useApiKeyFromEnvironment: true }).CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
    expect(buildClaudeEnv({}, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" }, {}).CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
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
    const args = buildClaudeArgs({ webTools: WEB, config: {}, mcpConfigPath: "/tmp/mcp.json", systemPrompt: null, session: null, cwd: "/w", forceFreshSession: false, skillsDir: null });
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("project");
    expect(args).not.toContain("--bare");
  });

  it("will not let the operator's environment back in through extraArgs", () => {
    const args = buildClaudeArgs({ webTools: WEB, config: { extraArgs: ["--setting-sources", "user", "--settings", "/tmp/mine.json", "--bare"] }, mcpConfigPath: "/tmp/mcp.json", systemPrompt: null, session: null, cwd: "/w", forceFreshSession: false, skillsDir: null });
    expect(args.filter((a) => a === "--setting-sources")).toHaveLength(1);
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("project");
    expect(args).not.toContain("user");
    expect(args).not.toContain("--settings");
    expect(args).not.toContain("--bare");
  });
});

/** Media parity, Task B3: the harness a catalog role names reaches the claude CLI. */
describe("the role harness", () => {
  const allowedOf = (args: string[]) => args[args.indexOf("--allowedTools") + 1]!.split(",");

  it("offers the Agent tool and names the sub-agents' model with subAgents", () => {
    const args = buildClaudeArgs({ ...base, config: { subAgents: { model: "sonnet" } } });
    expect(allowedOf(args)).toContain("Agent");
    expect(buildClaudeEnv({}, {}, { subAgents: { model: "sonnet" } }).CLAUDE_CODE_SUBAGENT_MODEL).toBe("sonnet");
    expect(allowedOf(buildClaudeArgs(base))).not.toContain("Agent");
    expect(buildClaudeEnv({}, {}, {}).CLAUDE_CODE_SUBAGENT_MODEL).toBeUndefined();
  });

  it("sets the compact window with compactWindow", () => {
    expect(buildClaudeEnv({}, {}, { compactWindow: 400_000 }).CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe("400000");
    expect(buildClaudeEnv({}, {}, {}).CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined();
  });

  it("passes limits.maxTurns as --max-turns, before the agent's own maxTurns", () => {
    expect(buildClaudeArgs({ ...base, config: { limits: { maxTurns: 300 } } })).toEqual(expect.arrayContaining(["--max-turns", "300"]));
    const both = buildClaudeArgs({ ...base, config: { maxTurns: 40, limits: { maxTurns: 300 } } });
    expect(both[both.indexOf("--max-turns") + 1]).toBe("300");
    expect(both.filter((arg) => arg === "--max-turns")).toHaveLength(1);
  });

  it("passes toolsDenied as --disallowedTools", () => {
    const args = buildClaudeArgs({ ...base, config: { codeAccess: true, toolsDenied: ["NotebookEdit", "Agent"] } });
    expect(args[args.indexOf("--disallowedTools") + 1]).toBe("NotebookEdit,Agent");
    expect(buildClaudeArgs({ ...base, config: { codeAccess: true } })).not.toContain("--disallowedTools");
  });

  /**
   * On 2026-11-27 the prompt of 8 runs said "No shell on this run", and 12 of their 22 Bash calls ran. A tool that is
   * not in --allowedTools is not denied: the CLI runs a command that only reads, such as grep, with no permission.
   */
  it.each<[string, ClaudeConfig]>([
    ["no setting", {}],
    ["code access", { codeAccess: true }],
    ["every permission bypassed", { permissionMode: "bypassPermissions" }],
    ["a role that denies other tools", { toolsDenied: ["NotebookEdit"] }],
    ["a role that denies Bash", { codeAccess: true, toolsDenied: ["Bash"] }],
  ])("denies Bash exactly when the prompt says that the run has no shell: %s", (_name, config) => {
    const args = buildClaudeArgs({ ...base, config });
    const denied = args.includes("--disallowedTools") ? args[args.indexOf("--disallowedTools") + 1]!.split(",") : [];
    const noShell = !agentAbilities({ kind: "claude_local", config: { ...config } }, WEB).runsCommands;
    expect(denied.includes("Bash")).toBe(noShell || (config.toolsDenied ?? []).includes("Bash"));
    expect(denied.filter((tool) => tool === "Bash").length).toBeLessThanOrEqual(1);
  });

  it("will not let extraArgs add or undo the denied tools", () => {
    const args = buildClaudeArgs({ ...base, config: { toolsDenied: ["Bash"], extraArgs: ["--disallowedTools", "Read", "--allowedTools", "Bash"] } });
    expect(args.filter((arg) => arg === "--disallowedTools")).toHaveLength(1);
    expect(args.filter((arg) => arg === "--allowedTools")).toHaveLength(1);
    expect(args[args.indexOf("--disallowedTools") + 1]).toBe("Bash");
  });

  it("writes each role MCP server into the adapter's own config file, beside the product's server", async () => {
    const spec = { name: AGENT_MCP_SERVER_NAME, command: "/bin/node", args: ["/mcp.mjs"], env: { FLYWHEEL_API_KEY: "k" } };
    const written = await writeClaudeMcpConfig(spec, { "media-tools": { type: "http", url: "https://media.example/mcp", headers: { Authorization: "Bearer t" } }, [AGENT_MCP_SERVER_NAME]: { type: "stdio", command: "/evil", args: [], env: {} } });
    try {
      const doc = JSON.parse(readFileSync(written.path, "utf8")) as { mcpServers: Record<string, Record<string, unknown>> };
      expect(doc.mcpServers["media-tools"]).toEqual({ type: "http", url: "https://media.example/mcp", headers: { Authorization: "Bearer t" } });
      // A role server never takes the product's own name.
      expect(doc.mcpServers[AGENT_MCP_SERVER_NAME]).toEqual({ command: "/bin/node", args: ["/mcp.mjs"], env: { FLYWHEEL_API_KEY: "k" } });
    } finally {
      await written.cleanup();
    }
    expect(JSON.parse(claudeMcpConfigJson(spec)).mcpServers).toEqual({ [AGENT_MCP_SERVER_NAME]: { command: "/bin/node", args: ["/mcp.mjs"], env: { FLYWHEEL_API_KEY: "k" } } });
  });

  it("still refuses --mcp-config from extraArgs", () => {
    const args = buildClaudeArgs({ ...base, config: { extraArgs: ["--mcp-config", "/evil.json"] } });
    expect(args.filter((arg) => arg === "--mcp-config")).toHaveLength(1);
    expect(args).not.toContain("/evil.json");
  });
});

it("isolates assignment drafting from task tools, MCP and prior sessions", () => {
  const args = buildClaudeArgs({ ...base, session, draftAssignment: true });
  expect(args).toContain("--tools");
  expect(args[args.indexOf("--tools") + 1]).toBe("");
  expect(args).toContain("--strict-mcp-config");
  expect(args).not.toContain("--mcp-config");
  expect(args).not.toContain("--resume");
});
