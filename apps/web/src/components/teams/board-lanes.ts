import type { BusinessFunctionStatus, Case, CaseTaskLink, DeliverableType, PipelineStage, Solution } from "@hindsight-os/shared";
import { isPublishedSince, type TypeIndex } from "@/lib/team-work";

/**
 * Where a work item stands, read from its work task. `idle` is open with nobody on it. `changing` is a
 * deliverable the person sent back: its approval is open at `revision_requested`, and its agent changes it.
 */
type CardState = "waiting" | "changing" | "agent" | "blocked" | "settled" | "idle";

export interface BoardCard {
  id: string;
  title: string;
  state: CardState;
  /** A linked task stopped, or the item has an open blocker. True on a card in any lane, so the Blocked chip counts it. */
  blocked: boolean;
  /** The ask's verb, when the person owes it. */
  verb: "decide" | "do" | null;
  /** The agent on the task, when one has it. */
  agentId: string | null;
  /** The first sentence the agent wrote when its task stopped, or the item's own blocker. */
  stall: string | null;
  taskIdentifier: string | null;
  stageId: string | null;
  since: string;
  /** How many work items this card stands for. Above 1 when versions of one identity fold into one card. */
  versions: number;
  item: Case;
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

/** The column that holds a running item with no stage. */
const NO_STAGE = "no-stage";

const MOVING = new Set(["todo", "in_progress", "in_review"]);

/**
 * Where a work item stands. The board and the setup progress bar both read this, so they agree.
 *
 * What the person owes comes first. The board names it from the waiting queue: a work item the queue holds, or
 * one whose task asks a question. A deliverable held at a stop asks nothing itself, and a sent-back one is not
 * in the queue. Without a queue, the work item's own ask decides. Then the task: blocked when its status says so or a reason
 * code says so, because the dependency gate sets the status with no reason. A resolved item and a cancelled
 * item are both settled here: the board has a lane for them. `setupCounts` skips a cancelled item because its
 * bar counts progress, and a cancelled item is not progress.
 */
function stateOf(item: Case, work: CaseTaskLink | null, waiting: ReadonlySet<string> | undefined, changing: ReadonlySet<string> | undefined): CardState {
  if (item.status !== "open") return "settled";
  if (waiting ? waiting.has(item.id) : item.asks) return "waiting";
  if (changing?.has(item.id)) return "changing";
  if (isBlocked(item)) return "blocked";
  if (!work) return "idle";
  if (MOVING.has(work.taskStatus)) return "agent";
  return "idle";
}

/** A linked task that stopped: a reason code says so, or its status does, because the dependency gate sets the status with no reason. */
const stoppedLink = (item: Case): CaseTaskLink | undefined => item.tasks.find((link) => link.blocked !== null || link.taskStatus === "blocked");

/** A work item is blocked when one of its tasks stopped, or when it carries an open blocker of its own. */
const isBlocked = (item: Case): boolean => stoppedLink(item) !== undefined || item.blockers.length > 0;

/** The first sentence of what the agent wrote. A narrow card holds one sentence. */
function firstSentence(text: unknown): string | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  const trimmed = text.trim();
  const end = trimmed.search(/[.!?](\s|$)/);
  return end === -1 ? trimmed : trimmed.slice(0, end + 1);
}

/**
 * One card from one work item.
 *
 * `waiting` is the queue's work items, from `waitingOnPerson`. `changing` is the work items whose approval the
 * person sent back.
 */
export function cardOf(item: Case, waiting?: ReadonlySet<string>, changing?: ReadonlySet<string>): BoardCard {
  const work = item.tasks.find((link) => link.role === "work") ?? item.tasks[0] ?? null;
  const state = stateOf(item, work, waiting, changing);
  const stopped = stoppedLink(item);
  const detail = stopped?.blocked ? (stopped.blocked.params as { detail?: unknown }).detail : null;
  // The work task's agent first, then the agent on any other linked task, then the agent that claimed the item.
  const holder = [work, ...item.tasks].find((link) => link?.assignee?.kind === "agent")?.assignee?.id ?? item.claimedByAgentId;
  return {
    id: item.id,
    title: item.title,
    state,
    blocked: isBlocked(item),
    verb: item.asks?.verb ?? null,
    agentId: holder,
    stall: firstSentence(detail) ?? firstSentence(item.blockers[0]?.detail),
    taskIdentifier: work?.taskIdentifier ?? null,
    stageId: item.stageId,
    since: item.enteredStageAt ?? item.createdAt,
    versions: 1,
    item,
  };
}

/**
 * The identity field of each type, by type id.
 *
 * The stored type's flag decides. A type stored before the flag existed has none, so the catalog entry the
 * function came from names the field, matched on the type's key. A type with neither has no identity.
 */
export function identityFields(types: readonly DeliverableType[], solution: Solution | undefined): Map<string, string> {
  const declared = solution ? [solution.tracks, ...solution.produces] : [];
  const fields = new Map<string, string>();
  for (const type of types) {
    const name = type.fields.find((field) => field.identity)?.name ?? declared.find((entry) => entry.key === type.key)?.fields.find((field) => field.identity)?.name;
    if (name) fields.set(type.id, name);
  }
  return fields;
}

/** The value that names one thing, such as one competitor. Null when the item's type has no identity or the field is empty. */
function identityOf(item: Case, fields: ReadonlyMap<string, string>): string | null {
  const name = item.deliverableTypeId ? fields.get(item.deliverableTypeId) : undefined;
  const value = name ? item.fields[name] : undefined;
  return typeof value === "string" && value.trim() !== "" ? `${item.deliverableTypeId}:${value.trim().toLowerCase()}` : null;
}

/**
 * One card per identity in each state.
 *
 * Work items of one type with the same identity value are versions of one thing, such as one competitor's card.
 * Versions fold only when they stand in the same state, so a published version stays in Published while a newer
 * version of the same competitor is made. The newest version stands for its group: newest resolved for settled
 * work, newest made for open work. The card counts the versions. A work item with no identity keeps its own card.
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
    const when = (card: BoardCard): number => Date.parse(card.state === "settled" ? (card.item.resolvedAt ?? card.item.createdAt) : card.item.createdAt);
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
 * The four lanes of a running board whose work items carry no stage.
 *
 * Being made: open, and nobody owes anything on it. Waiting on you: the queue holds it. Being changed: the
 * person sent it back. Published: a deliverable resolved in the last seven days, newest first. A resolved work
 * product, a cancelled item and an older deliverable are off the board.
 */
function flowLanes(cards: readonly BoardCard[], types: TypeIndex, now: number): BoardLane[] {
  const open = cards.filter((card) => card.state !== "settled");
  const published = cards
    .filter((card) => card.state === "settled" && isPublishedSince(card.item, types, now, PUBLISHED_FOR_MS))
    .sort((a, b) => Date.parse(b.item.resolvedAt!) - Date.parse(a.item.resolvedAt!));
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
 * Setting up: the four lanes of `day-zero.html#board`, every work item in one of them. Running, with work items
 * that sit in stages: a column per stage of `steady-state.html#board`, with what the person owes in a first
 * column so a stage never buries it. Running, with no work item in a stage: the four lanes of `flowLanes`. The
 * agents file work items with no stage, so a stage column would never fill.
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
      // An idle item and a sent-back item have an agent's lane, because the next thing that happens to each is an agent's work.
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
