import type { AdapterExecutionContext } from "../contract";
import { CODEX_DENIED_ARGS, CODEX_DENIED_CONFIG_KEYS, filterExtraArgs } from "../extra-args";
import { codexMcpOverrides } from "../mcp-config";
import { CODEX_DEFAULT_REASONING_EFFORT } from "./models";

export interface CodexConfig {
  command?: string;
  model?: string;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  /**
   * Whether the shell may reach the network: downloads, checksums of what it downloaded, package installs.
   *
   * `workspace-write` gives a shell with no outbound DNS, so every fetch dies on "Could not resolve host". Two
   * companies stopped on it. The only sandbox that already allowed the network was `danger-full-access`, which
   * also drops every write protection, so reaching one file meant handing over the machine.
   *
   * A missing key means true. On 2026-11-21 every shell command on the VM failed with "bwrap: loopback: Failed
   * RTM_NEWADDR". With the network off, Codex starts each command in a new network namespace. That server forbids
   * the loopback step, so no command starts. The person decided on 2026-11-21 that the network is on by default.
   * Only `false`, which a person sets, turns it off.
   */
  networkAccess?: boolean;
  bypassApprovalsAndSandbox?: boolean;
  reasoningEffort?: "low" | "medium" | "high";
  /** The role's effort as a catalog install writes it, for every harness. `reasoningEffort` wins over it. */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  cwd?: string;
  extraArgs?: string[];
}

/** A shell startup check shared by worker recovery and host setup. */
export function codexSandboxProbeArgs(sandbox: "workspace-write" | "read-only", networkAccess: boolean): string[] {
  const args = ["sandbox", "-c", `sandbox_mode=${JSON.stringify(sandbox)}`];
  if (sandbox === "workspace-write") args.push("-c", `sandbox_workspace_write.network_access=${networkAccess}`);
  return [...args, "--", "/bin/pwd"];
}

/** Resume only in the same cwd; the thread's files live there. Decides the argv and whether the charter leads the prompt. */
export function shouldResumeCodex(session: AdapterExecutionContext["session"], cwd: string, forceFreshSession: boolean): boolean {
  return !forceFreshSession && session !== null && (session.cwd === null || session.cwd === cwd);
}

/**
 * Verified against `codex exec --help` 0.145.0. The top-level `-a` flag is not forwarded by `exec` (it answers
 * "unexpected argument '-a'"), so approvals are switched off through the `approval_policy` config override instead.
 *
 * `--ignore-user-config` on every run is this adapter's `--strict-mcp-config`: the operator's `$CODEX_HOME/config.toml`
 * is their own workspace, and an agent hired here must not inherit it. Its help text is exact about the trade — "Do not
 * load `$CODEX_HOME/config.toml`; auth still uses `CODEX_HOME`" — so the sign-in the operator already made still works
 * while the file's contents stop reaching the run. It was added after a first run on a real machine failed with "The
 * 'gpt-5.5' model is not supported when using Codex with a ChatGPT account": nothing in Flywheel had chosen that
 * model, line 1 of the operator's own config had, and the stall sentence sent them to an agent page whose Model field
 * was empty. The same file also carried personal MCP servers and hook trust state, so one flag closes three leaks:
 * `model`, `mcp_servers.*`, and `[hooks.state]` (a hook without its persisted trust does not run, and the flag that
 * would force it is denied below). Everything this adapter needs is passed as an explicit flag or `-c` override, which
 * are read from argv and so survive the flag.
 */
export function buildCodexArgs(input: { config: CodexConfig; mcp: AdapterExecutionContext["mcp"]; cwd: string; sharedDir?: string | null; session: AdapterExecutionContext["session"]; forceFreshSession: boolean }): string[] {
  const { config } = input;
  const args = ["exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "-C", input.cwd, "-c", 'approval_policy="never"'];
  if (input.mcp.env.FLYWHEEL_LOOKBACK_RUN === "1")
    args.push("-c", "features.shell_tool=false", "-c", 'web_search="disabled"', "-c", "features.multi_agent=false");
  if (config.bypassApprovalsAndSandbox) args.push("--dangerously-bypass-approvals-and-sandbox");
  else {
    const sandbox = config.sandbox ?? "workspace-write";
    args.push("-s", sandbox);
    // Verified against codex-cli 0.145.0: without this, `curl https://example.com` answers "Could not resolve
    // host"; with it, 200. It only means anything inside `workspace-write`, which is the sandbox it names.
    // A missing key means true: see `networkAccess` above.
    if (config.networkAccess !== false && sandbox === "workspace-write") args.push("-c", "sandbox_workspace_write.network_access=true");
    /*
     * The company's shared directory, writable beside this task's own.
     *
     * `workspace-write` roots writes at the cwd, which is this task's directory, so an agent that built a file
     * on one task could not write or read it on the next. Verified against codex-cli 0.145.0: without this the
     * write is refused and the file does not appear; with it the file is written and read back.
     */
    if (input.sharedDir && sandbox === "workspace-write") args.push("-c", `sandbox_workspace_write.writable_roots=${JSON.stringify([input.sharedDir])}`);
  }
  if (config.model) args.push("-m", config.model);
  // The agent's own effort wins, then the role's effort from the catalog. Codex has no level above high.
  // Else the model's default from models.ts, so `gpt-6-astra` runs at medium.
  const roleEffort = config.effort === "xhigh" || config.effort === "max" ? "high" : config.effort;
  const effort = config.reasoningEffort ?? roleEffort ?? (config.model ? CODEX_DEFAULT_REASONING_EFFORT[config.model] : undefined);
  if (effort) args.push("-c", `model_reasoning_effort="${effort}"`);
  args.push(...codexMcpOverrides(input.mcp));
  args.push(...filterExtraArgs(config.extraArgs, CODEX_DENIED_ARGS, { configFlags: ["-c", "--config"], deniedConfigKeys: CODEX_DENIED_CONFIG_KEYS }));
  if (shouldResumeCodex(input.session, input.cwd, input.forceFreshSession)) args.push("resume", input.session!.id);
  args.push("-");
  return args;
}
