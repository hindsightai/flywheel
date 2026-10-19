import type { AdapterExecutionContext } from "../contract";
import { codexMcpOverrides } from "../mcp-config";

export interface CodexConfig {
  command?: string;
  model?: string;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  bypassApprovalsAndSandbox?: boolean;
  reasoningEffort?: "low" | "medium" | "high";
  cwd?: string;
  extraArgs?: string[];
}

/**
 * Verified against `codex exec --help` 0.145.0. The top-level `-a` flag is not forwarded by `exec` (it answers
 * "unexpected argument '-a'"), so approvals are switched off through the `approval_policy` config override instead.
 */
export function buildCodexArgs(input: { config: CodexConfig; mcp: AdapterExecutionContext["mcp"]; cwd: string; session: AdapterExecutionContext["session"]; forceFreshSession: boolean }): string[] {
  const { config } = input;
  const args = ["exec", "--json", "--skip-git-repo-check", "-C", input.cwd, "-c", 'approval_policy="never"'];
  if (config.bypassApprovalsAndSandbox) args.push("--dangerously-bypass-approvals-and-sandbox");
  else args.push("-s", config.sandbox ?? "workspace-write");
  if (config.model) args.push("-m", config.model);
  if (config.reasoningEffort) args.push("-c", `model_reasoning_effort="${config.reasoningEffort}"`);
  args.push(...codexMcpOverrides(input.mcp));
  if (Array.isArray(config.extraArgs)) args.push(...config.extraArgs.filter((a): a is string => typeof a === "string"));
  // Resume only in the same cwd (Paperclip codex execute.ts:1098-1101); the thread's files live there.
  if (!input.forceFreshSession && input.session && (input.session.cwd === null || input.session.cwd === input.cwd)) args.push("resume", input.session.id);
  args.push("-");
  return args;
}
