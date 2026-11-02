import type { BlockedReason, BusinessFunctionStatus, DeliverableType, PipelineStage, PipelineTransition, Solution, Task, TaskStatus } from "@hindsight-os/shared";
import { blockedKind, declaredTypesOf, isNeedsYou } from "@hindsight-os/shared";

/** What the person owes on a task: an answer to a question, or a thing to do. */
export type AskVerb = "decide" | "do";

/**
 * Where a task stands. `idle` is open with no agent moving it. `changing` is a deliverable the person sent
 * back: its approval is open at `revision_requested`, and its agent changes it.
 */
type CardState = "waiting" | "changing" | "agent" | "blocked" | "settled" | "idle";

/** The four status columns of a board with no stages. Each task status falls in one, or in none when cancelled. */
export const STATUS_COLUMNS = ["todo", "in_progress", "in_review", "done"] as const;
export type StatusColumn = (typeof STATUS_COLUMNS)[number];

const COLUMN_OF: Record<TaskStatus, StatusColumn | null> = {
  triage: "todo",
  backlog: "todo",
  todo: "todo",
  // A blocked task has not started again. It waits under To do, and its card says why.
  blocked: "todo",
  in_progress: "in_progress",
  in_review: "in_review",
  done: "done",
  cancelled: null,
};

export interface BoardCard {
  id: string;
  title: string;
  state: CardState;
  /** The status column of the task. Null for a cancelled task, which the board does not show. */
  column: StatusColumn | null;
  /** The task is blocked for a reason that needs action. True on a card in any lane, so the Blocked chip counts it. */
  blocked: boolean;
  /** The identifiers of the earlier tasks this task waits for, such as "PLANFR-7". Null when it waits for none. */
  after: string[] | null;
  /** What the person owes, when the queue says. */
  verb: AskVerb | null;
  /** The agent on the task, when one has it. */
  agentId: string | null;
  /** The first sentence of why the task is blocked. Null when it is not blocked. */
  stall: string | null;
  taskIdentifier: string;
  stageId: string | null;
  since: string;
  /** How many tasks this card stands for. Above 1 when versions of one identity fold into one card. */
  versions: number;
  item: Task;
}

export interface BoardLane {
  key: string;
  /** A stage's own name. Null when the screen names the lane from its key. */
  name: string | null;
  tone: "waiting" | "agent" | "blocked" | "settled" | "stage" | "terminal";
  cards: BoardCard[];
  /** The stage behind a running lane, for drag targets. Null for a setup lane and for waiting. */
  stageId: string | null;
}

const MOVING = new Set(["todo", "in_progress", "in_review"]);

/** What the queue says about the tasks on a board. Each set holds task ids. */
export interface CardContext {
  /** The tasks the waiting queue holds. */
  waiting?: ReadonlySet<string> | undefined;
  /** The deliverable tasks whose approval the person sent back. */
  changing?: ReadonlySet<string> | undefined;
  /** What the person owes on each waiting task. */
  verbs?: ReadonlyMap<string, AskVerb> | undefined;
}

/**
 * A reason that needs action: a person or the setup must do something. A wait the runtime handles itself does not.
 * `slot_full` and `dependency` are waits: the task waits for a busy agent or for an earlier task.
 */
const needsAction = (reason: BlockedReason): boolean => isNeedsYou(reason) || blockedKind(reason.code) !== "waiting";

/** Blocked: the status is `blocked` and the reason needs action. The dependency gate sets the status with no reason. */
export const isBlocked = (item: Task): boolean => item.status === "blocked" && item.blockedReason !== null && needsAction(item.blockedReason);

/** The earlier tasks a task waits for, from its `dependency` reason. The server writes them as one list, joined by commas. */
export function afterOf(item: Task): string[] | null {
  if (item.blockedReason?.code !== "dependency") return null;
  const blocker = item.blockedReason.params.blocker;
  if (typeof blocker !== "string") return null;
  const names = blocker.split(",").map((name) => name.trim()).filter((name) => name !== "");
  return names.length > 0 ? names : null;
}

/** A card names this many earlier tasks. It counts the rest. */
export const AFTER_SHOWN = 3;

/** The status a glyph draws. A task that waits for an earlier task is not blocked, so it draws as To do. */
export const shownStatus = (item: Task): TaskStatus => (item.status === "blocked" && !isBlocked(item) ? "todo" : item.status);

/**
 * Where a task stands. The board and the setup progress bar both read this, so they agree.
 *
 * What the person owes comes first, from the waiting queue. Then a sent-back deliverable. Then a stop. A done
 * task and a cancelled task are both settled here: the board has a lane for them. `setupCounts` skips a
 * cancelled task because its bar counts progress, and a cancelled task is not progress.
 */
function stateOf(item: Task, context: CardContext): CardState {
  if (item.status === "done" || item.status === "cancelled") return "settled";
  if (context.waiting?.has(item.id)) return "waiting";
  if (context.changing?.has(item.id)) return "changing";
  if (isBlocked(item)) return "blocked";
  if (MOVING.has(item.status) && item.assignee?.kind === "agent") return "agent";
  return "idle";
}

/** The first sentence of what the agent wrote. A narrow card holds one sentence. */
function firstSentence(text: unknown): string | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  const trimmed = text.trim();
  const end = trimmed.search(/[.!?](\s|$)/);
  return end === -1 ? trimmed : trimmed.slice(0, end + 1);
}

/** One card from one task. */
export function cardOf(item: Task, context: CardContext = {}): BoardCard {
  const blocked = isBlocked(item);
  const detail = blocked ? (item.blockedReason!.params as { detail?: unknown }).detail : null;
  return {
    id: item.id,
    title: item.title,
    state: stateOf(item, context),
    column: COLUMN_OF[item.status],
    blocked,
    after: afterOf(item),
    verb: context.verbs?.get(item.id) ?? null,
    agentId: item.assignee?.kind === "agent" ? item.assignee.id : null,
    stall: firstSentence(detail),
    taskIdentifier: item.identifier,
    stageId: item.stageId,
    since: item.enteredStageAt ?? item.createdAt,
    versions: 1,
    item,
  };
}

/**
 * The stages a card may move to: the edges drawn from its stage.
 *
 * A task in no stage enters the first stage, and only that one. The server refuses every other move.
 */
export function nextStages(card: Pick<BoardCard, "stageId">, stages: readonly PipelineStage[], transitions: readonly PipelineTransition[]): string[] {
  if (card.stageId === null) {
    const first = [...stages].sort((a, b) => a.position - b.position)[0];
    return first ? [first.id] : [];
  }
  return transitions.filter((edge) => edge.fromStageId === card.stageId).map((edge) => edge.toStageId);
}

/**
 * The identity field of each type, by type id.
 *
 * The stored type's flag decides. A type stored before the flag existed has none, so the catalog entry the
 * function came from names the field, matched on the type's key. A type with neither has no identity.
 */
export function identityFields(types: readonly DeliverableType[], solution: Solution | undefined): Map<string, string> {
  const declared = solution ? declaredTypesOf(solution) : [];
  const fields = new Map<string, string>();
  for (const type of types) {
    const name = type.fields.find((field) => field.identity)?.name ?? declared.find((entry) => entry.key === type.key)?.fields.find((field) => field.identity)?.name;
    if (name) fields.set(type.id, name);
  }
  return fields;
}

/** The value that names one thing, such as one competitor. Null when the task's type has no identity or the field is empty. */
function identityOf(item: Task, fields: ReadonlyMap<string, string>): string | null {
  const name = item.deliverableTypeId ? fields.get(item.deliverableTypeId) : undefined;
  const value = name ? item.fields[name] : undefined;
  return typeof value === "string" && value.trim() !== "" ? `${item.deliverableTypeId}:${value.trim().toLowerCase()}` : null;
}

/**
 * One card per identity in each state.
 *
 * Tasks of one type with the same identity value are versions of one thing, such as one competitor's card.
 * Versions fold only when they stand in the same state and column, so a done version stays in Done while a
 * refresh of the same competitor is made. The newest version stands for its group: newest done for settled
 * work, newest made for open work. The card counts the versions. A task with no identity keeps its own card.
 */
export function foldVersions(cards: readonly BoardCard[], fields: ReadonlyMap<string, string>): BoardCard[] {
  const groups = new Map<string, BoardCard[]>();
  const order: (BoardCard | string)[] = [];
  for (const card of cards) {
    const identity = identityOf(card.item, fields);
    const key = identity === null ? null : `${identity}|${card.state}|${card.column}|${card.stageId}`;
    if (key === null) {
      order.push(card);
      continue;
    }
    const group = groups.get(key);
    if (group) group.push(card);
    else {
      groups.set(key, [card]);
      order.push(key);
    }
  }
  return order.map((entry) => {
    if (typeof entry !== "string") return entry;
    const group = groups.get(entry)!;
    const when = (card: BoardCard): number => Date.parse(card.state === "settled" ? (card.item.completedAt ?? card.item.createdAt) : card.item.createdAt);
    const lead = [...group].sort((a, b) => when(b) - when(a))[0]!;
    return { ...lead, versions: group.length };
  });
}

const SETUP_LANES: ReadonlyArray<{ key: CardState; tone: BoardLane["tone"] }> = [
  { key: "blocked", tone: "blocked" },
  { key: "waiting", tone: "waiting" },
  { key: "agent", tone: "agent" },
  { key: "settled", tone: "settled" },
];

/** A column per task status. A done task stays in Done, newest first. */
function statusLanes(cards: readonly BoardCard[]): BoardLane[] {
  const finished = (card: BoardCard): number => Date.parse(card.item.completedAt ?? card.item.updatedAt);
  return STATUS_COLUMNS.map((key) => {
    const mine = cards.filter((card) => card.column === key);
    return { key, name: null, tone: TONE_OF[key], stageId: null, cards: key === "done" ? [...mine].sort((a, b) => finished(b) - finished(a)) : mine };
  });
}

const TONE_OF: Record<StatusColumn, BoardLane["tone"]> = { todo: "stage", in_progress: "agent", in_review: "stage", done: "terminal" };

/**
 * The columns.
 *
 * Setting up: the four lanes of `day-zero.html#board`, every task in one of them. Running, with stages: a column
 * per stage, as `steady-state.html#board` draws them. A task stays in its stage when it is done. A task in no
 * stage of the function goes under its status, in a column after the stages that shows only when it holds a
 * task. Running, with no stages: a column per task status. A cancelled task does not show on a running board.
 * A stage lane carries the stage's name; every other lane has none, and the screen names it from its key.
 */
export function boardLanes(input: { status: BusinessFunctionStatus; stages: readonly PipelineStage[]; cards: readonly BoardCard[] }): BoardLane[] {
  const { cards } = input;
  if (input.status === "setting_up") {
    return SETUP_LANES.map(({ key, tone }) => ({
      key,
      name: null,
      tone,
      stageId: null,
      // An idle task and a sent-back task have an agent's lane, because the next thing that happens to each is an agent's work.
      cards: cards.filter((card) => (key === "agent" ? card.state === "agent" || card.state === "idle" || card.state === "changing" : card.state === key)),
    }));
  }
  const shown = cards.filter((card) => card.column !== null);
  if (input.stages.length === 0) return statusLanes(shown);
  const stageIds = new Set(input.stages.map((stage) => stage.id));
  const unstaged = shown.filter((card) => card.stageId === null || !stageIds.has(card.stageId));
  const lanes: BoardLane[] = [...input.stages]
    .sort((a, b) => a.position - b.position)
    .map((stage) => ({ key: stage.id, name: stage.name, tone: stage.isTerminal ? "terminal" : "stage", stageId: stage.id, cards: shown.filter((card) => card.stageId === stage.id) }));
  return [...lanes, ...statusLanes(unstaged).filter((lane) => lane.cards.length > 0)];
}
