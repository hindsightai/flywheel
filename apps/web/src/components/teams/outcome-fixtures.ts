import type { Hypothesis, ProgressGoal, ProgressNorthStar } from "@hindsight-os/shared";
import { ids } from "@test/fixtures";
import { functionIds, teamIds } from "@/components/teams/test-fixtures";

/** Test data for the outcome tiles of the team page. */

export const outcomeIds = {
  northStar: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01",
  goal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a02",
  proposedGoal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a03",
  hypothesis: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a04",
  request: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a05",
};

export const aNorthStar = (overrides: Partial<ProgressNorthStar> = {}): ProgressNorthStar => ({
  id: outcomeIds.northStar,
  companyId: ids.company,
  businessFunctionId: functionIds.shorts,
  statement: "The channel pays for itself.",
  body: null,
  measureKeys: ["video-views"],
  doneValue: 100_000,
  status: "active",
  confirmedByUserId: ids.operator,
  createdAt: "2026-10-01T09:00:00.000Z",
  updatedAt: "2026-10-01T09:00:00.000Z",
  values: { day: "2026-10-20", measures: [{ measureKey: "video-views", current: 9_000, trend: 120 }], projectedDoneOn: "2028-11-01" },
  ...overrides,
});

export const aGoal = (overrides: Partial<ProgressGoal> = {}): ProgressGoal => ({
  id: outcomeIds.goal,
  companyId: ids.company,
  businessFunctionId: functionIds.shorts,
  hypothesisId: outcomeIds.hypothesis,
  measureKey: "video-views",
  startValue: 5_000,
  target: 20_000,
  startOn: "2026-10-01",
  endOn: "2026-12-31",
  shape: "linear",
  approach: "Two videos each day.",
  status: "active",
  decision: null,
  planQuietSince: null,
  planQuietReason: null,
  createdBy: null,
  createdAt: "2026-10-01T09:00:00.000Z",
  updatedAt: "2026-10-01T09:00:00.000Z",
  pace: { goalId: outcomeIds.goal, day: "2026-10-20", current: 9_000, expectedNow: 8_000, neededRate: null, actualRate: null, projected: 21_000, status: "on-pace" },
  warnings: [],
  hypothesisTitle: "Household names",
  request: null,
  ...overrides,
});

export const aHypothesis = (overrides: Partial<Hypothesis> = {}): Hypothesis => ({
  id: outcomeIds.hypothesis,
  companyId: ids.company,
  teamId: teamIds.video,
  businessFunctionId: functionIds.shorts,
  slug: "household-names",
  title: "Household names",
  statement: "Stories about household names bring more views.",
  measureKey: "video-views",
  expected: { direction: "up", size: "ten percent", showsBy: "2026-11-30" },
  scope: "piece",
  status: "testing",
  evidence: [],
  decision: null,
  decidedOn: null,
  createdBy: null,
  createdAt: "2026-10-01T09:00:00.000Z",
  updatedAt: "2026-10-01T09:00:00.000Z",
  ...overrides,
});
