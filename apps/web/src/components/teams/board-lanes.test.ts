import type { BusinessFunctionStatus, Case, PipelineStage } from "@hindsight-os/shared";
import { pipeline, stageIds } from "@/components/cases/test-fixtures";
import { workProduct } from "@/components/teams/test-fixtures";
import { boardLanes, cardOf } from "./board-lanes";

const ask = { verb: "do", instruction: "Sign in.", confirmLabel: "Done" } as const;
const stages = pipeline().stages;

/** The lanes take cards. The screen makes them once; here each test starts from items. */
const lanesOf = (input: { status: BusinessFunctionStatus; stages: readonly PipelineStage[]; items: readonly Case[] }) => boardLanes({ status: input.status, stages: input.stages, cards: input.items.map((item) => cardOf(item)) });

describe("the board's lanes", () => {
  it("is the four setup lanes while the function sets up", () => {
    const lanes = lanesOf({ status: "setting_up", stages, items: [workProduct({ asks: ask })] });
    expect(lanes.map((lane) => lane.key)).toEqual(["blocked", "waiting", "agent", "settled"]);
    expect(lanes[1]!.cards).toHaveLength(1);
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
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ status: "resolved" })] });
    expect(lanes.map((lane) => lane.key)).toEqual([stageIds.triage, stageIds.working, stageIds.done]);
    expect(lanes.every((lane) => lane.cards.length === 0)).toBe(true);
  });

  it("gives an unstaged item its own column before the stages", () => {
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: null })] });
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
    const lanes = lanesOf({ status: "running", stages, items: [workProduct({ stageId: null, asks: ask }), workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f45", stageId: null })] });
    expect(lanes.map((lane) => lane.name)).toEqual([null, null, "Triage", "Working", "Done"]);
  });

  it("falls back to the agent that claimed the item when no task names one", () => {
    const card = cardOf(workProduct({ claimedByAgentId: "agent-2" }));
    expect(card).toMatchObject({ agentId: "agent-2", state: "idle", stall: null });
  });
});
