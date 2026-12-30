import type { DetectedHarnessDetailCode, DetectedHarnessKind, DetectedHarnessStatus, EnvironmentDriver, EnvironmentTest, HarnessConfigField, RunUsage, HarnessModel, WebToolAccess } from "@hindsightai/shared";
import type { ExecutionBackend } from "../environments/backend";
import type { RoleMcpServer } from "./mcp-config";

/** What the server hands an adapter for one run. Nothing here is persisted by the adapter. */
export interface AdapterExecutionContext {
  runId: string;
  companyId: string;
  agent: { id: string; slug: string; name: string; harness: string };
  task: { id: string; identifier: string; title: string } | null;
  /** The whole prompt the agent sees; the charter goes to `systemPrompt` where the harness has one. */
  prompt: string;
  /**
   * The message for a resumed session: it leaves out the skills, documents and comments the session already
   * holds. Absent when the executor has nothing to leave out. A fresh session always gets `prompt`, and so does the
   * fresh retry after a stale resume.
   */
  resumePrompt?: string | undefined;
  systemPrompt: string | null;
  config: Record<string, unknown>;
  /** Flywheel identity for the child: FLYWHEEL_API_URL, FLYWHEEL_API_KEY, FLYWHEEL_COMPANY_ID, FLYWHEEL_AGENT_ID, FLYWHEEL_RUN_ID, FLYWHEEL_TASK_ID, FLYWHEEL_WAKE_REASON. */
  env: Record<string, string>;
  /** The MCP server the harness should load (absolute command and args; the env above is passed to it). */
  mcp: { name: string; command: string; args: string[]; env: Record<string, string> };
  /**
   * Media parity, Task B3: the MCP servers the agent's catalog role names, by connection, resolved by the executor.
   * An adapter writes them into its own MCP config. Left out when the role names none.
   */
  roleMcp?: Record<string, RoleMcpServer> | undefined;
  /**
   * A previous session on this (agent, task), when the harness supports resuming. `systemPromptChanged` is true when
   * the charter differs from the one the session last received, so a resume carries it again (run six).
   */
  session: { id: string; cwd: string | null; systemPromptChanged?: boolean } | null;
  /**
   * Where this run works unless its own configuration names somewhere else. Resolved by the executor so no adapter
   * has to decide, because the one that decided for itself fell back to the server's own directory and put an agent
   * inside the product's source tree. An adapter reads `config.cwd ?? ctx.defaultCwd` and never `process.cwd()`.
   */
  defaultCwd: string;
  /**
   * The one directory in this company that every task can read and write, where work product crosses.
   *
   * Each task works in its own directory, which is right for scratch and wrong for output: an agent built a PDF
   * on one task and could not read it on the next. Null when the run has no company directory to share.
   */
  sharedDir: string | null;
  forceFreshSession: boolean;
  /**
   * The absolute directory that holds this run's skill files, one subdirectory per skill. Null when the prompt carries
   * the skill bodies. A harness that cannot read files by default must allow reads of this directory.
   */
  skillsDir: string | null;
  /**
   * Which web tools this run has: web search and web fetch. The executor reads the setting of the agent's team from
   * the Tools page. An adapter whose harness can switch a web tool off must leave out each tool that is false.
   */
  webTools: WebToolAccess;
  /** Where this run's commands go. The `local` backend is a process on this machine; the others are not. */
  exec: ExecutionBackend;
  signal: AbortSignal;
  onLog(stream: "stdout" | "stderr", chunk: string): Promise<void>;
  onEvent(kind: "assistant" | "tool_use" | "tool_result" | "system" | "usage" | "adapter", data: Record<string, unknown>): Promise<void>;
  onProcessStarted(pid: number | null): Promise<void>;
  onSession(sessionId: string, model: string | null): Promise<void>;
}

/**
 * What an adapter can report, plus one the executor reports on an adapter's behalf: `environment_unavailable`
 * is raised before `adapter.execute` is ever called, when the place the run was given will not answer. It is
 * here because `failed()` is the only way to build a `FinalizeResult`, and building that literal by hand at the
 * one call site would be a second shape of the same thing.
 *
 * This union is narrower than the shared `FailureCode`: `deadline`, `orphaned` and `watchdog_killed` are the
 * runtime's own verdicts and are never an adapter's.
 */
export type AdapterFailureCode = "adapter_failed" | "auth_required" | "provider_quota" | "transient_upstream" | "environment_unavailable" | "configuration" | "model_access" | "setup_invalid" | "max_turns" | "cancelled";

export interface AdapterExecutionResult {
  exitCode: number | null;
  signal: string | null;
  /** Null for a run that produced no provider work (bootstrap failure). */
  usage: RunUsage | null;
  /** Reported cost in cents; null when the harness does not price (codex). */
  costCents: number | null;
  summary: string | null;
  sessionId: string | null;
  failureCode: AdapterFailureCode | null;
  failureMessage: string | null;
  retryNotBefore: Date | null;
  /** The adapter's own record of the attempt, kept in runs.result. */
  result: Record<string, unknown>;
}

export interface EnvironmentTestContext {
  env?: Record<string, string>;
  config: Record<string, unknown>;
  timeoutMs: number;
}

export interface AdapterDetection {
  status: DetectedHarnessStatus;
  path: string | null;
  version: string | null;
  /** The signed-in account when the CLI reports one. */
  account: string | null;
  /** One sentence for the UI when the status needs one (why it is `unknown`, what the login probe said). */
  detail?: string | null;
  /** What the sentence is about, so each surface can add the next step that is true where it is read. */
  detailCode?: DetectedHarnessDetailCode | null;
}

/**
 * The sign-in probe ran out of time. Both local CLIs answer with this, and their answer is read in two places — the
 * onboarding wizard, where there is no agent yet, and an agent's own page — so the sentence says only what detection
 * knows and names no place to go; `detailCode` is what lets each reader add the step that is true for it.
 */
export const probeTimedOut = (probeTimeoutMs: number): Required<Pick<AdapterDetection, "detail" | "detailCode">> => ({
  detail: `Installed, but the sign-in check did not answer within ${Math.round(probeTimeoutMs / 1000)} s.`,
  detailCode: "probe_timeout",
});

export interface AdapterModule {
  kind: DetectedHarnessKind;
  label: string;
  description: string;
  /**
   * The drivers this harness can run under. `claude_local` and `codex_local` are `["local"]` until the
   * agent-runtime images put their CLI on a sandbox's PATH (P4b); `http` is `["local"]` because an environment is
   * a claim about where work is contained and an http harness's work is never here in the first place, so
   * offering it a sandbox would read as containment and be none; `process` runs anywhere there is a shell.
   */
  drivers: readonly EnvironmentDriver[];
  /**
   * Can this harness change code in a repository? True only when its adapter passes the coding contract. Every
   * kind with `coding: true` (the fake harness aside, which is a test harness) is in `CODING_HARNESS_KINDS`.
   */
  coding: boolean;
  /**
   * True when the agent of this harness reads a file at an absolute path. The skills section then lists each skill
   * by its file.
   */
  skillFiles: boolean;
  /** What the binary probe says; harnesses with nothing to probe answer ready. */
  binary: string | null;
  /** Public npm package whose release channel the adapter trusts. */
  releasePackage?: string;
  install: string | null;
  apiKeyEnv: string | null;
  detect(config?: Record<string, unknown>): Promise<AdapterDetection>;
  /** Can this agent run with this config at all? False refuses its wakes with no_harness instead of failing a run. */
  isConfigured(config: Record<string, unknown>): boolean;
  getConfigSchema(models?: HarnessModel[]): HarnessConfigField[];
  detectModel(config: Record<string, unknown>): Promise<string | null>;
  /** The caller supplies the executable and effective child environment for this account and runtime. */
  discoverModels?(input: { path: string; env: NodeJS.ProcessEnv }): Promise<{
    models: HarnessModel[]; source: "cli" | "cache" | "builtin"; observedAt?: string;
  }>;
  listModels?(config: Record<string, unknown>): Promise<HarnessModel[]>;
  /** The model this harness recommends. The registry reports it rather than guessing from the list's order. */
  defaultModel?: string;
  execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult>;
  testEnvironment(ctx: EnvironmentTestContext): Promise<EnvironmentTest>;
}

export const summarizeChecks = (harness: string, checks: EnvironmentTest["checks"]): EnvironmentTest => ({
  harness,
  status: checks.some((c) => c.level === "error") ? "fail" : checks.some((c) => c.level === "warn") ? "warn" : "pass",
  checks,
  testedAt: new Date().toISOString(),
});

export const failed = (code: AdapterFailureCode, message: string, extra: Partial<AdapterExecutionResult> = {}): AdapterExecutionResult => ({
  exitCode: null, signal: null, usage: null, costCents: null, summary: null, sessionId: null, failureCode: code, failureMessage: message, retryNotBefore: null, result: { error: message }, ...extra,
});
