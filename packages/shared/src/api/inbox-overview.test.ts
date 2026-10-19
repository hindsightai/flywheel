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
  createdAt: "2026-10-18T00:00:00.000Z",
  updatedAt: "2026-10-18T00:00:00.000Z",
};

describe("Inbox", () => {
  it("tags every item with one of the two reasons", () => {
    expect(InboxReason.options).toEqual(["assigned_to_you", "awaiting_review"]);
    expect(Inbox.parse({ items: [{ task, reason: "awaiting_review" }] }).items[0]?.reason).toBe("awaiting_review");
    expect(Inbox.safeParse({ items: [{ task, reason: "mentioned" }] }).success).toBe(false);
  });
});

describe("Overview", () => {
  it("requires a count for every agent and task status", () => {
    const full = {
      agentsByStatus: { draft: 0, active: 2, paused: 0, retired: 1 },
      tasksByStatus: { triage: 1, backlog: 0, todo: 0, in_progress: 0, in_review: 1, done: 0, cancelled: 0 },
      awaitingYou: 1,
      recentActivity: [],
    };
    expect(Overview.parse(full).awaitingYou).toBe(1);
    expect(Overview.safeParse({ ...full, tasksByStatus: { triage: 1 } }).success).toBe(false);
  });
});
