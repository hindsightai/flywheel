/**
 * Issue #32: the server did not start on Windows, because it could not read the skills it ships.
 *
 * A Windows path separates its parts with `\`. `readSkillDirectory` took the name of a skill folder by splitting
 * the path on `/`. On Windows that split found no `/`, so the whole path became the name. The name never matched
 * the `name` in SKILL.md, so the catalog refused the skill and the server exited.
 *
 * The test runs on every operating system. It writes real skill folders on the disk of this machine. It then
 * gives the catalog those same folders, written the way Windows writes them. Two mocks below make `node:path`
 * and `node:fs` behave as they do on Windows.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type * as NodeFs from "node:fs";
import type * as NodePath from "node:path";
import { describe, expect, it, vi } from "vitest";
import { readSkillDirectory, readSkillsRoot } from "../src/catalog";

/** Node gives `join`, `relative` and `basename` to the operating system it runs on. On Windows they read `\`. */
vi.mock("node:path", async (importOriginal) => {
  const actual = await importOriginal<typeof NodePath>();
  return { ...actual, join: actual.win32.join, relative: actual.win32.relative, basename: actual.win32.basename };
});

/**
 * The disk of this machine cannot open a path that holds `\`. Each call below turns one back into `/`. A path
 * written the Windows way then names the folder this test wrote.
 */
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  const onDisk = (path: string): string => path.replaceAll("\\", "/");
  return {
    ...actual,
    existsSync: (path: string) => actual.existsSync(onDisk(path)),
    readdirSync: (path: string) => actual.readdirSync(onDisk(path)),
    statSync: (path: string) => actual.statSync(onDisk(path)),
    readFileSync: (path: string, encoding: BufferEncoding) => actual.readFileSync(onDisk(path), encoding),
  };
});

/**
 * Writes two skills on the disk of this machine, and returns their root written the way Windows writes it.
 * One skill holds a folder of its own, so the catalog reads a path with two separators.
 */
function skillsWrittenTheWindowsWay(): string {
  const root = mkdtempSync(tmpdir() + "/flywheel-skills-");
  const write = (dir: string, file: string, body: string) => {
    mkdirSync(root + "/" + dir, { recursive: true });
    writeFileSync(root + "/" + dir + "/" + file, body);
  };
  const skill = (slug: string) => write(slug, "SKILL.md", `---\nname: ${slug}\ndescription: A skill the test writes.\n---\n\n# ${slug}\n`);
  skill("answering-a-chat-message");
  skill("working-in-a-browser");
  write("working-in-a-browser/references", "open-a-page.md", "Open a page.");
  return root.replaceAll("/", "\\");
}

describe("reading skill folders on Windows", () => {
  it("give each skill the name of its folder", () => {
    expect(readSkillsRoot(skillsWrittenTheWindowsWay()).map((skill) => skill.slug)).toEqual(["answering-a-chat-message", "working-in-a-browser"]);
  });

  it("read every file of a skill that holds a folder of its own", () => {
    const skill = readSkillDirectory(skillsWrittenTheWindowsWay() + "\\working-in-a-browser");
    expect(skill.slug).toBe("working-in-a-browser");
    expect(skill.frontmatter.name).toBe("working-in-a-browser");
    expect(skill.files.map((file) => file.path.replaceAll("\\", "/"))).toEqual(["SKILL.md", "references/open-a-page.md"]);
  });

  /** The check stays. A folder that does not match its own name is a skill that cannot be found one way. */
  it("still refuse a folder whose name is not the name in its SKILL.md", () => {
    const root = mkdtempSync(tmpdir() + "/flywheel-skills-");
    mkdirSync(root + "/one-thing", { recursive: true });
    writeFileSync(root + "/one-thing/SKILL.md", "---\nname: another-thing\ndescription: A skill the test writes.\n---\n\n# x\n");
    const dir = root.replaceAll("/", "\\") + "\\one-thing";
    expect(() => readSkillDirectory(dir)).toThrow(/directory is "one-thing" but the frontmatter name is "another-thing"/);
  });
});