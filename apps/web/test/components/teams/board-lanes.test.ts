import type { Task, TaskListItem, TaskWorkProduct } from "@hindsightai/shared";
import { workProduct as task } from "@/components/teams/test-fixtures";
import { boardCounts, cardOf, columnOf, columnsOf, DROP_STATUS, isOpenColumn, LIST_GROUPS, passesFilter, setupStateOf, startOfToday, TASK_COLUMNS, typeLabelsOf } from "../../../src/components/teams/board-lanes";

/** Noon on 3 November 2026, in the reader's own clock. */
const now = new Date(2026, 10, 3, 12, 0, 0).getTime();
const today = startOfToday(now);
const otherId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f45";
const article: TaskWorkProduct = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01", title: "Agent memory", typeLabel: "Article", stageId: null, stageName: "Draft" };

/** A task as the list read answers it: with its work product and whether it waits on a person. */
const item = (overrides: Partial<TaskListItem> = {}): TaskListItem => ({ ...task(), workProduct: null, waitsOnPerson: false, goal: null, ...overrides });

describe("the column of a task", () => {
  it("counts an open decision task once and ignores stale queue entries after completion", () => {
    const task = item({ status: "todo", assignee: null });
    const context = { waiting: new Set([task.id]) };
    expect(cardOf(task, today, context, now).column).toBe("waiting");
    expect(cardOf({ ...task, status: "done", completedAt: new Date(now).toISOString() }, today, context, now).column).toBe("done_today");
  });
  it.each<[string, Partial<TaskListItem>, string | null]>([
    ["scheduled is Scheduled", { status: "scheduled", startsAt: "2026-11-10T09:00:00.000Z" }, "scheduled"],
    ["triage, backlog and todo are To do", { status: "backlog" }, "todo"],
    ["in_progress is In progress", { status: "in_progress" }, "in_progress"],
    ["in_review that waits on an agent is In review", { status: "in_review", waitsOnPerson: false }, "in_review"],
    ["in_review that waits on a person is Waiting on you", { status: "in_review", waitsOnPerson: true }, "waiting"],
    ["blocked for a reason that needs action is Blocked", { status: "blocked", blockedReason: { code: "retry_exhausted", params: {}, since: "2026-11-03T09:00:00.000Z" } }, "blocked"],
    ["blocked with no reason is Blocked", { status: "blocked", blockedReason: null }, "blocked"],
    ["blocked while an earlier task finishes is To do", { status: "blocked", blockedReason: { code: "dependency", params: { blocker: "MEDA-1" }, since: "2026-11-03T09:00:00.000Z" } }, "todo"],
    ["done today is Done today", { status: "done", completedAt: new Date(2026, 10, 3, 9).toISOString() }, "done_today"],
    ["done before today is off the board", { status: "done", completedAt: new Date(2026, 10, 2, 23).toISOString() }, null],
    ["cancelled today is Done today", { status: "cancelled", updatedAt: new Date(2026, 10, 3, 9).toISOString() }, "done_today"],
    ["cancelled before today is off the board", { status: "cancelled", updatedAt: new Date(2026, 10, 2, 23).toISOString() }, null],
  ])("%s", (_name, overrides, expected) => {
    expect(columnOf(item(overrides), today)).toBe(expected);
  });

  it("shows the actual next action for a final-stage check on a custom work type", () => {
    const wait = { policyId: otherId, evidenceType: "settlement", ownerId: otherId, revisionId: null, observationId: null, waitsOnBoss: false, nextCheckAt: "2026-11-10T09:00:00.000Z" };
    expect(columnOf(item({ status: "in_progress", finalStageWait: wait }), today, now)).toBe("scheduled");
    expect(columnOf(item({ status: "in_progress", finalStageWait: { ...wait, nextCheckAt: null, waitsOnBoss: true } }), today, now)).toBe("waiting");
    expect(columnOf(item({ status: "in_progress", finalStageWait: { ...wait, nextCheckAt: null } }), today, now)).toBe("in_progress");
  });

  /** Only a request puts a task in Waiting on you, so that column takes no drop. */
  it("sets a status for a drop on every column but Scheduled and Waiting on you", () => {
    expect(DROP_STATUS).toEqual({ scheduled: null, todo: "todo", in_progress: "in_progress", in_review: "in_review", waiting: null, blocked: "blocked", done_today: "done" });
  });

  /** PRD 4.4: planned work comes first, and it is not open work yet. */
  it("puts Scheduled first, and does not count planned work as open", () => {
    expect(TASK_COLUMNS[0]).toBe("scheduled");
    expect(isOpenColumn("scheduled")).toBe(false);
  });
});

describe("a card", () => {
  it("names its work product, its agent, its stall and whether a run works on it", () => {
    const card = cardOf(
      item({ workProduct: article, status: "blocked", assignee: { kind: "agent", id: "agent-1" }, blockedReason: { code: "agent_blocked", params: { detail: "No competitors named. Ask the person." }, since: "2026-10-30T09:00:00.000Z" } }),
      today,
      { working: new Set([task().id]) },
    );
    expect(card).toMatchObject({ workProduct: article, agentId: "agent-1", blocked: true, stall: "No competitors named.", working: true, column: "blocked" });
  });

  it("names the earlier task a waiting task comes after, and does not call it blocked", () => {
    const card = cardOf(item({ status: "blocked", blockedReason: { code: "dependency", params: { agent: "Team lead", blocker: "PLANFR-7, PLANFR-8" }, since: "2026-10-30T09:00:00.000Z" } }), today);
    expect(card).toMatchObject({ blocked: false, after: ["PLANFR-7", "PLANFR-8"], column: "todo" });
  });

  it("names what the person owes from the queue's verb", () => {
    expect(cardOf(item(), today, { verbs: new Map([[task().id, "decide" as const]]) }).verb).toBe("decide");
  });
});

describe("the filter chips", () => {
  const cards = [cardOf(item({ workProduct: article }), today), cardOf(item({ id: otherId, workProduct: null }), today)];

  it("keeps every card, one type, or the one-off tasks", () => {
    expect(cards.filter((card) => passesFilter(card, { kind: "all" }))).toHaveLength(2);
    expect(cards.filter((card) => passesFilter(card, { kind: "type", label: "Article" })).map((card) => card.id)).toEqual([task().id]);
    expect(cards.filter((card) => passesFilter(card, { kind: "oneOff" })).map((card) => card.id)).toEqual([otherId]);
  });

  it("marks a task a routine made with the routine's name, and keeps it out of One-off", () => {
    const runId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fd9";
    const routine = cardOf(item({ routineRunId: runId }), today, { routines: new Map([[runId, "Search Console reading"]]) });
    const unnamed = cardOf(item({ routineRunId: runId }), today);
    const oneOff = cardOf(item({ id: otherId }), today);
    expect(routine.routine).toBe("Search Console reading");
    expect(unnamed.routine).toBeNull();
    expect(oneOff.routine).toBeUndefined();
    expect([routine, unnamed, oneOff].filter((card) => passesFilter(card, { kind: "routine" }))).toEqual([routine, unnamed]);
    expect([routine, unnamed, oneOff].filter((card) => passesFilter(card, { kind: "oneOff" }))).toEqual([oneOff]);
  });

  it("offers one chip per type the cards name", () => {
    expect(typeLabelsOf(cards)).toEqual(["Article"]);
  });
});

describe("the columns and the list groups", () => {
  const working = cardOf(item({ id: otherId, status: "in_progress", updatedAt: "2026-11-01T09:00:00.000Z" }), today, { working: new Set([otherId]) });
  const newer = cardOf(item({ status: "in_progress", updatedAt: "2026-11-03T09:00:00.000Z" }), today);
  const waiting = cardOf(item({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f46", status: "in_review", waitsOnPerson: true }), today);

  it("draws seven columns in order, with a running card first in its column", () => {
    const columns = columnsOf([newer, working, waiting]);
    expect(columns.map((column) => column.key)).toEqual(["scheduled", "todo", "in_progress", "in_review", "waiting", "blocked", "done_today"]);
    expect(columns[2]!.cards.map((card) => card.id)).toEqual([otherId, task().id]);
    expect(columns[4]!.cards).toHaveLength(1);
  });

  it("groups the list as the mock does: what moves, what waits, then what is finished", () => {
    expect(columnsOf([newer, waiting], LIST_GROUPS).map((group) => [group.key, group.cards.length])).toEqual([
      ["in_progress", 1],
      ["in_review", 0],
      ["waiting", 1],
      ["blocked", 0],
      ["todo", 0],
      ["scheduled", 0],
      ["done_today", 0],
    ]);
  });

  it("counts the open tasks, the ones worked now, the ones that wait on you and the blocked ones", () => {
    const done = cardOf(item({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f47", status: "done", completedAt: new Date(2026, 10, 3, 9).toISOString() }), today);
    expect(boardCounts([newer, working, waiting, done])).toEqual({ open: 3, working: 1, waiting: 1, blocked: 0 });
  });
});

describe("the setup state of a task", () => {
  const blocked: Task = task({ status: "blocked", blockedReason: { code: "retry_exhausted", params: {}, since: "2026-10-30T09:00:00.000Z" } });

  it("puts what the person owes first, then a sent-back task, then a stop, then an agent's work", () => {
    expect(setupStateOf(blocked, { waiting: new Set([blocked.id]) })).toBe("waiting");
    expect(setupStateOf(task(), { changing: new Set([task().id]) })).toBe("changing");
    expect(setupStateOf(blocked)).toBe("blocked");
    expect(setupStateOf(task({ status: "in_progress", assignee: { kind: "agent", id: "agent-1" } }))).toBe("agent");
    expect(setupStateOf(task({ status: "todo", assignee: null }))).toBe("idle");
    expect(setupStateOf(task({ status: "cancelled" }))).toBe("settled");
  });
});
