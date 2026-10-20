import type { Database } from "@hindsight-os/db";
import { OVERVIEW_ACTIVITY_LIMIT, type ActivityHub } from "@hindsight-os/shared";
import { utcDayWindow } from "../db/dates";
import { NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { countCompanyRunsInWindow, listRuns, toRun } from "../repos/runs";
import { listRecentActivity, toTaskActivity } from "../repos/task-activity";
import { toTaskSummary } from "../repos/tasks";
import type { CostService } from "./costs";

export const ACTIVITY_RUN_LIMIT = 20;

export function createActivityService(deps: { db: Database; costs: Pick<CostService, "summary"> }) {
  const { db } = deps;
  return {
    /** The hub: the 20 newest runs, today's counts (UTC day, like the caps), and the activity feed. Cost breakdowns are P3. */
    async get(companyId: string): Promise<ActivityHub> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const window = utcDayWindow(new Date());
      const [runs, startedToday, failedToday, summary, feed] = await Promise.all([
        listRuns(db, companyId, {}, ACTIVITY_RUN_LIMIT),
        countCompanyRunsInWindow(db, companyId, window.start, window.end),
        countCompanyRunsInWindow(db, companyId, window.start, window.end, ["failed"]),
        // The priced ledger, not `runs.cost_cents`: the hub's today tile and the Costs page answer from one place.
        deps.costs.summary(companyId, { from: window.start.toISOString(), to: window.end.toISOString() }),
        listRecentActivity(db, companyId, OVERVIEW_ACTIVITY_LIMIT),
      ]);
      return { runs: runs.map(toRun), today: { runs: startedToday, costCents: Math.round(summary.costCents), failed: failedToday }, feed: feed.map((row) => ({ activity: toTaskActivity(row.activity), task: toTaskSummary(row.task) })) };
    },
  };
}
export type ActivityService = ReturnType<typeof createActivityService>;
