import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { SkillFrontmatter, renderSkillMarkdown } from "@hindsight-os/skills-catalog";

/** A skill as a run reads it: the body has its amendments and lessons already. */
export interface SkillToWrite {
  slug: string;
  description: string;
  body: string;
  files: { path: string; body: string }[];
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Writes the skills of one run under `dir`, one directory per skill, each with a `SKILL.md`.
 *
 * A slug and a file path come from the database, but they become filesystem paths. So each is checked.
 * A file path must stay inside the directory of its skill.
 */
export function writeSkillFiles(dir: string, skills: SkillToWrite[]): { slug: string; path: string }[] {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const written: { slug: string; path: string }[] = [];
  for (const skill of skills) {
    if (!SLUG.test(skill.slug)) throw new Error(`Not a usable skill slug for a directory: ${JSON.stringify(skill.slug)}`);
    const skillDir = join(dir, skill.slug);
    mkdirSync(skillDir, { recursive: true, mode: 0o700 });
    const main = join(skillDir, "SKILL.md");
    const frontmatter = SkillFrontmatter.parse({ name: skill.slug, description: skill.description });
    writeFileSync(main, renderSkillMarkdown(frontmatter, skill.body), { mode: 0o600 });
    for (const file of skill.files) {
      const target = resolve(skillDir, file.path);
      const inside = relative(skillDir, target);
      if (isAbsolute(file.path) || inside === "" || inside.startsWith(`..${sep}`) || inside === ".." || isAbsolute(inside)) {
        throw new Error(`A file of the skill ${skill.slug} leaves its directory: ${JSON.stringify(file.path)}`);
      }
      // A file such as `./SKILL.md` or `skill.md` lands on the main file. macOS ignores letter case. Such a file holds the
      // version's raw text. It would replace the text with the amendments and the lessons, so it is skipped.
      if (target.toLowerCase() === main.toLowerCase()) continue;
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, file.body, { mode: 0o600 });
    }
    written.push({ slug: skill.slug, path: main });
  }
  return written;
}

/** Deletes the directory of a run and all in it. Nothing happens when it is not there. */
export function removeSkillFiles(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * True when a run's agent can read its skill files: its harness reads files, and its role does not deny `Read`. A
 * denied tool wins over an allowed one in Claude Code, so such an agent gets the skill bodies in its prompt.
 */
export function readsSkillFiles(module: { skillFiles: boolean } | null | undefined, config: Record<string, unknown>): boolean {
  if (!module?.skillFiles) return false;
  const denied = config.toolsDenied;
  return !(Array.isArray(denied) && denied.includes("Read"));
}
