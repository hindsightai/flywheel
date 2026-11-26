import { describe, expect, it } from "vitest";
import { bucketOf, compare, comparisonText } from "../../src/services/result-maths";

describe("compare: a reading against the readings of earlier deliverables", () => {
  it("gives too_few under 5 peers, with the count and no baseline", () => {
    expect(compare(10, [1, 2, 3, 4])).toEqual({ baseline: null, n: 4, low: null, high: null, verdict: "too_few" });
  });

  it("gives above for a value over the 75th percentile", () => {
    expect(compare(100, [10, 20, 30, 40, 50])).toEqual({ baseline: 30, n: 5, low: 20, high: 40, verdict: "above" });
  });

  it("gives below for a value under the 25th percentile", () => {
    expect(compare(5, [10, 20, 30, 40, 50]).verdict).toBe("below");
  });

  it("gives within for a value in the middle half, and for a value on an edge", () => {
    expect(compare(30, [10, 20, 30, 40, 50]).verdict).toBe("within");
    expect(compare(40, [10, 20, 30, 40, 50]).verdict).toBe("within");
    expect(compare(20, [10, 20, 30, 40, 50]).verdict).toBe("within");
  });

  it("takes the median of an even count as the mean of the two middle values, and does not care about order", () => {
    const result = compare(25, [60, 10, 40, 20, 30, 50]);
    expect(result.baseline).toBe(35);
    expect(result.n).toBe(6);
    expect(result.low).toBeCloseTo(22.5);
    expect(result.high).toBeCloseTo(47.5);
  });
});

describe("bucketOf: the offset a reading belongs to", () => {
  it("puts a reading at 70 hours in the 72-hour bucket", () => {
    expect(bucketOf(70, [24, 72, 168])).toBe(72);
  });

  it("gives no bucket to a reading more than half the gap from its nearest offset", () => {
    // The gap between 24 and 72 is 48, so a reading belongs to 24 up to 48 hours.
    expect(bucketOf(47, [24, 72, 168])).toBe(24);
    expect(bucketOf(49, [24, 72, 168])).toBe(72);
    // After the last offset, the gap is the one before it: 168 - 72 = 96, so up to 216 hours.
    expect(bucketOf(216, [24, 72, 168])).toBe(168);
    expect(bucketOf(217, [24, 72, 168])).toBeNull();
    // Before the first offset, the gap is the one after it: up to 24 hours before 24.
    expect(bucketOf(0, [24, 72, 168])).toBe(24);
  });

  it("takes the offset itself as the gap of a type that reads once", () => {
    expect(bucketOf(100, [168])).toBe(168);
    expect(bucketOf(83, [168])).toBeNull();
    expect(bucketOf(253, [168])).toBeNull();
  });

  it("gives no bucket to a reading before the work product went out, or to a type with no offsets", () => {
    expect(bucketOf(-1, [24])).toBeNull();
    expect(bucketOf(24, [])).toBeNull();
  });
});

describe("comparisonText: the sentence a retained reading carries", () => {
  it("names the baseline, the count, the middle half and the verdict", () => {
    expect(comparisonText({ baseline: 36.6, n: 16, low: 30.12, high: 44, verdict: "below" }, "percent")).toBe("Baseline 36.6% (n=16, middle half 30.1 to 44.0). Below.");
  });

  it("says that there are too few earlier deliverables", () => {
    expect(comparisonText({ baseline: null, n: 3, low: null, high: null, verdict: "too_few" }, null)).toBe("Too few earlier deliverables to compare (n=3). A comparison needs 5.");
  });
});
