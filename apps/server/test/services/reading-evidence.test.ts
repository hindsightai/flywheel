import { describe, expect, it } from "vitest";
import { evidenceOf, numbersIn, proves } from "../../src/services/reading-evidence";

describe("the numbers in a tool result", () => {
  it("reads numbers at any depth, also inside text that holds JSON", () => {
    const result = { content: [{ type: "text", text: JSON.stringify({ data: { rows: [{ clicks: 594, position: 7.78979 }] } }) }], took: 12 };
    expect(numbersIn(result).sort((a, b) => a - b)).toEqual([7.78979, 12, 594]);
  });

  it("leaves no evidence for a result with no number", () => {
    expect(evidenceOf({ toolName: "search_pages", connectionName: "Notion", args: {}, result: { content: [{ type: "text", text: "two pages" }] } })).toBeNull();
  });

  it("names the inner tools of an aggregator call", () => {
    const evidence = evidenceOf({
      toolName: "COMPOSIO_MULTI_EXECUTE_TOOL",
      connectionName: "Composio",
      args: { tools: [{ tool_slug: "GOOGLE_SEARCH_CONSOLE_SEARCH_ANALYTICS_QUERY", arguments: {} }] },
      result: { rows: [{ clicks: 594 }] },
    });
    expect(evidence?.from).toContain("GOOGLE_SEARCH_CONSOLE_SEARCH_ANALYTICS_QUERY");
  });
});

describe("whether evidence proves a reading", () => {
  const evidence = { from: ["COMPOSIO_MULTI_EXECUTE_TOOL", "Composio", "GOOGLE_SEARCH_CONSOLE_SEARCH_ANALYTICS_QUERY"], numbers: [594, 62438, 7.7897914731413564] };

  it("matches the source by name and the value at the precision the agent wrote it", () => {
    expect(proves(evidence, "Search Console", 594)).toBe(true);
    expect(proves(evidence, "Search Console", 7.79)).toBe(true);
    expect(proves(evidence, "Search Console", 7.8)).toBe(true);
  });

  it("refuses a value the result did not hold", () => {
    expect(proves(evidence, "Search Console", 7.7)).toBe(false);
    expect(proves(evidence, "Search Console", 595)).toBe(false);
  });

  it("refuses a call through another source", () => {
    expect(proves(evidence, "YouTube Studio", 594)).toBe(false);
    expect(proves(evidence, "", 594)).toBe(false);
  });
});
