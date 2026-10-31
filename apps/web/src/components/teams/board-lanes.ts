import type { BusinessFunctionStatus, Case, CaseTaskLink, PipelineStage } from "@hindsight-os/shared";

/** Where a work item stands, read from its work task. `idle` is open with nobody on it. */
type CardState = "waiting" | "agent" | "blocked" | "settled" | "idle";

export interface BoardCard {
  id: string;
  title: string;
  state: CardState;
  /** The ask's verb, when the person owes it. */
  verb: "decide" | "do" | null;
  /** The agent on the task, when one has it. */
  agentId: string | null;
  /** The sentence the agent wrote when it stopped. */
  stall: string | null;
  taskIdentifier: string | null;
  stageId: string | null;
  since: string;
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
function stateOf(item: Case, work: CaseTaskLink | null, waiting: ReadonlySet<string> | undefined): CardState {
  if (item.status !== "open") return "settled";
  if (waiting ? waiting.has(item.id) : item.asks) return "waiting";
  if (!work) return "idle";
  if (work.blocked || work.taskStatus === "blocked") return "blocked";
  if (MOVING.has(work.taskStatus)) return "agent";
  return "idle";
}

/** One card from one work item. `waiting` is the queue's work items, from `waitingOnPerson`. */
export function cardOf(item: Case, waiting?: ReadonlySet<string>): BoardCard {
  const work = item.tasks.find((link) => link.role === "work") ?? item.tasks[0] ?? null;
  const blocked = work?.blocked ?? null;
  const state = stateOf(item, work, waiting);
  const detail = blocked ? (blocked.params as { detail?: unknown }).detail : null;
  return {
    id: item.id,
    title: item.title,
    state,
    verb: item.asks?.verb ?? null,
    agentId: work?.assignee?.kind === "agent" ? work.assignee.id : item.claimedByAgentId,
    stall: typeof detail === "string" && detail !== "" ? detail : null,
    taskIdentifier: work?.taskIdentifier ?? null,
    stageId: item.stageId,
    since: item.enteredStageAt ?? item.createdAt,
    item,
  };
}

const SETUP_LANES: ReadonlyArray<{ key: CardState; tone: BoardLane["tone"] }> = [
  { key: "blocked", tone: "blocked" },
  { key: "waiting", tone: "waiting" },
  { key: "agent", tone: "agent" },
  { key: "settled", tone: "settled" },
];

/**
 * The columns.
 *
 * Setting up: the four lanes of `day-zero.html#board`, every work item in one of them. Running: a column per
 * stage of `steady-state.html#board`, with what the person owes in a first column so a stage never buries it.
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
      // An idle item has an agent's lane, because the next thing that happens to it is an agent picking it up.
      cards: cards.filter((card) => (key === "agent" ? card.state === "agent" || card.state === "idle" : card.state === key)),
    }));
  }
  const open = cards.filter((card) => card.state !== "settled");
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
