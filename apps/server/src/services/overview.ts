import type { Database } from "@hindsight-os/db";
import { AgentStatus, OVERVIEW_ACTIVITY_LIMIT, OVERVIEW_RECENT_RUNS, TaskStatus, type Overview, type OverviewSeries, type User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { countAgentsByStatus, countAgentsInError, toApiStatus } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { countCompanyRunsInWindow, countRunsByDay } from "../repos/runs";
import { listRecentActivity, toTaskActivity } from "../repos/task-activity";
import { countTasksByCreatedDay, countTasksByStatus, toTaskSummary } from "../repos/tasks";
import type { RunService } from "../runtime/runs";
import type { BudgetService } from "./budgets";
import type { CostService } from "./costs";
import type { InboxService } from "./inbox";
import type { WaitingService } from "./waiting";

export interface OverviewServiceDeps {
  db: Database;
  inbox: InboxService;
  runs: RunService;
  costs: CostService;
  budgets: BudgetService;
  /** What waits on the person. The tile counts it the same way as the rail and the team screens. */
  waiting: Pick<WaitingService, "list">;
}

const DAY_MS = 86_400_000;

/** Every key present with a zero, so the stat tiles never read undefined. */
export function countsByKey<K extends string>(keys: readonly K[], rows: readonly { key: K; n: number }[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of keys) out[key] = 0;
  for (const row of rows) out[row.key] = (out[row.key] ?? 0) + row.n;
  return out;
}

/** The UTC calendar day of an instant, as the series keys it. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export function createOverviewService(deps: OverviewServiceDeps) {
  const { db, inbox, runs, costs, waiting, budgets } = deps;
  return {
    /** Spec §6 plus P9 W3: counts, the inbox size, the month's spend against the company's policy, the latest runs, the 20 most recent activity rows. */
    async get(companyId: string, user: User): Promise<Overview> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const now = new Date();
      const [agentRows, taskRows, inboxResult, recent, errored, live, recentRuns, weekRuns, spend, pending, budget] = await Promise.all([
        countAgentsByStatus(db, companyId),
        countTasksByStatus(db, companyId),
        inbox.listForCompany(companyId, user), // the company was verified just above
        listRecentActivity(db, companyId, OVERVIEW_ACTIVITY_LIMIT),
        countAgentsInError(db, companyId),
        runs.live(companyId),
        runs.recent(companyId, OVERVIEW_RECENT_RUNS),
        countCompanyRunsInWindow(db, companyId, new Date(now.getTime() - 7 * DAY_MS), now),
        costs.summary(companyId, {}),
        waiting.list(companyId),
        budgets.overview(companyId, { scopeKind: "company", scopeId: companyId }),
      ]);
      const monthly = budget.policies.find((policy) => policy.scopeKind === "company" && policy.isActive && policy.windowKind === "month");
      return {
        agentsByStatus: countsByKey(AgentStatus.options, agentRows.map((row) => ({ key: toApiStatus(row.status), n: row.n }))),
        tasksByStatus: countsByKey(TaskStatus.options, taskRows.map((row) => ({ key: row.status, n: row.n }))),
        // A decision waiting on the operator is work only they can clear, so it counts here like an inbox item.
        awaitingYou: inboxResult.items.length + inboxResult.decisions.length,
        recentActivity: recent.map((row) => ({ activity: toTaskActivity(row.activity), task: toTaskSummary(row.task) })),
        running: new Set(live.items.filter((item) => item.run.status === "running").map((item) => item.agent.id)).size,
        errored,
        // The work items, the questions and the proposed rules of the waiting queue. The rail sums the same queue, so the two agree.
        pendingApprovals: pending.groups.reduce((total, group) => total + group.items.length + group.questions.length + group.rules.length, 0),
        spendMonthCents: Math.round(spend.costCents),
        unpricedRunsMonth: spend.unpricedEventCount,
        includedRunsMonth: spend.includedEventCount,
        budgetMonthCents: monthly ? monthly.amountCents : null,
        recentRuns: recentRuns.items,
        moreRuns: Math.max(0, weekRuns - recentRuns.items.length),
      };
    },

    /** P9 W3: one bucket per UTC day, oldest first, every day present even when empty. */
    async series(companyId: string, days: number, now = new Date()): Promise<OverviewSeries> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      const start = new Date(end.getTime() - days * DAY_MS);
      const [runRows, taskRows] = await Promise.all([countRunsByDay(db, companyId, start, end), countTasksByCreatedDay(db, companyId, start, end)]);
      const out: OverviewSeries["days"] = [];
      for (let i = 0; i < days; i++) {
        const date = utcDay(new Date(start.getTime() + i * DAY_MS));
        const r = { completed: 0, failed: 0, cancelled: 0 };
        for (const row of runRows) if (row.day === date && (row.status === "completed" || row.status === "failed" || row.status === "cancelled")) r[row.status] += row.n;
        const tasks = countsByKey(
          TaskStatus.options,
          taskRows.filter((row) => row.day === date).map((row) => ({ key: row.status, n: row.n })),
        );
        const finished = r.completed + r.failed;
        out.push({ date, runs: r, tasks, successRate: finished > 0 ? r.completed / finished : null });
      }
      return { days: out };
    },
  };
}

export type OverviewService = ReturnType<typeof createOverviewService>;
