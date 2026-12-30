import type { AdapterExecutionContext, AdapterModule } from "../contract";
import { failed, probeTimedOut, summarizeChecks } from "../contract";
import { writeClaudeMcpConfig } from "../mcp-config";
import { execHarness, spawnWithStreams, type SpawnResult } from "../spawn";
import { withChangedCharter } from "../charter";
import { buildClaudeArgs, buildClaudeEnv, resolveClaudeBinary, shouldResumeClaude, type ClaudeBinaryOptions, type ClaudeConfig } from "./args";
import { discoverClaudeModels } from "./discovery";
import { createClaudeStreamParser, type ClaudeParseResult } from "./parse";

/** The version and the sign-in of the CLI. `execHarness` starts a `.cmd` shim on Windows, which `execFile` will not. */
const run = execHarness;
/**
 * The models this CLI runs, with no invented descriptions.
 *
 * `detail` stays empty until somebody who knows writes one. A sentence guessed here would read as the
 * product's advice about which model to spend money on.
 */
export const CLAUDE_MODELS = [{ id: "fable", detail: "" }, { id: "opus", detail: "" }, { id: "sonnet", detail: "" }, { id: "haiku", detail: "" }];

/** What a hire runs on unless somebody picks otherwise. */
export const CLAUDE_DEFAULT_MODEL = "opus";
const DEFAULT_PROBE_TIMEOUT_MS = 15_000;

export interface ClaudeLocalOptions extends ClaudeBinaryOptions {
  /** detect()'s hello probe deadline (default 15 s); tests shorten it. */
  probeTimeoutMs?: number | undefined;
}

/**
 * One short print-mode turn with no tools; shared by detect() (login state) and testEnvironment(). --strict-mcp-config
 * with no --mcp-config keeps the user's own MCP servers from loading (the trial run spent 20 s on them, 0 ms on the API).
 */
/**
 * Is Claude Code signed in? `claude auth status --json` answers in about a tenth of a second and costs nothing.
 *
 * Same reason as the codex adapter's: `detect()` used to answer this by sending a real turn to the model, which the
 * wizard does twice, across two adapters, before the operator's CEO has done anything. Detection should not spend
 * somebody's quota. `testEnvironment()` still sends a real turn, because that is the operator asking whether a real
 * run works.
 *
 * Only the sign-in method is kept. That payload also carries the account's email, organisation and plan, and none of
 * those belong in a detection record that is handed to the browser and written into onboarding state.
 */
function loggedOutIn(stdout: string | undefined): boolean {
  try {
    return (JSON.parse(stdout ?? "") as { loggedIn?: unknown }).loggedIn === false;
  } catch {
    return false;
  }
}

async function claudeAuthStatus(path: string, timeoutMs: number, config: ClaudeConfig): Promise<{ state: "ready" | "needs_login" | "unknown"; account: string | null; detail: string | null }> {
  try {
    const res = await run(path, ["auth", "status", "--json"], { timeout: timeoutMs, env: buildClaudeEnv(process.env, {}, config) });
    const parsed = JSON.parse(res.stdout) as { loggedIn?: unknown; authMethod?: unknown };
    if (typeof parsed.loggedIn !== "boolean") return { state: "unknown", account: null, detail: null };
    if (!parsed.loggedIn) return { state: "needs_login", account: null, detail: null };
    const method = typeof parsed.authMethod === "string" && parsed.authMethod ? parsed.authMethod : null;
    return { state: "ready", account: method, detail: null };
  } catch (err) {
    const e = err as { killed?: boolean; signal?: string | null; stdout?: string; stderr?: string };
    // Killed, or output that is not the JSON this asked for (an older CLI without the subcommand). Neither says the
    // operator is signed out, so neither may claim it; unknown is never `ready` either.
    if (e.killed || e.signal) return { state: "unknown", account: null, detail: null };
    // Signed out, the CLI exits 1 and still prints its answer.
    if (loggedOutIn(e.stdout)) return { state: "needs_login", account: null, detail: null };
    const text = `${e.stderr ?? ""}`.trim();
    return /not (?:logged|signed) in|please run \/login|login reached its time limit/i.test(text) ? { state: "needs_login", account: null, detail: text } : { state: "unknown", account: null, detail: null };
  }
}

async function helloProbe(path: string, config: ClaudeConfig, timeoutMs: number, env: Record<string, string>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let out = "";
  const r = await spawnWithStreams({ command: path, args: ["-p", "--output-format", "stream-json", "--verbose", "--max-turns", "1", "--no-session-persistence", "--tools", "", "--permission-mode", "dontAsk", "--strict-mcp-config"], stdin: "Respond with hello.", cwd: process.cwd(), env: buildClaudeEnv(process.env, env, config), signal: controller.signal, onStdout: async (c) => { out += c; }, onStderr: async () => {}, onSpawn: async () => {} });
  clearTimeout(timer);
  const parser = createClaudeStreamParser(() => {});
  parser.feed(out);
  return { ...parser.result(), timedOut: r.aborted };
}

/** "none" is the CLI's word for the user's own login; anything else names where an API key came from. */
const describeAuth = (apiKeySource: string | null) => (apiKeySource && apiKeySource !== "none" ? apiKeySource : "login");

export function createClaudeLocalAdapter(options: ClaudeLocalOptions = {}): AdapterModule {
  const binary = (config: ClaudeConfig) => resolveClaudeBinary(config, options);
  const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;

  /** A resume sends only what the session does not hold, and the charter when it changed. A fresh session gets the whole prompt. */
  function messageFor(ctx: AdapterExecutionContext, resume: boolean): string {
    if (!resume) return ctx.prompt;
    const prompt = ctx.resumePrompt ?? ctx.prompt;
    return ctx.session?.systemPromptChanged ? withChangedCharter(ctx.systemPrompt, prompt) : prompt;
  }

  /** One spawn of the CLI; the stale-session fallback in execute() may call it twice. */
  async function runOnce(ctx: AdapterExecutionContext, config: ClaudeConfig, path: string, cwd: string, mcpConfigPath: string, forceFreshSession: boolean): Promise<{ r: SpawnResult; s: ClaudeParseResult }> {
    const parser = createClaudeStreamParser((kind, data) => void ctx.onEvent(kind, data));
    let sessionAnnounced = false;
    const r = await spawnWithStreams({
      command: path,
      args: buildClaudeArgs({ lookback: ctx.env.FLYWHEEL_LOOKBACK_RUN === "1", config, webTools: ctx.webTools, mcpConfigPath, systemPrompt: ctx.systemPrompt, session: ctx.session, cwd, forceFreshSession, skillsDir: ctx.skillsDir }),
      // A resumed session gets no system prompt. A changed charter goes in the message instead (run six).
      stdin: messageFor(ctx, shouldResumeClaude(ctx.session, cwd, forceFreshSession)),
      cwd,
      env: buildClaudeEnv(process.env, ctx.env, config),
      signal: ctx.signal,
      graceMs: 5_000,
      onStdout: async (chunk) => {
        await ctx.onLog("stdout", chunk);
        parser.feed(chunk);
        const s = parser.result();
        // Hook records (system/hook_started) carry the session id before init names the model; announce once both are known.
        if (s.sessionId && s.model && !sessionAnnounced) {
          sessionAnnounced = true;
          await ctx.onSession(s.sessionId, s.model);
        }
      },
      onStderr: (chunk) => ctx.onLog("stderr", chunk),
      onSpawn: (pid) => ctx.onProcessStarted(pid),
    });
    const s = parser.result();
    if (s.sessionId && !sessionAnnounced) await ctx.onSession(s.sessionId, s.model);
    return { r, s };
  }

  return {
    kind: "claude_local",
    label: "Claude Code",
    description: "Runs the claude CLI on this machine with your existing login.",
    /** Local only until the agent-runtime images put the claude CLI on a sandbox's PATH (P4b). */
    drivers: ["local"],
    coding: true,
    skillFiles: true,
    binary: "claude",
    releasePackage: "@anthropic-ai/claude-code",
    install: "npm install -g @anthropic-ai/claude-code",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    /**
     * missing: not installed (config, ~/.claude/local, PATH); needs_login: the hello probe answers "Not logged in"; unknown:
     * the probe did not answer in time, which says nothing about sign-in, so it is neither `ready` (the registry would
     * recommend it) nor `needs_login` (the page would say run `claude login`); ready otherwise. The path and version
     * are reported so the UI shows which install answered. The registry caches the answer for 60 s.
     */
    async detect(config = {}) {
      const path = binary(config);
      if (!path) return { status: "missing", path: null, version: null, account: null, detail: null };
      let version: string | null = null;
      try {
        version = (await run(path, ["--version"], { timeout: 10_000 })).stdout.trim();
      } catch {
        version = null;
      }
      const login = await claudeAuthStatus(path, probeTimeoutMs, config);
      if (login.state === "unknown") return { status: "unknown", path, version, account: null, ...probeTimedOut(probeTimeoutMs) };
      if (login.state === "needs_login") return { status: "needs_login", path, version, account: null, detail: login.detail };
      return { status: "ready", path, version, account: login.account, detail: null };
    },
    isConfigured(config) {
      return binary(config as ClaudeConfig) !== null;
    },
    getConfigSchema(models = CLAUDE_MODELS) {
      return [
        { key: "model", label: "Model", type: "select", options: models.map((m) => ({ label: m.id, value: m.id })), hint: "An alias or a full model id; empty uses the CLI's default." },
        { key: "permissionMode", label: "Permissions", type: "select", options: [{ label: "Accept edits (default)", value: "acceptEdits" }, { label: "Bypass all permission checks", value: "bypassPermissions" }, { label: "Plan only", value: "plan" }], default: "acceptEdits", hint: "Prompts are never shown; anything that would ask is denied unless bypassed." },
        { key: "codeAccess", label: "Can change code", type: "toggle", default: false, hint: "Run commands and edit files. Off by default: a shell can reach anything this machine can." },
        { key: "effort", label: "Effort", type: "select", options: ["low", "medium", "high", "xhigh", "max"].map((e) => ({ label: e, value: e })) },
        { key: "maxTurns", label: "Max turns per run", type: "number", default: 0, hint: "0 means the CLI's default." },
        { key: "maxBudgetUsd", label: "Max spend per run (USD)", type: "number", default: 0 },
        { key: "cwd", label: "Working directory", type: "text", hint: "Where the agent runs; its files live here." },
        { key: "useApiKeyFromEnvironment", label: "Use the server's Anthropic API key", type: "toggle", default: Boolean(process.env.FLYWHEEL_CLAUDE_API_KEY), hint: "Uses the Claude key saved during setup, or ANTHROPIC_API_KEY from the server environment." },
      ];
    },
    async detectModel(config) {
      return typeof config.model === "string" && config.model ? config.model : null;
    },
    defaultModel: CLAUDE_DEFAULT_MODEL,
    discoverModels(input) {
      return discoverClaudeModels(input, probeTimeoutMs, CLAUDE_MODELS);
    },
    async listModels() {
      return CLAUDE_MODELS;
    },
    async execute(ctx) {
      const config = ctx.config as ClaudeConfig;
      const path = binary(config);
      if (!path) return failed("configuration", "The claude CLI is not installed (not in the harness config, not at ~/.claude/local/claude, not on PATH)");
      const cwd = typeof config.cwd === "string" && config.cwd ? config.cwd : ctx.defaultCwd;
      const mcpConfig = await writeClaudeMcpConfig(ctx.mcp, ctx.roleMcp ?? {});
      try {
        const resumed = shouldResumeClaude(ctx.session, cwd, ctx.forceFreshSession);
        let attempt = await runOnce(ctx, config, path, cwd, mcpConfig.path, ctx.forceFreshSession);
        let resumeFallback = false;
        // A session the CLI no longer has: `--resume` exits non-zero with stderr only and no record. Once more, fresh; the
        // executor replaces the stored session with the new one (or drops it when this fails too).
        if (resumed && !ctx.signal.aborted && !attempt.r.spawnError && attempt.r.exitCode !== 0 && attempt.s.records === 0) {
          resumeFallback = true;
          await ctx.onEvent("adapter", { phase: "resume_fallback", sessionId: ctx.session!.id, exitCode: attempt.r.exitCode });
          attempt = await runOnce(ctx, config, path, cwd, mcpConfig.path, true);
        }
        const { r, s } = attempt;
        if (r.spawnError) return failed("adapter_failed", r.spawnError);
        if (ctx.signal.aborted) return failed("cancelled", "Cancelled", { signal: r.signal, sessionId: s.sessionId, usage: s.usage, costCents: s.costCents });
        const base = { exitCode: r.exitCode, signal: r.signal, usage: s.usage, costCents: s.costCents, summary: s.summary, sessionId: s.sessionId, result: { ...(s.providerResetAt ? { providerResetAt: s.providerResetAt } : {}), terminal: s.terminal, numTurns: s.numTurns, model: s.model, apiKeySource: s.apiKeySource, resumeAttempted: resumed, resumeFallback, contextTokens: s.contextTokens, compacted: s.compacted } };
        // A result record with is_error:false does not make a non-zero exit a success: the CLI said something went wrong after it.
        const abnormalExit = (r.exitCode !== null && r.exitCode !== 0) || (r.exitCode === null && !s.terminal);
        if (s.isError || abnormalExit) {
          const code = s.failureCode ?? "adapter_failed";
          const message = s.failureMessage ?? (s.terminal ? `claude exited with code ${r.exitCode ?? r.signal} after reporting its result` : `claude exited with code ${r.exitCode ?? r.signal}`);
          return { ...base, failureCode: code, failureMessage: message, retryNotBefore: s.retryNotBefore };
        }
        return { ...base, failureCode: null, failureMessage: null, retryNotBefore: null };
      } finally {
        await mcpConfig.cleanup();
      }
    },
    async testEnvironment({ config, timeoutMs, env = {} }) {
      const checks = [];
      const path = binary(config as ClaudeConfig);
      if (!path) return summarizeChecks("claude_local", [{ code: "claude_command_unresolvable", level: "error", message: "The claude CLI is not installed or not on PATH.", hint: "Install Claude Code, then sign in with `claude login`." }]);
      checks.push({ code: "claude_command_resolvable", level: "info" as const, message: `Found ${path}` });
      const s = await helloProbe(path, config as ClaudeConfig, timeoutMs, env);
      if (s.timedOut) checks.push({ code: "claude_hello_probe_timed_out", level: "error" as const, message: `No answer within ${Math.round(timeoutMs / 1000)}s.` });
      else if (s.failureCode === "auth_required") checks.push({ code: "claude_login_required", level: "error" as const, message: "Claude Code is not signed in.", hint: "Run `claude login` in a terminal, then test again." });
      else if (s.failureCode === "provider_quota") checks.push({ code: "claude_usage_limited", level: "warn" as const, message: s.failureMessage ?? "Usage limit reached." });
      else if (s.isError || !s.terminal) checks.push({ code: "claude_hello_probe_failed", level: "error" as const, message: s.failureMessage ?? "The probe failed." });
      else checks.push({ code: "claude_hello_probe_passed", level: "info" as const, message: `Signed in (${describeAuth(s.apiKeySource)}); model ${s.model ?? "default"}.` });
      return summarizeChecks("claude_local", checks);
    },
  };
}
