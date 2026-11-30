import { projectedDoneOnOf, trendOf } from "../../src/services/north-stars";

describe("the values of a measure of a north star", () => {
  const series = [
    { day: "2026-11-01", value: 100 },
    { day: "2026-11-05", value: 120 },
    { day: "2026-11-11", value: 200 },
  ];

  it("the trend is the slope from the first to the last point, per day", () => {
    expect(trendOf(series)).toBe(10);
  });

  it("one point gives no trend, and no reading gives none", () => {
    expect(trendOf([{ day: "2026-11-11", value: 7 }])).toBeNull();
    expect(trendOf([])).toBeNull();
  });

  it("projects the day the current value reaches the done value at the trend", () => {
    expect(projectedDoneOnOf(200, 10, 255, "2026-11-11")).toBe("2026-11-17");
  });

  it("projects nothing when the trend moves away from the done value or does not move", () => {
    expect(projectedDoneOnOf(200, 10, 150, "2026-11-11")).toBeNull();
    expect(projectedDoneOnOf(5, 0, 10, "2026-11-03")).toBeNull();
  });

  it("a done value already reached projects today", () => {
    expect(projectedDoneOnOf(200, 10, 200, "2026-11-11")).toBe("2026-11-11");
  });

  it("projects nothing with no done value, no reading or no trend", () => {
    expect(projectedDoneOnOf(200, 10, null, "2026-11-11")).toBeNull();
    expect(projectedDoneOnOf(null, null, 10, "2026-11-11")).toBeNull();
    expect(projectedDoneOnOf(7, null, 10, "2026-11-11")).toBeNull();
  });
});
