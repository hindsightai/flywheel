import { describe, expect, it } from "vitest";
import { betterOf, findSolution, measureKeyOf, SolutionReport } from "../../src/index";

describe("which way a measure gets better", () => {
  it("reads higher when a REPORTS line says nothing", () => {
    expect(SolutionReport.parse({ name: "Clicks from search", source: "count", from: "rows" }).better).toBe("higher");
  });

  it("reads lower for a position in search, by the key the install gives the measure", () => {
    const seo = findSolution("automate-seo-strategy")!;
    const index = seo.reports.findIndex((report) => report.name === "Average position in search");
    expect(betterOf(seo, measureKeyOf(seo.reports[index]!, index))).toBe("lower");
    expect(betterOf(seo, "clicks-from-search")).toBe("higher");
  });

  it("reads higher for a measure no line declares, and for no solution", () => {
    expect(betterOf(findSolution("automate-seo-strategy"), "a-measure-a-person-added")).toBe("higher");
    expect(betterOf(null, "average-position-in-search")).toBe("higher");
  });
});
