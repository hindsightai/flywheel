import { ChiefState, OrgProposalRequest, OrientationStage, ShapeChoice } from "./chief";
import { DEFAULT_HEARTBEAT_POLICY } from "./runtime";
import { OrientationShape } from "./shapes";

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
  hiredForProjectId: null,
  harness: null,
  abilities: { runsCommands: false, readsWeb: false, fetchesFiles: false },
  working: null,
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

/** The opening state: nothing drafted, nothing found, nothing asked for. P10b's four fields are present and empty, never absent. */
const opening = {
  chief,
  conversationTaskId: ID,
  stage: "objective",
  shape: null,
  shapeBecause: null,
  draftGoal: null,
  proposal: null,
  liveRunId: null,
  objectiveProjectId: null,
  findings: [],
  assumptions: [],
  accessRequests: [],
  blocked: null,
};

describe("ChiefState", () => {
  it("parses the opening state: no draft, no proposal, no live run", () => {
    const parsed = ChiefState.safeParse(opening);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it("rejects a stage outside the enum and a live run id that is not an id", () => {
    expect(ChiefState.safeParse({ ...opening, stage: "done" }).success).toBe(false);
    expect(ChiefState.safeParse({ ...opening, stage: "running", liveRunId: "run-1" }).success).toBe(false);
  });

  /** P10b: the evidence and the asks are part of the home's one read, so the board and what it rests on are never out of step. */
  it("requires the evidence and the access asks to be present, even empty", () => {
    const { findings: _findings, ...noFindings } = opening;
    expect(ChiefState.safeParse(noFindings).success).toBe(false);
    const { accessRequests: _accessRequests, ...noRequests } = opening;
    expect(ChiefState.safeParse(noRequests).success).toBe(false);
  });

  /** Why she is not answering, so a message the product cannot pass on does not look sent and forgotten. */
  it("carries the conversation's blocked reason, and requires the field", () => {
    const blocked = ChiefState.safeParse({ ...opening, blocked: { code: "daily_cost_cap", params: { agent: "Chief" }, since: NOW } });
    expect(blocked.success, JSON.stringify(blocked.error?.issues)).toBe(true);
    expect(ChiefState.safeParse({ ...opening, blocked: { code: "out_of_cheese", params: {}, since: NOW } }).success).toBe(false);
    const { blocked: _blocked, ...noBlocked } = opening;
    expect(ChiefState.safeParse(noBlocked).success).toBe(false);
  });
});

/**
 * D1: a company is an initiative or a project, and the Chief picks which. Null means she has not picked yet, which
 * is every company before the handoff. The field is required and nullable: an absent field and a null one would
 * read the same on the home page, with nothing to say which of the two it was.
 */
describe("OrientationShape", () => {
  it("lists the two shapes and nothing else", () => {
    expect(OrientationShape.options).toEqual(["initiative", "project"]);
    expect(OrientationShape.safeParse("tactical").success).toBe(false);
  });

  it("requires the shape and the sentence under it on every ChiefState, even when both are null", () => {
    const { shape: _shape, ...noShape } = opening;
    expect(ChiefState.safeParse(noShape).success).toBe(false);
    const { shapeBecause: _because, ...noBecause } = opening;
    expect(ChiefState.safeParse(noBecause).success).toBe(false);
    expect(ChiefState.safeParse({ ...opening, shape: "project", shapeBecause: "He asked for one set of battlecards." }).success).toBe(true);
    expect(ChiefState.safeParse({ ...opening, shape: "tactical" }).success).toBe(false);
  });
});

/** D1: she states the shape and says why. The sentence is hers, so the server stores it rather than deriving one. */
describe("ShapeChoice", () => {
  it("takes a shape and one sentence, and refuses a choice with no reason", () => {
    expect(ShapeChoice.safeParse({ shape: "project", because: "One deliverable, and the Boss named it." }).success).toBe(true);
    expect(ShapeChoice.safeParse({ shape: "project", because: "  " }).success).toBe(false);
    expect(ShapeChoice.safeParse({ shape: "project" }).success).toBe(false);
  });
});

/**
 * D2: a project's plan says what it hands over and how she gets there. An initiative sends neither, because the
 * agreed tree already answers both. Optional rather than defaulted: a `.default()` makes the field required in the
 * inferred output type and breaks every object literal that does not name it.
 */
describe("OrgProposalRequest", () => {
  const hires = [
    { name: "Battlecard Lead", title: "Battlecard Lead", mission: "Writes the cards and keeps them current.", lead: true },
    { name: "Competitor Analyst", title: "Competitor Analyst", mission: "Reads the competitors and feeds the cards." },
  ];

  it("takes a deliverable and an approach for a project", () => {
    const parsed = OrgProposalRequest.safeParse({ objective: "Win more deals against our closest competitor", hires, deliverable: "A battlecard for each of the three competitors", approach: ["Read their public pricing", "Interview two sellers", "Write and review the cards"] });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it("still parses a proposal that sends neither", () => {
    expect(OrgProposalRequest.safeParse({ hires }).success).toBe(true);
  });
});
