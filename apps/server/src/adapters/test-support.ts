import { randomUUID } from "node:crypto";
import { createLocalBackend } from "../environments/local";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AdapterExecutionContext } from "./contract";

export interface RecordingContext extends AdapterExecutionContext {
  logs: { stdout: string[]; stderr: string[] };
  events: { kind: string; data: Record<string, unknown> }[];
  pids: (number | null)[];
  sessions: { sessionId: string; model: string | null }[];
}

/** An execution context for adapter unit tests: recording callbacks, a random run id, test FLYWHEEL_* env (plus `env` extras for a fixture binary), an inert MCP spec, the local execution backend, and a never-aborting signal. */
export function makeContext(overrides: Partial<Pick<AdapterExecutionContext, "prompt" | "resumePrompt" | "systemPrompt" | "config" | "task" | "signal" | "session" | "exec" | "defaultCwd" | "sharedDir" | "skillsDir" | "webTools">> & { env?: Record<string, string> | undefined } = {}): RecordingContext {
  const runId = randomUUID();
  const companyId = randomUUID();
  const agentId = randomUUID();
  const task = overrides.task === undefined ? { id: randomUUID(), identifier: "ACME-1", title: "Test task" } : overrides.task;
  const env: Record<string, string> = {
    FLYWHEEL_API_URL: "http://flywheel.test",
    FLYWHEEL_API_KEY: "flywheel_ak_test",
    FLYWHEEL_COMPANY_ID: companyId,
    FLYWHEEL_AGENT_ID: agentId,
    FLYWHEEL_RUN_ID: runId,
    ...(task ? { FLYWHEEL_TASK_ID: task.id } : {}),
    FLYWHEEL_WAKE_REASON: "manual",
    ...(overrides.env ?? {}),
  };
  const ctx: RecordingContext = {
    runId,
    companyId,
    agent: { id: agentId, slug: "writer", name: "Writer", harness: "test" },
    task,
    prompt: overrides.prompt ?? "Do the task.",
    ...(overrides.resumePrompt !== undefined ? { resumePrompt: overrides.resumePrompt } : {}),
    systemPrompt: overrides.systemPrompt ?? null,
    config: overrides.config ?? {},
    env,
    mcp: { name: "flywheel", command: process.execPath, args: ["-e", ""], env },
    session: overrides.session ?? null,
    // A directory under the OS temp root, never the suite's own: an adapter that ignored this and reached for
    // `process.cwd()` would run inside the repo, which is the bug this seam exists to make impossible.
    skillsDir: overrides.skillsDir ?? null,
    webTools: overrides.webTools ?? { web_search: true, web_fetch: true },
    defaultCwd: overrides.defaultCwd ?? mkdtempSync(join(tmpdir(), "flywheel-workdir-")),
    sharedDir: overrides.sharedDir ?? null,
    forceFreshSession: false,
    // The default is what every adapter did before the seam existed, so an existing adapter test needed no edit.
    exec: overrides.exec ?? createLocalBackend(),
    signal: overrides.signal ?? new AbortController().signal,
    logs: { stdout: [], stderr: [] },
    events: [],
    pids: [],
    sessions: [],
    async onLog(stream, chunk) {
      ctx.logs[stream].push(chunk);
    },
    async onEvent(kind, data) {
      ctx.events.push({ kind, data });
    },
    async onProcessStarted(pid) {
      ctx.pids.push(pid);
    },
    async onSession(sessionId, model) {
      ctx.sessions.push({ sessionId, model });
    },
  };
  return ctx;
}
