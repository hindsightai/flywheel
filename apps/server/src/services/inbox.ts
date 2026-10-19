import type { Database } from "@hindsight-os/db";
import type { Inbox, InboxItem, User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { listInboxTasks, toTask } from "../repos/tasks";

export interface InboxServiceDeps {
  db: Database;
}

/** Review first, then urgency (priority 0 means none and sorts last), then newest first. */
export function compareInboxItems(a: InboxItem, b: InboxItem): number {
  if (a.reason !== b.reason) return a.reason === "awaiting_review" ? -1 : 1;
  const rank = (priority: number) => (priority === 0 ? 5 : priority);
  const byPriority = rank(a.task.priority) - rank(b.task.priority);
  if (byPriority !== 0) return byPriority;
  return a.task.id < b.task.id ? 1 : a.task.id > b.task.id ? -1 : 0;
}

export function createInboxService(deps: InboxServiceDeps) {
  const { db } = deps;

  /** The inbox without the company check, for callers (the overview) that have already verified it. */
  async function listForCompany(companyId: string, user: User): Promise<Inbox> {
    const rows = await listInboxTasks(db, companyId, user.id);
    const items: InboxItem[] = rows.map((row) => ({ task: toTask(row), reason: row.status === "in_review" ? "awaiting_review" : "assigned_to_you" }));
    items.sort(compareInboxItems);
    return { items };
  }

  return {
    /** Spec §6: tasks assigned to the user that are not done or cancelled, plus in_review tasks regardless of assignee, each with a reason. */
    async list(companyId: string, user: User): Promise<Inbox> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      return listForCompany(companyId, user);
    },
    listForCompany,
  };
}

export type InboxService = ReturnType<typeof createInboxService>;
