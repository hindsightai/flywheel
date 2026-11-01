import type { BusinessFunctionStatus, PipelineStage, Task } from "@hindsight-os/shared";
import { pipeline, stageIds } from "@/components/pipelines/test-fixtures";
import { businessFunction, deliverable, deliverableType, solution, typeIds, workProduct } from "@/components/teams/test-fixtures";
import { indexTypes } from "@/lib/team-work";
import { boardLanes, cardOf, foldVersions, identityFields, nextStages } from "./board-lanes";

const stages = pipeline().stages;

/** The lanes take cards. The screen makes them once; here each test starts from tasks. */
const types = indexTypes([businessFunction()]);
const now = Date.parse("2026-10-30T12:00:00.000Z");
/** A second task, so two tasks never share an id. */
const otherId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f45";
/** The queue holds the second task. */
const owed = new Set([otherId]);
const lanesOf = (input: { status: BusinessFunctionStatus; stages: readonly PipelineStage[]; items: readonly Task[]; waiting?: ReadonlySet<string> }) =>
  boardLanes({ status: input.status, stages: input.stages, cards: input.items.map((item) => cardOf(item, { waiting: input.waiting })), types, now });

describe("the board's lanes", () => {
  it("is the four setup lanes while the function sets up, with a task the queue holds in waiting", () => {
    const lanes = lanesOf({ status: "setting_up", stages, items: [workProduct({ id: otherId })], waiting: owed });
    expect(lanes.map((lane) => lane.key)).toEqual(["blocked", "waiting", "agent", "settled"]);
    expect(lanes[1]!.cards).toHaveLength(1);
  });

  it("puts a sent-back task in the agent's lane while the function sets up", () => {
    const lanes = boardLanes({ status: "setting_up", stages, cards: [cardOf(workProduct(), { changing: new Set([workProduct().id]) })], types, now });
    expect(lanes[2]!.cards).toHaveLength(1);
  });

  /** A cancelled task is settled on the board. The setup progress bar skips it; the board has a lane for it. */
  it("puts a cancelled task in the settled lane", () => {
    const lanes = lanesOf({ status: "setting_up", stages, items: [workProduct({ status: "cancelled" })] });
    expect(lanes[3]!.cards).toHaveLength(1);
    expect(lanes[3]!.cards[0]!.state).toBe("settled");
  });

  it("is one column per stage while it runs, with waiting first when something is owed", () => {
    const lanes = lanesOf({
      status: "running",
      stages,
      items: [workProduct({ stageId: stageIds.working }), workProduct({ id: otherId, stageId: null })],
      waiting: owed,
    });
    expect(lanes.map((lane) => lane.key)).toEqual(["waiting", stageIds.triage, stageIds.working, stageIds.done]);
    expect(lanes[2]!.cards[0]!.title).toBe("Fact sheet for the Ford video");
  });

  it("has no waiting column while nothing is owed, and keeps settled tasks off a running board", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: stageIds.working }), workProduct({ id: otherId, status: "done", completedAt: "2026-10-30T09:00:00.000Z" })] });
    expect(lanes.map((lane) => lane.key)).toEqual([stageIds.triage, stageIds.working, stageIds.done]);
    expect(lanes.flatMap((lane) => lane.cards).map((card) => card.id)).toEqual([workProduct().id]);
  });

  it("gives an unstaged task its own column before the stages, on a board whose tasks use stages", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: null }), workProduct({ id: otherId, stageId: stageIds.working })] });
    expect(lanes.map((lane) => lane.key)).toEqual(["no-stage", stageIds.triage, stageIds.working, stageIds.done]);
  });

  it("puts the task's agent and its stall on the card", () => {
    const card = cardOf(workProduct({ status: "blocked", assignee: { kind: "agent", id: "agent-1" }, blockedReason: { code: "agent_blocked", params: { detail: "No competitors named. Ask the person." }, since: "2026-10-30T09:00:00.000Z" } }));
    expect(card).toMatchObject({ agentId: "agent-1", state: "blocked", stall: "No competitors named.", taskIdentifier: "MEDA-388" });
  });

  /** The dependency gate sets the status with no reason code. The card is blocked all the same, with no stall to show. */
  it("treats a task in the blocked status as blocked, even with no reason", () => {
    const card = cardOf(workProduct({ status: "blocked" }));
    expect(card).toMatchObject({ state: "blocked", stall: null });
  });

  it("puts a moving task with an agent in the agent's lane, and one with nobody on it in no lane of its own", () => {
    expect(cardOf(workProduct({ status: "in_progress", assignee: { kind: "agent", id: "agent-1" } })).state).toBe("agent");
    expect(cardOf(workProduct({ status: "todo", assignee: null })).state).toBe("idle");
  });

  it("names what the person owes from the queue's verb", () => {
    expect(cardOf(workProduct({ id: otherId }), { waiting: owed, verbs: new Map([[otherId, "decide" as const]]) })).toMatchObject({ state: "waiting", verb: "decide" });
  });

  it("names a stage lane and leaves the named lanes to the screen", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ id: otherId, stageId: null }), workProduct({ stageId: stageIds.working })], waiting: owed });
    expect(lanes.map((lane) => lane.name)).toEqual([null, "Triage", "Working", "Done"]);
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
 * A running function whose tasks carry no stage.
 *
 * The agents file deliverables with no stage, so a stage column never fills. These four lanes follow the task
 * itself: an agent makes it, the person approves it, the person sends it back, and it is published.
 */
describe("the lanes of a board whose tasks carry no stage", () => {
  const open = (overrides: Partial<Task> = {}) => deliverable({ status: "in_progress", completedAt: null, stageId: null, ...overrides });
  const product = (overrides: Partial<Task> = {}) => workProduct({ stageId: null, ...overrides });
  const laneOf = (lanes: ReturnType<typeof boardLanes>, id: string) => lanes.find((lane) => lane.cards.some((card) => card.id === id))?.key ?? null;
  const flow = (cards: ReturnType<typeof cardOf>[]) => boardLanes({ status: "running", stages, cards, types, now });

  it("draws the four lanes in order", () => {
    expect(flow([cardOf(open())]).map((lane) => lane.key)).toEqual(["making", "waiting", "changing", "published"]);
  });

  it("puts a stageless open deliverable with no approval in Being made", () => {
    expect(laneOf(flow([cardOf(open())]), open().id)).toBe("making");
  });

  it("puts it in Waiting on you while its approval is pending", () => {
    expect(laneOf(flow([cardOf(open(), { waiting: new Set([open().id]) })]), open().id)).toBe("waiting");
  });

  it("puts it in Being changed while its approval is sent back", () => {
    expect(laneOf(flow([cardOf(open(), { changing: new Set([open().id]) })]), open().id)).toBe("changing");
  });

  it("puts a deliverable done in the last 7 days in Published, newest first", () => {
    const older = deliverable({ id: otherId, stageId: null, title: "Zep battlecard", completedAt: "2026-10-27T09:00:00.000Z" });
    const newer = deliverable({ stageId: null, completedAt: "2026-10-29T09:00:00.000Z" });
    const lanes = flow([cardOf(older), cardOf(newer)]);
    expect(lanes.find((lane) => lane.key === "published")!.cards.map((card) => card.id)).toEqual([newer.id, older.id]);
  });

  it("leaves off a deliverable done more than 7 days ago", () => {
    const lanes = flow([cardOf(deliverable({ stageId: null, completedAt: "2026-10-20T09:00:00.000Z" }))]);
    expect(lanes.flatMap((lane) => lane.cards)).toEqual([]);
  });

  it("puts a stageless work product in Being made until it is done, and does not show it after", () => {
    expect(laneOf(flow([cardOf(product())]), product().id)).toBe("making");
    const done = product({ status: "done", completedAt: "2026-10-30T09:00:00.000Z" });
    expect(flow([cardOf(done)]).flatMap((lane) => lane.cards)).toEqual([]);
  });

  it("leaves off a cancelled task", () => {
    expect(flow([cardOf(open({ status: "cancelled" }))]).flatMap((lane) => lane.cards)).toEqual([]);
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

  /** A published version stays in Published. A newer open version of the same competitor sits in its own lane. */
  it("keeps a published version apart from an open version of the same identity", () => {
    const published = deliverable({ stageId: null, title: "Zep battlecard, 2026-10-29", fields: { competitor: "Zep" }, completedAt: "2026-10-29T09:00:00.000Z" });
    const open = deliverable({ id: otherId, stageId: null, title: "Zep battlecard, 2026-10-30", fields: { competitor: "Zep" }, status: "in_progress", completedAt: null, createdAt: "2026-10-30T09:00:00.000Z" });
    const lanes = boardLanes({ status: "running", stages, cards: foldVersions([cardOf(published), cardOf(open)], fields), types, now });
    expect(lanes.find((lane) => lane.key === "published")!.cards.map((card) => [card.id, card.versions])).toEqual([[published.id, 1]]);
    expect(lanes.find((lane) => lane.key === "making")!.cards.map((card) => [card.id, card.versions])).toEqual([[open.id, 1]]);
  });

  it("shows the newest published version of an identity in Published", () => {
    const older = deliverable({ stageId: null, fields: { competitor: "Zep" }, completedAt: "2026-10-28T09:00:00.000Z" });
    const newer = deliverable({ id: otherId, stageId: null, fields: { competitor: "Zep" }, completedAt: "2026-10-29T09:00:00.000Z" });
    const lanes = boardLanes({ status: "running", stages, cards: foldVersions([cardOf(newer), cardOf(older)], fields), types, now });
    expect(lanes.find((lane) => lane.key === "published")!.cards.map((card) => [card.id, card.versions])).toEqual([[newer.id, 2]]);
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
