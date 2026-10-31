import type { BusinessFunctionStatus, Case, PipelineStage } from "@hindsight-os/shared";
import { pipeline, stageIds } from "@/components/cases/test-fixtures";
import { businessFunction, deliverable, deliverableType, solution, typeIds, workProduct } from "@/components/teams/test-fixtures";
import { indexTypes } from "@/lib/team-work";
import { boardLanes, cardOf, foldVersions, identityFields } from "./board-lanes";

const ask = { verb: "do", instruction: "Sign in.", confirmLabel: "Done" } as const;
const stages = pipeline().stages;

/** The lanes take cards. The screen makes them once; here each test starts from items. */
const types = indexTypes([businessFunction()]);
const now = Date.parse("2026-10-30T12:00:00.000Z");
const lanesOf = (input: { status: BusinessFunctionStatus; stages: readonly PipelineStage[]; items: readonly Case[] }) =>
  boardLanes({ status: input.status, stages: input.stages, cards: input.items.map((item) => cardOf(item)), types, now });

/** A second work item, so two items never share an id. */
const otherId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f45";

describe("the board's lanes", () => {
  it("is the four setup lanes while the function sets up", () => {
    const lanes = lanesOf({ status: "setting_up", stages, items: [workProduct({ asks: ask })] });
    expect(lanes.map((lane) => lane.key)).toEqual(["blocked", "waiting", "agent", "settled"]);
    expect(lanes[1]!.cards).toHaveLength(1);
  });

  it("puts a sent-back item in the agent's lane while the function sets up", () => {
    const lanes = boardLanes({ status: "setting_up", stages, cards: [cardOf(workProduct(), new Set(), new Set([workProduct().id]))], types, now });
    expect(lanes[2]!.cards).toHaveLength(1);
  });

  /** A cancelled item is settled on the board. The setup progress bar skips it; the board has a lane for it. */
  it("puts a cancelled item in the settled lane", () => {
    const lanes = lanesOf({ status: "setting_up", stages, items: [workProduct({ status: "cancelled" })] });
    expect(lanes[3]!.cards).toHaveLength(1);
    expect(lanes[3]!.cards[0]!.state).toBe("settled");
  });

  it("is one column per stage while it runs, with waiting first when something is owed", () => {
    const lanes = lanesOf({
      status: "running",
      stages,
      items: [workProduct({ stageId: stageIds.working, stageName: "Working" }), workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f45", stageId: null, asks: ask })],
    });
    expect(lanes.map((lane) => lane.key)).toEqual(["waiting", stageIds.triage, stageIds.working, stageIds.done]);
    expect(lanes[2]!.cards[0]!.title).toBe("Fact sheet for the Ford video");
  });

  it("has no waiting column while nothing is owed, and keeps settled items off a running board", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: stageIds.working }), workProduct({ id: otherId, status: "resolved", resolvedAt: "2026-10-30T09:00:00.000Z" })] });
    expect(lanes.map((lane) => lane.key)).toEqual([stageIds.triage, stageIds.working, stageIds.done]);
    expect(lanes.flatMap((lane) => lane.cards).map((card) => card.id)).toEqual([workProduct().id]);
  });

  it("gives an unstaged item its own column before the stages, on a board whose items use stages", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: null }), workProduct({ id: otherId, stageId: stageIds.working })] });
    expect(lanes.map((lane) => lane.key)).toEqual(["no-stage", stageIds.triage, stageIds.working, stageIds.done]);
  });

  it("puts the task's agent and its stall on the card", () => {
    const card = cardOf(
      workProduct({
        tasks: [{ taskId: "t", taskIdentifier: "A-1", taskTitle: "Read", taskStatus: "blocked", role: "work", assignee: { kind: "agent", id: "agent-1" }, blocked: { code: "agent_blocked", params: { detail: "No competitors named." } } }],
      }),
    );
    expect(card).toMatchObject({ agentId: "agent-1", state: "blocked", stall: "No competitors named." });
  });

  /** The dependency gate sets the status with no reason code. The card is blocked all the same, with no stall to show. */
  it("treats a task in the blocked status as blocked, even with no reason", () => {
    const card = cardOf(workProduct({ tasks: [{ taskId: "t", taskIdentifier: "A-1", taskTitle: "Read", taskStatus: "blocked", role: "work", assignee: null, blocked: null }] }));
    expect(card).toMatchObject({ state: "blocked", stall: null });
  });

  it("names a stage lane and leaves the named lanes to the screen", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: null, asks: ask }), workProduct({ id: otherId, stageId: stageIds.working })] });
    expect(lanes.map((lane) => lane.name)).toEqual([null, "Triage", "Working", "Done"]);
  });

  it("falls back to the agent that claimed the item when no task names one", () => {
    const card = cardOf(workProduct({ claimedByAgentId: "agent-2" }));
    expect(card).toMatchObject({ agentId: "agent-2", state: "idle", stall: null });
  });
});

/**
 * A running function whose work items carry no stage.
 *
 * The agents file deliverables with no stage, so a stage column never fills. These four lanes follow the work
 * item itself: an agent makes it, the person approves it, the person sends it back, and it is published.
 */
describe("the lanes of a board whose work items carry no stage", () => {
  const open = (overrides: Partial<Case> = {}) => deliverable({ status: "open", resolvedAt: null, tasks: [], stageId: null, ...overrides });
  const product = (overrides: Partial<Case> = {}) => workProduct({ stageId: null, ...overrides });
  const laneOf = (lanes: ReturnType<typeof boardLanes>, id: string) => lanes.find((lane) => lane.cards.some((card) => card.id === id))?.key ?? null;
  const flow = (cards: ReturnType<typeof cardOf>[]) => boardLanes({ status: "running", stages, cards, types, now });

  it("draws the four lanes in order", () => {
    expect(flow([cardOf(open())]).map((lane) => lane.key)).toEqual(["making", "waiting", "changing", "published"]);
  });

  it("puts a stageless open deliverable with no approval in Being made", () => {
    expect(laneOf(flow([cardOf(open())]), open().id)).toBe("making");
  });

  it("puts it in Waiting on you while its approval is pending", () => {
    expect(laneOf(flow([cardOf(open(), new Set([open().id]))]), open().id)).toBe("waiting");
  });

  it("puts it in Being changed while its approval is sent back", () => {
    expect(laneOf(flow([cardOf(open(), new Set(), new Set([open().id]))]), open().id)).toBe("changing");
  });

  it("puts a deliverable resolved in the last 7 days in Published, newest first", () => {
    const older = deliverable({ id: otherId, stageId: null, title: "Zep battlecard", resolvedAt: "2026-10-27T09:00:00.000Z" });
    const newer = deliverable({ stageId: null, resolvedAt: "2026-10-29T09:00:00.000Z" });
    const lanes = flow([cardOf(older), cardOf(newer)]);
    expect(lanes.find((lane) => lane.key === "published")!.cards.map((card) => card.id)).toEqual([newer.id, older.id]);
  });

  it("leaves off a deliverable resolved more than 7 days ago", () => {
    const lanes = flow([cardOf(deliverable({ stageId: null, resolvedAt: "2026-10-20T09:00:00.000Z" }))]);
    expect(lanes.flatMap((lane) => lane.cards)).toEqual([]);
  });

  it("puts a stageless work product in Being made until it is resolved, and does not show it after", () => {
    expect(laneOf(flow([cardOf(product())]), product().id)).toBe("making");
    const done = product({ status: "resolved", resolvedAt: "2026-10-30T09:00:00.000Z" });
    expect(flow([cardOf(done)]).flatMap((lane) => lane.cards)).toEqual([]);
  });

  it("leaves off a cancelled work item", () => {
    expect(flow([cardOf(open({ status: "cancelled" }))]).flatMap((lane) => lane.cards)).toEqual([]);
  });
});

describe("one card per identity", () => {
  const card = deliverableType({ fields: [{ name: "competitor", kind: "text", required: true, identity: true }] });
  const fields = identityFields([card], undefined);

  it("folds open versions of one identity in one state into one card, and counts them", () => {
    const first = deliverable({ title: "Zep battlecard, 2026-10-29", fields: { competitor: "Zep" }, status: "open", resolvedAt: null, tasks: [] });
    const second = deliverable({ id: otherId, title: "Zep battlecard, 2026-10-30", fields: { competitor: "Zep" }, status: "open", resolvedAt: null, tasks: [], createdAt: "2026-10-30T09:00:00.000Z" });
    const cards = foldVersions([cardOf(first), cardOf(second)], fields);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ id: second.id, versions: 2 });
  });

  /** A published version stays in Published. A newer open version of the same competitor sits in its own lane. */
  it("keeps a published version apart from an open version of the same identity", () => {
    const published = deliverable({ stageId: null, title: "Zep battlecard, 2026-10-29", fields: { competitor: "Zep" }, resolvedAt: "2026-10-29T09:00:00.000Z" });
    const open = deliverable({ id: otherId, stageId: null, title: "Zep battlecard, 2026-10-30", fields: { competitor: "Zep" }, status: "open", resolvedAt: null, tasks: [], createdAt: "2026-10-30T09:00:00.000Z" });
    const lanes = boardLanes({ status: "running", stages, cards: foldVersions([cardOf(published), cardOf(open)], fields), types, now });
    expect(lanes.find((lane) => lane.key === "published")!.cards.map((card) => [card.id, card.versions])).toEqual([[published.id, 1]]);
    expect(lanes.find((lane) => lane.key === "making")!.cards.map((card) => [card.id, card.versions])).toEqual([[open.id, 1]]);
  });

  it("shows the newest published version of an identity in Published", () => {
    const older = deliverable({ stageId: null, fields: { competitor: "Zep" }, resolvedAt: "2026-10-28T09:00:00.000Z" });
    const newer = deliverable({ id: otherId, stageId: null, fields: { competitor: "Zep" }, resolvedAt: "2026-10-29T09:00:00.000Z" });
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
    const stored = deliverableType({ key: "battlecard", fields: [{ name: "competitor", kind: "text", required: true, identity: false }] });
    const entry = solution({ tracks: { key: "battlecard", label: "Battlecard", fields: [{ name: "competitor", kind: "text", required: true, identity: true }], completedBy: "publish", maxBytes: null, filedBy: null } });
    expect(identityFields([stored], entry).get(typeIds.shortVideo)).toBe("competitor");
  });
});
