import type { Database } from "@hindsight-os/db";
import { isNeedsYou, type Inbox, type InboxHire, type InboxItem, type InboxReason, type Task, type User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findAgent, listPendingApproval, toAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { listInboxRows, upsertDismissal, upsertReadState } from "../repos/inbox";
import { findTask, toTask } from "../repos/tasks";

export interface InboxServiceDeps {
  db: Database;
}

const ORDER: Record<InboxReason, number> = { needs_you: 0, awaiting_review: 1, assigned_to_you: 2, waiting: 3 };

/** `needs_you` wins over everything (a stall only the operator can clear), then review, then the user's own tasks, then stalls the runtime clears itself. */
export function inboxReason(task: Task, userId: string): InboxReason | null {
  if (task.blockedReason && isNeedsYou(task.blockedReason)) return "needs_you";
  if (task.status === "in_review") return "awaiting_review";
  if (task.assignee?.kind === "user" && task.assignee.id === userId && task.status !== "done" && task.status !== "cancelled") return "assigned_to_you";
  if (task.blockedReason && task.status !== "done" && task.status !== "cancelled") return "waiting";
  return null;
}

/** Group order, then urgency (priority 0 means none and sorts last), then newest first. */
export function compareInboxItems(a: InboxItem, b: InboxItem): number {
  if (a.reason !== b.reason) return ORDER[a.reason] - ORDER[b.reason];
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

  /**
   * The hires an agent asked for and the operator has not answered, oldest first, each with the agent that asked —
   * one question with two buttons, answerable without leaving the inbox.
   */
  async function listHires(companyId: string): Promise<InboxHire[]> {
    const pending = await listPendingApproval(db, companyId);
    return Promise.all(
      pending.map(async (row) => {
        const hiredBy = row.hiredByAgentId ? await findAgent(db, companyId, row.hiredByAgentId) : null;
        return { agent: toAgent(row), requestedBy: hiredBy ? toAgent(hiredBy) : null };
      }),
    );
  }

  /** The inbox without the company check, for callers (the overview) that have already verified it. Dismissed tasks are already filtered out by the query. */
  async function listForCompany(companyId: string, user: User): Promise<Inbox> {
    const items: InboxItem[] = [];
    for (const row of await listInboxRows(db, companyId, user.id)) {
      const task = toTask(row.task);
      const reason = inboxReason(task, user.id);
      if (reason) items.push({ task, reason, unread: row.unread });
    }
    items.sort(compareInboxItems);
    return { items, unreadCount: items.filter((item) => item.unread).length, hires: await listHires(companyId) };
  }

  return {
    /** Spec §6: tasks assigned to the user that are not done or cancelled, plus in_review tasks regardless of assignee, plus (P2) open tasks with a blocked reason, each with a reason and (P0) an unread flag, plus (P1) the hires waiting for the operator. */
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
