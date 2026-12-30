import type { EnvironmentCheck, RunBilling } from "@hindsightai/shared";
import type { AdapterExecutionContext, AdapterModule } from "../contract";
import { failed, probeTimedOut, summarizeChecks } from "../contract";
import { resolveOnPath } from "../process";
import { childEnvironment, execHarness, spawnWithStreams, type SpawnResult } from "../spawn";
import { buildCodexArgs, shouldResumeCodex, type CodexConfig } from "./args";
import { CODEX_DEFAULT_MODEL, CODEX_MODELS } from "./models";
import { discoverCodexModels } from "./discovery";
import { createCodexStreamParser, type CodexParseResult } from "./parse";
import { withChangedCharter } from "../charter";
import { codexHomeOf, createRolloutReader } from "./rollout";

/** The version and the sign-in of the CLI. `execHarness` starts a `.cmd` shim on Windows, which `execFile` will not. */
const run = execHarness;
const DEFAULT_PROBE_TIMEOUT_MS = 15_000;

/**
 * How long a run waits for `codex login status`. It is far shorter than DEFAULT_PROBE_TIMEOUT_MS because the two
 * callers lose different things. The operator reads `detect()`'s answer, and a wrong one sends them to fix
 * something that is not broken, so that call is worth fifteen seconds. A run loses only pricing precision: a
 * check that does not answer in two seconds leaves the billing null, and the run books as it always did. On the
 * longer budget a hanging CLI stalled a measured run for 15,095 ms before its first spawn.
 */
export const BILLING_PROBE_TIMEOUT_MS = 2_000;

/** The allowlisted part of the user's shell environment (so ~/.codex and its login are used untouched; never the server's own FLYWHEEL_*), plus the run's identity. */
export function buildCodexEnv(parent: NodeJS.ProcessEnv, runEnv: Record<string, string>): Record<string, string> {
  const env = childEnvironment(runEnv, parent);
  // codex exec reads CODEX_API_KEY for non-interactive API authentication.
  // The server's OPENAI_API_KEY can belong to embedded Hindsight. Only use a key selected for this harness.
  const key = runEnv.OPENAI_API_KEY ?? runEnv.CODEX_API_KEY ?? parent.CODEX_API_KEY;
  if (key) env.CODEX_API_KEY = key;
  return env;
}

/**
 * Is codex signed in? `codex login status` answers in about a tenth of a second and costs nothing.
 *
 * `detect()` used to answer this by sending a real turn to the model — the same `helloProbe` the Test setup button
 * uses. Measured on a real machine that cost 3.3 seconds and 14,211 input tokens, *per detection*, and the wizard
 * detects twice: once when it opens and once on the Connect a model step. Four model calls across the two adapters
 * before the operator's CEO had done anything. What that looked like was a blank card that sat there long enough to
 * read as broken, and then a first run refused with "exceeded retry limit, last status: 429 Too Many Requests" by an
 * account its owner had barely used.
 *
 * Asking whether a tool is installed and signed in should not spend the operator's quota. The Test setup button still
 * sends a real turn, because there the operator is asking whether a real run works, and that is worth a call.
 *
 * Runs with an explicit API key book usage directly. This probe handles saved logins, using
 * the run's environment so the CLI reads the same CODEX_HOME that will execute the turn.
 *
 * The run passes `--ignore-user-config` (args.ts:44) and this does not, so a `~/.codex/config.toml` that changes
 * the auth method is read here and ignored there. Nobody has confirmed that codex accepts the flag on
 * `login status`, and a flag the CLI rejects would turn every answer into `unknown`. This stays as it is until
 * somebody runs the real CLI and checks.
 */
async function codexLoginStatus(path: string, timeoutMs: number, options: { env?: Record<string, string> | undefined; signal?: AbortSignal | undefined } = {}): Promise<{ state: "ready" | "needs_login" | "unknown"; account: string | null; detail: string | null }> {
  try {
    const res = await run(path, ["login", "status"], { timeout: timeoutMs, ...(options.env ? { env: options.env } : {}), ...(options.signal ? { signal: options.signal } : {}) });
    // Both streams, joined by a newline rather than concatenated. codex 0.145 writes "Logged in using ChatGPT" to
    // **stderr**, so reading stdout alone reports a signed-in machine as signed out — which is what a tidier first
    // version of this did, and only a run against the real CLI showed it. The newline matters for the opposite
    // reason: without it the two streams run together and the account picks up whatever followed.
    const text = [String(res.stdout), String(res.stderr)].filter((part) => part.trim()).join("\n");
    if (/not (?:logged|signed) in/i.test(text)) return { state: "needs_login", account: null, detail: text.trim() };
    if (!/logged in/i.test(text)) return { state: "unknown", account: null, detail: null };
    // "Logged in using ChatGPT" / "Logged in using an API key". The method is worth showing; nothing else here is.
    const line = text.split(/\r?\n/).find((l) => /logged in/i.test(l)) ?? "";
    return { state: "ready", account: line.match(/logged in using ([^\n.]+)/i)?.[1]?.trim() ?? null, detail: null };
  } catch (err) {
    const e = err as { killed?: boolean; signal?: string | null; stdout?: string; stderr?: string };
    // A command that was killed tells us nothing, and "not signed in" is not a safe thing to guess: it sends the
    // operator to fix something that may not be broken. Unknown is the honest answer, and it is never `ready`.
    if (e.killed || e.signal) return { state: "unknown", account: null, detail: null };
    const text = `${e.stdout ?? ""}${e.stderr ?? ""}`.trim();
    return /not (?:logged|signed) in|run .?codex login/i.test(text) ? { state: "needs_login", account: null, detail: text } : { state: "unknown", account: null, detail: null };
  }
}

/**
 * Who pays for this run. `codexLoginStatus` puts the method in `account`: "ChatGPT" is the subscription the
 * operator already bought, and "an API key" is billed per token. `detail` is null on a signed-in machine, so
 * reading it would report nothing for every healthy run. A method this adapter does not know stays null, and
 * pricing then treats the run as it always did.
 *
 * The key is tested first because both tests match a substring and one line can hold both words, as in "an API
 * key on a ChatGPT Team account". Reading that as a subscription prices a real bill at zero, which is the error
 * that costs the operator money.
 */
export const billingOf = (account: string | null): RunBilling | null => (account === null ? null : /api key/i.test(account) ? "api" : /chatgpt/i.test(account) ? "subscription" : null);

async function helloProbe(path: string, timeoutMs: number, env: Record<string, string>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let out = "";
  // `--ignore-user-config` here for the same reason buildCodexArgs passes it, and for one more: a probe that read the
  // operator's config while a run ignored it would answer a different question than the one the operator is asking.
  const r = await spawnWithStreams({ command: path, args: ["exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--ephemeral", "-s", "read-only", "-c", 'approval_policy="never"', "-"], stdin: "Respond with hello.", cwd: process.cwd(), env: buildCodexEnv(process.env, env), signal: controller.signal, abortSignalName: "SIGINT", onStdout: async (c) => { out += c; }, onStderr: async (c) => { out += c; }, onSpawn: async () => {} });
  clearTimeout(timer);
  const parser = createCodexStreamParser(() => {});
  parser.feed(out);
  const s = parser.result();
  if (!s.terminal && r.exitCode !== 0 && !r.aborted) s.failureCode = s.failureCode ?? "adapter_failed";
  return { ...s, timedOut: r.aborted, exitCode: r.exitCode, raw: out };
}

/** The model the operator chose, or null when they left it empty and codex used its own CLI default. */
const modelOf = (config: CodexConfig): string | null => (typeof config.model === "string" && config.model.length > 0 ? config.model : null);

export function createCodexLocalAdapter(options: { probeTimeoutMs?: number | undefined } = {}): AdapterModule {
  const binary = (config: CodexConfig) => resolveOnPath(config.command ?? "codex");
  const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;

  /** One spawn of the CLI; the stale-session fallback in execute() may call it twice. The charter leads the prompt only on a fresh thread (no flag for it in codex exec). */
  async function runOnce(ctx: AdapterExecutionContext, config: CodexConfig, path: string, cwd: string, forceFreshSession: boolean, billing: RunBilling | null): Promise<{ r: SpawnResult; s: CodexParseResult }> {
    // The model the adapter asked for and the login that pays, so the usage it parses can be priced. Codex's
    // stream says neither.
    const rollout = createRolloutReader(codexHomeOf(buildCodexEnv(process.env, ctx.env)));
    const parser = createCodexStreamParser((kind, data) => void ctx.onEvent(kind, data), modelOf(config), billing, (threadId, callId) => rollout.pagesOf(threadId, callId));
    let sessionAnnounced = false;
    const resumed = shouldResumeCodex(ctx.session, cwd, forceFreshSession);
    // The charter leads a new thread. A resumed thread gets it again only when it changed (run six).
    // A resumed thread gets only what it does not hold yet.
    const resumePrompt = ctx.resumePrompt ?? ctx.prompt;
    const prompt = !resumed ? (ctx.systemPrompt ? `${ctx.systemPrompt}\n\n${ctx.prompt}` : ctx.prompt) : ctx.session?.systemPromptChanged ? withChangedCharter(ctx.systemPrompt, resumePrompt) : resumePrompt;
    const r = await spawnWithStreams({
      command: path,
      args: buildCodexArgs({ config, mcp: ctx.mcp, cwd, sharedDir: ctx.sharedDir, session: ctx.session, forceFreshSession }),
      stdin: prompt,
      cwd,
      env: buildCodexEnv(process.env, ctx.env),
      signal: ctx.signal,
      graceMs: 5_000,
      abortSignalName: "SIGINT", // Codex treats Ctrl-C as a clean session cancel
      onStdout: async (chunk) => {
        await ctx.onLog("stdout", chunk);
        parser.feed(chunk);
        const s = parser.result();
        if (s.sessionId && !sessionAnnounced) {
          sessionAnnounced = true;
          await ctx.onSession(s.sessionId, modelOf(config));
        }
      },
      onStderr: (chunk) => ctx.onLog("stderr", chunk),
      onSpawn: (pid) => ctx.onProcessStarted(pid),
    });
    parser.flush();
    return { r, s: parser.result() };
  }

  return {
    kind: "codex_local",
    label: "Codex",
    description: "Runs the codex CLI on this machine with your existing login.",
    /** Local only until the agent-runtime images put the codex CLI on a sandbox's PATH (P4b). */
    drivers: ["local"],
    coding: false,
    skillFiles: true,
    binary: "codex",
    releasePackage: "@openai/codex",
    install: "npm install -g @openai/codex",
    apiKeyEnv: "OPENAI_API_KEY",
    /** As claude_local's: a probe that did not answer is `unknown`, never `ready`. */
    async detect(config = {}) {
      const path = binary(config);
      if (!path) return { status: "missing", path: null, version: null, account: null, detail: null };
      let version: string | null = null;
      try {
        version = (await run(path, ["--version"], { timeout: 10_000 })).stdout.trim();
      } catch {
        version = null;
      }
      const env = buildCodexEnv(process.env, {});
      if (env.CODEX_API_KEY) return { status: "ready", path, version, account: "API key", detail: null };
      const login = await codexLoginStatus(path, probeTimeoutMs, { env });
      if (login.state === "unknown") return { status: "unknown", path, version, account: null, ...probeTimedOut(probeTimeoutMs) };
      if (login.state === "needs_login") return { status: "needs_login", path, version, account: null, detail: login.detail };
      return { status: "ready", path, version, account: login.account, detail: null };
    },
    isConfigured(config) {
      return binary(config as CodexConfig) !== null;
    },
    defaultModel: CODEX_DEFAULT_MODEL,
    discoverModels(input) {
      return discoverCodexModels(input, probeTimeoutMs);
    },
    async listModels() {
      return CODEX_MODELS;
    },
    getConfigSchema(models = CODEX_MODELS) {
      return [
        { key: "model", label: "Model", type: "select", options: models.map(model => ({ label: model.id, value: model.id })) },
        { key: "sandbox", label: "Sandbox", type: "select", options: ["read-only", "workspace-write", "danger-full-access"].map((v) => ({ label: v, value: v })), default: "workspace-write" },
        { key: "networkAccess", label: "Let this agent's shell reach the network", type: "toggle", default: true, hint: "On by default. Turn it off to cut the shell off from the network. Some servers cannot start a shell with the network off." },
        { key: "bypassApprovalsAndSandbox", label: "Bypass approvals and the sandbox", type: "toggle", default: false, hint: "Only inside an environment that is sandboxed some other way." },
        { key: "reasoningEffort", label: "Reasoning effort", type: "select", options: ["low", "medium", "high"].map((v) => ({ label: v, value: v })) },
        { key: "cwd", label: "Working directory", type: "text", hint: "Where the agent runs; its files live here." },
      ];
    },
    async detectModel(config) {
      return modelOf(config as CodexConfig);
    },
    async execute(ctx) {
      const config = ctx.config as CodexConfig;
      const path = binary(config);
      if (!path) return failed("configuration", "The codex CLI is not on PATH");
      const cwd = typeof config.cwd === "string" && config.cwd ? config.cwd : ctx.defaultCwd;
      const resumed = shouldResumeCodex(ctx.session, cwd, ctx.forceFreshSession);
      // Probe a saved login once, before the first spawn, so the stale-session retry below does not ask
      // twice. It spends no tokens and costs one process: about a tenth of a second when the CLI answers, and
      // BILLING_PROBE_TIMEOUT_MS at worst, against a run that lasts minutes. A cancel ends it sooner, because the
      // run's signal reaches it. The adapter does not cache the answer: the operator can sign in a different way
      // between two runs, and a stale answer here prices a free run or hides a paid one.
      const env = buildCodexEnv(process.env, ctx.env);
      const billing = env.CODEX_API_KEY ? "api" : billingOf((await codexLoginStatus(path, BILLING_PROBE_TIMEOUT_MS, { env, signal: ctx.signal })).account);
      let attempt = await runOnce(ctx, config, path, cwd, ctx.forceFreshSession, billing);
      let resumeFallback = false;
      // A thread codex no longer has: `resume <id>` exits non-zero with stderr only and no record. Once more, fresh (with the charter).
      if (resumed && !ctx.signal.aborted && !attempt.r.spawnError && attempt.r.exitCode !== 0 && attempt.s.records === 0) {
        resumeFallback = true;
        await ctx.onEvent("adapter", { phase: "resume_fallback", sessionId: ctx.session!.id, exitCode: attempt.r.exitCode });
        attempt = await runOnce(ctx, config, path, cwd, true, billing);
      }
      const { r, s } = attempt;
      if (r.spawnError) return failed("adapter_failed", r.spawnError);
      if (ctx.signal.aborted) return failed("cancelled", "Cancelled", { signal: r.signal, sessionId: s.sessionId, usage: s.usage });
      const base = { exitCode: r.exitCode, signal: r.signal, usage: s.usage, costCents: null, summary: s.summary, sessionId: s.sessionId, result: { started: s.started, terminal: s.terminal, resumeAttempted: resumed, resumeFallback } };
      if (s.failureCode) return { ...base, failureCode: s.failureCode, failureMessage: s.failureMessage, retryNotBefore: s.retryNotBefore };
      // A harness crash: the protocol started, no terminal event, non-zero exit.
      if (r.exitCode !== 0) return { ...base, failureCode: "adapter_failed", failureMessage: s.started && !s.terminal ? "codex exited before completing the turn" : `codex exited with code ${r.exitCode}`, retryNotBefore: null };
      return { ...base, failureCode: null, failureMessage: null, retryNotBefore: null };
    },
    async testEnvironment({ config, timeoutMs, env = {} }) {
      const path = binary(config as CodexConfig);
      if (!path) return summarizeChecks("codex_local", [{ code: "codex_command_unresolvable", level: "error", message: "The codex CLI is not installed or not on PATH.", hint: "Install Codex, then sign in with `codex login`." }]);
      const checks: EnvironmentCheck[] = [{ code: "codex_command_resolvable", level: "info", message: `Found ${path}` }];
      const s = await helloProbe(path, timeoutMs, env);
      if (s.timedOut) checks.push({ code: "codex_hello_probe_timed_out", level: "error", message: `No answer within ${Math.round(timeoutMs / 1000)}s.` });
      else if (s.failureCode === "auth_required") checks.push({ code: "codex_login_required", level: "error", message: "Codex is not signed in.", hint: "Run `codex login` in a terminal, then test again." });
      else if (s.failureCode === "provider_quota") checks.push({ code: "codex_usage_limited", level: "warn", message: s.failureMessage ?? "Usage limit reached." });
      else if (s.failureCode || !s.terminal) checks.push({ code: "codex_hello_probe_failed", level: "error", message: s.failureMessage ?? "The probe failed." });
      else checks.push({ code: "codex_hello_probe_passed", level: "info", message: "Signed in and answering." });
      return summarizeChecks("codex_local", checks);
    },
  };
}
