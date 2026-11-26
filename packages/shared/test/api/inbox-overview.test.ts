import { Inbox, InboxReason } from "../../src/api/inbox";
import { Overview } from "../../src/api/overview";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const task = {
  id: ID,
  companyId: ID,
  projectId: null,
  identifier: "ACME-1",
  title: "Script",
  description: "",
  status: "in_review",
  priority: 2,
  assignee: null,
  parentTaskId: null,
  dueDate: null,
  createdBy: { kind: "user", id: ID },
  completedAt: null,
  blockedReason: null,
  routineRunId: null,
  businessFunctionId: null,
  fields: {},
  workProductId: null,
  workProductStageId: null,
  waitingOn: null,
  waitingSince: null,
  resolution: null,
  movesMeasureId: null,
  setupSlotKey: null,
  setupToolIdentity: null,
  setupOptional: false,
  startsAt: null,
  goalId: null,
  createdAt: "2026-10-18T00:00:00.000Z",
  updatedAt: "2026-10-18T00:00:00.000Z",
};

describe("Inbox", () => {
  it("tags every item with one of the four reasons and an unread flag, and carries the unread count", () => {
    expect(InboxReason.options).toEqual(["needs_you", "awaiting_review", "assigned_to_you", "waiting"]);
    const parsed = Inbox.parse({ items: [{ task, reason: "awaiting_review", unread: true, stoppedBehind: 0, waitingSince: null }], unreadCount: 1, decisions: [] });
    expect(parsed.items[0]?.unread).toBe(true);
    expect(parsed.unreadCount).toBe(1);
    expect(Inbox.safeParse({ items: [{ task, reason: "mentioned", unread: false, stoppedBehind: 0, waitingSince: null }], unreadCount: 0, decisions: [] }).success).toBe(false);
    expect(Inbox.safeParse({ items: [{ task, reason: "awaiting_review" }], unreadCount: 0, decisions: [] }).success).toBe(false);
  });

  it("requires the decisions array and no longer carries P1's hires: a hire is an approval row now", () => {
    expect(Inbox.safeParse({ items: [], unreadCount: 0 }).success).toBe(false);
    const parsed = Inbox.parse({ items: [{ task, reason: "needs_you", unread: false, stoppedBehind: 0, waitingSince: null }], unreadCount: 0, decisions: [] });
    expect(parsed.decisions).toEqual([]);
    expect(parsed).not.toHaveProperty("hires");
  });
});

describe("Overview", () => {
  const team = {
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51",
    slug: "seo",
    name: "SEO",
    status: "idle",
    waitingCount: 2,
    oldestWaitingSince: "2026-11-01T10:00:00.000Z",
    mainMeasure: {
      id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f52",
      businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f53",
      businessFunctionName: "SEO content",
      name: "Clicks from search",
      unit: "count",
      latest: { value: 1412, readAt: "2026-11-04T23:59:59.000Z" },
      previous: { value: 1190, readAt: "2026-11-03T23:59:59.000Z" },
      trend: [
        { value: 1190, readAt: "2026-11-03T23:59:59.000Z" },
        { value: 1412, readAt: "2026-11-04T23:59:59.000Z" },
      ],
    },
    spendMonthCents: 250,
    unpricedRunsMonth: 0,
    includedRunsMonth: 3,
  };
  const full = { waitingCount: 2, oldestWaitingSince: "2026-11-01T10:00:00.000Z", teams: [team] };

  it("reads the waiting total and one row per team", () => {
    expect(Overview.parse(full).teams[0]!.mainMeasure!.latest!.value).toBe(1412);
  });

  it("accepts a team with no measure and a measure with no reading", () => {
    expect(Overview.safeParse({ ...full, teams: [{ ...team, mainMeasure: null }] }).success).toBe(true);
    const unread = { ...team.mainMeasure, latest: null, previous: null, trend: [] };
    expect(Overview.safeParse({ ...full, oldestWaitingSince: null, teams: [{ ...team, mainMeasure: unread }] }).success).toBe(true);
  });

  it("refuses an unknown team status and a negative count", () => {
    expect(Overview.safeParse({ ...full, teams: [{ ...team, status: "busy" }] }).success).toBe(false);
    expect(Overview.safeParse({ ...full, waitingCount: -1 }).success).toBe(false);
  });
});
