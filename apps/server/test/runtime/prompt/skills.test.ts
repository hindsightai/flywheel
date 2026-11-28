import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

describe("skills in the prompt", () => {
  it("renders each skill under an instructions heading, below the task, named by its slug", () => {
    const { prompt, metrics } = buildRunPrompt({ ...base, skills: [{ slug: "asking-for-and-doing-a-review", description: "How a review is done.", body: "# Review protocol\n\nRead the description first." }] });
    expect(prompt).toContain("## Skills");
    expect(prompt).toContain("These skills are part of your instructions.");
    expect(prompt).toContain("### Skill: asking-for-and-doing-a-review");
    expect(prompt).toContain("Read the description first.");
    expect(prompt.indexOf("### Skill: asking-for-and-doing-a-review")).toBeGreaterThan(prompt.indexOf("## Your task"));
    expect(metrics.skills).toBe(1);
    // Plan Part F, Task F2: the run records the skills of its prompt, so a failed check names them.
    expect(metrics.skillSlugs).toEqual(["asking-for-and-doing-a-review"]);
  });

  it("lists a skill with a path by its slug, its description and its file, with no body", () => {
    const built = buildRunPrompt({ ...base, skills: [{ slug: "counting-words", description: "Use when a task asks for a word count.", body: "# Counting words\n\nSECRET BODY", path: "/x/_skills/r1/counting-words/SKILL.md" }] });
    const section = sectionNamed(built.prompt, "## Skills");
    expect(section).toContain("Your skills are files.");
    expect(section).toContain("- counting-words: Use when a task asks for a word count. Read /x/_skills/r1/counting-words/SKILL.md before you do that work.");
    expect(section).not.toContain("### Skill: counting-words");
    expect(built.prompt).not.toContain("SECRET BODY");
    expect(built.metrics.skillSlugs).toEqual(["counting-words"]);
  });

  it("prints a skill body for a harness that reads no files with its headings made low and its open fence closed", () => {
    const body = ["# Counting words", "", "## Tools you can reach", "", "Count each word.", "", "```", "## code line"].join("\n");
    const { prompt, metrics } = buildRunPrompt({ ...base, skills: [{ slug: "counting-words", description: "Use when a task asks for a word count.", body }] });
    expect(prompt).toContain(["### Skill: counting-words", "Use when a task asks for a word count.", "", "#### Tools you can reach", "", "Count each word.", "", "```", "## code line", "```"].join("\n"));
    expect(prompt.split("\n").filter((line) => line === "## Tools you can reach")).toHaveLength(0);
    expect(Object.keys(metrics.sections)).not.toContain("Tools you can reach");
    expect(Object.keys(metrics.sections)).toContain("Skills");
  });

  it("renders no skills section when the agent has none", () => {
    const { prompt } = buildRunPrompt({ ...base, skills: [] });
    expect(prompt).not.toContain("## Skills");
  });

  const listed = { slug: "counting-words", description: "Open this when a task asks for a word count.", body: "# Counting words\n\n1. Count.", path: "/x/skills/counting-words/SKILL.md" };
  const always = { slug: "the-house-rules", description: "Open this when you write.", body: "# The house rules\n\n## The sentence\n\nUse short sentences.", path: "/x/skills/the-house-rules/SKILL.md", always: true as const };
  const section = (skills: Parameters<typeof buildRunPrompt>[0]["skills"], held?: readonly string[]) => sectionNamed(buildRunPrompt({ ...base, skills, held }).prompt, "## Skills");

  it("prints the body of a skill that always prints, after the list, with its headings made low", () => {
    expect(section([listed, always])).toContain("- counting-words: Open this when a task asks for a word count. Read /x/skills/counting-words/SKILL.md before you do that work.");
    expect(section([listed, always])).not.toContain("- the-house-rules:");
    expect(section([listed, always])).toContain(["### Skill: the-house-rules", "Open this when you write.", "", "#### The sentence", "", "Use short sentences."].join("\n"));
  });

  it("prints that body again in a resumed session", () => {
    const first = buildRunPrompt({ ...base, skills: [listed, always] });
    expect(section([listed, always], first.held)).toContain("Use short sentences.");
  });

  it("prints that body once for a harness that reads no files", () => {
    const { prompt } = buildRunPrompt({ ...base, skills: [{ ...listed, path: undefined }, { ...always, path: undefined }] });
    expect(prompt.split("### Skill: the-house-rules")).toHaveLength(2);
    expect(prompt).toContain("### Skill: counting-words");
  });

  it("prints that body again in a resumed session of a harness that reads no files", () => {
    const skills = [{ ...listed, path: undefined }, { ...always, path: undefined }];
    const first = buildRunPrompt({ ...base, skills });
    const again = section(skills, first.held);
    expect(again).toContain("Use short sentences.");
    expect(again).not.toContain("### Skill: counting-words");
  });

  it("cuts the bodies that always print at 20,000 characters in all, a built-in skill first, and says so", () => {
    const long = { ...always, slug: "a-long-skill", body: `# Long\n\n${"A line of the long skill.\n".repeat(1000)}` };
    const rules = { ...always, slug: "writing-rules", body: "# Rules\n\nThe last line of the rules.", builtIn: true as const };
    const text = section([long, rules]);
    expect(text.indexOf("### Skill: writing-rules")).toBeLessThan(text.indexOf("### Skill: a-long-skill"));
    expect(text).toContain("The last line of the rules.");
    expect(text).toContain("(The prompt shows the first 20,000 characters of the skills that always print.)");
    expect(text.length).toBeLessThan(21_000);
  });
});
