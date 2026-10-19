import type { Database } from "@hindsight-os/db";
import type { AdapterExecutionResult } from "../adapters/contract";
import { failed } from "../adapters/contract";
import { agentMcpSpec } from "../adapters/mcp-config";
import type { AdapterRegistry } from "../adapters/registry";
import type { Config } from "../config";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findRunById } from "../repos/runs";
import { findTask } from "../repos/tasks";
import { listDeferredForTask } from "../repos/wakes";
import type { AgentApiService } from "../services/agent-api";
import type { AgentKeyService } from "../services/agent-keys";
import type { BlockerService } from "../services/blockers";
import type { WakeService } from "../services/wakes";
import type { RunService } from "./runs";

export interface ExecutorDeps {
  db: Database;
  log: Logger;
  config: Pick<Config, "publicUrl" | "agentMcpBin">;
  registry: AdapterRegistry;
  /** scheduler.kick, late-bound by runtime/index.ts: a finished run frees a slot or promotes deferred wakes, so the next claim should not wait a whole tick. */
  kick: () => void;
  runs: RunService;
  wakes: WakeService;
  blockers: BlockerService;
  keys: AgentKeyService;
  agentApi: Pick<AgentApiService, "deliverQueued">;
}

const CANCEL_POLL_MS = 200;

/**
 * Task 6's minimal executor: start the run, hand the adapter a real execution context, finish the run from its
 * result, promote the wakes deferred behind it, and kick the scheduler. Task 9 replaces it with the prompt builder,
 * effects counting, the result contract, retries, deadlines, and orphan reconciliation.
 */
export function createExecutor(deps: ExecutorDeps) {
  const { db, log } = deps;
  const inflight = new Map<string, Promise<void>>();

  const terminal = (code: "configuration", message: string) => ({ status: "failed" as const, exitCode: null, signal: null, usage: null, costCents: null, summary: null, outcome: "failed" as const, effects: null, failureCode: code, failureMessage: message, result: {} });

  async function execute(runId: string, started: () => void): Promise<void> {
    const run = await findRunById(db, runId);
    if (!run || run.status !== "queued") return;
    const agent = await findAgent(db, run.companyId, run.agentId);
    const adapter = agent?.harness ? deps.registry.get(agent.harness.kind) : null;
    if (!agent || !agent.harness || !adapter) {
      await deps.runs.finish(runId, terminal("configuration", agent?.harness ? `Unknown harness ${agent.harness.kind}` : "Agent has no harness"));
      return;
    }
    await deps.runs.start(runId);
    started();

    // One short-lived key per run, revoked at the end: the child never holds a standing credential.
    const key = await deps.keys.issueForAgent(run.companyId, agent.id, `run ${runId}`, "run");
    const controller = new AbortController();
    const cancelPoll = setInterval(() => {
      void findRunById(db, runId)
        .then((current) => {
          if (current?.cancelRequestedAt && !controller.signal.aborted) controller.abort();
        })
        .catch(() => {});
    }, CANCEL_POLL_MS);
    cancelPoll.unref();
    const task = run.taskId ? await findTask(db, run.companyId, run.taskId) : null;
    // Queued comments become real comments by their authors before the prompt is built, so the run sees them (Task 7).
    const delivered = task ? await db.transaction((tx) => deps.agentApi.deliverQueued(tx, run.companyId, task.id, runId)) : [];
    const env: Record<string, string> = {
      HOS_API_URL: deps.config.publicUrl,
      HOS_API_KEY: key.token,
      HOS_COMPANY_ID: run.companyId,
      HOS_AGENT_ID: agent.id,
      HOS_RUN_ID: runId,
      ...(task ? { HOS_TASK_ID: task.id } : {}),
      HOS_WAKE_REASON: run.invocationSource,
    };
    let result: AdapterExecutionResult;
    try {
      result = await adapter.execute({
        runId,
        companyId: run.companyId,
        agent: { id: agent.id, slug: agent.slug, name: agent.name, harness: agent.harness.kind },
        task: task ? { id: task.id, identifier: task.identifier, title: task.title } : null,
        // The prompt builder is Task 9's; until then the agent sees the task's title and the comments delivered to this run.
        prompt: [task ? `${task.identifier}: ${task.title}` : `Check in: ${agent.name}`, ...delivered.map((comment) => comment.body)].join("\n\n"),
        systemPrompt: agent.charter || null,
        config: agent.harness.config,
        env,
        mcp: agentMcpSpec(env, deps.config.agentMcpBin),
        session: null,
        forceFreshSession: run.forceFreshSession,
        signal: controller.signal,
        onLog: (stream, chunk) => deps.runs.appendLog(runId, stream, chunk),
        onEvent: (kind, data) => deps.runs.appendEvent(runId, kind, data),
        onProcessStarted: (pid) => deps.runs.markProcessStarted(runId, pid),
        onSession: (sessionId, model) => deps.runs.setSession(runId, sessionId, model),
      });
    } catch (err) {
      result = failed("adapter_failed", err instanceof Error ? err.message : String(err));
    } finally {
      clearInterval(cancelPoll);
    }
    await deps.keys.revoke(run.companyId, agent.id, key.id).catch(() => {});

    const status = result.failureCode === "cancelled" ? "cancelled" : result.failureCode ? "failed" : "completed";
    const after = run.taskId ? await findTask(db, run.companyId, run.taskId) : null;
    const outcome = status === "completed" ? (after?.status === "done" ? "completed" : "advanced") : status === "failed" ? "failed" : null;
    await deps.runs.finish(runId, {
      status,
      exitCode: result.exitCode,
      signal: result.signal,
      usage: result.usage,
      costCents: result.costCents,
      summary: result.summary,
      outcome,
      effects: null,
      failureCode: result.failureCode,
      failureMessage: result.failureMessage,
      result: result.result,
      sessionId: result.sessionId,
    });
    // Deferred → pending once the run that held them ends (Paperclip's releaseIssueExecutionAndPromote).
    if (run.taskId) {
      const deferred = await listDeferredForTask(db, run.companyId, run.taskId);
      if (deferred.length > 0) {
        await db.transaction((tx) => deps.wakes.promoteDeferred(tx, deferred));
        await deps.blockers.clear(null, { companyId: run.companyId, taskId: run.taskId, resolvedBy: "wake_admitted" });
      }
    }
    deps.kick();
  }

  return {
    /** Resolves once the run is `running` (or could not start); the adapter keeps going in the background until `drain()`. */
    launch(runId: string): Promise<void> {
      return new Promise<void>((started) => {
        const p = execute(runId, started)
          .catch((err) => log.error("launch failed", { runId, error: err instanceof Error ? err.message : String(err) }))
          .finally(() => {
            inflight.delete(runId);
            started();
          });
        inflight.set(runId, p);
      });
    },
    /** Deadline sweep and the watchdog scan arrive with Tasks 9 and 10. */
    async sweep(_now: Date): Promise<void> {},
    async drain(): Promise<void> {
      while (inflight.size > 0) await Promise.allSettled([...inflight.values()]);
    },
  };
}

export type Executor = ReturnType<typeof createExecutor>;
