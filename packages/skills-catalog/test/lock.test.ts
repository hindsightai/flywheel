import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { allSolutionSkills, shippedSkills, type CatalogSkill } from "../src/catalog";

/**
 * An organization takes the new text of a shipped skill only when the file declares a new version. A change of a
 * shipped file under its old version reaches no organization, and nothing says so.
 *
 * The lock holds the declared version of each shipped skill and a hash of its files. A test fails when the files of a
 * skill changed and its version did not. After a change with a new version, write the lock again and read its diff:
 * `UPDATE_SKILLS_LOCK=1 pnpm --filter @hindsight-os/skills-catalog test`. The flag does not write the lock while a
 * skill has new files under its old version.
 */
type Lock = Record<string, { version: string | null; sha256: string }>;

const path = join(import.meta.dirname, "shipped-skills.lock.json");
const update = process.env.UPDATE_SKILLS_LOCK === "1";
const UPDATE = "UPDATE_SKILLS_LOCK=1 pnpm --filter @hindsight-os/skills-catalog test";

function hashOf(skill: CatalogSkill): string {
  const hash = createHash("sha256");
  for (const file of [...skill.files].sort((a, b) => a.path.localeCompare(b.path))) hash.update(`${file.path}\0${file.body}\0`);
  return hash.digest("hex");
}

/** The general skills and the skills of each solution, as the lock stores them. */
const lockOf = (skills: readonly CatalogSkill[]): Lock => Object.fromEntries([...skills].sort((a, b) => a.slug.localeCompare(b.slug)).map((skill) => [skill.slug, { version: skill.frontmatter.version ?? null, sha256: hashOf(skill) }]));

/** The slugs whose files changed while the declared version stayed. */
const changedUnderTheOldVersion = (stored: Lock, current: Lock): string[] => Object.keys(current).filter((slug) => stored[slug] !== undefined && stored[slug].sha256 !== current[slug]!.sha256 && stored[slug].version === current[slug]!.version);

describe("the lock of the shipped skills", () => {
  const current = lockOf([...shippedSkills(), ...allSolutionSkills()]);
  const stored: Lock = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Lock) : {};
  const silent = changedUnderTheOldVersion(stored, current);

  it("finds each skill whose files changed under its old version, and no other skill", () => {
    const before: Lock = { same: { version: "1", sha256: "a" }, "new-version": { version: "1", sha256: "a" }, "old-version": { version: "1", sha256: "a" }, gone: { version: "1", sha256: "a" } };
    const after: Lock = { same: { version: "1", sha256: "a" }, "new-version": { version: "2", sha256: "b" }, "old-version": { version: "1", sha256: "b" }, added: { version: "1", sha256: "c" } };
    expect(changedUnderTheOldVersion(before, after)).toEqual(["old-version"]);
  });

  it("has no shipped skill with new files under its old version", () => {
    expect(silent, `The files of ${silent.join(", ")} changed, and the declared version did not. No organization gets the change, because an update is a new declared version. Raise \`version\` in the frontmatter of each SKILL.md. Then run: ${UPDATE}`).toEqual([]);
  });

  it("holds each shipped skill as it is now", () => {
    // The test above says what to do first. Its message is the only one that the author needs.
    if (silent.length > 0) return;
    if (update) writeFileSync(path, `${JSON.stringify(current, null, 2)}\n`);
    expect(existsSync(path), `No lock file. Run: ${UPDATE}`).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8")), `The lock is not the shipped skills. Run: ${UPDATE}. Then read the diff of the lock.`).toEqual(current);
  });
});
