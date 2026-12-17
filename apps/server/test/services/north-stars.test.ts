import { trendOf } from "../../src/services/north-stars";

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
});
