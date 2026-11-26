import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

describe("skills in the prompt", () => {
  it("renders each skill under an instructions heading, above the task, named by its slug", () => {
    const { prompt, metrics } = buildRunPrompt({ ...base, skills: [{ slug: "asking-for-and-doing-a-review", description: "How a review is done.", body: "# Review protocol\n\nRead the description first." }] });
    expect(prompt).toContain("## How this company works");
    expect(prompt).toContain("These skills are part of your instructions.");
    expect(prompt).toContain("### Skill: asking-for-and-doing-a-review");
    expect(prompt).toContain("Read the description first.");
    expect(prompt.indexOf("### Skill: asking-for-and-doing-a-review")).toBeLessThan(prompt.indexOf("## Task"));
    expect(metrics.skills).toBe(1);
    // Plan Part F, Task F2: the run records the skills of its prompt, so a failed check names them.
    expect(metrics.skillSlugs).toEqual(["asking-for-and-doing-a-review"]);
  });

  it("lists a skill with a path by its slug, its description and its file, with no body", () => {
    const built = buildRunPrompt({ ...base, skills: [{ slug: "counting-words", description: "Use when a task asks for a word count.", body: "# Counting words\n\nSECRET BODY", path: "/x/_skills/r1/counting-words/SKILL.md" }] });
    const section = sectionNamed(built.prompt, "## How this company works");
    expect(section).toContain("Your skills are files.");
    expect(section).toContain("- counting-words: Use when a task asks for a word count. Read /x/_skills/r1/counting-words/SKILL.md before you do that work.");
    expect(section).not.toContain("### Skill: counting-words");
    expect(built.prompt).not.toContain("SECRET BODY");
    expect(built.metrics.skillSlugs).toEqual(["counting-words"]);
  });

  it("renders no skills section when the agent has none", () => {
    const { prompt } = buildRunPrompt({ ...base, skills: [] });
    expect(prompt).not.toContain("## How this company works");
  });
});
