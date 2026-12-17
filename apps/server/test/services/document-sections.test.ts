import { outlineOf, sectionsOf } from "../../src/services/document-sections";

const fence = "```";
const body = ["Opening line.", "", "# Guide", "First words.", "", "## Voice", "Plain words.", "", "### Tone", "Calm.", "", "## Layout", "Short pages.", "", "# Sources", "One list."].join("\n");

describe("the outline of a document", () => {
  it("gives each heading with its level and the characters of its section", () => {
    expect(outlineOf(body)).toEqual([
      { heading: "Guide", level: 1, chars: "# Guide\nFirst words.\n\n## Voice\nPlain words.\n\n### Tone\nCalm.\n\n## Layout\nShort pages.".length },
      { heading: "Voice", level: 2, chars: "## Voice\nPlain words.\n\n### Tone\nCalm.".length },
      { heading: "Tone", level: 3, chars: "### Tone\nCalm.".length },
      { heading: "Layout", level: 2, chars: "## Layout\nShort pages.".length },
      { heading: "Sources", level: 1, chars: "# Sources\nOne list.".length },
    ]);
  });

  it("gives the size that a read of the section returns", () => {
    for (const entry of outlineOf(body)) expect(sectionsOf(body, entry.heading)[0]!.body).toHaveLength(entry.chars);
  });

  it("does not read a heading inside a code fence", () => {
    const fenced = ["# Setup", `${fence}sh`, "# install", "## not a heading", fence, "~~~", "# also code", "~~~", "## Run", "Start it."].join("\n");
    expect(outlineOf(fenced).map((entry) => entry.heading)).toEqual(["Setup", "Run"]);
  });

  it("keeps a fence open until a fence of the same mark and length closes it", () => {
    const fenced = ["# Setup", "````", fence, "# still code", "````", "# After"].join("\n");
    expect(outlineOf(fenced).map((entry) => entry.heading)).toEqual(["Setup", "After"]);
  });

  it("reads the text of a heading with no closing marks and no line end", () => {
    expect(outlineOf("## Voice ##\r\nPlain words.\r\n#No space\r\n####### Seven marks")).toEqual([{ heading: "Voice", level: 2, chars: "## Voice ##\r\nPlain words.\r\n#No space\r\n####### Seven marks".length }]);
  });

  it("is empty for a document with no heading", () => {
    expect(outlineOf("Plain words.\nNo heading here.")).toEqual([]);
    expect(outlineOf("")).toEqual([]);
  });
});

describe("the sections of a document under 1 heading", () => {
  it("gives the text from the heading to the next heading of the same or a higher level", () => {
    expect(sectionsOf(body, "Voice")).toEqual([{ heading: "Voice", level: 2, body: "## Voice\nPlain words.\n\n### Tone\nCalm." }]);
    expect(sectionsOf(body, "Tone")).toEqual([{ heading: "Tone", level: 3, body: "### Tone\nCalm." }]);
    expect(sectionsOf(body, "Sources")).toEqual([{ heading: "Sources", level: 1, body: "# Sources\nOne list." }]);
  });

  it("gives each section, in the order of the document, when 2 headings have the same text", () => {
    const twice = ["# First", "## Notes", "One.", "# Second", "## Notes", "Two."].join("\n");
    expect(sectionsOf(twice, "Notes")).toEqual([
      { heading: "Notes", level: 2, body: "## Notes\nOne." },
      { heading: "Notes", level: 2, body: "## Notes\nTwo." },
    ]);
  });

  it("does not end a section at a heading inside a code fence", () => {
    const fenced = ["## Run", fence, "## not a heading", fence, "Start it.", "## Stop"].join("\n");
    expect(sectionsOf(fenced, "Run")).toEqual([{ heading: "Run", level: 2, body: `## Run\n${fence}\n## not a heading\n${fence}\nStart it.` }]);
  });

  it("takes the heading text with spaces around it", () => {
    expect(sectionsOf(body, "  Layout ")).toHaveLength(1);
  });

  it("is empty for a heading that the document does not have, and for a document with no heading", () => {
    expect(sectionsOf(body, "Prices")).toEqual([]);
    expect(sectionsOf(body, "voice")).toEqual([]);
    expect(sectionsOf("Plain words.", "Plain words.")).toEqual([]);
  });
});
