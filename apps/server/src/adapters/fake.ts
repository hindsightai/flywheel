import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FailureCode } from "@hindsight-os/shared";
import { runGit } from "../services/git-run";
import type { AdapterExecutionContext, AdapterFailureCode, AdapterModule } from "./contract";
import { failed, summarizeChecks } from "./contract";

export interface FakeBehaviour {
  /**
   * The code the run ends on, wider than `AdapterFailureCode` on purpose.
   *
   * `deadline`, `orphaned` and `watchdog_killed` are written by the runtime and never by a harness, so a real
   * adapter cannot report them and `AdapterExecutionResult` is right to exclude them. The finalizer settles
   * both kinds, and the orphan-retry tests have to drive it through one. This double stands in for both ends,
   * so it takes the wider set and widens once, below, where it hands the result back.
   */
  failWith?: FailureCode;
  failMessage?: string;
  sleepMs?: number;
  /** Produce no output at all (watchdog tests). */
  silent?: boolean;
  /** Also mark the task done through the API. */
  markDone?: boolean;
  /** Post no comment (completed-without-progress tests). */
  noComment?: boolean;
  /** Reply with a session id so resume paths are exercised. */
  sessionId?: string;
  /** The size the session reports at the end of the run, as the Claude adapter reports it. */
  contextTokens?: number;
  /**
   * P7: a scripted run. Instead of the echo comment, perform these calls against the agent API with the run's own
   * key, in order, recording each as a `tool_use` event with the status it got. Not a model: the way the drill proves
   * that a supervisor run can see the company, act within limits, and record a finding through the real door.
   */
  script?: Array<{ method: "GET" | "POST" | "PATCH" | "DELETE"; path: string; body?: unknown }>;
  /** A commit of one new file in the run's directory, before the script runs. The flow of coding work uses it in CI. */
  commit?: { file: string; text?: string };
  /** Print this variable of the child's environment to the log and to an event, as an agent that prints a secret does. */
  echoEnv?: string;
  /** Part E: events to send through `onEvent` before the run does its work, as a real harness reports a tool result. */
  events?: Array<{ kind: "tool_use" | "tool_result" | "assistant" | "system"; data: Record<string, unknown> }>;
}

export interface FakeCall {
  runId: string;
  prompt: string;
  resumePrompt: string | undefined;
  systemPrompt: string | null;
  env: Record<string, string>;
  mcp: AdapterExecutionContext["mcp"];
  roleMcp: AdapterExecutionContext["roleMcp"];
  session: AdapterExecutionContext["session"];
  defaultCwd: string;
}

/**
 * One pending sleep: the promise a run waits on, plus the two ways it can end. Built as one object so both
 * handles exist the moment the sleep does — a `let resolve` assigned inside a promise executor is not something
 * TypeScript's control flow can see, and the point of this shape is that `release` is handed out immediately.
 */
function sleeper(ms: number): { done: Promise<boolean>; release(): void; abort(): void } {
  let settle: (aborted: boolean) => void = () => {};
  const done = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  const timer = setTimeout(() => settle(false), ms);
  return {
    done,
    release: () => {
      clearTimeout(timer);
      settle(false);
    },
    abort: () => {
      clearTimeout(timer);
      settle(true);
    },
  };
}

/**
 * A real adapter that happens to be deterministic: it calls the agent API over HTTP with the key it was given
 * (so the key, the run binding, attribution, and the activity feed are all proven by the CI flow), and lets
 * tests induce every stall through `behave()`.
 */
export function createFakeAdapter(
  fetchImpl: typeof fetch = fetch,
  /**
   * The ids of the runs that are `running` now. The executor marks a run `running`, and `tick()` resolves, before it
   * builds the prompt, issues the key and takes the lease. Only then does it call `execute`. A `releaseAll()` in that
   * gap found no sleep to end, so the sleep ran its full minute and the suite's `drain()` timed out. With this,
   * `releaseAll()` also releases every run that has started but has not reached its sleep yet.
   */
  startedRuns: () => Promise<string[]> = async () => [],
  /** Whether this fake reads skill files. It does by default, so executor tests cover the file path. */
  skillFiles = true,
): AdapterModule & { behave(b: FakeBehaviour): void; releaseAll(): Promise<void>; calls: FakeCall[] } {
  let behaviour: FakeBehaviour = {};
  const calls: FakeCall[] = [];
  const releases: (() => void)[] = [];
  /** Runs that `releaseAll()` released before they reached the adapter. Such a run does not sleep. */
  const released = new Set<string>();
  return {
    kind: "fake",
    label: "Fake (testing)",
    description: "Echoes the task back as a comment. For tests and demos only.",
    /** Every driver: this adapter calls the agent API in-process and never uses `ctx.exec`, so where it "runs" is
     *  not a fact about it. It is registered only under HOS_FAKE_ADAPTER=1, so no operator is being promised
     *  anything; what this does is let the lease seam be tested end to end without a real CLI. */
    drivers: ["local", "ssh", "sandbox"],
    coding: false,
    skillFiles,
    binary: null,
    install: null,
    apiKeyEnv: null,
    calls,
    behave(b) {
      behaviour = b;
    },
    async releaseAll() {
      for (const id of await startedRuns()) released.add(id);
      for (const r of releases.splice(0)) r();
    },
    async detect() {
      return { status: "ready", path: null, version: null, account: null, detail: null };
    },
    isConfigured() {
      return true;
    },
    getConfigSchema() {
      return [];
    },
    async detectModel() {
      return "fake-1";
    },
    async execute(ctx) {
      calls.push({ runId: ctx.runId, prompt: ctx.prompt, resumePrompt: ctx.resumePrompt, systemPrompt: ctx.systemPrompt, env: ctx.env, mcp: ctx.mcp, roleMcp: ctx.roleMcp, session: ctx.session, defaultCwd: ctx.defaultCwd });
      const b = { ...behaviour, ...(ctx.config as FakeBehaviour) };
      // What the CLI adapters record too: whether this run was offered a session to resume (the executor drops a session a failed run could not resume).
      const resumeAttempted = ctx.session !== null && !ctx.forceFreshSession;
      /**
       * Registered **synchronously, before the first await**, and not where the sleep is awaited. A suite does
       * `tick()` → a few assertions → `releaseAll()`, and `tick()` resolves the moment the run is `running` — so
       * between those two lines this adapter is still writing its first log line. A releaser pushed at the sleep
       * itself would land *after* the suite had already asked every sleeping run to finish; the sleep would then
       * run its full minute and the suite's `drain()` would wait it out. This covers the logging inside `execute`.
       * The executor's own work before it calls `execute` is covered by `startedRuns`, above.
       */
      const sleeping = b.sleepMs && !released.delete(ctx.runId) ? sleeper(b.sleepMs) : null;
      if (sleeping) releases.push(sleeping.release);
      await ctx.onProcessStarted(null);
      if (!b.silent) await ctx.onLog("stdout", `fake adapter run ${ctx.runId}\n`);
      if (b.echoEnv) {
        await ctx.onLog("stdout", `${b.echoEnv}=${ctx.env[b.echoEnv] ?? ""}\n`);
        await ctx.onEvent("assistant", { text: `My ${b.echoEnv} is ${ctx.env[b.echoEnv] ?? ""}.` });
      }
      for (const event of b.events ?? []) await ctx.onEvent(event.kind, event.data);
      if (sleeping) {
        // The executor can abort the signal before `execute` or during the two awaits above. An abort listener added
        // after the abort never fires, so the run slept its full time and a cancel was lost.
        if (ctx.signal.aborted) sleeping.abort();
        else ctx.signal.addEventListener("abort", sleeping.abort, { once: true });
        if (await sleeping.done) return failed("cancelled", "Cancelled", { signal: "SIGTERM" });
      }
      // The one widening: see `failWith`. A runtime-written code reaches the finalizer the same way an adapter's does.
      if (b.failWith) return failed(b.failWith as AdapterFailureCode, b.failMessage ?? `fake failure ${b.failWith}`, { exitCode: 1, result: { error: b.failMessage ?? b.failWith, resumeAttempted } });
      if (b.commit) {
        writeFileSync(join(ctx.defaultCwd, b.commit.file), b.commit.text ?? "fake\n");
        await runGit(["add", b.commit.file], { cwd: ctx.defaultCwd });
        await runGit(["commit", "-q", "-m", `Add ${b.commit.file}`], { cwd: ctx.defaultCwd });
      }
      const headers = { authorization: `Bearer ${ctx.env.HOS_API_KEY}`, "x-hos-run-id": ctx.runId, "content-type": "application/json" };
      if (b.script) {
        for (const step of b.script) {
          const res = await fetchImpl(`${ctx.env.HOS_API_URL}${step.path}`, { method: step.method, headers, ...(step.body === undefined ? {} : { body: JSON.stringify(step.body) }) });
          const text = await res.text();
          await ctx.onEvent("tool_use", { tool: "api_request", method: step.method, path: step.path, status: res.status });
          await ctx.onEvent("tool_result", { status: res.status, text: text.slice(0, 2000) });
        }
        await ctx.onEvent("assistant", { text: "Scripted run finished." });
        await ctx.onEvent("usage", { inputTokens: 10, outputTokens: 5 });
        return { exitCode: 0, signal: null, usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, model: "fake-1", provider: "fake" }, costCents: 1, summary: "Scripted run finished.", sessionId: null, failureCode: null, failureMessage: null, retryNotBefore: null, result: { scripted: b.script.length, resumeAttempted } };
      }
      if (ctx.task && !b.noComment) {
        // The comment says the agent was woken and on what, and nothing else. It used to echo the first 500
        // characters of the prompt, which is fine on an ordinary task and wrong on the Chief's conversation: that
        // task *is* the Boss's chat, so a fake run dumped her system instructions into the thread he reads, under
        // her name, looking like something she had said to him. The prompt belongs in the run's log, where it is.
        const res = await fetchImpl(`${ctx.env.HOS_API_URL}/api/v1/companies/${ctx.companyId}/tasks/${ctx.task.id}/comments`, { method: "POST", headers, body: JSON.stringify({ body: `Fake agent received ${ctx.task.identifier} (${ctx.prompt.length} characters of prompt).` }) });
        if (!res.ok) return failed("adapter_failed", `comment failed: HTTP ${res.status}`);
        await ctx.onEvent("tool_use", { tool: "add_comment", status: res.status });
      }
      if (ctx.task && b.markDone) {
        await fetchImpl(`${ctx.env.HOS_API_URL}/api/v1/companies/${ctx.companyId}/tasks/${ctx.task.id}`, { method: "PATCH", headers, body: JSON.stringify({ status: "done" }) });
      }
      if (b.sessionId) await ctx.onSession(b.sessionId, "fake-1");
      await ctx.onEvent("assistant", { text: "Done." });
      await ctx.onEvent("usage", { inputTokens: 10, outputTokens: 5 });
      return { exitCode: 0, signal: null, usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, model: "fake-1", provider: "fake" }, costCents: 1, summary: "Done.", sessionId: b.sessionId ?? null, failureCode: null, failureMessage: null, retryNotBefore: null, result: { fake: true, resumeAttempted, ...(b.contextTokens !== undefined ? { contextTokens: b.contextTokens } : {}) } };
    },
    async testEnvironment() {
      return summarizeChecks("fake", [{ code: "fake_ready", level: "info", message: "The fake harness is always ready." }]);
    },
  };
}
