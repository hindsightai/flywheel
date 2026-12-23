import { paragraphsOf, summaryOf } from "../../../src/components/teams/deliverable-card";

describe("summaryOf", () => {
  it("uses the first section when the preamble contains revision metadata", () => {
    const finding = "Demand is outpacing production at both regional plants.";
    expect(summaryOf(`# Weekly report\n\nRevised on 2026-02-01 after a second inspection.\n\n## Findings\n${finding}`)).toBe(finding);
    expect(summaryOf(`# Weekly report\n\n${finding}\n\n## Evidence\n\nThree production lines have exceeded their limits.`)).toBe(finding);
    expect(summaryOf("The plant will reopen on 2026-02-01.")).toBe("The plant will reopen on 2026-02-01.");
  });

  /** An article's first lines hold page data for the person who publishes it. A card shows the text a reader reads. */
  it("skips page data such as Title, Title tag, Meta description and URL", () => {
    const text = [
      "**Title:** Hermes Agent Memory Not Working: Causes and Fixes",
      "",
      "**Title tag:** What Is Agent Memory? Definition, Types, Code",
      "**Meta description:** Agent memory lets an AI agent store information and use it later.",
      "**URL:** https://example.com/what-is-agent-memory",
      "",
      "---",
      "",
      "# What Is Agent Memory?",
      "",
      "Agent memory is the system that lets an AI agent keep information and use it later.",
    ].join("\n");
    expect(summaryOf(text)).toBe("Agent memory is the system that lets an AI agent keep information and use it later.");
    expect(paragraphsOf(text)).toEqual(["Agent memory is the system that lets an AI agent keep information and use it later."]);
  });

  it("keeps a paragraph that only mentions a title in its words", () => {
    expect(summaryOf("The title of this page says what the page is for.")).toBe("The title of this page says what the page is for.");
  });
});

it("uses a document's own summary before provenance and stops at the next section", () => {
  const opening = "This file was prepared using records supplied by several participating agencies.";
  const result = "All seven field offices restored access within the agreed recovery window.";
  expect(summaryOf(opening + "\n\n## Executive summary\n\n" + result)).toBe(result);
  expect(summaryOf(opening + "\n\n## Summary\n\n## Notes\n\n" + result)).toBe(opening);
});

it("gets past provenance to the report, without skipping a leading conclusion", () => {
  const report = "Date of inspection: 2026-01-01.\n\nSource: site logs for the morning shift.\n\n## Status\n\nThree of the five entrances were open.";
  expect(summaryOf(report)).toBe("Three of the five entrances were open.");
  expect(summaryOf("The site is open to visitors.\n\n" + report)).toBe("The site is open to visitors.");
});

it("keeps adjacent findings together after a data table without absorbing the next section", () => {
  const body = "Two of the four samples passed inspection. Three readings are pending. One sample needs retesting before release.";
  const doc = "Source: laboratory log.\n\n## Results\n\n| Batch | Samples |\n|---|---|\n| A | 4 |\n\n" + body.replaceAll(". ", ".\n\n") + "\n\n## Appendix\n\nDetail that belongs only to the appendix.";
  expect(summaryOf(doc)).toBe(body);
});

it("preserves a short authored status before a long list of supporting facts", () => {
  const body = "# Local delivery\n\n**Status:** Delivered.\n\n## Summary\n\n- Shipment: 42 crates.\n- Dispatch: Monday morning.\n- Destination: north depot.";
  expect(summaryOf(body)).toBe("Status: Delivered.");
  expect(summaryOf(body.replace("**Status:** Delivered.", ""))).toBe("Shipment: 42 crates. Dispatch: Monday morning. Destination: north depot.");
});

it("uses a compact set of measured results over source provenance, leaving a real opening conclusion alone", () => {
  const list = "\n\n## Shift 4\n\n- Units inspected: 250.\n- Units accepted: 243.\n\n## Other notes\n\nSupporting detail.";
  expect(summaryOf("All data comes from the log recorded by the operator." + list)).toBe("Units inspected: 250. Units accepted: 243.");
  expect(summaryOf("The batch failed the final quality check." + list)).toBe("The batch failed the final quality check.");
});

it("keeps quoted warnings readable in a plain-text preview", () => {
  expect(summaryOf("# Brief\n\n> **Draft only.**\n> Check the numbers with your team before sharing this report.")).toBe("Draft only. Check the numbers with your team before sharing this report.");
});

it("summarizes a leading table without quoting a later list out of context", () => {
  const report = "# Site access\n\n| Site | Access | Next check |\n|---|:---|---:|\n| North | Closed | Monday |\n\n## Incorrect notices\n\n- All entrances are open for public use.";
  expect(summaryOf(report)).toBe("Site · Access · Next check");
  expect(summaryOf(report + "\n\n## Summary\n\nOnly the south entrance is open today.")).toBe("Only the south entrance is open today.");
});
