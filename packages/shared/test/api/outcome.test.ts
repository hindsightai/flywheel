import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  GoalChange,
  GoalCreate,
  GoalDecide,
  GoalRead,
  HoldPlan,
  HypothesisCreate,
  HypothesisDecide,
  NorthStarChange,
  NorthStarSet,
  ScheduleChange,
  ScheduleCreate,
  TeamTestDecide,
} from "../../src/api/outcome";
import { NORTH_STAR_BODY_MAX } from "../../src/domain/north-star";

/** The paths of the issues of a failed parse. */
function pathsOf(result: z.ZodSafeParseResult<unknown>): PropertyKey[][] {
  return result.success ? [] : result.error.issues.map((issue) => issue.path);
}

const fn = "00000000-0000-4000-8000-000000000001";
const hyp = "00000000-0000-4000-8000-000000000002";
const agent = "00000000-0000-4000-8000-000000000003";

const hypothesis = {
  businessFunctionId: fn,
  title: "Short titles",
  statement: "Shorter titles get more clicks from new viewers.",
  measureKey: "views",
  expected: { direction: "up", size: "10 percent", showsBy: "2026-12-15" },
  scope: "piece",
};

const goal = {
  businessFunctionId: fn,
  hypothesisId: hyp,
  measureKey: "views",
  target: 120,
  startOn: "2026-11-20",
  endOn: "2026-12-20",
  approach: "Two pieces each week with short titles.",
  reason: "The hypothesis needs a test.",
};

describe("HypothesisCreate", () => {
  it("takes a valid hypothesis, with or without a slug", () => {
    expect(HypothesisCreate.safeParse(hypothesis).success).toBe(true);
    expect(HypothesisCreate.safeParse({ ...hypothesis, slug: "short-titles" }).success).toBe(true);
  });
  it("refuses a title of 2 or of 121 characters", () => {
    expect(HypothesisCreate.safeParse({ ...hypothesis, title: "ab" }).success).toBe(false);
    expect(HypothesisCreate.safeParse({ ...hypothesis, title: "a".repeat(121) }).success).toBe(false);
    expect(HypothesisCreate.safeParse({ ...hypothesis, title: "abc" }).success).toBe(true);
    expect(HypothesisCreate.safeParse({ ...hypothesis, title: "a".repeat(120) }).success).toBe(true);
  });
  it("refuses a statement under 20 characters", () => {
    expect(HypothesisCreate.safeParse({ ...hypothesis, statement: "a".repeat(19) }).success).toBe(false);
  });
  it("refuses a slug that is not in the form of a shared slug", () => {
    expect(HypothesisCreate.safeParse({ ...hypothesis, slug: "Short" }).success).toBe(false);
    expect(HypothesisCreate.safeParse({ ...hypothesis, slug: "short titles" }).success).toBe(false);
    expect(HypothesisCreate.safeParse({ ...hypothesis, slug: "short--titles" }).success).toBe(false);
    expect(HypothesisCreate.safeParse({ ...hypothesis, slug: "-short" }).success).toBe(false);
    expect(HypothesisCreate.safeParse({ ...hypothesis, slug: "s" }).success).toBe(false);
    expect(HypothesisCreate.safeParse({ ...hypothesis, slug: "a".repeat(65) }).success).toBe(false);
    expect(HypothesisCreate.safeParse({ ...hypothesis, slug: "a".repeat(64) }).success).toBe(true);
  });
});

describe("HypothesisDecide", () => {
  it("needs a decision for held, failed or dropped", () => {
    expect(pathsOf(HypothesisDecide.safeParse({ status: "held", reason: "The goal met." }))).toEqual([["decision"]]);
    expect(HypothesisDecide.safeParse({ status: "held", decision: "Views rose 12 percent.", reason: "The goal met." }).success).toBe(true);
    expect(HypothesisDecide.safeParse({ status: "testing", reason: "A goal tests it." }).success).toBe(true);
  });
});

describe("GoalCreate", () => {
  it("takes a valid goal", () => {
    expect(GoalCreate.safeParse(goal).success).toBe(true);
    expect(GoalCreate.parse(goal).shape).toBe("linear");
  });
  it("refuses an endOn that is not after startOn", () => {
    expect(pathsOf(GoalCreate.safeParse({ ...goal, endOn: goal.startOn }))).toEqual([["endOn"]]);
    expect(GoalCreate.safeParse({ ...goal, endOn: "2026-11-19" }).success).toBe(false);
  });
  it("refuses an approach over 1,000 characters", () => {
    expect(GoalCreate.safeParse({ ...goal, approach: "a".repeat(1001) }).success).toBe(false);
  });
});

describe("GoalChange", () => {
  it("needs one of target, endOn or approach", () => {
    expect(pathsOf(GoalChange.safeParse({ reason: "A change." }))).toEqual([["target"]]);
    expect(GoalChange.safeParse({ target: 130, reason: "A change." }).success).toBe(true);
  });
});

describe("GoalDecide", () => {
  it("takes met, missed or dropped only", () => {
    expect(GoalDecide.safeParse({ status: "met", reason: "Views reached 121." }).success).toBe(true);
    expect(GoalDecide.safeParse({ status: "active", reason: "No." }).success).toBe(false);
  });
});

describe("HoldPlan", () => {
  it("needs a reason of 1 to 1,000 characters", () => {
    expect(HoldPlan.safeParse({ reason: "" }).success).toBe(false);
    expect(HoldPlan.safeParse({ reason: "a".repeat(1001) }).success).toBe(false);
    expect(HoldPlan.safeParse({ reason: "The results come next week." }).success).toBe(true);
  });
});

describe("ScheduleCreate", () => {
  const item = { title: "Piece one", assignee: { kind: "agent", id: agent }, startsAt: "2026-11-21T09:00:00Z" };
  it("takes 1 to 50 items", () => {
    expect(ScheduleCreate.safeParse({ businessFunctionId: fn, items: [item] }).success).toBe(true);
    expect(ScheduleCreate.safeParse({ businessFunctionId: fn, items: [] }).success).toBe(false);
    expect(ScheduleCreate.safeParse({ businessFunctionId: fn, items: Array.from({ length: 51 }, () => item) }).success).toBe(false);
  });
  it("uses the limits of a task title", () => {
    expect(ScheduleCreate.safeParse({ businessFunctionId: fn, items: [{ ...item, title: "a".repeat(201) }] }).success).toBe(false);
    expect(ScheduleCreate.safeParse({ businessFunctionId: fn, items: [{ ...item, title: "a".repeat(200) }] }).success).toBe(true);
  });
});

describe("ScheduleChange", () => {
  it("takes startsAt or cancel, and refuses both or neither", () => {
    expect(ScheduleChange.safeParse({ startsAt: "2026-11-22T09:00:00Z" }).success).toBe(true);
    expect(ScheduleChange.safeParse({ cancel: true }).success).toBe(true);
    expect(pathsOf(ScheduleChange.safeParse({ startsAt: "2026-11-22T09:00:00Z", cancel: true }))).toEqual([["startsAt"]]);
    expect(pathsOf(ScheduleChange.safeParse({}))).toEqual([["startsAt"]]);
  });
});

describe("TeamTestDecide", () => {
  it("needs the other causes the lead checked", () => {
    expect(TeamTestDecide.safeParse({ decision: "kept", reason: "Views rose." }).success).toBe(false);
    expect(TeamTestDecide.safeParse({ decision: "kept", otherCausesChecked: "", reason: "Views rose." }).success).toBe(false);
    expect(TeamTestDecide.safeParse({ decision: "kept", otherCausesChecked: "a".repeat(2001), reason: "Views rose." }).success).toBe(false);
    expect(TeamTestDecide.safeParse({ decision: "kept", otherCausesChecked: "No holiday in either period.", reason: "Views rose." }).success).toBe(true);
  });
});

describe("NorthStar writes", () => {
  it("a person sets a statement of 1 to 500 characters, and an agent change needs a reason", () => {
    expect(NorthStarSet.safeParse({ statement: "a".repeat(501), measureKeys: ["views"] }).success).toBe(false);
    expect(NorthStarSet.parse({ statement: "More views", measureKeys: ["views"] }).body).toBeNull();
    expect(NorthStarChange.safeParse({ businessFunctionId: fn, statement: "More views", measureKeys: ["views"] }).success).toBe(false);
  });

  it("a north star has a body of at most 4,000 characters, and 1 to 5 measures, each one once", () => {
    expect(NorthStarSet.parse({ statement: "More views", measureKeys: ["views"] }).body).toBeNull();
    expect(NorthStarSet.safeParse({ statement: "More views", body: "a".repeat(NORTH_STAR_BODY_MAX), measureKeys: ["views"] }).success).toBe(true);
    expect(NorthStarSet.safeParse({ statement: "More views", body: "a".repeat(NORTH_STAR_BODY_MAX + 1), measureKeys: ["views"] }).success).toBe(false);
    expect(NorthStarSet.safeParse({ statement: "More views", measureKeys: [] }).success).toBe(false);
    expect(NorthStarSet.safeParse({ statement: "More views", measureKeys: ["views", "clicks", "replies", "sign-ups", "sales"] }).success).toBe(true);
    expect(NorthStarSet.safeParse({ statement: "More views", measureKeys: ["views", "clicks", "replies", "sign-ups", "sales", "visits"] }).success).toBe(false);
    expect(NorthStarSet.safeParse({ statement: "More views", measureKeys: ["views", "views"] }).success).toBe(false);
  });
});

describe("GoalRead", () => {
  const goal = { id: hyp, companyId: hyp, businessFunctionId: hyp, hypothesisId: hyp, measureKey: "readers", startValue: 100, target: 200, startOn: "2026-11-01", endOn: "2026-12-01", shape: "linear", approach: "Two long pages each week.", status: "active", decision: null, planQuietSince: null, planQuietReason: null, createdBy: null, createdAt: "2026-11-01T09:00:00.000Z", updatedAt: "2026-11-01T09:00:00.000Z" };
  it("holds the value now and the latest reading, or null for both, and no judgement of the goal", () => {
    expect(GoalRead.safeParse({ ...goal, current: 120, latestReading: { value: 126, readAt: "2026-11-17T09:00:00.000Z", early: false } }).success).toBe(true);
    expect(GoalRead.safeParse({ ...goal, current: null, latestReading: null }).success).toBe(true);
    expect(GoalRead.safeParse({ ...goal, current: 120, latestReading: { value: 126 } }).success).toBe(false);
    expect(Object.keys(GoalRead.shape)).not.toContain("pace");
  });
});
