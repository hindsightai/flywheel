import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SkillFrontmatter, renderSkillMarkdown } from "@hindsight-os/skills-catalog";
import { removeSkillFiles, writeSkillFiles } from "./skill-files";

const newDir = () => join(mkdtempSync(join(tmpdir(), "skills-")), "r1");

describe("writeSkillFiles", () => {
  it("writes SKILL.md with its frontmatter and body, and each other file", () => {
    const dir = newDir();
    const written = writeSkillFiles(dir, [{ slug: "counting-words", description: "Use when a task asks for a word count.", body: "# Counting words\n\n1. Count.", files: [{ path: "examples/check.md", body: "Check." }] }]);
    const frontmatter = SkillFrontmatter.parse({ name: "counting-words", description: "Use when a task asks for a word count." });
    expect(readFileSync(join(dir, "counting-words/SKILL.md"), "utf8")).toBe(renderSkillMarkdown(frontmatter, "# Counting words\n\n1. Count."));
    expect(readFileSync(join(dir, "counting-words/examples/check.md"), "utf8")).toBe("Check.");
    expect(written).toEqual([{ slug: "counting-words", path: join(dir, "counting-words/SKILL.md") }]);
  });

  it("refuses a path that leaves the skill's directory", () => {
    expect(() => writeSkillFiles(newDir(), [{ slug: "s1", description: "d", body: "b", files: [{ path: "../x.md", body: "x" }] }])).toThrow();
    expect(() => writeSkillFiles(newDir(), [{ slug: "s1", description: "d", body: "b", files: [{ path: "/etc/x.md", body: "x" }] }])).toThrow();
  });

  it("refuses a slug with a slash or dots", () => {
    for (const slug of ["a/b", "..", "../x"]) {
      expect(() => writeSkillFiles(newDir(), [{ slug, description: "d", body: "b", files: [] }])).toThrow();
    }
  });

  it("removeSkillFiles deletes the run's directory, and does nothing when it is gone", () => {
    const dir = newDir();
    writeSkillFiles(dir, [{ slug: "s1", description: "d", body: "b", files: [] }]);
    removeSkillFiles(dir);
    expect(existsSync(dir)).toBe(false);
    expect(() => removeSkillFiles(dir)).not.toThrow();
  });
});
