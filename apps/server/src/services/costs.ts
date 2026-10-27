import { newId, type Database, type Executor } from "@hindsight-os/db";
import { priceUsage, utcWindow, type Actor, type BudgetScopeKind, type CostBreakdown, type CostBreakdownBy, type CostEvent, type CostEventCreate, type CostSummary, type TaskCost } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/cost-events";
import type { RunRow } from "../repos/runs";
import { findTask } from "../repos/tasks";
import { insertReceipt, markComplete, nextSequence } from "../repos/usage-receipts";
import { findWake } from "../repos/wakes";
import type { RunService } from "../runtime/runs";

export interface CostServiceDeps {
  db: Database;
  log: Logger;
  runs: Pick<RunService, "onFinished" | "onUsage" | "attachBilling">;
}

/** The window a cost query defaults to: the current UTC month to date (the budgets' default window too). */
export const defaultRange = (now = new Date()) => ({ from: utcWindow("month", now).start, to: now });

export function createCostService(deps: CostServiceDeps) {
  const { db } = deps;

  /**
   * Who the run is billed to when the breakdown is grouped by person. Inventory A2's costs row lists a by-user
   * breakdown, and Paperclip resolves a "responsible user" during admission; this is that resolution, in order:
   * the task's user assignee (whose work this is), then the user who asked for the wake. An agent-assigned task woken
   * by a timer has nobody responsible, and the event is unattributed — `key: null`, which the web names from `en.json`.
   */
  async function responsibleUserFor(tx: Executor, run: RunRow): Promise<string | null> {
    if (run.taskId) {
      const task = await findTask(tx, run.companyId, run.taskId);
      if (task?.assigneeKind === "user" && task.assigneeId) return task.assigneeId;
    }
    if (run.wakeId) {
      const wake = await findWake(tx, run.wakeId);
      if (wake?.requestedByKind === "user" && wake.requestedById) return wake.requestedById;
    }
    return null;
  }

  /** One event per run, keyed `run:<id>`: a replayed finish, a retried transaction, or a double listener books nothing twice. */
  async function book(
    tx: Executor,
    input: {
      companyId: string;
      agentId: string | null;
      taskId: string | null;
      projectId: string | null;
      runId: string | null;
      responsibleUserId: string | null;
      idempotencyKey: string;
      occurredAt: Date;
      usage: Parameters<typeof priceUsage>[0];
    },
  ): Promise<{ event: CostEvent; inserted: boolean }> {
    const priced = priceUsage(input.usage);
    const { row, inserted } = await repo.insertCostEvent(tx, {
      id: newId(),
      companyId: input.companyId,
      agentId: input.agentId,
      taskId: input.taskId,
      projectId: input.projectId,
      runId: input.runId,
      responsibleUserId: input.responsibleUserId,
      idempotencyKey: input.idempotencyKey,
      provider: input.usage.provider ?? "unknown",
      model: input.usage.model ?? "unknown",
      inputTokens: input.usage.inputTokens,
      cachedInputTokens: input.usage.cachedInputTokens,
      cacheWriteTokens: input.usage.cacheWriteTokens,
      outputTokens: input.usage.outputTokens,
      costCents: String(priced.costCents),
      status: priced.status,
      pricingVersion: priced.pricing?.version ?? null,
      pricing: priced.pricing ? { ...priced.pricing } : null,
      occurredAt: input.occurredAt,
    });
    return { event: repo.toCostEvent(row), inserted };
  }

  const service = {
    /**
     * Every finished run books exactly one event, from the usage the adapter reported (or nothing when it reported
     * none). Registered as an in-transaction `onFinished` listener and therefore writes on the finish's own `tx`: the
     * ledger row and the run row commit together, so the ledger can never drift from the runs it bills. It only
     * writes — the budget evaluation that reads this row back is a post-commit listener (Decisions).
     */
    async onRunFinished(run: RunRow, tx: Executor): Promise<CostEvent | null> {
      const usage = run.usage;
      if (!usage && run.costCents === null) return null;
      const { event } = await book(tx, {
        companyId: run.companyId,
        agentId: run.agentId,
        taskId: run.taskId,
        projectId: run.taskId ? ((await findTask(tx, run.companyId, run.taskId))?.projectId ?? null) : null,
        runId: run.id,
        responsibleUserId: await responsibleUserFor(tx, run),
        idempotencyKey: `run:${run.id}`,
        occurredAt: run.finishedAt ?? new Date(),
        usage: {
          provider: usage?.provider ?? null,
          model: usage?.model ?? run.model ?? null,
          inputTokens: usage?.inputTokens ?? 0,
          outputTokens: usage?.outputTokens ?? 0,
          cachedInputTokens: usage?.cachedInputTokens ?? 0,
          cacheWriteTokens: usage?.cacheWriteTokens ?? 0,
          reportedCostCents: run.costCents,
          // This object is built field by field. The adapter's billing reaches pricing only because this line
          // copies it. The manual `book()` call below gives no billing, because `UsageToPrice.billing` is
          // optional and a hand-written event has no CLI to report one.
          billing: usage?.billing ?? null,
        },
      });
      await markComplete(tx, run.companyId, run.id);
      return event;
    },

    /** The receipt is evidence, not accounting: the ledger is booked once at finish. */
    async onUsageEvent(run: RunRow, data: Record<string, unknown>): Promise<void> {
      await insertReceipt(db, { id: newId(), companyId: run.companyId, runId: run.id, sequence: await nextSequence(db, run.id), receipt: data, complete: false });
    },

    async billedFor(runIds: readonly string[]): Promise<Map<string, number>> {
      return repo.sumByRun(db, runIds);
    },

    /**
     * A manual event is the operator's own: they are the responsible person on the by-person breakdown. `null`
     * is an event nobody is responsible for — a meter's booking for a browser no person asked for — and it
     * lands unattributed, like a timer-woken run's; it is never the company's id in a column meant for a user.
     */
    async create(companyId: string, input: CostEventCreate, by: Actor | null): Promise<CostEvent> {
      const { event, inserted } = await book(db, {
        companyId,
        agentId: input.agentId,
        taskId: input.taskId,
        projectId: input.taskId ? ((await findTask(db, companyId, input.taskId))?.projectId ?? null) : null,
        runId: null,
        responsibleUserId: by?.kind === "user" ? by.id : null,
        idempotencyKey: input.idempotencyKey ?? `manual:${newId()}`,
        occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
        usage: { provider: input.provider, model: input.model, inputTokens: input.inputTokens, outputTokens: input.outputTokens, cachedInputTokens: input.cachedInputTokens, cacheWriteTokens: input.cacheWriteTokens, reportedCostCents: input.costCents },
      });
      if (!inserted) throw new ConflictError("A cost event with that key already exists", { idempotencyKey: input.idempotencyKey });
      return event;
    },

    async list(companyId: string, range: { from?: string | undefined; to?: string | undefined }): Promise<{ items: CostEvent[] }> {
      const window = range.from || range.to ? { from: new Date(range.from ?? 0), to: new Date(range.to ?? Date.now()) } : defaultRange();
      return { items: (await repo.listCostEvents(db, companyId, window, 500)).map(repo.toCostEvent) };
    },

    async summary(companyId: string, range: { from?: string | undefined; to?: string | undefined }): Promise<CostSummary> {
      const window = range.from || range.to ? { from: new Date(range.from ?? 0), to: new Date(range.to ?? Date.now()) } : defaultRange();
      return { ...(await repo.sumCostEvents(db, companyId, window.from, window.to)), from: window.from.toISOString(), to: window.to.toISOString() };
    },

    async breakdown(companyId: string, by: CostBreakdownBy, range: { from?: string | undefined; to?: string | undefined }): Promise<CostBreakdown> {
      const window = range.from || range.to ? { from: new Date(range.from ?? 0), to: new Date(range.to ?? Date.now()) } : defaultRange();
      return { by, from: window.from.toISOString(), to: window.to.toISOString(), rows: await repo.breakdownCostEvents(db, companyId, by, window.from, window.to) };
    },

    /** The task and its subtasks, so a parent shows what the whole branch cost. */
    async forTask(companyId: string, taskId: string): Promise<TaskCost> {
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      return { taskId, ...(await repo.sumForTaskSubtree(db, companyId, taskId)) };
    },

    /** Admission reads the ledger for its daily cap, never `runs.cost_cents`. */
    spentCentsForAgentToday(agentId: string, now = new Date()): Promise<number> {
      const day = utcWindow("day", now);
      return repo.sumForAgentInWindow(db, agentId, day.start, day.end);
    },

    /**
     * What one budget scope has spent in one window, with the unpriced count that scope's policy needs (Task 7's
     * `observe` and `checkAdmission` are its only callers). It takes an `Executor` rather than using `db`, because
     * admission runs inside the scheduler's claim transaction and must see that transaction's own holds.
     */
    spentCentsInWindowForScope(
      tx: Executor,
      companyId: string,
      scope: { scopeKind: BudgetScopeKind; scopeId: string },
      from: Date,
      to: Date,
    ): Promise<{ costCents: number; unpricedEventCount: number }> {
      return repo.sumInWindowForScope(tx, companyId, scope, from, to);
    },
  };

  // In-transaction: the ledger row commits with the run row. The budget re-evaluation that reads it back is
  // registered on `afterFinished` by the budget service (Task 7), never here.
  deps.runs.onFinished(async (run, tx) => void (await service.onRunFinished(run, tx)));
  deps.runs.onUsage((run, data) => service.onUsageEvent(run, data));
  deps.runs.attachBilling((runIds) => service.billedFor(runIds));
  return service;
}

export type CostService = ReturnType<typeof createCostService>;
