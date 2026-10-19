import type { AdapterExecutionContext } from "../contract";
import { claudeMcpConfigJson } from "../mcp-config";
import { childEnvironment } from "../spawn";

export interface ClaudeConfig {
  command?: string;
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  permissionMode?: "acceptEdits" | "bypassPermissions" | "dontAsk" | "plan";
  maxTurns?: number;
  maxBudgetUsd?: number;
  cwd?: string;
  useApiKeyFromEnvironment?: boolean;
  extraArgs?: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Verified against `claude --help` 2.1.269 (Library facts). Print mode reads the prompt from stdin; stream-json needs
 * --verbose; in print mode anything that would prompt is denied (there is no --permission-prompts option in 2.1.269);
 * --strict-mcp-config keeps the user's own MCP servers out of the agent's run. Never --bare (it disables the user's login).
 */
export function buildClaudeArgs(input: { config: ClaudeConfig; mcp: AdapterExecutionContext["mcp"]; systemPrompt: string | null; session: AdapterExecutionContext["session"]; forceFreshSession: boolean }): string[] {
  const { config } = input;
  const args = ["-p", "--output-format", "stream-json", "--verbose"];
  const resume = !input.forceFreshSession && input.session && UUID.test(input.session.id);
  if (resume) args.push("--resume", input.session!.id);
  const mode = config.permissionMode ?? "acceptEdits";
  args.push("--permission-mode", mode);
  if (mode === "bypassPermissions") args.push("--dangerously-skip-permissions");
  if (config.model) args.push("--model", config.model);
  if (config.effort) args.push("--effort", config.effort);
  if (config.maxTurns && config.maxTurns > 0) args.push("--max-turns", String(config.maxTurns));
  if (config.maxBudgetUsd && config.maxBudgetUsd > 0) args.push("--max-budget-usd", String(config.maxBudgetUsd));
  // Paperclip skips the system prompt on resume to save tokens (execute.ts:871-876); the conversation already has it.
  if (input.systemPrompt && !resume) args.push("--append-system-prompt", input.systemPrompt);
  args.push("--mcp-config", claudeMcpConfigJson(input.mcp), "--strict-mcp-config");
  if (Array.isArray(config.extraArgs)) args.push(...config.extraArgs.filter((a): a is string => typeof a === "string"));
  return args;
}

/**
 * The allowlisted part of the user's shell environment (login, keychain, PATH; never the server's own variables, so a
 * parent HOS_API_KEY or CLAUDECODE cannot leak in) minus ANTHROPIC_API_KEY unless the config opts into key auth, plus
 * the run's identity.
 */
export function buildClaudeEnv(parent: NodeJS.ProcessEnv, runEnv: Record<string, string>, config: ClaudeConfig): Record<string, string> {
  const env = childEnvironment({}, parent);
  if (!config.useApiKeyFromEnvironment) delete env.ANTHROPIC_API_KEY;
  return { ...env, ...runEnv };
}
