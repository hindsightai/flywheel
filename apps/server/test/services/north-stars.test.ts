import { northStarValuesOf } from "../../src/services/north-stars";

describe("the values of a north star", () => {
  const series = [
    { day: "2026-11-01", value: 100 },
    { day: "2026-11-05", value: 120 },
    { day: "2026-11-11", value: 200 },
  ];

  it("the trend is the slope from the first to the last point, per day", () => {
    expect(northStarValuesOf(series, 200, null, "2026-11-11")).toEqual({ day: "2026-11-11", current: 200, trend: 10, projectedDoneOn: null });
  });

  it("projects the day the current value reaches the done value at the trend", () => {
    expect(northStarValuesOf(series, 200, 255, "2026-11-11").projectedDoneOn).toBe("2026-11-17");
  });

  it("projects nothing when the trend moves away from the done value or does not move", () => {
    expect(northStarValuesOf(series, 200, 150, "2026-11-11").projectedDoneOn).toBeNull();
    expect(northStarValuesOf([{ day: "2026-11-01", value: 5 }, { day: "2026-11-03", value: 5 }], 5, 10, "2026-11-03").projectedDoneOn).toBeNull();
  });

  it("a done value already reached projects today", () => {
    expect(northStarValuesOf(series, 200, 200, "2026-11-11").projectedDoneOn).toBe("2026-11-11");
  });

  it("one point gives no trend, and no reading gives no current", () => {
    expect(northStarValuesOf([{ day: "2026-11-11", value: 7 }], 7, 10, "2026-11-11")).toEqual({ day: "2026-11-11", current: 7, trend: null, projectedDoneOn: null });
    expect(northStarValuesOf([], null, 10, "2026-11-11")).toEqual({ day: "2026-11-11", current: null, trend: null, projectedDoneOn: null });
  });
});
