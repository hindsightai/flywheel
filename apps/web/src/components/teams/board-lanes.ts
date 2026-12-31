import type { BlockedReason, Task, TaskBoardItem, TaskStatus, TaskWorkProduct } from "@hindsightai/shared";
import { blockedKind, isNeedsYou } from "@hindsightai/shared";

/** What the person owes on a task: an answer to a question, or a thing to do. */
export type AskVerb = "decide" | "do";

/**
 * Where a setup task stands. `idle` is open with no agent moving it. `changing` is a task the person sent
 * back: its approval is open at `revision_requested`, and its agent changes it. The setup progress bar reads this.
 */
type SetupState = "waiting" | "changing" | "agent" | "blocked" | "settled" | "idle";

/**
 * The seven columns of the Task Board. Spec 2026-11-03, section 4, and PRD 4.4.
 *
 * A task has a status, never a stage. Scheduled holds the planned work, which the team starts on its day. Both review
 * columns hold `in_review` tasks. "Waiting on you" holds those with an open request to a person. "In review" holds the
 * rest, which wait on an agent. Done today holds the tasks done or cancelled since midnight in the reader's clock. A
 * cancelled card says so.
 */
export const TASK_COLUMNS = ["scheduled", "todo", "in_progress", "in_review", "waiting", "blocked", "done_today"] as const;
export type TaskColumn = (typeof TASK_COLUMNS)[number];

/** The order of the groups in the List view: what moves first, then what waits, then what is finished. */
export const LIST_GROUPS: readonly TaskColumn[] = ["in_progress", "in_review", "waiting", "blocked", "todo", "scheduled", "done_today"];

/**
 * The status a drop on each column sets. "Waiting on you" has none: only a request puts a task there. Scheduled has
 * none: a person schedules from the task's day field, because a scheduled task needs a start time.
 */
export const DROP_STATUS: Record<TaskColumn, TaskStatus | null> = {
  scheduled: null,
  todo: "todo",
  in_progress: "in_progress",
  in_review: "in_review",
  waiting: null,
  blocked: "blocked",
  done_today: "done",
};

/** What the person owes on each task, from the waiting queue. Each set holds task ids. */
export interface CardContext {
  /** The tasks the waiting queue holds. */
  waiting?: ReadonlySet<string> | undefined;
  /** The tasks whose approval the person sent back. */
  changing?: ReadonlySet<string> | undefined;
  /** What the person owes on each waiting task. */
  verbs?: ReadonlyMap<string, AskVerb> | undefined;
  /** The tasks with a running run. */
  working?: ReadonlySet<string> | undefined;
  /** The routine of each routine run, by run id. A task a routine made names it. */
  routines?: ReadonlyMap<string, string> | undefined;
}

/**
 * A reason that needs action: a person or the setup must do something. A wait the runtime handles itself does not.
 * `slot_full` and `dependency` are waits: the task waits for a busy agent or for an earlier task.
 */
const needsAction = (reason: BlockedReason): boolean => isNeedsYou(reason) || blockedKind(reason.code) !== "waiting";

/** Blocked for a reason that needs action. The tag on a card and the setup bar read this. */
export const isBlocked = (item: Pick<Task, "status" | "blockedReason">): boolean => item.status === "blocked" && item.blockedReason !== null && needsAction(item.blockedReason);

/** Blocked only while an earlier task or a busy agent finishes. The runtime moves it on by itself, so it reads as To do. */
const waitsForEarlier = (item: Pick<Task, "status" | "blockedReason">): boolean => item.status === "blocked" && item.blockedReason !== null && !needsAction(item.blockedReason);

/** The earlier tasks a task waits for, from its `dependency` reason. The server writes them as one list, joined by commas. */
export function afterOf(item: Pick<Task, "blockedReason">): string[] | null {
  if (item.blockedReason?.code !== "dependency") return null;
  const blocker = item.blockedReason.params.blocker;
  if (typeof blocker !== "string") return null;
  const names = blocker.split(",").map((name) => name.trim()).filter((name) => name !== "");
  return names.length > 0 ? names : null;
}

/** A card names this many earlier tasks. It counts the rest. */
export const AFTER_SHOWN = 3;

/** The status a glyph draws. A task that waits for an earlier task is not blocked, so it draws as To do. */
export const shownStatus = (item: Pick<Task, "status" | "blockedReason">): TaskStatus => (waitsForEarlier(item) ? "todo" : item.status);

/** A task with a booked future verification is scheduled while it waits. */
export function futureDeliveryCheck(item: Pick<TaskBoardItem, "status" | "finalStageWait">, now: number): boolean {
  const nextCheckAt = item.finalStageWait?.nextCheckAt;
  return (item.status === "todo" || item.status === "in_progress") && !!nextCheckAt && Date.parse(nextCheckAt) > now;
}

/** Midnight in the reader's own clock, so "today" means their today. */
export const startOfToday = (now: number): number => new Date(new Date(now).setHours(0, 0, 0, 0)).getTime();

/**
 * The column of one task. Null for a task the board does not show: one done or cancelled before today.
 *
 * A cancelled task has no `completedAt`, so its last change says when it was cancelled.
 * `waitsOnPerson` comes from the server, so the board never works it out.
 */
export function columnOf(item: TaskBoardItem, today: number, now = Date.now()): TaskColumn | null {
  if (item.finalStageWait?.waitsOnBoss && (item.status === "todo" || item.status === "in_progress")) return "waiting";
  if (futureDeliveryCheck(item, now)) return "scheduled";
  switch (item.status) {
    case "scheduled":
      return "scheduled";
    case "triage":
    case "backlog":
    case "todo":
      return "todo";
    case "in_progress":
      return "in_progress";
    case "in_review":
      return item.waitsOnPerson ? "waiting" : "in_review";
    case "blocked":
      return waitsForEarlier(item) ? "todo" : "blocked";
    case "done":
      return item.completedAt !== null && Date.parse(item.completedAt) >= today ? "done_today" : null;
    case "cancelled":
      return Date.parse(item.updatedAt) >= today ? "done_today" : null;
    default:
      return null;
  }
}

/** True while the task is started or waits to be started now. Planned work is not open yet. The heading and the chips count these. */
export const isOpenColumn = (column: TaskColumn | null): boolean => column !== null && column !== "done_today" && column !== "scheduled";

/**
 * Where a setup task stands. The setup progress bar reads this.
 *
 * What the person owes comes first, from the waiting queue. Then a sent-back task. Then a stop. A done task and a
 * cancelled task are both settled here. `setupCounts` skips a cancelled task, because a cancelled task is not progress.
 */
export function setupStateOf(item: Task, context: CardContext = {}): SetupState {
  if (item.status === "done" || item.status === "cancelled") return "settled";
  if (context.waiting?.has(item.id)) return "waiting";
  if (context.changing?.has(item.id)) return "changing";
  if (isBlocked(item)) return "blocked";
  if ((item.status === "todo" || item.status === "in_progress" || item.status === "in_review") && item.assignee?.kind === "agent") return "agent";
  return "idle";
}

export interface BoardCard {
  id: string;
  item: TaskBoardItem;
  column: TaskColumn | null;
  /** The work product the task is a step of. Null for a one-off task. */
  workProduct: TaskWorkProduct | null;
  /** The task is blocked for a reason that needs action. */
  blocked: boolean;
  /** The identifiers of the earlier tasks this task waits for, such as "PLANFR-7". Null when it waits for none. */
  after: string[] | null;
  /** What the person owes, when the queue says. */
  verb: AskVerb | null;
  /** The agent on the task, when one has it. */
  agentId: string | null;
  /** The first sentence of why the task is blocked. Null when it is not blocked. */
  stall: string | null;
  /** A run of the task is running now. */
  working: boolean;
  /**
   * A routine made the task. The routine's name, or null when the runs list does not reach back to its run.
   * Undefined for a task nobody's routine made.
   */
  routine: string | null | undefined;
}

/** The first sentence of what the agent wrote. A narrow card holds one sentence. */
function firstSentence(text: unknown): string | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  const trimmed = text.trim();
  const end = trimmed.search(/[.!?](\s|$)/);
  return end === -1 ? trimmed : trimmed.slice(0, end + 1);
}

/** One card from one task. */
export function cardOf(item: TaskBoardItem, today: number, context: CardContext = {}, now = Date.now()): BoardCard {
  const blocked = isBlocked(item);
  const detail = blocked ? (item.blockedReason!.params as { detail?: unknown }).detail : null;
  return {
    id: item.id,
    item,
    column: context.waiting?.has(item.id) && item.status === "todo" && !item.assignee
      ? "waiting" : columnOf(item, today, now),
    workProduct: item.workProduct,
    blocked,
    after: afterOf(item),
    verb: context.verbs?.get(item.id) ?? null,
    agentId: item.assignee?.kind === "agent" ? item.assignee.id : null,
    stall: firstSentence(detail),
    working: context.working?.has(item.id) ?? false,
    routine: item.routineRunId === null ? undefined : (context.routines?.get(item.routineRunId) ?? null),
  };
}

/** True for a task a routine made. */
export const isRoutineCard = (card: BoardCard): boolean => card.routine !== undefined;

/** The chips over the board: every task, one type of work product, the routines' tasks, or the one-off tasks. */
export type BoardFilter = { kind: "all" } | { kind: "type"; label: string } | { kind: "routine" } | { kind: "oneOff" };

export function passesFilter(card: BoardCard, filter: BoardFilter): boolean {
  if (filter.kind === "type") return card.workProduct?.typeLabel === filter.label;
  if (filter.kind === "routine") return isRoutineCard(card);
  if (filter.kind === "oneOff") return card.workProduct === null && !isRoutineCard(card);
  return true;
}

/** The type labels of the work products the cards name, in the order they first appear. */
export function typeLabelsOf(cards: readonly BoardCard[]): string[] {
  const labels: string[] = [];
  for (const card of cards) if (card.workProduct && !labels.includes(card.workProduct.typeLabel)) labels.push(card.workProduct.typeLabel);
  return labels;
}

export interface BoardColumn {
  key: TaskColumn;
  cards: BoardCard[];
}

/**
 * The cards under each column, in the order given.
 *
 * Inside a column a card with a running run comes first, then the newest change first. Done today is newest done
 * first. A card the board does not show is left out.
 */
export function columnsOf(cards: readonly BoardCard[], order: readonly TaskColumn[] = TASK_COLUMNS): BoardColumn[] {
  const when = (card: BoardCard): number => Date.parse(card.column === "done_today" ? (card.item.completedAt ?? card.item.updatedAt) : card.item.updatedAt);
  return order.map((key) => ({
    key,
    cards: cards.filter((card) => card.column === key).sort((a, b) => Number(b.working) - Number(a.working) || when(b) - when(a)),
  }));
}

/** The counts the heading says: open tasks, being worked now, waiting on you, blocked. */
export function boardCounts(cards: readonly BoardCard[]): { open: number; working: number; waiting: number; blocked: number } {
  const open = cards.filter((card) => isOpenColumn(card.column));
  return {
    open: open.length,
    working: open.filter((card) => card.working).length,
    waiting: open.filter((card) => card.column === "waiting").length,
    blocked: open.filter((card) => card.column === "blocked").length,
  };
}
