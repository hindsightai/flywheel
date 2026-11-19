import { newId, type Database } from "@hindsight-os/db";
import type { Actor, WatchdogDecision, WatchdogDecisionCreate, WatchdogDecisionList } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findRun, listRunsByStatus, mergeMarks, updateRun, type RunRow } from "../repos/runs";
import { findTask } from "../repos/tasks";
import { insertDecision, listDecisions, toWatchdogDecision } from "../repos/watchdog";
import type { BlockerService } from "../services/blockers";
import type { RunService } from "./runs";

export const SILENCE_SUSPICION_MS = 5 * 60_000;
export const SILENCE_CRITICAL_MS = 15 * 60_000;
export const SCAN_LIMIT = 100;
const NO_OUTPUT_HARNESSES = new Set(["http"]);

type Level = "not_applicable" | "ok" | "snoozed" | "suspicious" | "critical";
type ClockRow = Pick<RunRow, "lastOutputAt" | "processStartedAt" | "startedAt" | "createdAt">;

export const silenceClock = (r: ClockRow): Date => r.lastOutputAt ?? r.processStartedAt ?? r.startedAt ?? r.createdAt;

export function classifySilence(r: ClockRow & Pick<RunRow, "status" | "harness" | "watchdogSnoozedUntil" | "watchdogDismissed">, now: Date): Level {
  if (r.status !== "running" || NO_OUTPUT_HARNESSES.has(r.harness) || r.watchdogDismissed) return "not_applicable";
  if (r.watchdogSnoozedUntil && r.watchdogSnoozedUntil.getTime() > now.getTime()) return "snoozed";
  const age = Math.max(0, now.getTime() - silenceClock(r).getTime());
  if (age >= SILENCE_CRITICAL_MS) return "critical";
  if (age >= SILENCE_SUSPICION_MS) return "suspicious";
  return "ok";
}

export function createWatchdog(deps: { db: Database; log: Logger; runs: RunService; blockers: BlockerService }) {
  const { db } = deps;

  /** Only the watchdog's own sentence is cleared: a task that meanwhile says `coalesced` or `agent_blocked` keeps that. */
  async function clearInactivity(companyId: string, taskId: string, resolvedBy: "run_advanced" | "operator", runId: string): Promise<void> {
    const task = await findTask(db, companyId, taskId);
    if (task?.blockedReasonCode === "inactivity") await deps.blockers.clear(null, { companyId, taskId, resolvedBy, runId });
  }

  return {
    /** Every tick over at most SCAN_LIMIT running runs. */
    async evaluate(now: Date): Promise<{ suspicious: number; critical: number }> {
      const counts = { suspicious: 0, critical: 0 };
      for (const run of await listRunsByStatus(db, ["running"], SCAN_LIMIT)) {
        const level = classifySilence(run, now);
        if (level === run.watchdog && level !== "suspicious" && level !== "critical") continue;
        if (level !== run.watchdog) {
          await updateRun(db, run.id, { watchdog: level });
          await deps.runs.appendEvent(run.id, "watchdog", { level, silentForMs: now.getTime() - silenceClock(run).getTime() });
        }
        if (level === "suspicious" || level === "critical") {
          counts[level] += 1;
          /*
           * A task that says another reason keeps it. On 2026-11-19 a Reviewer blocked MYORGA-416 with its reason, then
           * its run hung on a shell command. The silence sentence replaced the reason, and the board showed To do.
           */
          const task = run.taskId ? await findTask(db, run.companyId, run.taskId) : null;
          if (run.taskId && (!task?.blockedReasonCode || task.blockedReasonCode === "inactivity")) {
            const agent = await findAgent(db, run.companyId, run.agentId);
            const minutes = Math.round((now.getTime() - silenceClock(run).getTime()) / 60_000); // nearest minute: the clock starts a few ms after the run is `running`
            await deps.blockers.block(null, { companyId: run.companyId, taskId: run.taskId, cause: "inactivity", params: { agent: agent?.name ?? "The agent", minutes, level }, runId: run.id });
          }
        } else if (run.taskId && (run.watchdog === "suspicious" || run.watchdog === "critical")) {
          await clearInactivity(run.companyId, run.taskId, "run_advanced", run.id); // output resumed: the run moved on by itself
        }
      }
      return counts;
    },

    async decide(companyId: string, runId: string, input: WatchdogDecisionCreate, actor: Actor): Promise<WatchdogDecision> {
      const run = await findRun(db, companyId, runId);
      if (!run) throw new NotFoundError("Run not found", { runId });
      if (run.status !== "running") throw new ConflictError(`Run is ${run.status}`, { status: run.status });
      const snoozedUntil = input.decision === "snooze" ? new Date(Date.now() + (input.snoozeMinutes ?? 30) * 60_000) : null;
      const row = await insertDecision(db, { id: newId(), companyId, runId, decision: input.decision, snoozedUntil, note: input.note ?? null, decidedByKind: actor.kind, decidedById: actor.id });
      if (input.decision === "snooze") await updateRun(db, runId, { watchdog: "snoozed", watchdogSnoozedUntil: snoozedUntil });
      if (input.decision === "dismiss") await updateRun(db, runId, { watchdog: "not_applicable", watchdogDismissed: true });
      if ((input.decision === "snooze" || input.decision === "dismiss") && run.taskId) await clearInactivity(companyId, run.taskId, "operator", runId);
      await deps.runs.appendEvent(runId, "watchdog", { decision: input.decision, snoozedUntil: snoozedUntil?.toISOString() ?? null, note: input.note ?? null });
      if (input.decision === "kill") {
        // The executor's finalize reads the mark when the abort lands: `watchdog_killed` (retryable) instead of `cancelled`.
        await mergeMarks(db, runId, { watchdogKill: true });
        await updateRun(db, runId, { cancelRequestedAt: new Date() });
      }
      return toWatchdogDecision(row);
    },

    async list(companyId: string, runId: string): Promise<WatchdogDecisionList> {
      if (!(await findRun(db, companyId, runId))) throw new NotFoundError("Run not found", { runId });
      return { items: (await listDecisions(db, runId)).map(toWatchdogDecision) };
    },
  };
}
export type Watchdog = ReturnType<typeof createWatchdog>;
