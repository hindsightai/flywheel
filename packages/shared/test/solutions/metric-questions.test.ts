import { describe, expect, it } from "vitest";
import { BOOK_QUALIFIED_MEETINGS, ORDER_TO_CASH, RUN_A_YOUTUBE_CHANNEL, measureKeyOf } from "../../src";

describe("reported questions", () => {
  it("distinguishes each video's lifetime observation from a channel reporting day and a checkpoint", () => {
    const reports = RUN_A_YOUTUBE_CHANNEL.reports;
    expect(reports.find((r) => r.name === "Video views")).toMatchObject({
      meaning: { subject: "work_product", reading: "cumulative_snapshot" },
      comparisons: [{ key: "first-week-video-views", calculation: { kind: "checkpoint_median", checkpointHours: 168, toleranceHours: 24 } }],
    });
    expect(reports.find((r) => r.name === "Channel daily views")).toMatchObject({
      timezone: "America/Los_Angeles", meaning: { subject: "function", reading: "period_total" }, calculation: { overview: true },
    });
    expect(reports.map(measureKeyOf)).toContain("average-percentage-viewed");
  });

  it("requires reconciled balances, confirmed payments and one attributed opportunity", () => {
    expect(ORDER_TO_CASH.reports.find((r) => r.name === "Amount outstanding")).toMatchObject({ meaning: { reading: "dated_balance", sourceStatus: "unconfigured" } });
    expect(ORDER_TO_CASH.reports.find((r) => r.name === "Cash received")).toMatchObject({ windowDays: 7, meaning: { reading: "event", sourceStatus: "unconfigured" }, calculation: { kind: "period_sum" } });
    expect(BOOK_QUALIFIED_MEETINGS.reports.find((r) => r.name === "Qualified pipeline")).toMatchObject({ meaning: { reading: "event", sourceStatus: "unconfigured" }, calculation: { attributionDimension: "campaign" } });
  });
});
