import type { BusinessFunctionStatus, Case, PipelineStage } from "@hindsight-os/shared";

/** Where a work item stands, read from its work task. `idle` is open with nobody on it. */
export type CardState = "waiting" | "agent" | "blocked" | "settled" | "idle";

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
  name: string;
  tone: "waiting" | "agent" | "blocked" | "settled" | "stage" | "terminal";
  cards: BoardCard[];
  /** The stage behind a running lane, for drag targets. Null for a setup lane and for waiting. */
  stageId: string | null;
}

/** The column that holds a running item with no stage. */
export const NO_STAGE = "no-stage";

const MOVING = new Set(["todo", "in_progress", "in_review"]);

/**
 * One card from one work item.
 *
 * The ask comes first because the person owes it. Then the task's state. A resolved item and a cancelled item
 * are both settled here: the board has a lane for them. `setupCounts` skips a cancelled item because its bar
 * counts progress, and a cancelled item is not progress.
 */
export function cardOf(item: Case): BoardCard {
  const work = item.tasks.find((link) => link.role === "work") ?? item.tasks[0] ?? null;
  const blocked = work?.blocked ?? null;
  const state: CardState = item.status !== "open" ? "settled" : item.asks ? "waiting" : blocked ? "blocked" : work && MOVING.has(work.taskStatus) ? "agent" : "idle";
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
 * Names come back as keys; the screen puts the words on them.
 */
export function boardLanes(input: { status: BusinessFunctionStatus; stages: readonly PipelineStage[]; items: readonly Case[] }): BoardLane[] {
  const cards = input.items.map(cardOf);
  if (input.status === "setting_up") {
    return SETUP_LANES.map(({ key, tone }) => ({
      key,
      name: key,
      tone,
      stageId: null,
      // An idle item has an agent's lane, because the next thing that happens to it is an agent picking it up.
      cards: cards.filter((card) => (key === "agent" ? card.state === "agent" || card.state === "idle" : card.state === key)),
    }));
  }
  const open = cards.filter((card) => card.state !== "settled");
  const waiting = open.filter((card) => card.state === "waiting");
  const staged = open.filter((card) => card.state !== "waiting");
  const lanes: BoardLane[] = waiting.length > 0 ? [{ key: "waiting", name: "waiting", tone: "waiting", stageId: null, cards: waiting }] : [];
  const unstaged = staged.filter((card) => card.stageId === null);
  if (unstaged.length > 0) lanes.push({ key: NO_STAGE, name: NO_STAGE, tone: "stage", stageId: null, cards: unstaged });
  for (const stage of [...input.stages].sort((a, b) => a.position - b.position)) {
    const mine = staged.filter((card) => card.stageId === stage.id);
    lanes.push({ key: stage.id, name: stage.name, tone: stage.isTerminal ? "terminal" : mine.some((card) => card.state === "blocked") ? "blocked" : "stage", stageId: stage.id, cards: mine });
  }
  return lanes;
}
