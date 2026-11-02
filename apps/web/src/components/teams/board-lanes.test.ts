import type { BusinessFunctionStatus, PipelineStage, Task } from "@hindsight-os/shared";
import { pipeline, stageIds } from "@/components/pipelines/test-fixtures";
import { deliverable, deliverableType, solution, typeIds, workProduct } from "@/components/teams/test-fixtures";
import { boardLanes, cardOf, foldVersions, identityFields, nextStages } from "./board-lanes";

const stages = pipeline().stages;

/** A second task, so two tasks never share an id. */
const otherId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f45";
/** The queue holds the second task. */
const owed = new Set([otherId]);
const lanesOf = (input: { status: BusinessFunctionStatus; stages: readonly PipelineStage[]; items: readonly Task[]; waiting?: ReadonlySet<string> }) =>
  boardLanes({ status: input.status, stages: input.stages, cards: input.items.map((item) => cardOf(item, { waiting: input.waiting })) });

describe("the board's lanes", () => {
  it("is the four setup lanes while the function sets up, with a task the queue holds in waiting", () => {
    const lanes = lanesOf({ status: "setting_up", stages, items: [workProduct({ id: otherId })], waiting: owed });
    expect(lanes.map((lane) => lane.key)).toEqual(["blocked", "waiting", "agent", "settled"]);
    expect(lanes[1]!.cards).toHaveLength(1);
  });

  it("puts a sent-back task in the agent's lane while the function sets up", () => {
    const lanes = boardLanes({ status: "setting_up", stages, cards: [cardOf(workProduct(), { changing: new Set([workProduct().id]) })] });
    expect(lanes[2]!.cards).toHaveLength(1);
  });

  /** A cancelled task is settled on the board. The setup progress bar skips it; the board has a lane for it. */
  it("puts a cancelled task in the settled lane", () => {
    const lanes = lanesOf({ status: "setting_up", stages, items: [workProduct({ status: "cancelled" })] });
    expect(lanes[3]!.cards).toHaveLength(1);
    expect(lanes[3]!.cards[0]!.state).toBe("settled");
  });

  it("is one column per stage while it runs, with an owed task in its own stage", () => {
    const lanes = lanesOf({
      status: "running",
      stages,
      items: [workProduct({ stageId: stageIds.working }), workProduct({ id: otherId, stageId: stageIds.triage })],
      waiting: owed,
    });
    expect(lanes.map((lane) => lane.key)).toEqual([stageIds.triage, stageIds.working, stageIds.done]);
    expect(lanes[0]!.cards.map((card) => card.id)).toEqual([otherId]);
    expect(lanes[1]!.cards[0]!.title).toBe("Fact sheet for the Ford video");
  });

  /** A done task stays in its last column. It does not leave the board. */
  it("keeps a done task in the stage it finished in", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: stageIds.working }), workProduct({ id: otherId, stageId: stageIds.done, status: "done", completedAt: "2026-10-30T09:00:00.000Z" })] });
    expect(lanes.find((lane) => lane.key === stageIds.done)!.cards.map((card) => card.id)).toEqual([otherId]);
  });

  /** The stages come first, as the mock draws them. A status column after them shows only when it holds a task. */
  it("puts a task in no stage under its status, after the stages, on a board with stages", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: null }), workProduct({ id: otherId, stageId: stageIds.working })] });
    expect(lanes.map((lane) => lane.key)).toEqual([stageIds.triage, stageIds.working, stageIds.done, "todo"]);
    expect(lanes[3]!.cards.map((card) => card.id)).toEqual([workProduct().id]);
  });

  it("leaves a cancelled task off a board with stages", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: stageIds.working, status: "cancelled" })] });
    expect(lanes.flatMap((lane) => lane.cards)).toEqual([]);
  });

  it("puts the task's agent and its stall on the card", () => {
    const card = cardOf(workProduct({ status: "blocked", assignee: { kind: "agent", id: "agent-1" }, blockedReason: { code: "agent_blocked", params: { detail: "No competitors named. Ask the person." }, since: "2026-10-30T09:00:00.000Z" } }));
    expect(card).toMatchObject({ agentId: "agent-1", state: "blocked", stall: "No competitors named.", taskIdentifier: "MEDA-388" });
  });

  /** The dependency gate sets the status with no reason code. Nothing needs action, so the card is not blocked. */
  it("does not call a task blocked for its status alone", () => {
    const card = cardOf(workProduct({ status: "blocked" }));
    expect(card).toMatchObject({ blocked: false, stall: null, after: null });
  });

  /** PLANFR-8 waited for its checker, which runs one task at a time. That is a queue. */
  it("does not call a task blocked while its agent is busy", () => {
    const card = cardOf(workProduct({ status: "todo", blockedReason: { code: "slot_full", params: { agent: "Evidence checker" }, since: "2026-10-30T09:00:00.000Z" } }));
    expect(card).toMatchObject({ blocked: false, state: "idle", after: null });
  });

  /** PLANFR-10 waited for PLANFR-7. The card names the task it waits for. */
  it("names the earlier task a waiting task comes after, and does not call it blocked", () => {
    const card = cardOf(workProduct({ status: "blocked", blockedReason: { code: "dependency", params: { agent: "Team lead", blocker: "PLANFR-7" }, since: "2026-10-30T09:00:00.000Z" } }));
    expect(card).toMatchObject({ blocked: false, after: ["PLANFR-7"], column: "todo" });
  });

  it("calls a task blocked when its status is blocked for a reason that needs action", () => {
    const card = cardOf(workProduct({ status: "blocked", blockedReason: { code: "retry_exhausted", params: {}, since: "2026-10-30T09:00:00.000Z" } }));
    expect(card).toMatchObject({ blocked: true, state: "blocked" });
  });

  it("puts a moving task with an agent in the agent's lane, and one with nobody on it in no lane of its own", () => {
    expect(cardOf(workProduct({ status: "in_progress", assignee: { kind: "agent", id: "agent-1" } })).state).toBe("agent");
    expect(cardOf(workProduct({ status: "todo", assignee: null })).state).toBe("idle");
  });

  it("names what the person owes from the queue's verb", () => {
    expect(cardOf(workProduct({ id: otherId }), { waiting: owed, verbs: new Map([[otherId, "decide" as const]]) })).toMatchObject({ state: "waiting", verb: "decide" });
  });

  it("names a stage lane and leaves the status lanes to the screen", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ id: otherId, stageId: null }), workProduct({ stageId: stageIds.working })], waiting: owed });
    expect(lanes.map((lane) => lane.name)).toEqual(["Triage", "Working", "Done", null]);
  });
});

/** A card moves along an edge the function draws. A task in no stage enters the first stage, and only that one. */
describe("the stages a card may move to", () => {
  const { transitions } = pipeline();

  it("answers the first stage for a task in no stage", () => {
    expect(nextStages({ stageId: null }, stages, transitions)).toEqual([stageIds.triage]);
  });

  it("answers the stages an edge leads to from the card's stage", () => {
    expect(nextStages({ stageId: stageIds.triage }, stages, transitions)).toEqual([stageIds.working]);
    expect(nextStages({ stageId: stageIds.done }, stages, transitions)).toEqual([]);
  });

  it("answers nothing for a function with no stages", () => {
    expect(nextStages({ stageId: null }, [], [])).toEqual([]);
  });
});

/**
 * A running function with no stages.
 *
 * The columns are the task statuses: To do, In progress, In review, Done. Triage, backlog and a task that waits
 * for another go under To do. A cancelled task does not show.
 */
describe("the columns of a board with no stages", () => {
  const laneOf = (lanes: ReturnType<typeof boardLanes>, id: string) => lanes.find((lane) => lane.cards.some((card) => card.id === id))?.key ?? null;
  const flow = (cards: ReturnType<typeof cardOf>[]) => boardLanes({ status: "running", stages: [], cards });
  const task = (overrides: Partial<Task> = {}) => workProduct({ stageId: null, ...overrides });

  it("draws the four status columns in order", () => {
    expect(flow([cardOf(task())]).map((lane) => lane.key)).toEqual(["todo", "in_progress", "in_review", "done"]);
  });

  it("puts each task in the column of its status", () => {
    for (const [status, column] of [
      ["triage", "todo"],
      ["backlog", "todo"],
      ["todo", "todo"],
      ["blocked", "todo"],
      ["in_progress", "in_progress"],
      ["in_review", "in_review"],
      ["done", "done"],
    ] as const) {
      expect(laneOf(flow([cardOf(task({ status }))]), workProduct().id)).toBe(column);
    }
  });

  it("keeps a task the person owes, or sent back, in the column of its status", () => {
    expect(laneOf(flow([cardOf(task({ status: "in_review" }), { waiting: new Set([workProduct().id]) })]), workProduct().id)).toBe("in_review");
    expect(laneOf(flow([cardOf(task({ status: "in_progress" }), { changing: new Set([workProduct().id]) })]), workProduct().id)).toBe("in_progress");
  });

  /** The drafts of Plan From A Brief 2 left the board when they finished. A done task stays. */
  it("keeps every done task in Done, newest first, whatever its type and age", () => {
    const older = deliverable({ id: otherId, stageId: null, completedAt: "2026-01-01T09:00:00.000Z" });
    const newer = task({ status: "done", completedAt: "2026-10-29T09:00:00.000Z" });
    const lanes = flow([cardOf(older), cardOf(newer)]);
    expect(lanes.find((lane) => lane.key === "done")!.cards.map((card) => card.id)).toEqual([newer.id, older.id]);
  });

  it("leaves off a cancelled task", () => {
    expect(flow([cardOf(task({ status: "cancelled" }))]).flatMap((lane) => lane.cards)).toEqual([]);
  });
});

describe("one card per identity", () => {
  const card = deliverableType({ fields: [{ name: "competitor", kind: "text", required: true, identity: true, choice: false }] });
  const fields = identityFields([card], undefined);

  it("folds open versions of one identity in one state into one card, and counts them", () => {
    const first = deliverable({ title: "Zep battlecard, 2026-10-29", fields: { competitor: "Zep" }, status: "in_progress", completedAt: null });
    const second = deliverable({ id: otherId, title: "Zep battlecard, 2026-10-30", fields: { competitor: "Zep" }, status: "in_progress", completedAt: null, createdAt: "2026-10-30T09:00:00.000Z" });
    const cards = foldVersions([cardOf(first), cardOf(second)], fields);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ id: second.id, versions: 2 });
  });

  /** A done version stays in Done. A newer open version of the same competitor sits in its own column. */
  it("keeps a done version apart from an open version of the same identity", () => {
    const published = deliverable({ stageId: null, title: "Zep battlecard, 2026-10-29", fields: { competitor: "Zep" }, completedAt: "2026-10-29T09:00:00.000Z" });
    const open = deliverable({ id: otherId, stageId: null, title: "Zep battlecard, 2026-10-30", fields: { competitor: "Zep" }, status: "in_progress", completedAt: null, createdAt: "2026-10-30T09:00:00.000Z" });
    const lanes = boardLanes({ status: "running", stages: [], cards: foldVersions([cardOf(published), cardOf(open)], fields) });
    expect(lanes.find((lane) => lane.key === "done")!.cards.map((card) => [card.id, card.versions])).toEqual([[published.id, 1]]);
    expect(lanes.find((lane) => lane.key === "in_progress")!.cards.map((card) => [card.id, card.versions])).toEqual([[open.id, 1]]);
  });

  it("shows the newest done version of an identity in Done", () => {
    const older = deliverable({ stageId: null, fields: { competitor: "Zep" }, completedAt: "2026-10-28T09:00:00.000Z" });
    const newer = deliverable({ id: otherId, stageId: null, fields: { competitor: "Zep" }, completedAt: "2026-10-29T09:00:00.000Z" });
    const lanes = boardLanes({ status: "running", stages: [], cards: foldVersions([cardOf(newer), cardOf(older)], fields) });
    expect(lanes.find((lane) => lane.key === "done")!.cards.map((card) => [card.id, card.versions])).toEqual([[newer.id, 2]]);
  });

  it("keeps two identity values as two cards, each with one version", () => {
    const zep = deliverable({ fields: { competitor: "Zep" } });
    const mem0 = deliverable({ id: otherId, fields: { competitor: "Mem0" } });
    expect(foldVersions([cardOf(zep), cardOf(mem0)], fields).map((one) => one.versions)).toEqual([1, 1]);
  });

  /** A type stored before the identity flag existed has no flag. The catalog entry the function came from names the field. */
  it("reads the identity field from the solution when the stored type has no flag", () => {
    const stored = deliverableType({ key: "battlecard", fields: [{ name: "competitor", kind: "text", required: true, identity: false, choice: false }] });
    const entry = solution({ tracks: { key: "battlecard", label: "Battlecard", fields: [{ name: "competitor", kind: "text", required: true, identity: true, choice: false }], completedBy: "publish", maxBytes: null, filedBy: null } });
    expect(identityFields([stored], entry).get(typeIds.shortVideo)).toBe("competitor");
  });
});
