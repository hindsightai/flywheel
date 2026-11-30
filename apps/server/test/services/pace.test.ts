import { expectedAt, hasCompoundLine, paceOf, valueWords, type GoalLine, type Point } from "../../src/services/pace";

/** The pace of a goal, PRD 4.3 and decision 7 of the plan. The far-behind rule compares the projection with the gap. */
const g: GoalLine = { startValue: 100, target: 200, startOn: "2026-11-01", endOn: "2026-12-01", shape: "linear" };
const settings = { minReadingsForPace: 3, farBehindShare: 0.5 };
const p = (day: string, value: number): Point => ({ day, value });
const points = (n: number): Point[] => Array.from({ length: n }, (_, i) => p(new Date(Date.parse(`${g.startOn}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), g.startValue));

describe("expectedAt", () => {
  it("linear: expected is on the straight line", () => {
    expect(expectedAt(g, "2026-11-16")).toBeCloseTo(150, 5);
  });

  it("compound: expected is on the fixed-rate curve", () => {
    expect(expectedAt({ ...g, shape: "compound" }, "2026-11-16")).toBeCloseTo(100 * Math.sqrt(2), 5);
  });

  it("compound with a start of 0 falls back to linear", () => {
    expect(expectedAt({ ...g, startValue: 0, shape: "compound" }, "2026-11-16")).toBeCloseTo(100, 5);
  });

  it("holds the start before startOn and the target after endOn", () => {
    expect(expectedAt(g, "2026-10-20")).toBe(100);
    expect(expectedAt(g, "2026-12-20")).toBe(200);
  });
});

describe("paceOf", () => {
  it("status: no-data under the minimum count of points", () => {
    const pace = paceOf(g, points(2), "2026-11-16", settings);
    expect(pace).toMatchObject({ status: "no-data", current: 100, neededRate: null, actualRate: null, projected: null });
    expect(pace.expectedNow).toBeCloseTo(150, 5);
  });

  it("status: behind, and far-behind when the projection covers less than the share of the gap", () => {
    // 100 to 140 in 15 days is 2.67 a day. The rest of the month at that rate projects 180: 80% of the gap of 100.
    const slow = [p("2026-11-01", 100), p("2026-11-08", 120), p("2026-11-16", 140)];
    expect(paceOf(g, slow, "2026-11-16", { ...settings, farBehindShare: 0.5 }).status).toBe("behind");
    expect(paceOf(g, slow, "2026-11-16", { ...settings, farBehindShare: 0.9 }).status).toBe("far-behind");
    expect(paceOf(g, slow, "2026-11-16", settings).projected).toBeCloseTo(180, 5);
  });

  it("a goal with no progress is far behind", () => {
    const flat = [p("2026-11-01", 100), p("2026-11-08", 100), p("2026-11-16", 100)];
    expect(paceOf({ ...g, target: 120 }, flat, "2026-11-16", settings).status).toBe("far-behind");
  });

  it("a goal at or over the line is on pace", () => {
    const fast = [p("2026-11-01", 100), p("2026-11-08", 130), p("2026-11-16", 160)];
    const pace = paceOf(g, fast, "2026-11-16", settings);
    expect(pace.status).toBe("on-pace");
    expect(pace.actualRate).toEqual({ kind: "linear", rate: 4 });
    expect(pace.neededRate).toEqual({ kind: "linear", rate: 40 / 15 });
  });

  it("a goal that lowers a number is on pace when the value is at or under the line", () => {
    const down = { ...g, startValue: 200, target: 100 };
    expect(paceOf(down, [p("2026-11-01", 200), p("2026-11-08", 170), p("2026-11-16", 140)], "2026-11-16", settings).status).toBe("on-pace");
  });

  it("a goal that lowers a number to 0 is far behind only when the projection covers too little of the gap", () => {
    const down = { ...g, startValue: 200, target: 0 };
    expect(paceOf(down, [p("2026-11-01", 200), p("2026-11-08", 160), p("2026-11-16", 130)], "2026-11-16", settings).status).toBe("behind");
  });

  it("compound does not compound a linear rate when the first value is 0", () => {
    const pace = paceOf({ ...g, shape: "compound" }, [p("2026-11-01", 0), p("2026-11-08", 5), p("2026-11-16", 10)], "2026-11-16", settings);
    expect(pace.actualRate?.kind).toBe("linear");
    expect(pace.projected).toBeLessThan(100);
  });

  it("compound carries the daily growth to the end day", () => {
    const pace = paceOf({ ...g, shape: "compound" }, [p("2026-11-01", 100), p("2026-11-08", 120), p("2026-11-16", 150)], "2026-11-16", settings);
    expect(pace.actualRate?.kind).toBe("compound");
    expect(pace.projected).toBeCloseTo(150 * 1.5, 5);
    expect(pace.status).toBe("on-pace");
  });
});

describe("valueWords", () => {
  it("gives each value the unit of its measure", () => {
    expect(valueWords(50, "percent")).toBe("50%");
    expect(valueWords(12.345, "percent")).toBe("12.35%");
    expect(valueWords(125_000, "money_cents")).toBe("$1,250.00");
    expect(valueWords(90, "seconds")).toBe("90 seconds");
    expect(valueWords(1, "seconds")).toBe("1 second");
    expect(valueWords(22_140, "count")).toBe("22,140");
    expect(valueWords(1, "yes_no")).toBe("yes");
    expect(valueWords(0, "yes_no")).toBe("no");
  });
});

describe("hasCompoundLine", () => {
  it("is true only for a compound goal with 2 values over 0", () => {
    expect(hasCompoundLine({ ...g, shape: "compound" })).toBe(true);
    expect(hasCompoundLine({ ...g, shape: "compound", startValue: 0 })).toBe(false);
    expect(hasCompoundLine(g)).toBe(false);
  });
});
