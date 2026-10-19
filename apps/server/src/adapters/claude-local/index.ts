import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AdapterModule } from "../contract";
import { failed, summarizeChecks } from "../contract";
import { resolveOnPath } from "../process";
import { spawnWithStreams } from "../spawn";
import { buildClaudeArgs, buildClaudeEnv, type ClaudeConfig } from "./args";
import { createClaudeStreamParser } from "./parse";

const run = promisify(execFile);
export const CLAUDE_MODELS = ["fable", "opus", "sonnet", "haiku"];

/**
 * One short print-mode turn with no tools; shared by detect() (login state) and testEnvironment(). --strict-mcp-config
 * with no --mcp-config keeps the user's own MCP servers from loading (the trial run spent 20 s on them, 0 ms on the API).
 */
async function helloProbe(path: string, config: ClaudeConfig, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let out = "";
  const r = await spawnWithStreams({ command: path, args: ["-p", "--output-format", "stream-json", "--verbose", "--max-turns", "1", "--no-session-persistence", "--tools", "", "--permission-mode", "dontAsk", "--strict-mcp-config"], stdin: "Respond with hello.", cwd: process.cwd(), env: buildClaudeEnv(process.env, {}, config), signal: controller.signal, onStdout: async (c) => { out += c; }, onStderr: async () => {}, onSpawn: async () => {} });
  clearTimeout(timer);
  const parser = createClaudeStreamParser(() => {});
  parser.feed(out);
  return { ...parser.result(), timedOut: r.aborted };
}

/** "none" is the CLI's word for the user's own login; anything else names where an API key came from. */
const describeAuth = (apiKeySource: string | null) => (apiKeySource && apiKeySource !== "none" ? apiKeySource : "login");

export function createClaudeLocalAdapter(): AdapterModule {
  const binary = (config: ClaudeConfig) => resolveOnPath(config.command ?? "claude");
  return {
    kind: "claude_local",
    label: "Claude Code",
    description: "Runs the claude CLI on this machine with your existing login.",
    binary: "claude",
    install: "npm install -g @anthropic-ai/claude-code",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    /** missing: not on PATH; needs_login: installed but the hello probe answers "Not logged in"; ready otherwise. The probe is short (15 s) and the registry caches it. */
    async detect() {
      const path = resolveOnPath("claude");
      if (!path) return { status: "missing", path: null, version: null, account: null };
      let version: string | null = null;
      try {
        version = (await run(path, ["--version"], { timeout: 10_000 })).stdout.trim();
      } catch {
        version = null;
      }
      const probe = await helloProbe(path, {}, 15_000);
      if (probe.failureCode === "auth_required") return { status: "needs_login", path, version, account: null };
      return { status: "ready", path, version, account: probe.apiKeySource && probe.apiKeySource !== "none" ? probe.apiKeySource : null };
    },
    isConfigured(config) {
      return binary(config as ClaudeConfig) !== null;
    },
    getConfigSchema() {
      return [
        { key: "model", label: "Model", type: "select", options: CLAUDE_MODELS.map((m) => ({ label: m, value: m })), hint: "An alias or a full model id; empty uses the CLI's default." },
        { key: "permissionMode", label: "Permissions", type: "select", options: [{ label: "Accept edits (default)", value: "acceptEdits" }, { label: "Bypass all permission checks", value: "bypassPermissions" }, { label: "Plan only", value: "plan" }], default: "acceptEdits", hint: "Prompts are never shown; anything that would ask is denied unless bypassed." },
        { key: "effort", label: "Effort", type: "select", options: ["low", "medium", "high", "xhigh", "max"].map((e) => ({ label: e, value: e })) },
        { key: "maxTurns", label: "Max turns per run", type: "number", default: 0, hint: "0 means the CLI's default." },
        { key: "maxBudgetUsd", label: "Max spend per run (USD)", type: "number", default: 0 },
        { key: "cwd", label: "Working directory", type: "text", hint: "Where the agent runs; its files live here." },
        { key: "useApiKeyFromEnvironment", label: "Use ANTHROPIC_API_KEY from the server's environment", type: "toggle", default: false },
      ];
    },
    async detectModel(config) {
      return typeof config.model === "string" && config.model ? config.model : null;
    },
    async listModels() {
      return CLAUDE_MODELS;
    },
    async execute(ctx) {
      const config = ctx.config as ClaudeConfig;
      const path = binary(config);
      if (!path) return failed("configuration", "The claude CLI is not on PATH");
      const parser = createClaudeStreamParser((kind, data) => void ctx.onEvent(kind, data));
      let sessionAnnounced = false;
      const r = await spawnWithStreams({
        command: path,
        args: buildClaudeArgs({ config, mcp: ctx.mcp, systemPrompt: ctx.systemPrompt, session: ctx.session, forceFreshSession: ctx.forceFreshSession }),
        stdin: ctx.prompt,
        cwd: typeof config.cwd === "string" && config.cwd ? config.cwd : process.cwd(),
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
      if (r.spawnError) return failed("adapter_failed", r.spawnError);
      if (ctx.signal.aborted) return failed("cancelled", "Cancelled", { signal: r.signal, sessionId: s.sessionId, usage: s.usage, costCents: s.costCents });
      const base = { exitCode: r.exitCode, signal: r.signal, usage: s.usage, costCents: s.costCents, summary: s.summary, sessionId: s.sessionId, result: { terminal: s.terminal, numTurns: s.numTurns, model: s.model, apiKeySource: s.apiKeySource } };
      if (s.isError || (r.exitCode !== 0 && !s.terminal)) {
        const code = s.failureCode ?? "adapter_failed";
        return { ...base, failureCode: code, failureMessage: s.failureMessage ?? `claude exited with code ${r.exitCode}`, retryNotBefore: s.retryNotBefore };
      }
      return { ...base, failureCode: null, failureMessage: null, retryNotBefore: null };
    },
    async testEnvironment({ config, timeoutMs }) {
      const checks = [];
      const path = binary(config as ClaudeConfig);
      if (!path) return summarizeChecks("claude_local", [{ code: "claude_command_unresolvable", level: "error", message: "The claude CLI is not installed or not on PATH.", hint: "Install Claude Code, then sign in with `claude login`." }]);
      checks.push({ code: "claude_command_resolvable", level: "info" as const, message: `Found ${path}` });
      const s = await helloProbe(path, config as ClaudeConfig, timeoutMs);
      if (s.timedOut) checks.push({ code: "claude_hello_probe_timed_out", level: "error" as const, message: `No answer within ${Math.round(timeoutMs / 1000)}s.` });
      else if (s.failureCode === "auth_required") checks.push({ code: "claude_login_required", level: "error" as const, message: "Claude Code is not signed in.", hint: "Run `claude login` in a terminal, then test again." });
      else if (s.failureCode === "provider_quota") checks.push({ code: "claude_usage_limited", level: "warn" as const, message: s.failureMessage ?? "Usage limit reached." });
      else if (s.isError) checks.push({ code: "claude_hello_probe_failed", level: "error" as const, message: s.failureMessage ?? "The probe failed." });
      else checks.push({ code: "claude_hello_probe_passed", level: "info" as const, message: `Signed in (${describeAuth(s.apiKeySource)}); model ${s.model ?? "default"}.` });
      return summarizeChecks("claude_local", checks);
    },
  };
}
