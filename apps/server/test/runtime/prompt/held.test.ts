import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

describe("a resumed session", () => {
  const skills = [
    { slug: "writing-and-reviewing-a-video-script", description: "How a script is written.", body: "Write the hook first." },
    { slug: "inspecting-a-video-before-it-goes-out", description: "How a render is checked.", body: "Watch every frame." },
  ];
  const first = buildRunPrompt({ ...base, skills });
  it("leaves out the skills, documents and comments the session already holds", () => {
    const { prompt, metrics } = buildRunPrompt({ ...base, skills, held: first.held });
    expect(prompt).not.toContain("Write the hook first.");
    expect(prompt).not.toContain("# Script v1");
    expect(prompt).not.toContain("Draft is up");
    expect(prompt).toContain("These skills are earlier in this conversation and did not change: writing-and-reviewing-a-video-script, inspecting-a-video-before-it-goes-out.");
    expect(prompt).toContain('These documents are earlier in this conversation and did not change: "script".');
    expect(metrics.leftOut).toBe(4);
    // The wake's own comment and the task still go: they are why the run exists.
    expect(prompt).toContain("Shorter please");
    expect(prompt).toContain("## Your task");
  });
  it("sends a changed skill, a changed document and a new comment again", () => {
    const { prompt, held } = buildRunPrompt({
      ...base,
      skills: [skills[0]!, { ...skills[1]!, body: "Watch every frame twice." }],
      documents: [{ key: "script", title: "Script", body: "# Script v2", source: "task" }],
      thread: [...base.thread, { author: "Operator", body: "Shorter please", createdAt: "2026-10-19T10:00:00.000Z" }],
      held: first.held,
    });
    expect(prompt).toContain("These skills are earlier in this conversation and did not change: writing-and-reviewing-a-video-script.");
    expect(prompt).toContain("Watch every frame twice.");
    expect(prompt).toContain("# Script v2");
    expect(sectionNamed(prompt, "## Thread")).toContain("The earlier comments are in this conversation. These are new, oldest first.");
    expect(sectionNamed(prompt, "## Thread")).not.toContain("Draft is up");
    // The session now holds the old items and the new ones.
    expect(held).toEqual(expect.arrayContaining(first.held));
    expect(held.length).toBe(first.held.length + 3);
  });
  it("holds a skill whose path did not change", () => {
    const withPaths = skills.map((skill) => ({ ...skill, path: `/x/_skills/r1/${skill.slug}/SKILL.md` }));
    const earlier = buildRunPrompt({ ...base, skills: withPaths });
    const { prompt } = buildRunPrompt({ ...base, skills: withPaths, held: earlier.held });
    expect(prompt).toContain("These skills are earlier in this conversation and did not change: writing-and-reviewing-a-video-script, inspecting-a-video-before-it-goes-out.");
    expect(prompt).not.toContain("- writing-and-reviewing-a-video-script:");
  });
  it("gives a resumed session the list line again when the path of a skill is new", () => {
    const earlier = buildRunPrompt({ ...base, skills: skills.map((skill) => ({ ...skill, path: `/x/_skills/r1/${skill.slug}/SKILL.md` })) });
    const { prompt } = buildRunPrompt({ ...base, skills: skills.map((skill) => ({ ...skill, path: `/x/_skills/r2/${skill.slug}/SKILL.md` })), held: earlier.held });
    expect(prompt).not.toContain("These skills are earlier in this conversation");
    expect(prompt).toContain("- writing-and-reviewing-a-video-script: How a script is written. Read /x/_skills/r2/writing-and-reviewing-a-video-script/SKILL.md before you do that work.");
    expect(prompt).toContain("- inspecting-a-video-before-it-goes-out: How a render is checked. Read /x/_skills/r2/inspecting-a-video-before-it-goes-out/SKILL.md before you do that work.");
  });
  it("sends everything to a fresh session", () => {
    expect(first.metrics.leftOut).toBe(0);
    expect(first.prompt).toContain("Write the hook first.");
    expect(first.prompt).not.toContain("earlier in this conversation");
    expect(first.held).toHaveLength(4);
  });
});

it("sends an exact collection once with ordered references, retaining edited copies in full", () => {
  const part = (key: string, body: string) => ({ key, title: key, source: "task" as const, body });
  const a = part("a", "# First\nUnique detail A");
  const b = part("b", "# Second\nUnique detail B");
  const both = part("collection", b.body + "\n\n" + a.body);
  const full = buildRunPrompt({ ...base, documents: [a, both, b] });
  expect(full.prompt.match(/Unique detail A/g)).toHaveLength(1);
  expect(full.prompt).toContain('Same text as these task documents in order: "b", "a"');
  const edited = { ...both, body: both.body + "\nExtra note" };
  const resumed = buildRunPrompt({ ...base, documents: [a, edited, b], held: full.held });
  expect(resumed.prompt).toContain(edited.body);
});
