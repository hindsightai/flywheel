import type { Database } from "@hindsight-os/db";
import { AgentStatus, OVERVIEW_ACTIVITY_LIMIT, TaskStatus, type Overview, type User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { countAgentsByStatus, toApiStatus } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { listRecentActivity, toTaskActivity } from "../repos/task-activity";
import { countTasksByStatus, toTaskSummary } from "../repos/tasks";
import type { InboxService } from "./inbox";

export interface OverviewServiceDeps {
  db: Database;
  inbox: InboxService;
}

/** Every key present with a zero, so the stat tiles never read undefined. */
export function countsByKey<K extends string>(keys: readonly K[], rows: readonly { key: K; n: number }[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of keys) out[key] = 0;
  for (const row of rows) out[row.key] = (out[row.key] ?? 0) + row.n;
  return out;
}

export function createOverviewService(deps: OverviewServiceDeps) {
  const { db, inbox } = deps;
  return {
    /** Spec §6: counts (agents by status, tasks by status, awaiting-you) and the 20 most recent activity rows. */
    async get(companyId: string, user: User): Promise<Overview> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const [agentRows, taskRows, inboxResult, recent] = await Promise.all([
        countAgentsByStatus(db, companyId),
        countTasksByStatus(db, companyId),
        inbox.listForCompany(companyId, user), // the company was verified just above
        listRecentActivity(db, companyId, OVERVIEW_ACTIVITY_LIMIT),
      ]);
      return {
        agentsByStatus: countsByKey(AgentStatus.options, agentRows.map((row) => ({ key: toApiStatus(row.status), n: row.n }))),
        tasksByStatus: countsByKey(TaskStatus.options, taskRows.map((row) => ({ key: row.status, n: row.n }))),
        // A decision waiting on the operator is work only they can clear, so it counts here like an inbox item.
        awaitingYou: inboxResult.items.length + inboxResult.decisions.length,
        recentActivity: recent.map((row) => ({ activity: toTaskActivity(row.activity), task: toTaskSummary(row.task) })),
      };
    },
  };
}

export type OverviewService = ReturnType<typeof createOverviewService>;
