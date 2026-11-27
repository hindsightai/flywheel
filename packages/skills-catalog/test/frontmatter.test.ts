import { describe, expect, it } from "vitest";
import { FrontmatterError, parseSkillMarkdown, renderSkillMarkdown } from "../src/frontmatter";

const doc = (front: string, body = "# Do the thing\n\nSteps.") => `---\n${front}\n---\n\n${body}\n`;

describe("parsing a SKILL.md", () => {
  it("takes a name and a description and nothing else", () => {
    const parsed = parseSkillMarkdown(doc("name: asking-for-and-doing-a-review\ndescription: How a review is done here."));
    expect(parsed.frontmatter).toMatchObject({ name: "asking-for-and-doing-a-review", description: "How a review is done here.", tags: [], inputs: [], outputs: [], requires: [] });
    expect(parsed.body).toBe("# Do the thing\n\nSteps.\n");
  });

  it("reads a folded description, inline lists, and a list of inputs", () => {
    const parsed = parseSkillMarkdown(
      doc(["name: delegation", "description: >", "  Decide whether work needs", "  handing on.", "version: 1.2", "tags: [doctrine, delegation]", "requires: [starting-and-ending-a-task]", "inputs:", "  - name: plan", "    description: The approved plan", "    required: true", "  - name: deadline"].join("\n")),
    );
    expect(parsed.frontmatter.description).toBe("Decide whether work needs handing on.");
    expect(parsed.frontmatter.version).toBe("1.2");
    expect(parsed.frontmatter.tags).toEqual(["doctrine", "delegation"]);
    expect(parsed.frontmatter.requires).toEqual(["starting-and-ending-a-task"]);
    expect(parsed.frontmatter.inputs).toEqual([
      { name: "plan", description: "The approved plan", required: true },
      { name: "deadline", description: "", required: false },
    ]);
  });

  it("reads output and reads, which the library reads (plan Task E2)", () => {
    const parsed = parseSkillMarkdown(doc("name: finding-out\ndescription: x\noutput: research\nreads: library"));
    expect(parsed.frontmatter.output).toBe("research");
    expect(parsed.frontmatter.reads).toBe("library");
    expect(parseSkillMarkdown(doc("name: finding-out\ndescription: x")).frontmatter.output).toBeUndefined();
  });

  /**
   * One test per failing field, because the validator is the specification and each refusal is a sentence a
   * skill author reads. None of these is a stack trace.
   */
  describe("refuses, naming the field", () => {
    const refuses = (front: string, field: string, pattern: RegExp) => {
      let caught: unknown;
      try {
        parseSkillMarkdown(doc(front));
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(FrontmatterError);
      expect((caught as FrontmatterError).field).toBe(field);
      expect((caught as FrontmatterError).message).toMatch(pattern);
    };

    it("a name with capitals or spaces", () => refuses("name: Review Protocol\ndescription: x", "name", /lower-case words joined by dashes/));
    it("a missing name", () => refuses("description: x", "name", /name/));
    it("a missing description", () => refuses("name: review", "description", /description/));
    it("a blank description", () => refuses('name: review\ndescription: "   "', "description", /must say what the skill is for/));
    it("a version that is not numbers and dots", () => refuses("name: review\ndescription: x\nversion: v2-beta", "version", /1, 1.2 or 1.2.3/));
    it("an input with no name", () => refuses("name: review\ndescription: x\ninputs:\n  - description: nameless", "inputs.0.name", /inputs\.0\.name/));
    it("a tag that is empty", () => refuses('name: review\ndescription: x\ntags: ["", "ok"]', "tags.0", /tags\.0/));
    it("an output that is not research", () => refuses("name: review\ndescription: x\noutput: notes", "output", /output/));
    it("a reads that is not library", () => refuses("name: review\ndescription: x\nreads: memory", "reads", /reads/));
    it("a field nobody defined", () => refuses("name: review\ndescription: x\ncolour: blue", "frontmatter", /unknown field colour/));
    /** An empty block is a block with no name, and that is the field that is named. */
    it("an empty frontmatter block", () => refuses("", "name", /name/));
  });

  it("refuses a document that never closes its frontmatter", () => {
    expect(() => parseSkillMarkdown("---\nname: x\ndescription: y\n\n# body")).toThrow(/never closed/);
  });

  it("refuses a document that does not start with the block", () => {
    expect(() => parseSkillMarkdown("# Heading first\n---\nname: x\n---\n")).toThrow(/must begin with/);
  });
});

describe("rendering a SKILL.md back", () => {
  it("round-trips what it parsed", () => {
    const original = parseSkillMarkdown(
      doc(["name: delegation", "description: Decide whether work needs handing on.", "version: 1.2", "tags: [doctrine, delegation]", "requires: [starting-and-ending-a-task]", "output: research", "reads: library", "inputs:", "  - name: plan", "    description: The approved plan", "    required: true"].join("\n"), "# Body\n\nText."),
    );
    const again = parseSkillMarkdown(renderSkillMarkdown(original.frontmatter, original.body));
    expect(again.frontmatter).toEqual(original.frontmatter);
    expect(again.body.trim()).toBe(original.body.trim());
  });
});

describe("the flags of a skill", () => {
  const front = "name: writing-well\ndescription: Open this when you write.";

  it("reads builtIn and always when the file says true", () => {
    const parsed = parseSkillMarkdown(doc(`${front}\nbuiltIn: true\nalways: true`));
    expect(parsed.frontmatter.builtIn).toBe(true);
    expect(parsed.frontmatter.always).toBe(true);
  });

  it("has neither flag when the file gives none", () => {
    const parsed = parseSkillMarkdown(doc(front));
    expect(parsed.frontmatter.builtIn).toBeUndefined();
    expect(parsed.frontmatter.always).toBeUndefined();
  });

  it.each(["builtIn", "always"])("refuses %s when the value is not true or false, and gives the field", (field) => {
    expect(() => parseSkillMarkdown(doc(`${front}\n${field}: yes`))).toThrow(`\`${field}\` must be true or false`);
  });

  it("writes both flags again when it renders the file", () => {
    const original = parseSkillMarkdown(doc(`${front}\nbuiltIn: true\nalways: true`));
    const again = parseSkillMarkdown(renderSkillMarkdown(original.frontmatter, original.body));
    expect(again.frontmatter).toMatchObject({ builtIn: true, always: true });
  });
});
