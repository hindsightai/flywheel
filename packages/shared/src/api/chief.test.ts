import { ChiefState, OrientationStage } from "./chief";
import { DEFAULT_HEARTBEAT_POLICY } from "./runtime";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const NOW = "2026-10-23T12:00:00.000Z";

const chief = {
  id: ID,
  companyId: ID,
  slug: "chief",
  name: "Chief",
  role: "chief_of_staff",
  title: "Chief of Staff",
  charter: "",
  status: "active",
  pauseReason: null,
  reportsToAgentId: null,
  hiredByAgentId: null,
  harness: null,
  environmentId: null,
  heartbeat: { ...DEFAULT_HEARTBEAT_POLICY },
  runtime: { pausedAt: null, lastError: null, blockedReason: null, lastRunAt: null, nextCheckInAt: null, runningRuns: 0 },
  avatarSeed: "chief",
  createdAt: NOW,
  updatedAt: NOW,
};

describe("OrientationStage", () => {
  it("lists the seven stages in order, and nothing else", () => {
    expect(OrientationStage.options).toEqual(["objective", "details", "research", "okr", "team_pending", "team", "running", "complete"]);
    expect(OrientationStage.safeParse("agreed").success).toBe(false);
  });
});

describe("ChiefState", () => {
  it("parses the opening state: no draft, no proposal, no live run", () => {
    const parsed = ChiefState.safeParse({ chief, conversationTaskId: ID, stage: "objective", draftGoal: null, proposal: null, liveRunId: null });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it("rejects a stage outside the enum and a live run id that is not an id", () => {
    expect(ChiefState.safeParse({ chief, conversationTaskId: ID, stage: "done", draftGoal: null, proposal: null, liveRunId: null }).success).toBe(false);
    expect(ChiefState.safeParse({ chief, conversationTaskId: ID, stage: "running", draftGoal: null, proposal: null, liveRunId: "run-1" }).success).toBe(false);
  });
});
