import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSkillDirectory, readSkillsRoot, shippedSkills } from "./catalog";

describe("the shipped skills", () => {
  /** D6: written fresh under Hindsight names. Every one parses, and the set is the doctrine the inventory names. */
  it("are all present, each parsing and named by its directory", () => {
    const names = shippedSkills().map((skill) => skill.slug);
    expect(names).toEqual(["asking-the-operator", "channel-playbook", "delegation-and-handoffs", "hiring", "hosted-browser", "narrowing-the-objective", "operating-principles", "plans-to-tasks", "review-protocol", "suggesting-improvements", "supervising-the-company", "working-a-case", "writing-okrs"]);
    for (const skill of shippedSkills()) {
      expect(skill.files[0]?.path).toBe("SKILL.md");
      expect(skill.frontmatter.description.length).toBeGreaterThan(20);
    }
  });

  /** A skill that requires another names one that exists; a dangling requirement is a prompt with a hole in it. */
  it("require only skills that are also shipped", () => {
    const names = new Set(shippedSkills().map((skill) => skill.slug));
    for (const skill of shippedSkills()) for (const required of skill.frontmatter.requires) expect(names.has(required), `${skill.slug} requires ${required}`).toBe(true);
  });

  /** Nothing in the shipped set names the product it was modelled on, and nothing names the memory system. */
  it("carry no borrowed names", () => {
    for (const skill of shippedSkills()) for (const file of skill.files) expect(file.body.toLowerCase(), `${skill.slug}/${file.path}`).not.toMatch(/paperclip|hindsight/);
  });
});

describe("reading a skill directory", () => {
  it("refuses a directory whose name is not the frontmatter's name", () => {
    const root = mkdtempSync(join(tmpdir(), "hos-skill-"));
    mkdirSync(join(root, "one-thing"));
    writeFileSync(join(root, "one-thing", "SKILL.md"), "---\nname: another-thing\ndescription: Mismatch.\n---\n\n# x\n");
    expect(() => readSkillDirectory(join(root, "one-thing"))).toThrow(/directory is "one-thing" but the frontmatter name is "another-thing"/);
  });

  it("puts SKILL.md first and the rest in path order, skipping hidden files", () => {
    const root = mkdtempSync(join(tmpdir(), "hos-skill-"));
    const dir = join(root, "ordered");
    mkdirSync(join(dir, "references"), { recursive: true });
    writeFileSync(join(dir, "zeta.md"), "z");
    writeFileSync(join(dir, "SKILL.md"), "---\nname: ordered\ndescription: Order.\n---\n\n# x\n");
    writeFileSync(join(dir, "references", "alpha.md"), "a");
    writeFileSync(join(dir, ".hidden"), "no");
    expect(readSkillDirectory(dir).files.map((file) => file.path)).toEqual(["SKILL.md", "references/alpha.md", "zeta.md"]);
  });

  it("skips a directory with no SKILL.md when reading a root", () => {
    const root = mkdtempSync(join(tmpdir(), "hos-skills-"));
    mkdirSync(join(root, "real"));
    mkdirSync(join(root, "not-a-skill"));
    writeFileSync(join(root, "real", "SKILL.md"), "---\nname: real\ndescription: Real.\n---\n\n# x\n");
    writeFileSync(join(root, "not-a-skill", "README.md"), "nope");
    expect(readSkillsRoot(root).map((skill) => skill.slug)).toEqual(["real"]);
  });
});
