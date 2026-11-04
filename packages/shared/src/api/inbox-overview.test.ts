import { Inbox, InboxReason } from "./inbox";
import { Overview } from "./overview";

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
  deliverableTypeId: null,
  fields: {},
  stageId: null,
  enteredStageAt: null,
  workProductId: null,
  workProductStageId: null,
  waitingOn: null,
  waitingSince: null,
  resolution: null,
  movesMeasureId: null,
  setupSlotKey: null,
  setupToolIdentity: null,
  setupOptional: false,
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
  it("requires a count for every agent and task status", () => {
    const full = {
      agentsByStatus: { active: 2, paused: 0, retired: 1, pending_approval: 1 },
      tasksByStatus: { triage: 1, backlog: 0, todo: 0, in_progress: 0, in_review: 1, blocked: 0, done: 0, cancelled: 0 },
      awaitingYou: 1,
      recentActivity: [],
      // P9 W3: the dashboard's tiles and strip.
      running: 0,
      errored: 0,
      pendingApprovals: 1,
      spendMonthCents: 250,
      budgetMonthCents: null,
      recentRuns: [],
      moreRuns: 0,
      unpricedRunsMonth: 0,
      includedRunsMonth: 0,
    };
    expect(Overview.parse(full).awaitingYou).toBe(1);
    expect(Overview.safeParse({ ...full, recentRuns: undefined }).success).toBe(false);
    expect(Overview.safeParse({ ...full, tasksByStatus: { triage: 1 } }).success).toBe(false);
    expect(Overview.safeParse({ ...full, agentsByStatus: { active: 2, paused: 0, retired: 1 } }).success).toBe(false);
  });
});
