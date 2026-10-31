import { findSolution, type Case } from "@hindsight-os/shared";
import { businessFunction, deliverable, deliverableType, functionIds, oneOfEach, team, teamIds, typeIds, waitingGroup, waitingItem } from "@/components/teams/test-fixtures";
import { platformOf, splitByTeam, waitingOnPerson } from "./team-work";

/** One count of what waits on the person. The rail, the team tile and the board read it. */
describe("waitingOnPerson", () => {
  const { cases, groups } = oneOfEach();
  const queue = { groups };

  it("counts a held deliverable and a question as 2, and leaves out the sent-back deliverable", () => {
    expect(waitingOnPerson(queue, { kind: "organization" }).count).toBe(2);
    expect(waitingOnPerson(queue, { kind: "team", teamId: teamIds.video }).count).toBe(2);
    expect(waitingOnPerson(queue, { kind: "function", functionId: functionIds.shorts }).count).toBe(2);
  });

  it("names the work items that wait: the held one, and the one whose task asks a question", () => {
    const [held, asked, sentBack] = cases;
    const waiting = waitingOnPerson(queue, { kind: "organization" }).caseIds;
    expect(waiting.has(held!.id)).toBe(true);
    expect(waiting.has(asked!.id)).toBe(true);
    expect(waiting.has(sentBack!.id)).toBe(false);
  });

  it("counts nothing for a team or a function the queue does not name", () => {
    expect(waitingOnPerson(queue, { kind: "team", teamId: teamIds.marketing }).count).toBe(0);
    expect(waitingOnPerson(queue, { kind: "function", functionId: functionIds.invoices }).count).toBe(0);
    expect(waitingOnPerson(undefined, { kind: "organization" }).count).toBe(0);
  });

  it("gives the team tile the same count", () => {
    const [work] = splitByTeam({ teams: [team()], functions: [businessFunction()], cases, queue, now: Date.parse("2026-10-30T09:00:00.000Z") });
    expect(work?.waitingCount).toBe(2);
  });
});

/** Run three: the team approved three cards, and nobody sent them on. The dashboard says so. */
describe("approved, not published", () => {
  const now = Date.parse("2026-10-30T09:00:00.000Z");
  const workTask = (taskStatus: string) => ({ taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f62", taskIdentifier: "ACME-13", taskTitle: "Write the card", taskStatus, role: "work" as const, assignee: null, blocked: null });
  const card = (id: string, taskStatus: string, overrides: Partial<Case> = {}) => deliverable({ id, status: "open", resolvedAt: null, tasks: [workTask(taskStatus)], ...overrides });

  it("holds an open deliverable whose work task is done", () => {
    const [work] = splitByTeam({ teams: [team()], functions: [businessFunction()], cases: [card(ids2.a, "done")], queue: { groups: [] }, now });
    expect(work!.approvedNotPublished.map((item) => item.id)).toEqual([ids2.a]);
  });

  it("leaves out a deliverable whose work task still runs, a resolved one, a work product, and one that waits on the person", () => {
    const cases = [
      card(ids2.a, "in_progress"),
      card(ids2.b, "done", { status: "resolved", resolvedAt: "2026-10-29T09:00:00.000Z" }),
      card(ids2.c, "done", { deliverableTypeId: typeIds.factSheet }),
      card(ids2.d, "done"),
    ];
    const groups = [waitingGroup({ items: [waitingItem({ case: cases[3]! })], questions: [] })];
    const [work] = splitByTeam({ teams: [team()], functions: [businessFunction()], cases, queue: { groups }, now });
    expect(work!.approvedNotPublished).toEqual([]);
  });
});

const ids2 = {
  a: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01",
  b: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a02",
  c: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a03",
  d: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a04",
};

/** The rail's "Task Board" number is the board's own count for "All work": cards after the fold, published ones left out. */
describe("boardCount", () => {
  const now = Date.parse("2026-10-30T12:00:00.000Z");
  const card = deliverableType({ fields: [{ name: "competitor", kind: "text", required: true, identity: true }] });
  const fn = businessFunction({ deliverableTypes: [card] });
  const zep = (id: string, overrides: Partial<Case> = {}) => deliverable({ id, stageId: null, fields: { competitor: "Zep" }, status: "open", resolvedAt: null, tasks: [], ...overrides });

  it("counts two open versions of one competitor as one card, and leaves out a published one", () => {
    const cases = [
      zep("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01"),
      zep("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a02"),
      zep("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a03", { status: "resolved", resolvedAt: "2026-10-29T09:00:00.000Z" }),
      deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a04", stageId: null, fields: { competitor: "Mem0" }, status: "open", resolvedAt: null, tasks: [] }),
    ];
    const [work] = splitByTeam({ teams: [team()], functions: [fn], cases, queue: { groups: [] }, now });
    expect(work!.boardCount).toBe(2);
  });
});

/** The chip names the account the work goes out on. That is the first slot, and only when it is required. */
describe("platformOf", () => {
  it("names the first slot when it is required", () => {
    expect(platformOf(findSolution("order-to-cash")!, "fn", [])).toBe("HubSpot");
  });

  it("names nothing when the first slot is optional, even when a later slot is required", () => {
    const social = findSolution("run-social-media")!;
    expect(social.startingWork.connections.map((slot) => slot.required)).toEqual([false, true]);
    expect(platformOf(social, "fn", [])).toBeNull();
  });
});
