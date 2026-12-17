import { paragraphsOf, summaryOf } from "../../../src/components/teams/deliverable-card";

describe("summaryOf", () => {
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
