import { aTask, events } from "@test/organization-events";
import { CLOCK_SKEW_MS, planToast, ToastGate } from "../../../src/lib/live/toast-rules";

const now = Date.parse("2026-11-07T12:00:05.000Z");
const ctx = { pathname: "/c/acme/teams/media", openedAt: Date.parse("2026-11-07T11:59:00.000Z"), quietUntil: 0, now };
const at = "2026-11-07T12:00:00.000Z";

describe("which events get a toast", () => {
  it("a start on a task the person is part of", () => {
    expect(planToast(events.runStarted({ at }), ctx)).toMatchObject({ kind: "started", agent: { name: "Wren Ito" }, task: { title: "Write the launch post" } });
  });

  it("no start on a task the person is not part of", () => {
    expect(planToast(events.runStarted({ at, forYou: false }), ctx)).toBeNull();
  });

  it("no start or success of a routine", () => {
    expect(planToast(events.runStarted({ at, routine: true }), ctx)).toBeNull();
    expect(planToast(events.runEnded({ at, routine: true, produced: { documents: 1 } }), ctx)).toBeNull();
  });

  it("a routine that fails still says so", () => {
    expect(planToast(events.runEnded({ at, routine: true, status: "failed" }), ctx)).toMatchObject({ kind: "stopped", status: "failed" });
  });

  it("a finish only when the run left something for the person", () => {
    expect(planToast(events.runEnded({ at }), ctx)).toBeNull();
    expect(planToast(events.runEnded({ at, produced: { waiting: 1 } }), ctx)).toMatchObject({ kind: "finished" });
    expect(planToast(events.runEnded({ at, produced: { workProducts: 1 } }), ctx)).toMatchObject({ kind: "finished" });
  });

  it("a failure and a cancel, and never a retry that is coming", () => {
    expect(planToast(events.runEnded({ at, status: "failed" }), ctx)).toMatchObject({ kind: "stopped", status: "failed" });
    expect(planToast(events.runEnded({ at, status: "cancelled" }), ctx)).toMatchObject({ kind: "stopped", status: "cancelled" });
    expect(planToast(events.runEnded({ at, status: "scheduled_retry" }), ctx)).toBeNull();
  });

  it("a request that waits, whoever made the task", () => {
    expect(planToast(events.requestWaiting({ at, forYou: false }), ctx)).toMatchObject({ kind: "waiting" });
  });

  it("nothing for a comment, a status change, a new task or a stage change", () => {
    for (const event of [events.commentPosted({ at }), events.statusChanged({ at }), events.taskCreated({ at }), events.taskUpdated({ at }), events.requestSettled({ at }), events.stageChanged({ at })]) expect(planToast(event, ctx)).toBeNull();
  });

  it("nothing about the task on screen, or on its review page", () => {
    expect(planToast(events.requestWaiting({ at }), { ...ctx, pathname: "/c/acme/tasks/ACME-1" })).toBeNull();
    expect(planToast(events.runEnded({ at, status: "failed" }), { ...ctx, pathname: "/c/acme/review/ACME-1" })).toBeNull();
    expect(planToast(events.runEnded({ at, status: "failed" }), { ...ctx, pathname: "/c/acme/tasks/ACME-9" })).not.toBeNull();
  });

  it("nothing from before the page opened", () => {
    const old = new Date(ctx.openedAt - CLOCK_SKEW_MS - 1).toISOString();
    expect(planToast(events.requestWaiting({ at: old }), ctx)).toBeNull();
  });

  it("nothing in the quiet time after a reconnect", () => {
    expect(planToast(events.requestWaiting({ at }), { ...ctx, quietUntil: now + 1 })).toBeNull();
  });

  it("no start for a run with no task", () => {
    expect(planToast(events.runStarted({ at, task: null }), ctx)).toBeNull();
    expect(planToast(events.runEnded({ at, task: null, status: "failed" }), ctx)).toMatchObject({ kind: "stopped", task: null });
  });
});

describe("the noise limit", () => {
  const plan = { kind: "started" as const, agent: { id: "a", name: "Wren Ito" }, task: aTask() };

  it("sees each event id once", () => {
    const gate = new ToastGate();
    expect(gate.firstTime("x")).toBe(true);
    expect(gate.firstTime("x")).toBe(false);
  });

  it("shows three in ten seconds and folds the rest, with a count", () => {
    const gate = new ToastGate();
    expect([0, 1, 2].map((i) => gate.admit(plan, 1000 + i).verdict)).toEqual(["show", "show", "show"]);
    expect(gate.admit(plan, 1003)).toEqual({ verdict: "fold", count: 1, request: false });
    expect(gate.admit({ kind: "waiting", event: events.requestWaiting() as never }, 1004)).toEqual({ verdict: "fold", count: 2, request: true });
  });

  it("shows again once ten seconds passed", () => {
    const gate = new ToastGate();
    for (let i = 0; i < 4; i++) gate.admit(plan, 1000);
    expect(gate.admit(plan, 11_001).verdict).toBe("show");
  });
});
