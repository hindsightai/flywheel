import { describe, expect, it } from "vitest";
import { rateRefusal } from "../../src/services/schedule";

const week = { count: 3, periodMinutes: 7 * 24 * 60 };
const at = (day: string) => new Date(`${day}T09:00:00Z`);

describe("rateRefusal", () => {
  it("passes a fourth start that is 7 days after the first", () => {
    expect(rateRefusal([at("2026-11-30"), at("2026-12-02"), at("2026-12-04")], [at("2026-12-07")], week, "UTC")).toBeNull();
  });

  it("refuses a fourth start inside 7 days of the first, and gives the span", () => {
    expect(rateRefusal([at("2026-11-30"), at("2026-12-02"), at("2026-12-04")], [at("2026-12-05")], week, "UTC")).toEqual({ index: 0, sentence: "The commitment is 3 work products in 7 days. 2026-11-30 to 2026-12-06 already has 3." });
  });

  it("counts the items of the list against each other, and refuses the first item that is too many", () => {
    expect(rateRefusal([], [at("2026-12-01"), at("2026-12-02"), at("2026-12-03"), at("2026-12-04")], week, "UTC")?.index).toBe(3);
  });

  it("finds a full span that begins before the new start and ends after it", () => {
    expect(rateRefusal([at("2026-12-01"), at("2026-12-06"), at("2026-12-07")], [at("2026-12-04")], week, "UTC")).toEqual({ index: 0, sentence: "The commitment is 3 work products in 7 days. 2026-12-01 to 2026-12-07 already has 3." });
  });

  it("passes a start beside a span that is full without it", () => {
    expect(rateRefusal([at("2026-12-01"), at("2026-12-02"), at("2026-12-03")], [at("2026-12-09")], week, "UTC")).toBeNull();
  });

  it("writes hours and minutes for a period that is no whole day, and 1 work product for a count of 1", () => {
    expect(rateRefusal([at("2026-12-01")], [at("2026-12-01")], { count: 1, periodMinutes: 90 }, "UTC")?.sentence).toBe("The commitment is 1 work product in 90 minutes. 2026-12-01 to 2026-12-01 already has 1.");
    expect(rateRefusal([at("2026-12-01")], [at("2026-12-01")], { count: 1, periodMinutes: 36 * 60 }, "UTC")?.sentence).toContain("1 work product in 36 hours");
  });

  it("gives the days of the span in the zone of the function", () => {
    const late = (day: string) => new Date(`${day}T23:30:00Z`);
    expect(rateRefusal([late("2026-11-30"), late("2026-12-01"), late("2026-12-02")], [late("2026-12-03")], week, "Asia/Tokyo")?.sentence).toBe("The commitment is 3 work products in 7 days. 2026-12-01 to 2026-12-07 already has 3.");
  });
});
