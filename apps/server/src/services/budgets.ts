import { newId, type Database, type Executor } from "@hindsight-os/db";
import { utcWindow, type BlockedReasonCode, type BlockedReasonParams, type BudgetIncident, type BudgetIncidentResolve, type BudgetOverview, type BudgetPolicy, type BudgetPolicyUpsert, type BudgetScopeKind } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import * as incidents from "../repos/budget-incidents";
import * as policies from "../repos/budget-policies";
import * as reservations from "../repos/budget-reservations";
import { findCompanyById } from "../repos/companies";
import { findProject } from "../repos/projects";
import type { RunRow } from "../repos/runs";
import { hasBudgetParkedWakes, releaseBudgetParkedWakes } from "../repos/wakes";
import { findTask, listTasksBlockedByCodes } from "../repos/tasks";
import type { RunService } from "../runtime/runs";
import type { AgentService } from "./agents";
import type { CostService } from "./costs";
import type { GovernanceBlockers } from "./governance-blockers";

export interface BudgetServiceDeps {
  db: Database;
  log: Logger;
  costs: Pick<CostService, "spentCentsInWindowForScope">;
  agents: Pick<AgentService, "pause" | "resume">;
  /** Both finish hooks: `onFinished` settles inside the transaction, `afterFinished` evaluates once it has committed. */
  runs: Pick<RunService, "onFinished" | "afterFinished">;
  /** A resume clears the budget sentence it put on the covering tasks, through the one writer of those columns. */
  governance: Pick<GovernanceBlockers, "release">;
  /** Project and company pausing lives here rather than in their services: a budget is the only thing that pauses them. */
  setProjectPause(companyId: string, projectId: string, reason: "budget" | null): Promise<void>;
  setCompanyPause(companyId: string, reason: "budget" | null): Promise<void>;
}

/** The amount the inbox proposes when the operator raises a budget: observed + 25%, rounded up to the next dollar, at least a dollar over the limit. */
export function suggestedAmountCents(observed: number, limit: number): number {
  const raised = Math.max(observed * 1.25, limit + 100);
  return Math.ceil(raised / 100) * 100;
}

/** The three sentences a budget writes on a task. A resume clears these and nothing else. */
const BUDGET_BLOCKED_CODES: readonly BlockedReasonCode[] = ["budget_hard_stop", "budget_would_exceed", "budget_unpriced"];

/**
 * The tasks one scope answers for. `provider` and a resume read this same rule.
 *
 * They have to agree. `provider` decides which task a scope's open incident speaks for. A resume decides which
 * task's sentence that scope may clear. A task either side missed keeps a sentence nobody lifts.
 */
function coversTask(scope: { scopeKind: string; scopeId: string }, task: { projectId: string | null; assigneeKind: string | null; assigneeId: string | null }): boolean {
  if (scope.scopeKind === "company") return true;
  if (scope.scopeKind === "project") return task.projectId !== null && task.projectId === scope.scopeId;
  return task.assigneeKind === "agent" && task.assigneeId === scope.scopeId;
}

/** Whether this policy counts at all: the operator turned it on and gave it a limit. A zero limit measures nothing. */
function counts(policy: { isActive: boolean; amountCents: number }): boolean {
  return policy.isActive && policy.amountCents > 0;
}

/**
 * Whether this policy can stop work: it counts, and it stops at its own limit.
 *
 * Admission, the resume guard and the pause all ask this. They have to give one answer. Say admission refuses
 * for a policy the guard reads as harmless. The work then stays stopped with nothing left to raise. Reverse the
 * disagreement and the resume frees an agent whose every wake is refused.
 */
function stops(policy: { isActive: boolean; amountCents: number; hardStopEnabled: boolean }): boolean {
  return counts(policy) && policy.hardStopEnabled;
}

/** Spent + held against the limit: `ok`, `warning` past the warn percent, `hard_stop` at or over the limit. */
export function stateOf(policy: { amountCents: number; warnPercent: number }, observedCents: number, heldCents: number): "ok" | "warning" | "hard_stop" {
  if (policy.amountCents <= 0) return "ok";
  const total = observedCents + heldCents;
  if (total >= policy.amountCents) return "hard_stop";
  if (total >= (policy.amountCents * policy.warnPercent) / 100) return "warning";
  return "ok";
}

export function createBudgetService(deps: BudgetServiceDeps) {
  const { db } = deps;

  async function scopeName(tx: Executor, companyId: string, scopeKind: BudgetScopeKind, scopeId: string): Promise<string> {
    if (scopeKind === "agent") return (await findAgent(tx, companyId, scopeId))?.name ?? "An agent";
    if (scopeKind === "project") return (await findProject(tx, companyId, scopeId))?.name ?? "A project";
    return (await findCompanyById(tx, companyId))?.name ?? "The company";
  }

  /** What one policy has spent and holds in its current window; the one query every caller shares. */
  async function observe(tx: Executor, row: policies.PolicyRow, now: Date) {
    const window = utcWindow(row.windowKind, now);
    const spent = await deps.costs.spentCentsInWindowForScope(tx, row.companyId, { scopeKind: row.scopeKind, scopeId: row.scopeId }, window.start, window.end);
    return { window, observedCents: spent.costCents, unpricedEventCount: spent.unpricedEventCount, heldCents: await reservations.sumHeld(tx, row.id) };
  }

  /** Whether the scope is already paused for a budget. One query, shared by `evaluate` and `present`. */
  async function pausedForBudget(row: policies.PolicyRow): Promise<boolean> {
    if (row.scopeKind === "agent") return (await findAgent(db, row.companyId, row.scopeId))?.pauseReason === "budget";
    if (row.scopeKind === "project") return (await findProject(db, row.companyId, row.scopeId))?.pauseReason === "budget";
    return (await findCompanyById(db, row.companyId))?.pauseReason === "budget";
  }

  /** Pausing the scope: the agent through its own service (so its runs are cancelled and its wakes refused), the others in place. */
  async function pauseScope(row: policies.PolicyRow): Promise<void> {
    if (row.scopeKind === "agent") await deps.agents.pause(row.companyId, row.scopeId, "budget");
    else if (row.scopeKind === "project") await deps.setProjectPause(row.companyId, row.scopeId, "budget");
    else await deps.setCompanyPause(row.companyId, "budget");
  }

  /**
   * Resuming lifts only a budget pause: an agent the operator paused by hand stays paused.
   *
   * Four places carry one stop. A resume that lifts some of them brings the work back in parts. They are the
   * scope's pause, the parked wakes, the policy's open hard incident, and each covering task's sentence.
   * `provider` reads the incident. An open incident restates `budget_hard_stop` at the next recompute, so the
   * task names a budget it is now inside.
   */
  async function resumeScope(row: policies.PolicyRow): Promise<void> {
    if (row.scopeKind === "agent") await deps.agents.resume(row.companyId, row.scopeId, { onlyPauseReason: "budget" });
    else if (row.scopeKind === "project") await deps.setProjectPause(row.companyId, row.scopeId, null);
    else await deps.setCompanyPause(row.companyId, null);
    // A budget refusal parks its wake until the window rolls, so the queue is not starved by work that cannot
    // run. A raise is the other way out of it, and it has to take effect now rather than at the window's end.
    const released = await releaseBudgetParkedWakes(db, row.companyId);
    if (released > 0) deps.log.info("budget raise released parked wakes", { companyId: row.companyId, released });
    // The limit now allows the work, so the question this policy asked has its answer.
    const closed = await incidents.resolveOpenHardIncidentsForPolicy(db, row.id);
    for (const task of await listTasksBlockedByCodes(db, row.companyId, BUDGET_BLOCKED_CODES)) {
      if (!coversTask(row, task)) continue;
      await db.transaction((tx) => deps.governance.release(tx, { companyId: row.companyId, taskId: task.id, codes: BUDGET_BLOCKED_CODES, resolvedBy: "operator" }));
    }
    if (closed.length > 0) deps.log.info("budget resume closed its hard incidents", { companyId: row.companyId, policyId: row.id, closed: closed.length });
  }

  /**
   * The stop itself, without the question that goes with new spending.
   *
   * `reconsider` needs this half alone. Asking the question belongs to a booked cost. An incident is one question
   * the operator answers once, and `budget_incidents_open_unique` is partial on `status = 'open'`. So it stops a
   * second open row and lets a new one through after the answer. Opening one here put an answered question back
   * in the inbox whenever the operator edited any of the company's budgets.
   */
  async function applyHardStop(row: policies.PolicyRow, observedCents: number): Promise<void> {
    // Already paused for this budget: pausing again would cancel runs that are already cancelled. A cancel is
    // itself a finish, so this check also keeps the cascade of finishes from re-entering for ever.
    if (!stops(row) || (await pausedForBudget(row))) return;
    await pauseScope(row);
    deps.log.warn("budget hard stop", { companyId: row.companyId, scopeKind: row.scopeKind, scopeId: row.scopeId, observedCents, amountCents: row.amountCents });
  }

  /**
   * The warning goes when the number that raised it goes.
   *
   * A warning stops nothing, so it blocks no resume and `resumeScope` leaves it alone. That is right. It is wrong
   * that it outlives its own condition: the Boss restated 103 events to a subscription price of zero, and two
   * companies kept a warning about money they had not spent. The row is dismissed rather than resolved, because
   * the operator answered nothing.
   */
  async function withdrawWarnings(row: policies.PolicyRow): Promise<void> {
    const withdrawn = await incidents.withdrawOpenWarnIncidentsForPolicy(db, row.id);
    if (withdrawn.length > 0) {
      deps.log.info("budget warning withdrawn; the spend no longer passes the warn percent", { companyId: row.companyId, policyId: row.id, withdrawn: withdrawn.length });
    }
  }

  /**
   * After every booked cost, and only once that cost has committed: open the warn or hard incident, and pause on a
   * hard stop. Never called inside a finish transaction — `pauseScope` cancels the agent's other runs, which locks run
   * rows (Decisions).
   */
  async function evaluate(row: policies.PolicyRow, now: Date): Promise<void> {
    // This asks `counts`. A policy the operator set to watch still reports that its limit was passed.
    if (!counts(row)) return;
    const { window, observedCents, heldCents } = await observe(db, row, now);
    const state = stateOf(row, observedCents, heldCents);
    if (state === "ok") return;
    const thresholdKind = state === "hard_stop" ? ("hard" as const) : ("warn" as const);
    await incidents.openIncident(db, {
      id: newId(),
      companyId: row.companyId,
      policyId: row.id,
      scopeKind: row.scopeKind,
      scopeId: row.scopeId,
      windowKind: row.windowKind,
      windowStart: window.start,
      windowEnd: window.end,
      thresholdKind,
      amountLimitCents: row.amountCents,
      amountObservedCents: String(observedCents),
    });
    if (state === "hard_stop") await applyHardStop(row, observedCents);
  }

  /**
   * The same scope, as `listCovering` and `pausedForBudget` read it.
   *
   * Both of those find the company policy by `companyId` alone and ignore its `scopeId`. So two company rows
   * with different `scopeId` values each stop the same company. `upsert` now refuses to write such a row. This
   * keeps the rows already stored in agreement with both readers.
   */
  function sameScope(a: policies.PolicyRow, b: policies.PolicyRow): boolean {
    if (a.scopeKind !== b.scopeKind) return false;
    return a.scopeKind === "company" || a.scopeId === b.scopeId;
  }

  /**
   * Whether another policy of the same scope still reads hard stop.
   *
   * `reconsider` decides from one policy row. A scope can hold a day policy in hard stop and a month policy
   * reading ok. One pass pauses the scope and the next resumes it. The scope then ends active while admission
   * refuses every one of its wakes. One raise anywhere in the company reaches that state, so the resume checks
   * the scope's other policies first.
   */
  async function stillStoppedByAnother(row: policies.PolicyRow, now: Date, all: readonly policies.PolicyRow[]): Promise<boolean> {
    for (const other of all) {
      if (other.id === row.id || !sameScope(other, row) || !stops(other)) continue;
      const seen = await observe(db, other, now);
      if (stateOf(other, seen.observedCents, seen.heldCents) === "hard_stop") return true;
    }
    return false;
  }

  /**
   * Whether a budget still holds work in this company, read once per pass.
   *
   * Admission decides from the live policy and the ledger, and it writes no pause. So a cap holds every wake of a
   * scope the stored flag never names: the refusal parks the wake until the window rolls and writes the task's
   * sentence, no run starts, so no run finishes, so `evaluate`, the one writer of that flag, never runs. A resume
   * that waits for the flag lifts nothing, and the operator's raise does nothing at all. A live company sat over a
   * $25 cap with four tasks blocked and four wakes parked to November 1, and the raise to $100 started no run.
   *
   * These are the three rows a stop leaves behind. They are read once for the whole pass rather than once per
   * policy, because `reconsiderEveryPolicy` walks every policy of the company and a company with no budget
   * trouble must not pay per policy for this.
   */
  async function budgetHoldsWork(companyId: string): Promise<boolean> {
    if (await hasBudgetParkedWakes(db, companyId)) return true;
    if ((await listTasksBlockedByCodes(db, companyId, BUDGET_BLOCKED_CODES)).length > 0) return true;
    return (await incidents.listOpenIncidents(db, companyId)).some((row) => row.thresholdKind === "hard");
  }

  /**
   * Lift the stop when nothing this scope answers for still asks for it.
   *
   * The stored pause is one of the four places a stop is written, and admission writes none of them. So a resume
   * asks for either: the pause, or work a budget still holds. `resumeScope` is the precise half. It is safe with
   * nothing to clean, and it clears only this scope's own incidents and the tasks this scope covers.
   */
  async function liftStop(row: policies.PolicyRow, now: Date, all: readonly policies.PolicyRow[], holdsWork: boolean): Promise<boolean> {
    if (!holdsWork && !(await pausedForBudget(row))) return false;
    if (await stillStoppedByAnother(row, now, all)) return false;
    await resumeScope(row);
    return true;
  }

  /**
   * Every policy of the company, after the operator edits any one of them.
   *
   * One run stops two scopes, because every covering policy is evaluated. Lifting both pauses took one raise per
   * scope. Take a company with a $25 company cap and two $8 agent caps. Only the raised scope came back.
   *
   * The list and the held work are read once here and passed down. The operator raises a cap while every scope is
   * paused. That is the state where each pass needs them. The first resume of the pass clears what it covers, so
   * a later policy reads `holdsWork` as true and resumes a scope with nothing left to clean. That costs the four
   * queries of `resumeScope` and changes no row.
   */
  async function reconsiderEveryPolicy(companyId: string, now: Date): Promise<void> {
    const all = await policies.listPolicies(db, companyId, {});
    const holdsWork = await budgetHoldsWork(companyId);
    for (const policy of all) await reconsider(policy, now, all, holdsWork);
  }

  /**
   * The limit changed, so the stop is re-decided now.
   *
   * Raising a limit used to change a number and nothing else. The scope stayed paused, the blockers kept their
   * sentences, and the work waited for the next booked cost to re-evaluate a policy that could no longer book one:
   * the Boss raised his company's budget to $2,500 and watched the team stay stopped. The sentence the product
   * shows says "work resumes... when you raise the limit", so raising it has to be what resumes the work.
   */
  async function reconsider(row: policies.PolicyRow, now: Date, all: readonly policies.PolicyRow[], holdsWork: boolean): Promise<void> {
    // Read for every policy, including one that stops nothing: a policy set to watch still opens warnings, and
    // `stateOf` is the one reader of `warnPercent`. That costs two queries per policy on a pass over a company.
    const { observedCents, heldCents } = await observe(db, row, now);
    const state = stateOf(row, observedCents, heldCents);
    // `ok` is the state under the warn percent, and a policy of zero reads `ok`, so turning a budget off goes here too.
    if (state === "ok") await withdrawWarnings(row);
    if (!stops(row)) {
      // This budget stops nothing, so neither does anything it stopped.
      await liftStop(row, now, all, holdsWork);
      return;
    }
    // The stop only. An edit is not new spending, so it asks no new question.
    if (state === "hard_stop") return await applyHardStop(row, observedCents);
    if (await liftStop(row, now, all, holdsWork)) {
      deps.log.info("budget reconsidered; scope resumed", { companyId: row.companyId, scopeKind: row.scopeKind, scopeId: row.scopeId, observedCents, amountCents: row.amountCents });
    }
  }

  const service = {
    /**
     * The admission gate, pure of side effects: the first covering policy that cannot take this run.
     * `observed + held + reservation > amount` refuses with `budget_would_exceed`; at or over the limit it is
     * `budget_hard_stop`; unpriced events in the window under `block` are `budget_unpriced`.
     *
     * A policy that does not stop at its own limit stops nothing at all, including for unpriced usage. That gate
     * used to sit above the `hardStopEnabled` check, so a policy an operator had deliberately set to watch
     * rather than stop refused work anyway, and the only way to find out was an agent that went quiet.
     */
    async checkAdmission(
      tx: Executor,
      input: { companyId: string; agentId: string; projectId: string | null },
    ): Promise<{ code: Extract<BlockedReasonCode, "budget_hard_stop" | "budget_would_exceed" | "budget_unpriced">; params: BlockedReasonParams; retryAt: Date } | null> {
      const now = new Date();
      for (const row of await policies.listCovering(tx, input.companyId, { agentId: input.agentId, projectId: input.projectId })) {
        if (!stops(row)) continue;
        const { observedCents, heldCents, unpricedEventCount } = await observe(tx, row, now);
        const params = { scope: await scopeName(tx, input.companyId, row.scopeKind, row.scopeId), window: row.windowKind };
        /*
         * When it is worth asking again: the end of the window this policy counts in.
         *
         * A budget refusal keeps its wake pending rather than killing it, so the work resumes when the Boss
         * raises the cap. With no time on it the wake stayed due for ever, and `claimDueWakes` takes the fifty
         * oldest due wakes on every tick: fifty of these at the head of the queue admitted nothing and hid every
         * wake behind them. One company over its cap stopped every company on the instance. Resolving the
         * incident clears this, so a raise still takes effect at once rather than at the window's end.
         */
        const retryAt = utcWindow(row.windowKind, now).end;
        if (observedCents + heldCents >= row.amountCents) return { code: "budget_hard_stop", params, retryAt };
        if (observedCents + heldCents + row.reservationCents > row.amountCents) return { code: "budget_would_exceed", params, retryAt };
        if (row.unpricedUsagePolicy === "block" && unpricedEventCount > 0) return { code: "budget_unpriced", params, retryAt };
      }
      return null;
    },

    /** Right after `runs.create`, inside the claim transaction: one held row per covering policy with a reservation. */
    async hold(tx: Executor, runId: string, input: { companyId: string; agentId: string; projectId: string | null }): Promise<number> {
      let held = 0;
      for (const row of await policies.listCovering(tx, input.companyId, { agentId: input.agentId, projectId: input.projectId })) {
        if (!row.isActive || row.reservationCents <= 0) continue;
        await reservations.insertReservation(tx, { id: newId(), companyId: row.companyId, policyId: row.id, runId, agentId: input.agentId, projectId: input.projectId, amountCents: row.reservationCents, state: "held" });
        held += 1;
      }
      return held;
    },

    /**
     * In-transaction half (`runs.onFinished`): the hold becomes the actual, on the finish's own `tx`, beside the
     * `run:<id>` cost event the cost service writes there. Both commit with the run row, so a held reservation can
     * never outlive the run that holds it. Nothing here reads the ledger back and nothing here takes another lock.
     */
    async settleOnFinish(run: RunRow, tx: Executor): Promise<void> {
      await reservations.settleForRun(tx, run.id);
    },

    /**
     * Post-commit half (`runs.afterFinished`): every covering policy is re-evaluated against the ledger row that has
     * just committed. This is the half that must not run inside the finish — `evaluate` can pause the scope, and
     * pausing an agent cancels its other runs, which takes `SELECT … FOR UPDATE` on run rows the finish transaction
     * was still holding, including its own.
     */
    async evaluateAfterFinish(run: RunRow): Promise<void> {
      // A run row carries no project, so a run's project is its task's — the same lookup the cost service does for
      // the ledger row. A run with no task (a heartbeat, a manual wake) is covered by the company policy only.
      const projectId = run.taskId ? ((await findTask(db, run.companyId, run.taskId))?.projectId ?? null) : null;
      for (const row of await policies.listCovering(db, run.companyId, { agentId: run.agentId, projectId })) await evaluate(row, new Date());
    },

    /**
     * A policy written inside the caller's transaction, and only where the scope has none for that window: onboarding
     * gives every new company its starting monthly budget this way, and a repeat or a budget the Boss already set is
     * left alone (null). The company's existence is the caller's to have checked; onboarding holds its row locked.
     */
    async createWithin(tx: Executor, companyId: string, input: BudgetPolicyUpsert): Promise<policies.PolicyRow | null> {
      return policies.insertPolicyIfAbsent(tx, { id: newId(), companyId, ...input, isActive: input.amountCents > 0 });
    },

    /**
     * The Chief of Staff raises one agent's limit, within what the company itself has left.
     *
     * The only way an agent could raise a budget was `raiseBudget`: a percentage, capped by a supervisor limit
     * that defaults to zero, allowed once per budget window, and only against an incident that is already open.
     * So on every company as shipped, an agent-level budget that stopped the work could not be lifted by anyone
     * but the Boss, however many thousands the company had left. The Chief could watch her team stop and do
     * nothing.
     *
     * The bound here is the company's own money rather than a percentage: she may give an agent any limit the
     * company budget still has room for, counting what every other agent is already allowed. That is the number
     * the Boss set, and it is the only one he has to think about.
     */
    async raiseAgentWithinCompany(companyId: string, agentId: string, amountCents: number): Promise<BudgetPolicy> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const now = new Date();
      const all = await policies.listPolicies(db, companyId, {});
      const company = all.find((row) => row.scopeKind === "company" && row.isActive && row.amountCents > 0);
      const mine = all.find((row) => row.scopeKind === "agent" && row.scopeId === agentId);
      if (company) {
        const othersAllowed = all.filter((row) => row.scopeKind === "agent" && row.scopeId !== agentId && row.isActive).reduce((sum, row) => sum + row.amountCents, 0);
        const room = company.amountCents - othersAllowed;
        if (amountCents > room) {
          throw new ValidationError(`The company budget has room for ${room} cents of this agent's limit`, { field: "amountCents", roomCents: room, companyAmountCents: company.amountCents });
        }
      }
      const row = await policies.upsertPolicy(db, {
        id: newId(),
        companyId,
        scopeKind: "agent",
        scopeId: agentId,
        windowKind: mine?.windowKind ?? "month",
        amountCents,
        warnPercent: mine?.warnPercent ?? 80,
        reservationCents: mine?.reservationCents ?? 0,
        hardStopEnabled: mine?.hardStopEnabled ?? true,
        unpricedUsagePolicy: mine?.unpricedUsagePolicy ?? "allow",
        isActive: amountCents > 0,
      });
      await reconsiderEveryPolicy(row.companyId, now);
      return service.present(row, now);
    },

    /**
     * One policy per scope and window.
     *
     * A company policy carries the company's own id. `listCovering` and `pausedForBudget` find it by `companyId`
     * alone. So two company rows with different `scopeId` values each stop the same company. Every guard reads
     * them as two scopes, and which row won depended on the write order.
     */
    async upsert(companyId: string, input: BudgetPolicyUpsert): Promise<BudgetPolicy> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      if (input.scopeKind === "company" && input.scopeId !== companyId) {
        throw new ValidationError("A company budget's scope is the company itself", { field: "scopeId", companyId });
      }
      const row = await policies.upsertPolicy(db, { id: newId(), companyId, ...input, isActive: input.amountCents > 0 });
      const now = new Date();
      await reconsiderEveryPolicy(row.companyId, now);
      return service.present(row, now);
    },

    async present(row: policies.PolicyRow, now: Date): Promise<BudgetPolicy> {
      const { window, observedCents, heldCents, unpricedEventCount } = await observe(db, row, now);
      const paused = await pausedForBudget(row);
      return {
        ...policies.toBudgetPolicyBase(row),
        scopeName: await scopeName(db, row.companyId, row.scopeKind, row.scopeId),
        observedCents,
        heldCents,
        unpricedEventCount,
        windowStart: window.start.toISOString(),
        windowEnd: window.end.toISOString(),
        state: stateOf(row, observedCents, heldCents),
        pausedForBudget: Boolean(paused),
      };
    },

    async overview(companyId: string, scope: { scopeKind?: BudgetScopeKind | undefined; scopeId?: string | undefined } = {}): Promise<BudgetOverview> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const now = new Date();
      const rows = await policies.listPolicies(db, companyId, scope);
      const presented = [];
      for (const row of rows) presented.push(await service.present(row, now));
      // Scoped where it is queried: the incidents answer the same question the policies do, so the agent page is
      // never handed another agent's hard stop. With no scope (the inbox) this is still every open incident.
      const open = await incidents.listOpenIncidents(db, companyId, scope);
      const incidentViews: BudgetIncident[] = [];
      for (const row of open) {
        const policy = presented.find((p) => p.id === row.policyId);
        incidentViews.push({
          ...incidents.toBudgetIncidentBase(row),
          scopeName: policy?.scopeName ?? (await scopeName(db, companyId, row.scopeKind, row.scopeId)),
          suggestedAmountCents: suggestedAmountCents(Number(row.amountObservedCents), row.amountLimitCents),
        });
      }
      return {
        policies: presented,
        incidents: incidentViews,
        pausedAgentCount: presented.filter((p) => p.scopeKind === "agent" && p.pausedForBudget).length,
        pausedProjectCount: presented.filter((p) => p.scopeKind === "project" && p.pausedForBudget).length,
      };
    },

    /**
     * The one question a budget incident asks, with its two answers.
     *
     * The raise goes through `reconsiderEveryPolicy`, the same door the budget route uses. This path used to
     * resume the scope itself. It read the policy row before the raise and asked none of the scope's other caps.
     * The inbox and the Chief of Staff both come here, so this is the operator's main path. The agent came back
     * active while a second cap refused every one of its wakes.
     */
    async resolveIncident(companyId: string, id: string, input: BudgetIncidentResolve): Promise<BudgetIncident> {
      const row = await incidents.findIncident(db, companyId, id);
      if (!row) throw new NotFoundError("Budget incident not found", { incidentId: id });
      if (row.status !== "open") throw new ConflictError(`This was already ${row.status}`, { status: row.status });
      // Each answer belongs to one kind. A warning pauses nothing, so there is no pause to keep. A hard stop
      // pauses the scope, so the operator answers it. The card and the inbox offer the right pair for each kind.
      if (input.action === "keep_paused" && row.thresholdKind !== "hard") {
        throw new ValidationError("A warning pauses nothing, so there is no pause to keep", { field: "action", thresholdKind: row.thresholdKind });
      }
      if (input.action === "dismiss_warning" && row.thresholdKind !== "warn") {
        throw new ValidationError("A hard stop pauses the scope, so it needs an answer about the pause", { field: "action", thresholdKind: row.thresholdKind });
      }
      const policy = await policies.findPolicy(db, companyId, row.policyId);
      if (!policy) throw new NotFoundError("Budget policy not found", { policyId: row.policyId });
      if (input.action === "raise_budget_and_resume") {
        await policies.upsertPolicy(db, {
          id: policy.id,
          companyId,
          scopeKind: policy.scopeKind,
          scopeId: policy.scopeId,
          windowKind: policy.windowKind,
          amountCents: input.amountCents,
          reservationCents: policy.reservationCents,
          warnPercent: policy.warnPercent,
          hardStopEnabled: policy.hardStopEnabled,
          unpricedUsagePolicy: policy.unpricedUsagePolicy,
          isActive: true,
        });
        // Every policy, read again after the raise: the row above is the one from before it.
        await reconsiderEveryPolicy(companyId, new Date());
      }
      const resolved = await incidents.resolveIncident(db, id, input.action);
      return {
        ...incidents.toBudgetIncidentBase(resolved),
        scopeName: await scopeName(db, companyId, row.scopeKind, row.scopeId),
        suggestedAmountCents: suggestedAmountCents(Number(row.amountObservedCents), row.amountLimitCents),
      };
    },

    /**
     * The governance provider: a task carries a budget stall only when an open hard incident actually covers *it* —
     * the whole company, the task's own project, or the agent the task is assigned to. Matching on nothing but
     * `thresholdKind` would stamp `budget_hard_stop` on every task the recompute touched the moment one agent went
     * over its own budget, which is the opposite of one sentence that says why *this* task stopped.
     * `listOpenIncidents` is oldest first, so `find` returns the oldest covering incident, which is the one the
     * inbox row for it is also ordered by.
     */
    async provider(tx: Executor, companyId: string, taskId: string) {
      const task = await findTask(tx, companyId, taskId);
      if (!task) return null;
      const open = (await incidents.listOpenIncidents(tx, companyId)).find((row) => row.thresholdKind === "hard" && coversTask(row, task));
      if (!open) return null;
      return { code: "budget_hard_stop" as const, params: { scope: await scopeName(tx, companyId, open.scopeKind, open.scopeId), window: open.windowKind }, since: open.createdAt };
    },
  };

  // The two halves, each on its own hook. This split is the Decisions' rule, and it is the whole of it: settle inside
  // the transaction so the ledger cannot drift, evaluate after it commits so a budget is never evaluated inside a finish.
  deps.runs.onFinished((run, tx) => service.settleOnFinish(run, tx));
  deps.runs.afterFinished((run) => service.evaluateAfterFinish(run));
  return service;
}

export type BudgetService = ReturnType<typeof createBudgetService>;
