import { DEFAULT_HEARTBEAT_POLICY } from "./runtime";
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
  goalId: null,
  dueDate: null,
  createdBy: { kind: "user", id: ID },
  completedAt: null,
  blockedReason: null,
  createdAt: "2026-10-18T00:00:00.000Z",
  updatedAt: "2026-10-18T00:00:00.000Z",
};

const agent = {
  id: ID,
  companyId: ID,
  slug: "engineer",
  name: "Engineer",
  role: "engineer",
  title: "Engineer",
  charter: "Ship the thing.",
  status: "pending_approval",
  reportsToAgentId: null,
  hiredByAgentId: ID,
  harness: null,
  heartbeat: DEFAULT_HEARTBEAT_POLICY,
  runtime: { pausedAt: null, lastError: null, blockedReason: null, lastRunAt: null, nextCheckInAt: null, runningRuns: 0 },
  avatarSeed: ID,
  createdAt: "2026-10-18T00:00:00.000Z",
  updatedAt: "2026-10-18T00:00:00.000Z",
};

describe("Inbox", () => {
  it("tags every item with one of the four reasons and an unread flag, and carries the unread count", () => {
    expect(InboxReason.options).toEqual(["needs_you", "awaiting_review", "assigned_to_you", "waiting"]);
    const parsed = Inbox.parse({ items: [{ task, reason: "awaiting_review", unread: true }], unreadCount: 1, hires: [] });
    expect(parsed.items[0]?.unread).toBe(true);
    expect(parsed.unreadCount).toBe(1);
    expect(Inbox.safeParse({ items: [{ task, reason: "mentioned", unread: false }], unreadCount: 0, hires: [] }).success).toBe(false);
    expect(Inbox.safeParse({ items: [{ task, reason: "awaiting_review" }], unreadCount: 0, hires: [] }).success).toBe(false);
  });

  it("carries the hires waiting for the operator, each with the agent that asked", () => {
    const parsed = Inbox.parse({ items: [], unreadCount: 0, hires: [{ agent, requestedBy: null }] });
    expect(parsed.hires[0]?.agent.status).toBe("pending_approval");
    expect(parsed.hires[0]?.requestedBy).toBeNull();
    // The whole hiring agent travels with the hire, so the inbox can name it without a second call.
    expect(Inbox.parse({ items: [], unreadCount: 0, hires: [{ agent, requestedBy: { ...agent, status: "active" } }] }).hires[0]?.requestedBy?.name).toBe("Engineer");
    expect(Inbox.safeParse({ items: [], unreadCount: 0 }).success).toBe(false);
  });
});

describe("Overview", () => {
  it("requires a count for every agent and task status", () => {
    const full = {
      agentsByStatus: { active: 2, paused: 0, retired: 1, pending_approval: 1 },
      tasksByStatus: { triage: 1, backlog: 0, todo: 0, in_progress: 0, in_review: 1, blocked: 0, done: 0, cancelled: 0 },
      awaitingYou: 1,
      recentActivity: [],
    };
    expect(Overview.parse(full).awaitingYou).toBe(1);
    expect(Overview.safeParse({ ...full, tasksByStatus: { triage: 1 } }).success).toBe(false);
    expect(Overview.safeParse({ ...full, agentsByStatus: { active: 2, paused: 0, retired: 1 } }).success).toBe(false);
  });
});
