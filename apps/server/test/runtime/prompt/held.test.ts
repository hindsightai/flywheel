import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

describe("a task the agent filed closed", () => {
  describe("a resumed session", () => {
    const skills = [
      { slug: "writing-and-reviewing-a-video-script", description: "How a script is written.", body: "Write the hook first." },
      { slug: "inspecting-a-video-before-it-goes-out", description: "How a render is checked.", body: "Watch every frame." },
    ];
    const first = buildRunPrompt({ ...base, skills });
    it("leaves out the skills, documents, memories and comments the session already holds", () => {
      const { prompt, metrics } = buildRunPrompt({ ...base, skills, held: first.held });
      expect(prompt).not.toContain("Write the hook first.");
      expect(prompt).not.toContain("# Script v1");
      expect(prompt).not.toContain("The ICP dislikes jargon.");
      expect(prompt).not.toContain("Draft is up");
      expect(prompt).toContain("These skills are earlier in this conversation and did not change: writing-and-reviewing-a-video-script, inspecting-a-video-before-it-goes-out.");
      expect(prompt).toContain('These documents are earlier in this conversation and did not change: "script".');
      expect(metrics.leftOut).toBe(5);
      // The wake's own comment and the task still go: they are why the run exists.
      expect(prompt).toContain("Shorter please");
      expect(prompt).toContain("## Task");
    });
    it("sends a changed skill, a changed document, a new memory and a new comment again", () => {
      const { prompt, held } = buildRunPrompt({
        ...base,
        skills: [skills[0]!, { ...skills[1]!, body: "Watch every frame twice." }],
        documents: [{ key: "script", title: "Script", body: "# Script v2" }],
        memory: ["The ICP dislikes jargon.", "Short hooks hold viewers."],
        thread: [...base.thread, { author: "Operator", body: "Shorter please", createdAt: "2026-10-19T10:00:00.000Z" }],
        held: first.held,
      });
      expect(prompt).toContain("These skills are earlier in this conversation and did not change: writing-and-reviewing-a-video-script.");
      expect(prompt).toContain("Watch every frame twice.");
      expect(prompt).toContain("# Script v2");
      expect(sectionNamed(prompt, "## What you and your team already know")).toContain("The memories earlier in this conversation still hold. These are new.");
      expect(prompt).toContain("- Short hooks hold viewers.");
      expect(prompt).not.toContain("- The ICP dislikes jargon.");
      expect(sectionNamed(prompt, "## Thread")).toContain("The earlier comments are in this conversation. These are new, oldest first.");
      expect(sectionNamed(prompt, "## Thread")).not.toContain("Draft is up");
      // The session now holds the old items and the new ones.
      expect(held).toEqual(expect.arrayContaining(first.held));
      expect(held.length).toBe(first.held.length + 4);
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
      expect(first.held).toHaveLength(5);
    });
  });
});
