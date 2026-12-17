import { compareParts, countPartChanges, partsOf } from "../../src/services/skill-parts";

/** The parts of a SKILL.md, and how 2 versions compare. The texts are placeholders. */
const FRONT = "---\nname: a-skill\ndescription: Text.\n---\n\n";
const text = (...parts: string[]) => `${FRONT}${parts.join("\n\n")}\n`;
const statuses = (before: string, after: string) => compareParts(before, after).map((change) => [change.heading, change.status]);

describe("the parts of a text", () => {
  it("gives 1 part for the text before the first heading and 1 part for each heading of level 1 to 4", () => {
    const parts = partsOf(text("Opening line.", "# One", "Text one.", "## Two", "Text two.", "##### Five", "Text five.", "#### Four", "Text four."));
    expect(parts).toEqual([
      { heading: null, text: "Opening line." },
      { heading: "One", text: "# One\n\nText one." },
      { heading: "Two", text: "## Two\n\nText two.\n\n##### Five\n\nText five." },
      { heading: "Four", text: "#### Four\n\nText four." },
    ]);
  });

  it("gives no part for the frontmatter, and no part for an empty text", () => {
    expect(partsOf(FRONT)).toEqual([]);
    expect(partsOf("")).toEqual([]);
  });

  it("reads a line with # in a fenced code block as text", () => {
    expect(partsOf("# One\n\n```sh\n# a comment\n```\n\n~~~\n## also text\n~~~\n")).toEqual([{ heading: "One", text: "# One\n\n```sh\n# a comment\n```\n\n~~~\n## also text\n~~~" }]);
  });
});

describe("the count of the parts that a version changes", () => {
  const before = text("# One", "Text one.", "## Two", "Text two.", "## Three", "Text three.");

  it("counts nothing for the same text", () => {
    expect(countPartChanges(before, before)).toEqual({ added: 0, changed: 0, removed: 0, partsBefore: 3 });
    expect(statuses(before, before)).toEqual([["One", "same"], ["Two", "same"], ["Three", "same"]]);
  });

  it("counts nothing when only the frontmatter or the space at the end of a line differs", () => {
    const after = before.replace("description: Text.", "description: Other text.").replace("Text two.", "Text two.  ").replace(/\n/g, "\r\n");
    expect(countPartChanges(before, after)).toEqual({ added: 0, changed: 0, removed: 0, partsBefore: 3 });
  });

  it("counts 1 changed part when the text under 1 heading differs", () => {
    const after = before.replace("Text two.", "New text two.");
    expect(countPartChanges(before, after)).toEqual({ added: 0, changed: 1, removed: 0, partsBefore: 3 });
    expect(compareParts(before, after)[1]).toEqual({ heading: "Two", status: "changed", before: "## Two\n\nText two.", after: "## Two\n\nNew text two." });
  });

  it("counts a part that the version adds and a part that it removes", () => {
    const after = text("# One", "Text one.", "## Three", "Text three.", "## Four", "Text four.");
    expect(countPartChanges(before, after)).toEqual({ added: 1, changed: 0, removed: 1, partsBefore: 3 });
    expect(compareParts(before, after)).toEqual([
      { heading: "One", status: "same", before: "# One\n\nText one.", after: "# One\n\nText one." },
      { heading: "Two", status: "removed", before: "## Two\n\nText two.", after: null },
      { heading: "Three", status: "same", before: "## Three\n\nText three.", after: "## Three\n\nText three." },
      { heading: "Four", status: "added", before: null, after: "## Four\n\nText four." },
    ]);
  });

  it("counts a text with no heading as 1 part", () => {
    expect(countPartChanges("Text one.\n", "Text one.\n")).toEqual({ added: 0, changed: 0, removed: 0, partsBefore: 1 });
    expect(countPartChanges("Text one.\n", "Text two.\n")).toEqual({ added: 0, changed: 1, removed: 0, partsBefore: 1 });
    expect(statuses("Text one.\n", "Text two.\n")).toEqual([[null, "changed"]]);
  });

  it("counts a heading with new words as 1 removed part and 1 added part", () => {
    const after = before.replace("## Two", "## Second");
    expect(countPartChanges(before, after)).toEqual({ added: 1, changed: 0, removed: 1, partsBefore: 3 });
    expect(statuses(before, after)).toEqual([["One", "same"], ["Second", "added"], ["Two", "removed"], ["Three", "same"]]);
  });

  it("counts each part as added when the earlier text is empty", () => {
    expect(countPartChanges("", before)).toEqual({ added: 3, changed: 0, removed: 0, partsBefore: 0 });
  });

  it("compares 2 parts with the same heading in their order", () => {
    const twice = text("## Two", "First text.", "## Two", "Second text.");
    expect(statuses(twice, twice.replace("Second text.", "New second text."))).toEqual([["Two", "same"], ["Two", "changed"]]);
  });
});
