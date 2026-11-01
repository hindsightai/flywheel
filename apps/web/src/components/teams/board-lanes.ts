import type { BusinessFunctionStatus, DeliverableType, PipelineStage, PipelineTransition, Solution, Task } from "@hindsight-os/shared";
import { declaredTypesOf } from "@hindsight-os/shared";
import { isPublishedSince, type TypeIndex } from "@/lib/team-work";

/** What the person owes on a task: an answer to a question, or a thing to do. */
export type AskVerb = "decide" | "do";

/**
 * Where a task stands. `idle` is open with no agent moving it. `changing` is a deliverable the person sent
 * back: its approval is open at `revision_requested`, and its agent changes it.
 */
type CardState = "waiting" | "changing" | "agent" | "blocked" | "settled" | "idle";

export interface BoardCard {
  id: string;
  title: string;
  state: CardState;
  /** The task stopped. True on a card in any lane, so the Blocked chip counts it. */
  blocked: boolean;
  /** What the person owes, when the queue says. */
  verb: AskVerb | null;
  /** The agent on the task, when one has it. */
  agentId: string | null;
  /** The first sentence of why the task stopped. */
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

/** The column that holds a running task with no stage. */
const NO_STAGE = "no-stage";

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

/** A task stopped: its status says so, or a reason says so. The dependency gate sets the status with no reason. */
const isBlocked = (item: Task): boolean => item.status === "blocked" || item.blockedReason !== null;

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
  const detail = item.blockedReason ? (item.blockedReason.params as { detail?: unknown }).detail : null;
  return {
    id: item.id,
    title: item.title,
    state: stateOf(item, context),
    blocked: isBlocked(item),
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
 * Versions fold only when they stand in the same state, so a published version stays in Published while a
 * refresh of the same competitor is made. The newest version stands for its group: newest done for settled
 * work, newest made for open work. The card counts the versions. A task with no identity keeps its own card.
 */
export function foldVersions(cards: readonly BoardCard[], fields: ReadonlyMap<string, string>): BoardCard[] {
  const groups = new Map<string, BoardCard[]>();
  const order: (BoardCard | string)[] = [];
  for (const card of cards) {
    const identity = identityOf(card.item, fields);
    const key = identity === null ? null : `${identity}|${card.state}`;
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

/** When a published deliverable leaves the board. */
const PUBLISHED_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The four lanes of a running board whose tasks carry no stage.
 *
 * Being made: open, and nobody owes anything on it. Waiting on you: the queue holds it. Being changed: the
 * person sent it back. Published: a deliverable done in the last seven days, newest first. A done work
 * product, a cancelled task and an older deliverable are off the board.
 */
function flowLanes(cards: readonly BoardCard[], types: TypeIndex, now: number): BoardLane[] {
  const open = cards.filter((card) => card.state !== "settled");
  const published = cards
    .filter((card) => card.state === "settled" && isPublishedSince(card.item, types, now, PUBLISHED_FOR_MS))
    .sort((a, b) => Date.parse(b.item.completedAt!) - Date.parse(a.item.completedAt!));
  const lane = (key: string, tone: BoardLane["tone"], mine: BoardCard[]): BoardLane => ({ key, name: null, tone, stageId: null, cards: mine });
  return [
    lane("making", "agent", open.filter((card) => card.state !== "waiting" && card.state !== "changing")),
    lane("waiting", "waiting", open.filter((card) => card.state === "waiting")),
    lane("changing", "agent", open.filter((card) => card.state === "changing")),
    lane("published", "terminal", published),
  ];
}

/**
 * The columns.
 *
 * Setting up: the four lanes of `day-zero.html#board`, every task in one of them. Running, with tasks that sit
 * in stages: a column per stage of `steady-state.html#board`, with what the person owes in a first column so a
 * stage never buries it, and a column for open tasks in no stage. Running, with no task in a stage: the four
 * lanes of `flowLanes`. An agent files a task with no stage, so a stage column would never fill.
 * A stage lane carries the stage's name; every other lane has none, and the screen names it from its key.
 */
export function boardLanes(input: { status: BusinessFunctionStatus; stages: readonly PipelineStage[]; cards: readonly BoardCard[]; types: TypeIndex; now: number }): BoardLane[] {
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
  const open = cards.filter((card) => card.state !== "settled");
  if (input.stages.length === 0 || !open.some((card) => card.stageId !== null)) return flowLanes(cards, input.types, input.now);
  const waiting = open.filter((card) => card.state === "waiting");
  const staged = open.filter((card) => card.state !== "waiting");
  const lanes: BoardLane[] = waiting.length > 0 ? [{ key: "waiting", name: null, tone: "waiting", stageId: null, cards: waiting }] : [];
  const unstaged = staged.filter((card) => card.stageId === null);
  if (unstaged.length > 0) lanes.push({ key: NO_STAGE, name: null, tone: "stage", stageId: null, cards: unstaged });
  for (const stage of [...input.stages].sort((a, b) => a.position - b.position)) {
    const mine = staged.filter((card) => card.stageId === stage.id);
    lanes.push({ key: stage.id, name: stage.name, tone: stage.isTerminal ? "terminal" : "stage", stageId: stage.id, cards: mine });
  }
  return lanes;
}
