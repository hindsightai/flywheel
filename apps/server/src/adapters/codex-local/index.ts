import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { EnvironmentCheck } from "@hindsight-os/shared";
import type { AdapterModule } from "../contract";
import { failed, summarizeChecks } from "../contract";
import { resolveOnPath } from "../process";
import { childEnvironment, spawnWithStreams } from "../spawn";
import { buildCodexArgs, type CodexConfig } from "./args";
import { createCodexStreamParser } from "./parse";

const run = promisify(execFile);

/** The allowlisted part of the user's shell environment (so ~/.codex and its login are used untouched; never the server's own HOS_*), plus the run's identity. */
export function buildCodexEnv(parent: NodeJS.ProcessEnv, runEnv: Record<string, string>): Record<string, string> {
  return childEnvironment(runEnv, parent);
}

async function helloProbe(path: string, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let out = "";
  const r = await spawnWithStreams({ command: path, args: ["exec", "--json", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-c", 'approval_policy="never"', "-"], stdin: "Respond with hello.", cwd: process.cwd(), env: buildCodexEnv(process.env, {}), signal: controller.signal, abortSignalName: "SIGINT", onStdout: async (c) => { out += c; }, onStderr: async (c) => { out += c; }, onSpawn: async () => {} });
  clearTimeout(timer);
  const parser = createCodexStreamParser(() => {});
  parser.feed(out);
  const s = parser.result();
  if (!s.terminal && r.exitCode !== 0 && !r.aborted) s.failureCode = s.failureCode ?? "adapter_failed";
  return { ...s, timedOut: r.aborted, exitCode: r.exitCode, raw: out };
}

export function createCodexLocalAdapter(): AdapterModule {
  const binary = (config: CodexConfig) => resolveOnPath(config.command ?? "codex");
  return {
    kind: "codex_local",
    label: "Codex",
    description: "Runs the codex CLI on this machine with your existing login.",
    binary: "codex",
    install: "npm install -g @openai/codex",
    apiKeyEnv: "OPENAI_API_KEY",
    async detect() {
      const path = resolveOnPath("codex");
      if (!path) return { status: "missing", path: null, version: null, account: null };
      let version: string | null = null;
      try {
        version = (await run(path, ["--version"], { timeout: 10_000 })).stdout.trim();
      } catch {
        version = null;
      }
      const probe = await helloProbe(path, 15_000);
      if (probe.failureCode === "auth_required") return { status: "needs_login", path, version, account: null };
      return { status: "ready", path, version, account: null };
    },
    isConfigured(config) {
      return binary(config as CodexConfig) !== null;
    },
    getConfigSchema() {
      return [
        { key: "model", label: "Model", type: "text", hint: "Empty uses the CLI's default." },
        { key: "sandbox", label: "Sandbox", type: "select", options: ["read-only", "workspace-write", "danger-full-access"].map((v) => ({ label: v, value: v })), default: "workspace-write" },
        { key: "bypassApprovalsAndSandbox", label: "Bypass approvals and the sandbox", type: "toggle", default: false, hint: "Only inside an environment that is sandboxed some other way." },
        { key: "reasoningEffort", label: "Reasoning effort", type: "select", options: ["low", "medium", "high"].map((v) => ({ label: v, value: v })) },
        { key: "cwd", label: "Working directory", type: "text", hint: "Where the agent runs; its files live here." },
      ];
    },
    async detectModel(config) {
      return typeof config.model === "string" && config.model ? config.model : null;
    },
    async execute(ctx) {
      const config = ctx.config as CodexConfig;
      const path = binary(config);
      if (!path) return failed("configuration", "The codex CLI is not on PATH");
      const cwd = typeof config.cwd === "string" && config.cwd ? config.cwd : process.cwd();
      const parser = createCodexStreamParser((kind, data) => void ctx.onEvent(kind, data));
      let sessionAnnounced = false;
      // The system prompt has no flag in codex exec; it leads the prompt instead.
      const prompt = ctx.systemPrompt && !ctx.session ? `${ctx.systemPrompt}\n\n${ctx.prompt}` : ctx.prompt;
      const r = await spawnWithStreams({
        command: path,
        args: buildCodexArgs({ config, mcp: ctx.mcp, cwd, session: ctx.session, forceFreshSession: ctx.forceFreshSession }),
        stdin: prompt,
        cwd,
        env: buildCodexEnv(process.env, ctx.env),
        signal: ctx.signal,
        graceMs: 5_000,
        abortSignalName: "SIGINT", // Codex treats Ctrl-C as a clean session cancel (Paperclip run-control.ts:1042-1054)
        onStdout: async (chunk) => {
          await ctx.onLog("stdout", chunk);
          parser.feed(chunk);
          const s = parser.result();
          if (s.sessionId && !sessionAnnounced) {
            sessionAnnounced = true;
            await ctx.onSession(s.sessionId, typeof config.model === "string" ? config.model : null);
          }
        },
        onStderr: (chunk) => ctx.onLog("stderr", chunk),
        onSpawn: (pid) => ctx.onProcessStarted(pid),
      });
      const s = parser.result();
      if (r.spawnError) return failed("adapter_failed", r.spawnError);
      if (ctx.signal.aborted) return failed("cancelled", "Cancelled", { signal: r.signal, sessionId: s.sessionId, usage: s.usage });
      const base = { exitCode: r.exitCode, signal: r.signal, usage: s.usage, costCents: null, summary: s.summary, sessionId: s.sessionId, result: { started: s.started, terminal: s.terminal } };
      if (s.failureCode) return { ...base, failureCode: s.failureCode, failureMessage: s.failureMessage, retryNotBefore: s.retryNotBefore };
      // Paperclip's structural harness-crash rule (parse.ts:125-132): the protocol started, no terminal event, non-zero exit.
      if (r.exitCode !== 0) return { ...base, failureCode: "adapter_failed", failureMessage: s.started && !s.terminal ? "codex exited before completing the turn" : `codex exited with code ${r.exitCode}`, retryNotBefore: null };
      return { ...base, failureCode: null, failureMessage: null, retryNotBefore: null };
    },
    async testEnvironment({ config, timeoutMs }) {
      const path = binary(config as CodexConfig);
      if (!path) return summarizeChecks("codex_local", [{ code: "codex_command_unresolvable", level: "error", message: "The codex CLI is not installed or not on PATH.", hint: "Install Codex, then sign in with `codex login`." }]);
      const checks: EnvironmentCheck[] = [{ code: "codex_command_resolvable", level: "info", message: `Found ${path}` }];
      const s = await helloProbe(path, timeoutMs);
      if (s.timedOut) checks.push({ code: "codex_hello_probe_timed_out", level: "error", message: `No answer within ${Math.round(timeoutMs / 1000)}s.` });
      else if (s.failureCode === "auth_required") checks.push({ code: "codex_login_required", level: "error", message: "Codex is not signed in.", hint: "Run `codex login` in a terminal, then test again." });
      else if (s.failureCode === "provider_quota") checks.push({ code: "codex_usage_limited", level: "warn", message: s.failureMessage ?? "Usage limit reached." });
      else if (s.failureCode) checks.push({ code: "codex_hello_probe_failed", level: "error", message: s.failureMessage ?? "The probe failed." });
      else checks.push({ code: "codex_hello_probe_passed", level: "info", message: "Signed in and answering." });
      return summarizeChecks("codex_local", checks);
    },
  };
}
