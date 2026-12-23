import { homedir } from "node:os";
import { join } from "node:path";
import { WEB_TOOLS, type WebTool, type WebToolAccess } from "@hindsightai/shared";
import type { AdapterExecutionContext } from "../contract";
import { CLAUDE_DENIED_ARGS, filterExtraArgs } from "../extra-args";
import { AGENT_MCP_SERVER_NAME } from "../mcp-config";
import { resolveExecutable, resolveOnPath } from "../process";
import { childEnvironment } from "../spawn";

export interface ClaudeConfig {
  command?: string;
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  permissionMode?: "acceptEdits" | "bypassPermissions" | "dontAsk" | "plan";
  /** Whether this agent may change code: `Bash` and the file tools. Off by default. */
  codeAccess?: boolean;
  maxTurns?: number;
  maxBudgetUsd?: number;
  /** From a catalog role: the Agent tool, and the model its sub-agents run on. */
  subAgents?: { model: string };
  /** From a catalog role: CLAUDE_CODE_AUTO_COMPACT_WINDOW, for long builds. */
  compactWindow?: number;
  /** From a catalog role: turns per run, which win over `maxTurns`. The executor holds `timeoutSec`. */
  limits?: { maxTurns?: number; timeoutSec?: number };
  /** From a catalog role: the tools the CLI never offers this agent. */
  toolsDenied?: string[];
  cwd?: string;
  useApiKeyFromEnvironment?: boolean;
  extraArgs?: string[];
}

export interface ClaudeBinaryOptions {
  /** The user's home (default: HOME, then os.homedir()); tests point it at a temp dir. */
  home?: string | undefined;
  /** The environment PATH is read from (default: process.env). */
  env?: NodeJS.ProcessEnv | undefined;
  /** The operating system the lookup runs for (default: process.platform); tests ask for Windows on any machine. */
  platform?: NodeJS.Platform | undefined;
}

/**
 * `config.command` when set; else the user's local install at ~/.claude/local/claude (the `claude` the user actually
 * runs: on the machine the adapter was built on it is 2.1.269 while the npm-global one on PATH is 2.1.218 and rejects
 * the current models); else PATH. Each of the three takes the PATHEXT extensions of Windows, so `claude.exe` and
 * `claude.cmd` are found.
 */
export function resolveClaudeBinary(config: ClaudeConfig, options: ClaudeBinaryOptions = {}): string | null {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  if (config.command) return resolveOnPath(config.command, env, platform);
  const local = resolveExecutable(join(options.home ?? env.HOME ?? homedir(), ".claude", "local", "claude"), env, platform);
  if (local) return local;
  return resolveOnPath("claude", env, platform);
}

/** The name Claude Code gives each web tool. */
const CLAUDE_WEB_TOOLS: Record<WebTool, string> = { web_search: "WebSearch", web_fetch: "WebFetch" };

/** The tools an agent needs to change code. `Bash` runs git and the build; the rest read and write files. */
const CODE_TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Resume only a UUID session recorded in this cwd (or before cwds were recorded); the conversation's files live there. */
export function shouldResumeClaude(session: AdapterExecutionContext["session"], cwd: string, forceFreshSession: boolean): boolean {
  return !forceFreshSession && session !== null && UUID.test(session.id) && (session.cwd === null || session.cwd === cwd);
}

/**
 * Verified against `claude --help` 2.1.269 (Library facts). Print mode reads the prompt from stdin; stream-json needs
 * --verbose; in print mode anything that would prompt is denied (there is no --permission-prompts option in 2.1.269);
 * --strict-mcp-config on every run keeps the user's own MCP servers out of the agent's run (the trial spent 20 s loading
 * them). Never --bare (it disables the user's login). The MCP config is a file path (writeClaudeMcpConfig), never the key on argv.
 */
export function buildClaudeArgs(input: { draftAssignment?: boolean; config: ClaudeConfig; webTools: WebToolAccess; mcpConfigPath: string; systemPrompt: string | null; session: AdapterExecutionContext["session"]; cwd: string; forceFreshSession: boolean; skillsDir: string | null }): string[] {
  const { config } = input;
  const args = ["-p", "--output-format", "stream-json", "--verbose"];
  const resume = !input.draftAssignment && shouldResumeClaude(input.session, input.cwd, input.forceFreshSession);
  if (resume) args.push("--resume", input.session!.id);
  const mode = config.permissionMode ?? "acceptEdits";
  args.push("--permission-mode", mode);
  if (mode === "bypassPermissions") args.push("--dangerously-skip-permissions");
  if (config.model) args.push("--model", config.model);
  if (config.effort) args.push("--effort", config.effort);
  const maxTurns = config.limits?.maxTurns ?? config.maxTurns;
  if (maxTurns && maxTurns > 0) args.push("--max-turns", String(maxTurns));
  if (config.maxBudgetUsd && config.maxBudgetUsd > 0) args.push("--max-budget-usd", String(config.maxBudgetUsd));
  // A resume skips the system prompt to save tokens. The conversation already has it.
  // A changed charter reaches a resumed session in its message instead (adapters/charter.ts).
  if (input.systemPrompt && !resume) args.push("--append-system-prompt", input.systemPrompt);
  // A scope draft is text only. Do not mount task tools, user plugins or custom extra arguments.
  if (input.draftAssignment) return [...args, "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands"];
  // Everything the agent is meant to reach has to be named here: in print mode there is nobody to answer a prompt,
  // so an un-allowed tool is a denied tool, and `acceptEdits` covers file edits alone. A live 2.1.269 run answered
  // "Claude requested permissions to use mcp__flywheel__flywheel_report_progress" and the task never heard from its
  // agent; the server prefix covers every tool the MCP server exposes.
  //
  // The web tools are `WebSearch` and `WebFetch`. The boss sets each one on the Tools page, and the executor passes
  // the setting of the agent's team as `webTools`. A tool that is Allow is named here. A tool that is Off is denied
  // below, so the CLI never offers it.
  //
  // Code access is a switch on the agent. It adds `Bash` and the file tools. `acceptEdits` alone
  // approves file edits, and it asks for each `Bash` command that writes, so the shell has to be named here.
  //
  // Sub-agents are another switch. A catalog role that splits its work names the model, and the Agent tool comes with it.
  //
  // A run's skills are files in one directory (`skillsDir`), and the prompt lists each path. An agent without code
  // access has no `Read` tool, so it could not open them. One rule fixes that: `Read` on that directory and nothing
  // else. The agent still cannot read any other file. The path is absolute, so the rule starts with two slashes.
  // Claude Code 2.1.314 denies the file with the rule `Read(/x/**)`, which has one slash.
  // Only `Read(//x/**)` allows it, and it denies a file outside the directory. Proof: apps/server/eval/skill-files/README.md.
  // An agent with code access already has `Read` on every file. The extra rule does no harm there.
  const allowed = [`mcp__${AGENT_MCP_SERVER_NAME}`, ...WEB_TOOLS.filter((tool) => input.webTools[tool]).map((tool) => CLAUDE_WEB_TOOLS[tool]), ...(config.codeAccess ? CODE_TOOLS : []), ...(config.subAgents ? ["Agent"] : []), ...(input.skillsDir ? [`Read(/${input.skillsDir}/**)`] : [])];
  args.push("--allowedTools", allowed.join(","));
  // The tools the run may never call. The CLI then never offers them, and a denied tool wins over an allowed one.
  // An agent with no code access has no shell, and its prompt says so. A tool that is only left out of the allowed
  // list is not denied: Claude Code 2.1 ran `grep`, `sed` and `wc` for such an agent, because they only read.
  const denied = [...new Set([...(config.codeAccess ? [] : ["Bash"]), ...WEB_TOOLS.filter((tool) => !input.webTools[tool]).map((tool) => CLAUDE_WEB_TOOLS[tool]), ...(config.toolsDenied ?? [])])];
  if (denied.length > 0) args.push("--disallowedTools", denied.join(","));
  args.push("--mcp-config", input.mcpConfigPath, "--strict-mcp-config");
  // `--strict-mcp-config` only covers MCP servers. The operator's own `~/.claude/settings.json` carries
  // `enabledPlugins` and `hooks`, and those loaded on every run: an agent hired to write marketing copy was running
  // this machine's figma, supabase, superpowers, last30days and gitkraken plugins, and firing its session hooks.
  //
  // `--setting-sources project` is the line that matters. It drops the *user* scope — the operator's personal
  // environment, which is theirs and not this agent's — while keeping the project scope, so a repository an agent is
  // deliberately pointed at still gets its own conventions. Verified against claude 2.1.269: no plugin loaded, no
  // hook fired, and `apiKeySource: none` with a successful turn, which is the subscription sign-in still working.
  //
  // Not `--bare`, which would also do it and is denied below: it reads neither OAuth nor the keychain, so it breaks
  // the sign-in the operator already made.
  args.push("--setting-sources", "project");
  args.push(...filterExtraArgs(config.extraArgs, CLAUDE_DENIED_ARGS));
  return args;
}

/**
 * The allowlisted part of the user's shell environment (login, keychain, PATH; never the server's own variables, so a
 * parent FLYWHEEL_API_KEY or CLAUDECODE cannot leak in) minus ANTHROPIC_API_KEY unless the config opts into key auth, plus
 * the run's identity.
 *
 * `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` turns off the auto memory of Claude Code (https://code.claude.com/docs/en/memory,
 * "Enable or disable auto memory"). An agent of the product keeps what it learns in the memory of the product. With
 * auto memory on, three agents of one run wrote `memory/*.md` files under `~/.claude/projects/`, where no other agent
 * and no screen reads them. The variable goes last, so no secret of an organization turns auto memory back on.
 */
export function buildClaudeEnv(parent: NodeJS.ProcessEnv, runEnv: Record<string, string>, config: ClaudeConfig): Record<string, string> {
  const env = childEnvironment({}, parent);
  // Onboarding stores an explicitly chosen harness key separately from a shell or memory-service key.
  const instanceKey = parent.FLYWHEEL_CLAUDE_API_KEY;
  if (instanceKey && config.useApiKeyFromEnvironment !== false) env.ANTHROPIC_API_KEY = instanceKey;
  else if (config.useApiKeyFromEnvironment !== true) delete env.ANTHROPIC_API_KEY;
  if (runEnv.CLAUDE_CODE_OAUTH_TOKEN) delete env.ANTHROPIC_API_KEY;
  // The role harness. The CLI reads both from its environment and has no flag for either.
  const role: Record<string, string> = {
    ...(config.subAgents?.model ? { CLAUDE_CODE_SUBAGENT_MODEL: config.subAgents.model } : {}),
    ...(config.compactWindow && config.compactWindow > 0 ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(config.compactWindow) } : {}),
  };
  return { ...env, ...role, ...runEnv, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
}
