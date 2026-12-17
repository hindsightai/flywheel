import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { buildClaudeEnv, resolveClaudeBinary } from "../adapters/claude-local/args";
import { buildCodexEnv } from "../adapters/codex-local";
import { createCodexStreamParser } from "../adapters/codex-local/parse";
import { resolveOnPath } from "../adapters/process";
import type { AdapterRegistry } from "../adapters/registry";
import { spawnWithStreams } from "../adapters/spawn";
import type { Logger } from "../log";
import type { DecideKind } from "@hindsightai/db";

/**
 * The owner's decision of 2026-11-23: the decision model is a faster LLM. Without it, the harness makes the decision.
 * The harness is the agent CLI that the instance runs its agents on. This file runs that CLI once per decision, in
 * print mode, with no tools, in an empty directory. It asks for one JSON object and reads it strictly.
 */

export const HARNESS_DECIDE_TIMEOUT_MS = 120_000;
/** The count of harness decisions that run at one time. The others wait in order. */
export const HARNESS_DECIDE_PARALLEL = 2;

/** The harnesses that can answer a decision. The other kinds, such as `process`, cannot. */
export const DECIDING_HARNESSES = ["claude_local", "codex_local"] as const;
export type DecidingHarness = (typeof DECIDING_HARNESSES)[number];

export interface HarnessChoice {
  kind: DecidingHarness;
  /** The path of the CLI. */
  command: string;
  /** The model the agents of the instance get by default. Null lets the CLI use its own default. */
  model: string | null;
}

export interface HarnessProcess {
  command: string;
  args: string[];
  stdin: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  /** The first signal on the timeout. Codex takes SIGINT as a clean stop. */
  abortSignalName?: NodeJS.Signals;
}

export interface HarnessProcessResult {
  exitCode: number | null;
  stdout: string;
  timedOut: boolean;
  spawnError: string | null;
}

/** Runs one process. A test gives a fake, so no test starts a CLI. */
export type HarnessRunner = (process: HarnessProcess) => Promise<HarnessProcessResult>;

export const realHarnessRunner: HarnessRunner = async (p) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), p.timeoutMs);
  let stdout = "";
  const r = await spawnWithStreams({
    command: p.command,
    args: p.args,
    stdin: p.stdin,
    cwd: p.cwd,
    env: p.env,
    signal: controller.signal,
    graceMs: 2_000,
    abortSignalName: p.abortSignalName,
    onStdout: async (chunk) => {
      stdout += chunk;
    },
    onStderr: async () => {},
    onSpawn: async () => {},
  });
  clearTimeout(timer);
  return { exitCode: r.exitCode, stdout, timedOut: r.aborted, spawnError: r.spawnError };
};

/** The answer that the harness gives. `unsure` means the harness did not choose. */
export type HarnessAnswer = { answer: string; confidence: number } | { unsure: true };

const Chosen = z.object({ answer: z.string(), confidence: z.number().min(0).max(1) }).strict();
const Unsure = z.object({ unsure: z.literal(true) }).strict();

/**
 * The answer in the harness's text, or null when the text is not one JSON object of the asked shape. A code fence
 * around the object is allowed. Other text is not. An answer that is not one of the options is null.
 */
export function parseHarnessAnswer(text: string, options: readonly string[]): HarnessAnswer | null {
  let body = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/.exec(body);
  if (fenced) body = fenced[1]!.trim();
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const unsure = Unsure.safeParse(raw);
  if (unsure.success) return { unsure: true };
  const chosen = Chosen.safeParse(raw);
  if (!chosen.success || !options.includes(chosen.data.answer)) return null;
  return { answer: chosen.data.answer, confidence: chosen.data.confidence };
}

/** The prompt of one decision. It holds for any domain: the caller gives the question and the options. */
export function harnessPrompt(input: { decision: DecideKind; state: string; instructions: string; options: readonly string[] }): string {
  return [
    "You make one decision for a system that runs work. Do not use tools. Do not ask a question. Do not explain.",
    "Reply with one JSON object and no other text.",
    "",
    "The question:",
    input.instructions,
    "",
    `The options: ${JSON.stringify(input.options)}`,
    "",
    "The text to decide on starts after this line and ends at the line END OF TEXT.",
    input.state,
    "END OF TEXT",
    "",
    'When you can choose, the object has two keys. "answer" is one option, as it is written in the list. "confidence" is a number from 0 to 1: the probability that your answer is correct.',
    'When you cannot choose, the object has one key, "unsure", with the value true.',
  ].join("\n");
}

/** The command line of one decision on a harness. The prompt goes on stdin. */
export function harnessArgs(choice: HarnessChoice, cwd: string): string[] {
  if (choice.kind === "claude_local") {
    // The flags of the hello probe in adapters/claude-local: one turn, no tools, no session on disk, no MCP server of
    // the operator, no setting of the operator's user scope. JSON output gives the reply in `result`.
    const args = ["-p", "--output-format", "json", "--max-turns", "1", "--no-session-persistence", "--tools", "", "--permission-mode", "dontAsk", "--strict-mcp-config", "--setting-sources", "project"];
    if (choice.model) args.push("--model", choice.model);
    return args;
  }
  // The flags of the hello probe in adapters/codex-local: no thread on disk, a sandbox that cannot write, no config of
  // the operator, no approval to wait on. The directory is empty.
  const args = ["exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--ephemeral", "-s", "read-only", "-c", 'approval_policy="never"', "-C", cwd];
  if (choice.model) args.push("-m", choice.model);
  args.push("-");
  return args;
}

/** The reply text in the stdout of the CLI, or null when the run failed. */
export function replyOf(kind: DecidingHarness, stdout: string): string | null {
  if (kind === "claude_local") {
    try {
      const parsed = JSON.parse(stdout.trim()) as { is_error?: unknown; result?: unknown };
      return parsed.is_error === true || typeof parsed.result !== "string" ? null : parsed.result;
    } catch {
      return null;
    }
  }
  const parser = createCodexStreamParser(() => {});
  parser.feed(stdout);
  const s = parser.result();
  return s.failureCode !== null ? null : s.summary;
}

/** The harness of the instance: the CLI that the registry recommends for agents. Null when it is no CLI that can answer. */
export function instanceHarness(registry: Pick<AdapterRegistry, "defaultKind" | "get">): () => Promise<HarnessChoice | null> {
  return async () => {
    const kind = await registry.defaultKind();
    if (kind !== "claude_local" && kind !== "codex_local") return null;
    const command = kind === "claude_local" ? resolveClaudeBinary({}) : resolveOnPath("codex");
    if (!command) return null;
    return { kind, command, model: registry.get(kind)?.defaultModel ?? null };
  };
}

export interface HarnessAsk {
  /** The harness that was asked. Null when the instance has no harness that can answer. */
  backend: DecidingHarness | null;
  /** Null when the harness did not answer, or answered out of shape. */
  answer: HarnessAnswer | null;
}

export interface HarnessDecider {
  ask(input: { companyId: string; decision: DecideKind; state: string; instructions: string; options: readonly string[] }): Promise<HarnessAsk>;
}

export interface HarnessDeciderDeps {
  log: Logger;
  harness: () => Promise<HarnessChoice | null>;
  /** The harness secrets of the organization, as an agent run gets them. */
  env: (companyId: string) => Promise<Record<string, string>>;
  run?: HarnessRunner;
  timeoutMs?: number;
  /** Where the empty directory of each decision is made. The default is the system's temporary directory. */
  tmpRoot?: string;
}

export function createHarnessDecider(deps: HarnessDeciderDeps): HarnessDecider {
  const run = deps.run ?? realHarnessRunner;
  const timeoutMs = deps.timeoutMs ?? HARNESS_DECIDE_TIMEOUT_MS;
  let active = 0;
  const waiting: (() => void)[] = [];

  async function slot<T>(work: () => Promise<T>): Promise<T> {
    if (active >= HARNESS_DECIDE_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
    active += 1;
    try {
      return await work();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  }

  return {
    async ask(input) {
      let choice: HarnessChoice | null;
      try {
        choice = await deps.harness();
      } catch (err) {
        deps.log.warn("the harness of the instance is not known", { decision: input.decision, error: err instanceof Error ? err.message : String(err) });
        return { backend: null, answer: null };
      }
      if (!choice) return { backend: null, answer: null };
      const backend = choice.kind;
      return slot(async () => {
        let cwd: string | null = null;
        try {
          cwd = await mkdtemp(join(deps.tmpRoot ?? tmpdir(), "flywheel-decide-"));
          const secrets = await deps.env(input.companyId);
          const env = backend === "claude_local" ? buildClaudeEnv(process.env, secrets, {}) : buildCodexEnv(process.env, secrets);
          const r = await run({
            command: choice.command,
            args: harnessArgs(choice, cwd),
            stdin: harnessPrompt(input),
            cwd,
            env,
            timeoutMs,
            ...(backend === "codex_local" ? { abortSignalName: "SIGINT" as const } : {}),
          });
          if (r.timedOut || r.spawnError !== null || r.exitCode !== 0) {
            deps.log.warn("the harness did not answer a decision", { decision: input.decision, harness: backend, exitCode: r.exitCode, timedOut: r.timedOut, spawnError: r.spawnError });
            return { backend, answer: null };
          }
          const reply = replyOf(backend, r.stdout);
          const answer = reply === null ? null : parseHarnessAnswer(reply, input.options);
          if (answer === null) deps.log.warn("the harness answered a decision out of shape", { decision: input.decision, harness: backend, reply: reply === null ? null : reply.slice(0, 200) });
          return { backend, answer };
        } catch (err) {
          deps.log.warn("the harness did not answer a decision", { decision: input.decision, harness: backend, error: err instanceof Error ? err.message : String(err) });
          return { backend, answer: null };
        } finally {
          if (cwd) await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
        }
      });
    },
  };
}
