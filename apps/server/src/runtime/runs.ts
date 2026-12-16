import { newId, type Database, type Executor } from "@hindsightai/db";
import type { Actor, FailureCode, LiveRuns, Run, RunEffects, RunElsewhereList, RunEventKind, RunList, RunListQuery, RunLogChunk, RunOutcome, RunStatus, RunUsage, TaskRunChange, TaskRunChangeKind, WakeReason, WakeupResult } from "@hindsightai/shared";
import { decodeCursor, encodeCursor } from "../db/cursor";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { insertRunEvent, listRunEvents, toRunEvent } from "../repos/run-events";
import { insertLogChunk, listAllChunks, listChunksFrom, MAX_LOG_CHUNK_BYTES, nextLogPosition } from "../repos/run-logs";
import * as repo from "../repos/runs";
import { notifyOrganization } from "../repos/organization-notify";
import { insertActivity } from "../repos/task-activity";
import { findTask, toTaskSummary, updateTask } from "../repos/tasks";
import type { WakeService } from "../services/wakes";
import type { RunEventBus } from "./event-bus";
import { MAX_ATTEMPTS } from "./retries";

export interface RunServiceDeps {
  db: Database;
  log: Logger;
  bus: RunEventBus;
  /** FLYWHEEL_RUN_LOG_MAX_BYTES; beyond it the log keeps a truncation marker and drops the rest. */
  logMaxBytes: number;
  /** retry-now enqueues a `retry` wake. */
  wakes: Pick<WakeService, "enqueue">;
}

export interface CreateRunInput {
  companyId: string;
  agentId: string;
  taskId: string | null;
  wakeId: string | null;
  invocationSource: WakeReason;
  harness: string;
  model?: string | null | undefined;
  attempt?: number | undefined;
  retryOfRunId?: string | null | undefined;
  forceFreshSession?: boolean | undefined;
}

export interface FinishInput {
  status: Extract<RunStatus, "completed" | "failed" | "cancelled" | "scheduled_retry">;
  exitCode: number | null;
  signal: string | null;
  usage: RunUsage | null;
  costCents: number | null;
  summary: string | null;
  outcome: RunOutcome | null;
  effects: RunEffects | null;
  failureCode: FailureCode | null;
  failureMessage: string | null;
  result: Record<string, unknown>;
  retryAt?: Date | null | undefined;
  sessionId?: string | null | undefined;
}

const TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  queued: ["running", "cancelled", "failed"],
  running: ["completed", "failed", "cancelled", "scheduled_retry"],
  scheduled_retry: ["cancelled", "failed"],
  completed: [],
  failed: [],
  cancelled: [],
};

const TRUNCATION_MARK = "\n[run output truncated: the log reached its size limit]\n";
const encoder = new TextEncoder();
/** Event kinds the adapter produces (the watchdog's silence clock moves on them); status, system, watchdog, effect, and comment_delivered are the runtime's own. */
const ADAPTER_EVENT_KINDS: ReadonlySet<RunEventKind> = new Set<RunEventKind>(["assistant", "tool_use", "tool_result", "stderr", "usage", "adapter"]);

/** Everything that writes a run row goes through here, so status transitions, activity, and the bus stay consistent. */
/** Postgres refuses the byte 0x00 in a text column, and a command's output can hold any byte. */
const withoutNul = (text: string): string => text.replaceAll("\u0000", "");

export function createRunService(deps: RunServiceDeps) {
  const { db, log, bus } = deps;
  /**
   * P3, in-transaction: called inside `finish`'s `apply` on that transaction. A listener here may only WRITE, and only
   * the rows that must commit with the run: the `run:<id>` cost event and the reservation settle. Throwing rolls the
   * finish back, which is the point — the ledger can never drift from the runs it bills.
   */
  const finishedListeners: ((run: repo.RunRow, tx: Executor) => Promise<void>)[] = [];
  /**
   * P3, post-commit: called once `finish`'s own transaction has committed, before `finish` returns. Everything that
   * reads the ledger back or takes another lock lives here — budget evaluation, opening an incident, pausing a scope
   * (which cancels the agent's other runs and so locks run rows the finish transaction was still holding). A throw is
   * logged and swallowed: the run has already finished, and the next supervisor sweep sees the same state.
   */
  const afterFinishedListeners: ((run: repo.RunRow) => Promise<void>)[] = [];
  /** P3: one call per `usage` event, for the usage receipts. */
  const usageListeners: ((run: repo.RunRow, data: Record<string, unknown>) => Promise<void>)[] = [];
  /** P3: fills `Run.billedCents` from the ledger; until a filler is attached every run reads null. */
  let billingFiller: ((runIds: readonly string[]) => Promise<Map<string, number>>) | null = null;

  async function afterFinish(row: repo.RunRow): Promise<void> {
    for (const listener of afterFinishedListeners) {
      try { await listener(row); }
      catch (err) {
        log.warn("after-finish listener failed", { runId: row.id, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  async function load(id: string, executor: Executor = db): Promise<repo.RunRow> {
    const row = await repo.findRunById(executor, id);
    if (!row) throw new NotFoundError("Run not found", { runId: id });
    return row;
  }

  function assertTransition(from: RunStatus, to: RunStatus): void {
    if (!TRANSITIONS[from].includes(to)) throw new ConflictError(`Run cannot move from ${from} to ${to}`, { from, to });
  }

  async function record(tx: Executor, run: repo.RunRow, kind: "run_started" | "run_finished", data: Record<string, unknown>): Promise<void> {
    if (!run.taskId) return;
    await insertActivity(tx, { id: newId(), companyId: run.companyId, taskId: run.taskId, actorKind: "agent", actorId: run.agentId, kind, data: { runId: run.id, ...data } });
  }

  async function appendEvent(runId: string, kind: RunEventKind, data: Record<string, unknown>, executor?: Executor): Promise<void> {
    const run = await load(runId, executor ?? db);
    if (ADAPTER_EVENT_KINDS.has(kind)) await repo.updateRun(executor ?? db, runId, { lastOutputAt: new Date() });
    // Keep sequence allocation, insertion and cross-process notification in commit order.
    const store = async (tx: Executor) => {
      const event = await insertRunEvent(tx, newId(), run.companyId, runId, kind, boundPayload(data));
      await bus.publish(runId, run.companyId, toRunEvent(event), tx);
    };
    if (executor) await store(executor);
    else await db.transaction(store);
    if (kind === "usage") {
      for (const listener of usageListeners) {
        // A receipt that cannot be written must not lose the event the operator can already see.
        try {
          await listener(run, data);
        } catch (err) {
          log.warn("usage listener failed", { runId, error: err instanceof Error ? err.message : String(err) });
        }
      }
    }
  }

  /** Fills `billedCents` from the ledger; null until the cost service attaches itself (and in the P2 tests, which never do). */
  async function withBilling(rows: readonly repo.RunRow[]): Promise<Run[]> {
    const runs = rows.map(repo.toRun);
    if (!billingFiller || runs.length === 0) return runs;
    const billed = await billingFiller(runs.map((run) => run.id));
    return runs.map((run) => ({ ...run, billedCents: billed.get(run.id) ?? null }));
  }

  /** Status frames carry the task id so the task stream (`company:<id>` channel) can filter without a lookup. */
  const statusData = (run: repo.RunRow, data: Record<string, unknown>) => ({ ...data, taskId: run.taskId });

  return {
    async create(executor: Executor | null, input: CreateRunInput): Promise<Run> {
      const row = await repo.insertRun(executor ?? db, {
        id: newId(),
        companyId: input.companyId,
        agentId: input.agentId,
        taskId: input.taskId,
        wakeId: input.wakeId,
        scope: input.taskId ? "task" : "company",
        invocationSource: input.invocationSource,
        harness: input.harness,
        model: input.model ?? null,
        attempt: input.attempt ?? 1,
        retryOfRunId: input.retryOfRunId ?? null,
        forceFreshSession: input.forceFreshSession ?? false,
      });
      await bus.publish(row.id, row.companyId, { id: newId(), runId: row.id, seq: 0, kind: "status", data: statusData(row, { status: "queued" }), createdAt: row.createdAt.toISOString() }, executor ?? db);
      return repo.toRun(row);
    },

    /** queued → running; the task moves to in_progress. */
    async start(id: string): Promise<Run> {
      const row = await db.transaction(async (tx) => {
        const run = await repo.lockRun(tx, id);
        if (!run) throw new NotFoundError("Run not found", { runId: id });
        assertTransition(run.status, "running");
        const now = new Date();
        const updated = (await repo.updateRun(tx, id, { status: "running", startedAt: now }))!;
        await record(tx, updated, "run_started", { invocationSource: run.invocationSource });
        // The live stream hears of the start when this transaction commits.
        await notifyOrganization(tx, { source: "run", id, companyId: run.companyId, status: "running" });
        if (run.taskId) {
          const task = await findTask(tx, run.companyId, run.taskId);
          if (task && (task.status === "todo" || task.status === "backlog" || task.status === "triage" || task.status === "blocked")) {
            await updateTask(tx, run.companyId, task.id, { status: "in_progress" });
            // `auto`: the runtime's move, not an agent effect (the executor's effects count skips it).
            await insertActivity(tx, { id: newId(), companyId: run.companyId, taskId: task.id, actorKind: "agent", actorId: run.agentId, kind: "status_changed", data: { before: task.status, after: "in_progress", runId: run.id, auto: true } });
          }
        }
        return updated;
      });
      await appendEvent(id, "status", statusData(row, { status: "running" }));
      return repo.toRun(row);
    },

    async markProcessStarted(id: string, pid: number | null): Promise<void> {
      await repo.updateRun(db, id, { processStartedAt: new Date(), lastOutputAt: new Date() });
      await appendEvent(id, "adapter", { phase: "process_started", pid });
    },

    async setDeadline(id: string, at: Date | null): Promise<void> {
      await repo.updateRun(db, id, { executionControlDeadlineAt: at });
    },

    async setSession(id: string, sessionId: string | null, model: string | null): Promise<void> {
      await repo.updateRun(db, id, { sessionId, ...(model ? { model } : {}) });
    },

    /** Terminal transitions and scheduled_retry; the finalizer (Task 9) decides what to pass. */
    async finish(id: string, input: FinishInput, executor?: Executor): Promise<Run> {
      const apply = async (tx: Executor) => {
        const run = await repo.lockRun(tx, id);
        if (!run) throw new NotFoundError("Run not found", { runId: id });
        assertTransition(run.status, input.status);
        const updated = (await repo.updateRun(tx, id, {
          status: input.status,
          finishedAt: new Date(),
          exitCode: input.exitCode,
          signal: input.signal,
          usage: input.usage,
          costCents: input.costCents,
          summary: input.summary === null ? null : withoutNul(input.summary),
          outcome: input.outcome,
          effects: input.effects,
          failureCode: input.failureCode,
          failureMessage: input.failureMessage === null ? null : withoutNul(input.failureMessage),
          result: input.result,
          retryAt: input.retryAt ?? null,
          executionControlDeadlineAt: null,
          ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
        }))!;
        // `billing`, because the reported cents are an API list price and a subscription run is not charged them.
        await record(tx, updated, "run_finished", { status: input.status, outcome: input.outcome, failureCode: input.failureCode, costCents: input.costCents, billing: input.usage?.billing ?? null });
        // The ledger books this run's cost and settles its reservations on this very transaction, so a crash between
        // the two is impossible and the `run:<id>` key makes a replay a no-op.
        for (const listener of finishedListeners) await listener(updated, tx);
        // The live stream hears of the end when this transaction commits, and never of a finish that rolled back.
        await notifyOrganization(tx, { source: "run", id, companyId: run.companyId, status: input.status });
        return updated;
      };
      const row = executor ? await apply(executor) : await db.transaction(apply);
      // A caller holding a transaction dispatches the post-commit listeners after its own commit.
      if (!executor) await afterFinish(row);
      /**
       * The terminal frame carries who and what, because it is the one frame something outside this run reads.
       *
       * A company-wide listener — the live toasts — sees "a run failed" and can say nothing useful about it: a
       * status frame names a task by id, and an id is neither a sentence nor a link. One lookup, once per run
       * finishing rather than once per event, turns that into "Wren Ito stopped on ACME-1" with somewhere to go.
       */
      // Part E, Task E5: the row is final now. A status frame that cannot be written must not stop what the run does next.
      try {
        const subject = await repo.findRunSubject(executor ?? db, row.companyId, id);
        await appendEvent(id, "status", statusData(row, { status: input.status, outcome: input.outcome, failureCode: input.failureCode, ...subject }), executor);
      } catch (err) {
        if (executor) throw err; // Its open transaction must roll back and be retried.
        log.error("the final status event of a run was not recorded", { runId: id, error: err instanceof Error ? err.message : String(err) });
      }
      log.info("run finished", { runId: id, status: input.status, outcome: input.outcome, failureCode: input.failureCode });
      return executor ? repo.toRun(row) : (await withBilling([row]))[0]!;
    },

    async afterCommittedFinish(id: string): Promise<Run> {
      const row = await load(id);
      await afterFinish(row);
      return (await withBilling([row]))[0]!;
    },

    /** Operator cancel; the executor (Task 9) sees cancelRequestedAt and kills the process. */
    async requestCancel(companyId: string, id: string, reason: string): Promise<Run> {
      // Cancellation and queued → running make their decision under the same row lock.
      // Otherwise a claimed harness could start just before the API terminally cancels the queued row.
      const outcome = await db.transaction(async tx => {
        const run = await repo.lockRun(tx, id);
        if (!run || run.companyId !== companyId) throw new NotFoundError("Run not found", { runId: id });
        if (run.status === "queued" || run.status === "scheduled_retry") {
          const view = await this.finish(id, { status: "cancelled", exitCode: null, signal: null, usage: null, costCents: null, summary: null, outcome: null, effects: null, failureCode: "cancelled", failureMessage: reason, result: {} }, tx);
          return { finished: true, view };
        }
        if (run.status !== "running") throw new ConflictError(`Run is already ${run.status}`, { status: run.status });
        const updated = (await repo.updateRun(tx, id, { cancelRequestedAt: new Date() }))!;
        await appendEvent(id, "system", { message: "Cancel requested", reason }, tx);
        return { finished: false, view: repo.toRun(updated) };
      });
      return outcome.finished ? this.afterCommittedFinish(id) : outcome.view;
    },

    /**
     * Retries a run: a scheduled retry is promoted now, a failed run gets one more attempt while attempts
     * remain. `actor` is null when the supervisor retries (Task 9): nobody is impersonated, and the `supervisor_actions`
     * row is the record of who did it.
     */
    async retryNow(companyId: string, id: string, actor: Actor | null): Promise<WakeupResult> {
      const run = await repo.findRun(db, companyId, id);
      if (!run) throw new NotFoundError("Run not found", { runId: id });
      if (run.status !== "scheduled_retry" && run.status !== "failed") throw new ConflictError(`Run is ${run.status}; only a scheduled or failed run can be retried`, { status: run.status });
      // The supervisor's one extra attempt is deliberate and bounded by its own record, so it is allowed past MAX_ATTEMPTS; the operator's is not.
      if (actor !== null && run.status === "failed" && run.attempt >= MAX_ATTEMPTS) throw new ConflictError("Retries are exhausted for this run; wake the agent for a fresh attempt", { code: "retry_exhausted", attempt: run.attempt });
      if (run.status === "scheduled_retry") {
        await this.finish(id, { status: "failed", exitCode: run.exitCode, signal: run.signal, usage: run.usage, costCents: run.costCents, summary: run.summary, outcome: "failed", effects: run.effects, failureCode: run.failureCode as FailureCode, failureMessage: run.failureMessage, result: { ...(run.result ?? {}), retried: true } });
      }
      const outcome = await deps.wakes.enqueue(null, { companyId, agentId: run.agentId, taskId: run.taskId, reason: "retry", detail: `now:${run.id}`, requestedBy: actor, payload: { retryOfRunId: run.id, attempt: run.attempt + 1 } });
      if (outcome.kind === "refused") return { wake: outcome.wake, run: null, refused: outcome.reason };
      if (outcome.kind === "enqueued" || outcome.kind === "deferred") return { wake: outcome.wake, run: null, refused: null };
      if (outcome.kind === "coalesced") return { wake: outcome.into, run: null, refused: null };
      return { wake: null, run: null, refused: null };
    },

    /** Asks each run of the task to end. `exceptRunId` is the run that closed the task: it ends by itself. */
    async cancelActiveForTask(companyId: string, taskId: string, reason: string, exceptRunId: string | null): Promise<void> {
      for (const run of await repo.listActiveForTask(db, companyId, taskId)) {
        if (run.id !== exceptRunId) await this.requestCancel(companyId, run.id, reason);
      }
    },

    async cancelActiveForAgent(companyId: string, agentId: string, reason: string): Promise<number> {
      let n = 0;
      for (const run of await repo.listActiveForAgent(db, companyId, agentId)) {
        await this.requestCancel(companyId, run.id, reason);
        n += 1;
      }
      return n;
    },

    appendEvent,

    /** Inside `finish`'s transaction, after the activity row, on that `tx`. Writes only; throwing rolls the finish back. */
    onFinished(listener: (run: repo.RunRow, tx: Executor) => Promise<void>): void {
      finishedListeners.push(listener);
    },
    /** After `finish`'s transaction commits, before it returns. For work that reads back or takes another lock; a throw is logged, not rethrown. */
    afterFinished(listener: (run: repo.RunRow) => Promise<void>): void {
      afterFinishedListeners.push(listener);
    },
    /** Called by `appendEvent` for every `usage` event, outside any transaction. */
    onUsage(listener: (run: repo.RunRow, data: Record<string, unknown>) => Promise<void>): void {
      usageListeners.push(listener);
    },
    /** One batched lookup per list, so `GET /runs` stays a single extra query. */
    attachBilling(fn: (runIds: readonly string[]) => Promise<Map<string, number>>): void {
      billingFiller = fn;
    },

    /** Chunks are split at 64 KiB on byte boundaries (never inside a UTF-8 sequence or a surrogate pair); past the cap the marker is written once and nothing more. */
    async appendLog(runId: string, stream: "stdout" | "stderr" | "system", output: string): Promise<void> {
      const text = withoutNul(output);
      if (!text) return;
      const run = await load(runId);
      // The silence clock moves on every byte the adapter produces, stored or not: a run past the log cap is not a stalled run.
      await repo.updateRun(db, runId, { lastOutputAt: new Date() });
      if (run.logBytes >= deps.logMaxBytes || run.marks.logTruncated) return;
      let remaining = text;
      let total = run.logBytes;
      while (remaining.length > 0) {
        let piece = remaining;
        let bytes = encoder.encode(piece);
        while (bytes.length > MAX_LOG_CHUNK_BYTES) {
          piece = piece.slice(0, Math.floor(piece.length * (MAX_LOG_CHUNK_BYTES / bytes.length)));
          bytes = encoder.encode(piece);
        }
        // A cut that lands between a high and a low surrogate would store two replacement characters; move it back one code unit.
        if (piece.length < remaining.length && /[\uD800-\uDBFF]$/.test(piece)) {
          piece = piece.slice(0, -1);
          bytes = encoder.encode(piece);
        }
        if (total + bytes.length > deps.logMaxBytes) {
          const marker = encoder.encode(TRUNCATION_MARK);
          const pos = await nextLogPosition(db, runId);
          await insertLogChunk(db, { id: newId(), companyId: run.companyId, runId, seq: pos.seq, stream: "system", byteOffset: pos.offset, byteLength: marker.length, chunk: TRUNCATION_MARK });
          await repo.mergeMarks(db, runId, { logTruncated: true }); // later appends stop here, so no output and no second marker ever follow the marker
          return;
        }
        const pos = await nextLogPosition(db, runId);
        await insertLogChunk(db, { id: newId(), companyId: run.companyId, runId, seq: pos.seq, stream, byteOffset: pos.offset, byteLength: bytes.length, chunk: piece });
        total += bytes.length;
        remaining = remaining.slice(piece.length);
      }
      await bus.publish(runId, run.companyId, { id: newId(), runId, seq: 0, kind: "log", data: { stream, bytes: encoder.encode(text).length }, createdAt: new Date().toISOString() });
    },

    async readLog(companyId: string, id: string, offset: number, limitBytes: number): Promise<RunLogChunk> {
      const run = await repo.findRun(db, companyId, id);
      if (!run) throw new NotFoundError("Run not found", { runId: id });
      const chunks = await listChunksFrom(db, id, offset, limitBytes);
      const parts: Uint8Array[] = [];
      let collected = 0;
      for (const chunk of chunks) {
        const bytes = encoder.encode(chunk.chunk);
        const start = Math.max(0, offset - chunk.byteOffset);
        const slice = bytes.subarray(start, Math.min(bytes.length, start + (limitBytes - collected)));
        parts.push(slice);
        collected += slice.length;
        if (collected >= limitBytes) break;
      }
      const content = new TextDecoder("utf-8", { fatal: false }).decode(concat(parts));
      const nextOffset = offset + collected;
      return { runId: id, offset, content, nextOffset: nextOffset < run.logBytes ? nextOffset : null, totalBytes: run.logBytes };
    },

    async listLogChunks(id: string) {
      return listAllChunks(db, id);
    },

    async get(companyId: string, id: string): Promise<Run> {
      const row = await repo.findRun(db, companyId, id);
      if (!row) throw new NotFoundError("Run not found", { runId: id });
      return (await withBilling([row]))[0]!;
    },

    async list(companyId: string, query: RunListQuery): Promise<RunList> {
      const beforeId = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
      const filter: repo.RunFilter = {};
      if (query.agentId) filter.agentId = query.agentId;
      if (query.taskId) filter.taskId = query.taskId;
      if (query.status) filter.status = query.status;
      if (query.from) filter.from = new Date(query.from);
      if (query.to) filter.to = new Date(query.to);
      const rows = await repo.listRuns(db, companyId, filter, query.limit + 1, beforeId);
      const page = rows.slice(0, query.limit);
      const last = page[page.length - 1];
      const refs = await repo.taskRefsFor(db, companyId, [...new Set(page.flatMap((row) => (row.taskId ? [row.taskId] : [])))]);
      const byId = new Map(refs.map((ref) => [ref.id, ref]));
      const items = (await withBilling(page)).map((run) => ({ ...run, task: run.taskId ? (byId.get(run.taskId) ?? null) : null }));
      return { items, nextCursor: rows.length > query.limit && last ? encodeCursor(last.id) : null };
    },

    /** Run six, fault 2: the runs that changed this task while they ran on another task or on none, newest first. */
    async elsewhere(companyId: string, taskId: string): Promise<RunElsewhereList> {
      const changes = await repo.changesByOtherRuns(db, companyId, taskId);
      const byRun = new Map<string, TaskRunChange[]>();
      for (const change of changes) {
        const list = byRun.get(change.runId) ?? [];
        const at = change.at.toISOString();
        if (!list.some((seen) => seen.kind === change.kind && seen.at === at)) list.push({ kind: change.kind as TaskRunChangeKind, at });
        byRun.set(change.runId, list);
      }
      const rows = await repo.findRunsByIds(db, companyId, [...byRun.keys()]);
      const refs = await repo.taskRefsFor(db, companyId, [...new Set(rows.flatMap((row) => (row.taskId ? [row.taskId] : [])))]);
      const refOf = new Map(refs.map((ref) => [ref.id, ref]));
      const items = (await withBilling(rows)).map((run) => ({ ...run, task: run.taskId ? (refOf.get(run.taskId) ?? null) : null, changes: byRun.get(run.id) ?? [] }));
      return { items };
    },

    /** P9 W3: the latest runs whatever their state, live first, with who and on what — the dashboard strip. */
    async recent(companyId: string, limit: number): Promise<LiveRuns> {
      const rows = await repo.listRecentRunsWithContext(db, companyId, limit);
      const billed = await withBilling(rows.map((r) => r.run));
      return { items: rows.map((r, i) => ({ run: billed[i]!, agent: { id: r.agent.id, name: r.agent.name, slug: r.agent.slug }, task: r.task ? toTaskSummary(r.task) : null })) };
    },

    async live(companyId: string, limit = 50): Promise<LiveRuns> {
      const rows = await repo.listLiveRuns(db, companyId, limit);
      const billed = await withBilling(rows.map((r) => r.run));
      return { items: rows.map((r, i) => ({ run: billed[i]!, agent: { id: r.agent.id, name: r.agent.name, slug: r.agent.slug }, task: r.task ? toTaskSummary(r.task) : null })) };
    },

    async events(companyId: string, id: string, after: number, limit: number) {
      if (!(await repo.findRun(db, companyId, id))) throw new NotFoundError("Run not found", { runId: id });
      const rows = await listRunEvents(db, id, after, limit);
      const last = rows[rows.length - 1];
      return { items: rows.map(toRunEvent), nextAfter: last ? last.seq : null };
    },
  };
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Event-payload bounds: strings 16 KiB, arrays 50, objects 100 keys, depth 6. */
export function boundPayload(value: unknown, depth = 0): Record<string, unknown> {
  const bound = (v: unknown, d: number): unknown => {
    /*
     * Postgres refuses `\u0000` in jsonb with 22P05. On 2026-11-21 a fetched PDF put raw bytes in a tool result, the
     * write failed, and the server stopped. The NUL goes from every string and every key before the write.
     */
    if (typeof v === "string") {
      const clean = withoutNul(v);
      return clean.length > 16 * 1024 ? `${clean.slice(0, 16 * 1024)}\n[truncated ${clean.length - 16 * 1024} chars]` : clean;
    }
    if (Array.isArray(v)) return d >= 6 ? { _truncated: true, type: "array", originalLength: v.length } : [...v.slice(0, 50).map((x) => bound(x, d + 1)), ...(v.length > 50 ? [{ _truncated: true, omittedItems: v.length - 50 }] : [])];
    if (v && typeof v === "object") {
      if (d >= 6) return { _truncated: true, type: "object", keys: Object.keys(v).slice(0, 20) };
      const entries = Object.entries(v as Record<string, unknown>);
      const out: Record<string, unknown> = Object.fromEntries(entries.slice(0, 100).map(([k, x]) => [withoutNul(k), bound(x, d + 1)]));
      if (entries.length > 100) out._truncated = true;
      return out;
    }
    return v;
  };
  return bound(value, depth) as Record<string, unknown>;
}

export type RunService = ReturnType<typeof createRunService>;
