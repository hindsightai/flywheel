import type { Database, Executor } from "@hindsight-os/db";
import {
  asksToReadTheWeb,
  isNeedsYou,
  type Actor,
  type BlockedReasonParams,
  type Inbox,
  type InboxDecision,
  type InboxItem,
  type InboxReason,
  type InboxView,
  type InboxSentenceKey,
  type BlockedReasonCode,
  type Task,
  type User,
} from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { clearDismissal, listArchivedRows, listInboxRows, upsertDismissal, upsertReadState } from "../repos/inbox";
import { listPendingInteractions, toTaskInteraction } from "../repos/interactions";
import { findTask, toTask, toTaskSummary } from "../repos/tasks";
import { findUserById } from "../repos/users";
import type { AccessRequestService } from "./access-requests";
import type { ApprovalService } from "./approvals";
import type { BudgetService } from "./budgets";
import type { SecretProposalService } from "./secret-proposals";
import type { TrustService } from "./trust";

/** The driver hands a raw `sql` timestamp back as a string on one path and a Date on another. Both become one ISO string. */
function isoOrNull(at: Date | string | null): string | null {
  if (at === null) return null;
  return at instanceof Date ? at.toISOString() : new Date(at).toISOString();
}

export interface InboxServiceDeps {
  db: Database;
  /** Read-only views the decisions are built from; each already orders its own rows oldest first. */
  approvals: Pick<ApprovalService, "list" | "get">;
  budgets: Pick<BudgetService, "overview">;
  trust: Pick<TrustService, "promotions">;
  /** P5a: an agent asking for a credential it has not got, one row with one sentence and two buttons. */
  secretProposals: Pick<SecretProposalService, "pending">;
  /** P10b D7: an agent asking for an *account* the work needs. The sibling row, and the other side of the same question. */
  accessRequests: Pick<AccessRequestService, "pending">;
  /** Only to learn which task is the Chief's conversation, so her questions are answered on her page. */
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

/** Who asked, in the words the row shows: an agent's name, the user's own, or "Someone" when the asker is gone. */
async function actorLabel(executor: Executor, companyId: string, actor: Actor | null): Promise<string> {
  if (!actor) return "Someone";
  if (actor.kind === "agent") return (await findAgent(executor, companyId, actor.id))?.name ?? "An agent";
  return (await findUserById(executor, actor.id))?.displayName ?? "Someone";
}

/** Whole days a row has been waiting; the web appends the aged suffix from `params.days` (Decisions). */
export const daysWaiting = (since: string, now: Date): number => Math.floor((now.getTime() - Date.parse(since)) / 86_400_000);

/**
 * The key under `decisions.sentence.*` and the one or two verbs each kind offers. Codes and params only: no
 * sentence is composed here.
 *
 * P5 kept this union. A stop that waits opens an approval, and the first loop below already lists every
 * pending approval, so a stopped act reaches this screen with no new source. The other five sources are
 * things no stop can answer: a question an agent asked, a budget a scope has spent, a comment or document
 * written under review, a credential an agent needs, and an account somebody has to connect. None of them is
 * an act on a business function, and none has an act key to read a stop by.
 *
 * `GET .../waiting` answers a narrower question beside it: which work items a person owes, under which
 * function. This answers what needs the operator across the whole company.
 */
export async function buildDecisions(deps: InboxServiceDeps, companyId: string, now = new Date()): Promise<InboxDecision[]> {
  const { db } = deps;
  const decisions: InboxDecision[] = [];

  for (const approval of (await deps.approvals.list(companyId, "pending")).items) {
    const detail = await deps.approvals.get(companyId, approval.id);
    const requester = await actorLabel(db, companyId, approval.requestedBy);
    // P5a: a tool call waiting on the operator is its own row, built from the approval rather than from the action
    // request, so the P3 approval machinery stays the single source and the card renders the typed subject.
    if (approval.kind === "tool_action") {
      const subject = approval.subject?.kind === "tool_call" ? approval.subject : null;
      decisions.push({
        kind: "tool_approval",
        sentence: "tool_approval",
        params: { agent: requester, tool: subject?.toolName ?? approval.title, connection: subject?.connectionName ?? "" },
        since: approval.createdAt,
        actions: ["approve", "decline"],
        approval,
        tasks: detail.tasks,
      });
      continue;
    }
    // A hire's subject is the agent it would start, so the name comes from that agent rather than out of the title.
    // No agent, no name: the row falls back to the generic sentence instead of saying "hire" and leaving a blank.
    const hired = approval.kind === "hire_agent" && typeof approval.payload.agentId === "string" ? await findAgent(db, companyId, approval.payload.agentId) : null;
    const params: BlockedReasonParams = hired ? { requester, name: hired.name } : { requester, title: approval.title };
    // A hire is approve or decline and nothing else: sending one back would leave the `pending_approval` agent with
    // nobody able to resubmit it. Everything else can go back to whoever asked, with the operator's words.
    decisions.push({
      kind: "approval",
      sentence: hired ? "hire_approval" : "generic_approval",
      params,
      since: approval.createdAt,
      actions: hired ? ["approve", "decline"] : ["approve", "decline", "request_revision"],
      approval,
      tasks: detail.tasks,
    });
  }

  for (const row of await listPendingInteractions(db, companyId)) {
    const task = await findTask(db, companyId, row.taskId);
    if (!task) continue;
    const interaction = toTaskInteraction(row);
    const agent = row.requestedByAgentId ? await findAgent(db, companyId, row.requestedByAgentId) : null;
    const sentence: InboxSentenceKey = row.kind === "suggested_tasks" ? "suggested_tasks" : row.kind === "confirmation" || row.kind === "checkbox_confirmation" ? "confirmation" : "question";
    decisions.push({
      kind: "question",
      sentence,
      params: { agent: agent?.name ?? "An agent", title: row.title, identifier: task.identifier },
      since: interaction.createdAt,
      actions: ["answer"],
      interaction,
      task: toTaskSummary(task),
    });
  }

  for (const incident of (await deps.budgets.overview(companyId)).incidents) {
    // A warning stops nothing, so it is asked as a warning: raise the limit, or leave the budget as it is. The
    // row read "has spent its budget and is paused" and offered "Keep paused" for a scope that was running.
    const warning = incident.thresholdKind === "warn";
    decisions.push({
      kind: "budget_incident",
      sentence: warning ? "budget_warning" : "budget_incident",
      params: { scope: incident.scopeName, window: incident.windowKind },
      since: incident.createdAt,
      actions: warning ? ["raise_budget", "dismiss_warning"] : ["keep_paused", "raise_budget"],
      incident,
    });
  }

  for (const promotion of await deps.trust.promotions(companyId)) {
    const task = promotion.taskId ? await findTask(db, companyId, promotion.taskId) : null;
    const agent = await findAgent(db, companyId, promotion.sourceAgentId);
    decisions.push({
      kind: "promotion",
      sentence: "promotion",
      // A document has no task, so the identifier is passed only when there is one: an empty string would render a dangling colon.
      params: { agent: agent?.name ?? "An agent", title: promotion.title, ...(task ? { identifier: task.identifier } : {}) },
      since: promotion.since,
      actions: ["publish", "keep_hidden"],
      promotion,
      task: task ? toTaskSummary(task) : null,
    });
  }

  for (const proposal of await deps.secretProposals.pending(companyId)) {
    const agent = await findAgent(db, companyId, proposal.proposedByAgentId);
    decisions.push({
      kind: "secret_proposal",
      sentence: "secret_proposal",
      // Answer, not Approve: a `secret` proposal needs the value the operator types, and the value goes straight
      // into the vault from the form. Never the key's value in a param — these are the sentence's placeholders.
      params: { agent: agent?.name ?? "An agent", key: proposal.key, title: proposal.name },
      since: proposal.createdAt,
      actions: ["answer", "decline"],
      proposal,
    });
  }

  /**
   * P10b D7: an account the work needs, which the Boss connects in their own interface.
   *
   * `connect` rather than `approve`, because nothing is approved here: the operator goes and connects the account,
   * and the row's first button takes them to the page that does it. Declining is the decision, and stays one.
   *
   * An ask for web reading is a different ask and gets a different button. No connector grants `WebSearch` and
   * `WebFetch`; the asking agent's harness switch does. `allow_web` turns that switch on and closes the ask.
   *
   * An ask that names its sign-in pages gets `sign_in`, which opens a browser at the first of them. The
   * connector catalogue holds no card for a site, so `connect` sent that ask to a search page. `connect`
   * stays for an ask that names no page, where the catalogue is still the only door there is.
   */
  for (const request of await deps.accessRequests.pending(companyId)) {
    const requester = await actorLabel(db, companyId, request.requestedBy);
    const first = asksToReadTheWeb(request) ? "allow_web" : request.origins.length > 0 ? "sign_in" : "connect";
    decisions.push({
      kind: "access_request",
      sentence: "access_request",
      params: { requester, account: request.account },
      since: request.createdAt,
      actions: [first, "decline"],
      request,
    });
  }

  // Oldest first: the thing that has waited longest is the thing to answer next (Decisions).
  decisions.sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  // A row that has waited a day or more carries its age; the web reads `params.days` and appends the suffix from en.json.
  return decisions.map((decision) => {
    const days = daysWaiting(decision.since, now);
    return days >= 1 ? ({ ...decision, params: { ...decision.params, days } } as InboxDecision) : decision;
  });
}

export function createInboxService(deps: InboxServiceDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }


/**
 * The decisions a task is already represented by, as `taskId|code`.
 *
 * A pending question blocks its task, so the task arrives in "Needs you" saying an answer is wanted, while the
 * decision above it says the same thing and carries the Answer button. One thing, listed twice, and counted twice in
 * the sidebar badge — which is `unreadCount + decisions.length`. The same reasoning already removed P1's separate
 * hires list; this is the rest of it.
 *
 * Matched on the code and not just the task, because a task can be in a decision *and* stalled for something else
 * entirely — an approval pending on a task whose agent is paused is two real things, and both belong on the screen.
 * A question decision claims both question codes: a task carries only one of them, so naming both costs nothing and
 * saves this from having to know which interaction kinds map to which code.
 */
function decidedElsewhere(decisions: readonly InboxDecision[]): Set<string> {
  const keys = new Set<string>();
  const add = (taskId: string, ...codes: BlockedReasonCode[]) => codes.forEach((code) => keys.add(`${taskId}|${code}`));
  for (const decision of decisions) {
    if (decision.kind === "question") add(decision.task.id, "question_pending", "confirmation_pending");
    else if (decision.kind === "approval") for (const task of decision.tasks) add(task.id, "approval_pending");
    else if (decision.kind === "tool_approval") for (const task of decision.tasks) add(task.id, "tool_approval_pending");
  }
  return keys;
}

  async function requireTask(companyId: string, taskId: string): Promise<void> {
    await requireCompany(companyId);
    if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { companyId, taskId });
  }

  /**
   * The inbox without the company check, for callers (the overview, the badges, the attention feed) that
   * have already verified it. Dismissed and archived tasks are already filtered out by the query.
   *
   * Takes `{ id }` rather than a whole `User`: it reads nothing else, and a caller that has a user id but
   * not a user row should not have to invent one.
   */
  async function listForCompany(companyId: string, user: Pick<User, "id">): Promise<Inbox> {
    // The decisions come first so the items can leave out what they already say.
    const decisions = await buildDecisions(deps, companyId);
    const decided = decidedElsewhere(decisions);
    const items: InboxItem[] = [];
    for (const row of await listInboxRows(db, companyId, user.id)) {
      const task = toTask(row.task);
      const reason = inboxReason(task, user.id);
      if (!reason) continue;
      if (task.blockedReason && decided.has(`${task.id}|${task.blockedReason.code}`)) continue;
      items.push({ task, reason, unread: row.unread, stoppedBehind: row.stoppedBehind, waitingSince: isoOrNull(row.waitingSince) });
    }
    items.sort(compareInboxItems);
    // A hire is one of the approvals `buildDecisions` builds, so P1's own hires query is gone and a hire is asked about once.
    return { items, unreadCount: items.filter((item) => item.unread).length, decisions };
  }

  /**
   * The five views, applied to one list.
   *
   * Filters over the same rows rather than five queries, because they are five readings of one answer and a
   * second query would let two of them disagree. Only the ordering differs per view, and only for `blocked`:
   * longest-stopped first, which is the whole reason P6a put the age on the row.
   *
   * `decisions` survive every view but `blocked` and `unread`. A decision is not a task and has no read
   * state or blocked reason, so including it in those two would be answering a different question.
   */
  function applyView(inbox: Inbox, view: InboxView, userId: string): Inbox {
    if (view === "all") return inbox;
    if (view === "mine") {
      const items = inbox.items.filter((item) => item.task.assignee?.kind === "user" && item.task.assignee.id === userId);
      return { ...inbox, items, unreadCount: items.filter((item) => item.unread).length };
    }
    if (view === "unread") {
      const items = inbox.items.filter((item) => item.unread);
      return { items, unreadCount: items.length, decisions: [] };
    }
    if (view === "blocked") {
      const items = inbox.items
        .filter((item) => item.task.blockedReason !== null)
        .sort((a, b) => (a.task.blockedReason?.since ?? "").localeCompare(b.task.blockedReason?.since ?? ""));
      return { items, unreadCount: items.filter((item) => item.unread).length, decisions: [] };
    }
    // `recent`: what moved, newest first. The task's own `updatedAt` rather than its activity, because a
    // task that was only read has not moved.
    const items = [...inbox.items].sort((a, b) => b.task.updatedAt.localeCompare(a.task.updatedAt));
    return { ...inbox, items };
  }

  return {
    /** Spec §6: tasks assigned to the user that are not done or cancelled, plus in_review tasks regardless of assignee, plus (P2) open tasks with a blocked reason, each with a reason and (P0) an unread flag, plus (P3) the decisions waiting for the operator. */
    async list(companyId: string, user: User, view: InboxView = "all"): Promise<Inbox> {
      await requireCompany(companyId);
      return applyView(await listForCompany(companyId, user), view, user.id);
    },

    /** What this person has put away for good, which is a list rather than a view: no decisions, no reasons. */
    async archived(companyId: string, user: Pick<User, "id">): Promise<Inbox> {
      await requireCompany(companyId);
      const rows = await listArchivedRows(db, companyId, user.id);
      const items: InboxItem[] = rows.map((row) => {
        const task = toTask(row);
        return { task, reason: inboxReason(task, user.id) ?? "waiting", unread: false, stoppedBehind: 0, waitingSince: null };
      });
      return { items, unreadCount: 0, decisions: [] };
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

    /** Brings a dismissed task back now, rather than waiting for something to happen on it. */
    async undismiss(companyId: string, taskId: string, user: User): Promise<void> {
      await requireTask(companyId, taskId);
      await clearDismissal(db, taskId, user.id);
    },
  };
}

export type InboxService = ReturnType<typeof createInboxService>;
