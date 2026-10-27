import { describe, expect, it } from "vitest";
import { ApprovalSubject, OrgProposalRequest, Workstream, WorkstreamKind } from "../index";

const base = {
  name: "The three battlecards",
  kind: "project" as const,
  deliverable: "A battlecard for each of the three named competitors",
};

/**
 * D3: the plan says how the work gets done. A workstream is one piece of that work. It says what it hands over,
 * the number it moves, who leads it, and whether it ends or repeats. Projects are bounded and Routines repeat, so
 * both primitives already exist. The plan is what says which of them this company needs.
 */
describe("Workstream", () => {
  it("has the two kinds and nothing else", () => {
    expect(WorkstreamKind.options).toEqual(["project", "routine"]);
    expect(WorkstreamKind.safeParse("experiment").success).toBe(false);
  });

  it("takes a bounded piece of work with nothing but a name and a deliverable", () => {
    const parsed = Workstream.safeParse(base);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    // Every field the caller left out reads as null, so a reader never has to tell absent from empty.
    expect(parsed.data).toEqual({ ...base, cadence: null, cadenceDescribes: null, movesKeyResultId: null, ownerName: null, byDate: null, testsAssumptionId: null, testsAssumption: null });
  });

  it("takes a repeating piece of work with an interval or a cron cadence", () => {
    expect(Workstream.safeParse({ ...base, kind: "routine", cadence: { kind: "interval", everyMinutes: 10080 } }).success).toBe(true);
    expect(Workstream.safeParse({ ...base, kind: "routine", cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" } }).success).toBe(true);
    expect(Workstream.safeParse({ ...base, kind: "routine", cadence: { kind: "weekly" } }).success).toBe(false);
  });

  it("refuses a workstream with no name and one with no deliverable", () => {
    expect(Workstream.safeParse({ ...base, name: "  " }).success).toBe(false);
    expect(Workstream.safeParse({ ...base, deliverable: "" }).success).toBe(false);
  });

  it("carries the day the world fixed and the guess it tests", () => {
    const parsed = Workstream.parse({ ...base, byDate: "2027-04-01", testsAssumptionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f40" });
    expect(parsed.byDate).toBe("2027-04-01");
    expect(parsed.testsAssumptionId).toBe("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f40");
    expect(Workstream.safeParse({ ...base, byDate: "next April" }).success).toBe(false);
  });
});

/**
 * D3: one approval moment, one object. The layer rides the proposal the Boss already approves. There is no second
 * document and nothing extra for him to read twice.
 *
 * Optional rather than defaulted. A `.default()` makes the field required in the inferred output type, and that
 * breaks every subject literal in both apps.
 */
describe("the plan carries the operational layer", () => {
  const hires = [
    { name: "Battlecard Lead", title: "Battlecard Lead", mission: "Writes the cards and keeps them current.", lead: true },
    { name: "Competitor Analyst", title: "Competitor Analyst", mission: "Reads the competitors and feeds the cards." },
  ];

  it("takes workstreams on the request", () => {
    const parsed = OrgProposalRequest.safeParse({ hires, workstreams: [base, { ...base, name: "Keep them current", kind: "routine", deliverable: "A checked card set", cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" } }] });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.workstreams).toHaveLength(2);
  });

  it("still parses a request that sends none, because the route is where the shape's rule lives", () => {
    expect(OrgProposalRequest.safeParse({ hires }).success).toBe(true);
    expect(OrgProposalRequest.safeParse({ hires }).data?.workstreams).toBeUndefined();
  });

  it("caps the layer at eight, because one approval the Boss cannot read is not an approval", () => {
    const nine = Array.from({ length: 9 }, (_item, index) => ({ ...base, name: `Stream ${index}` }));
    expect(OrgProposalRequest.safeParse({ hires, workstreams: nine }).success).toBe(false);
  });

  it("takes workstreams on the subject the Boss reads", () => {
    const subject = ApprovalSubject.safeParse({ kind: "org_proposal", objective: "Win more deals against our closest competitor", budgetCents: 0, hires, workstreams: [base] });
    expect(subject.success, JSON.stringify(subject.error?.issues)).toBe(true);
  });

  it("leaves a subject written before this layer parsing exactly as it did", () => {
    const subject = ApprovalSubject.safeParse({ kind: "org_proposal", objective: "Win more deals against our closest competitor", budgetCents: 0, hires });
    expect(subject.success).toBe(true);
  });
});
