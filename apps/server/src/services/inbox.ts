import type { Database } from "@hindsight-os/db";
import type { Inbox, InboxItem, User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { listInboxRows, upsertDismissal, upsertReadState } from "../repos/inbox";
import { findTask, toTask } from "../repos/tasks";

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

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  async function requireTask(companyId: string, taskId: string): Promise<void> {
    await requireCompany(companyId);
    if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { companyId, taskId });
  }

  /** The inbox without the company check, for callers (the overview) that have already verified it. Dismissed tasks are already filtered out by the query. */
  async function listForCompany(companyId: string, user: User): Promise<Inbox> {
    const rows = await listInboxRows(db, companyId, user.id);
    const items: InboxItem[] = rows.map((row) => ({
      task: toTask(row.task),
      reason: row.task.status === "in_review" ? "awaiting_review" : "assigned_to_you",
      unread: row.unread,
    }));
    items.sort(compareInboxItems);
    return { items, unreadCount: items.filter((item) => item.unread).length };
  }

  return {
    /** Spec §6: tasks assigned to the user that are not done or cancelled, plus in_review tasks regardless of assignee, each with a reason and (P0) an unread flag. */
    async list(companyId: string, user: User): Promise<Inbox> {
      await requireCompany(companyId);
      return listForCompany(companyId, user);
    },
    listForCompany,
    /** The task page calls this on open. Idempotent. */
    async markRead(companyId: string, taskId: string, user: User): Promise<void> {
      await requireTask(companyId, taskId);
      await upsertReadState(db, { companyId, taskId, userId: user.id });
    },
    /** Hides the task from this user's inbox until something happens on it. */
    async dismiss(companyId: string, taskId: string, user: User): Promise<void> {
      await requireTask(companyId, taskId);
      await upsertDismissal(db, { companyId, taskId, userId: user.id });
    },
  };
}

export type InboxService = ReturnType<typeof createInboxService>;
