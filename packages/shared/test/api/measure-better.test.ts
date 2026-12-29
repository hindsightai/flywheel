import { describe, expect, it } from "vitest";
import { MeasureDefine, SolutionReport } from "../../src/index";

describe("which way a measure gets better", () => {
  it("reads higher when a REPORTS line says nothing", () => {
    expect(SolutionReport.parse({ name: "Clicks from search", source: "count", from: "rows" }).better).toBe("higher");
  });

  it("keeps explicit direction and rejects invalid declarations", () => {
    const measure = { key: "elapsed", name: "Elapsed time", source: "count", from: "Logs" };
    expect(MeasureDefine.parse({ ...measure, better: "lower" }).better).toBe("lower");
    expect(MeasureDefine.safeParse({ ...measure, better: "neither" }).success).toBe(false);
  });
});
