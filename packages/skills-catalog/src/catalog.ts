import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSkillMarkdown, type SkillFrontmatter } from "./frontmatter";

/** One skill as the catalog holds it: its parsed frontmatter and every file under its directory. */
export interface CatalogSkill {
  slug: string;
  frontmatter: SkillFrontmatter;
  /** `SKILL.md` first, then the rest in path order. Paths are relative to the skill's directory. */
  files: { path: string; body: string }[];
}

const SKILLS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "skills");

/** Every regular file under a directory, as paths relative to it. Hidden files and directories are skipped. */
function walk(root: string, current = root): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(current).sort()) {
    if (entry.startsWith(".")) continue;
    const full = join(current, entry);
    if (statSync(full).isDirectory()) out.push(...walk(root, full));
    else out.push(relative(root, full));
  }
  return out;
}

/**
 * Read a skill directory on disk into a catalog entry.
 *
 * `SKILL.md` must exist and parse; the directory name must equal the frontmatter's `name`, because the
 * directory is how a source is browsed and the name is how a skill is addressed, and a mismatch between
 * them is a skill that can be found one way and not the other.
 */
export function readSkillDirectory(dir: string): CatalogSkill {
  const paths = walk(dir);
  if (!paths.includes("SKILL.md")) throw new Error(`${dir} has no SKILL.md`);
  const files = paths
    .sort((a, b) => (a === "SKILL.md" ? -1 : b === "SKILL.md" ? 1 : a.localeCompare(b)))
    .map((path) => ({ path, body: readFileSync(join(dir, path), "utf8") }));
  const skill = parseSkillMarkdown(files[0]!.body);
  const slug = dir.split("/").filter(Boolean).at(-1) ?? "";
  if (slug !== skill.frontmatter.name) throw new Error(`${dir}: directory is "${slug}" but the frontmatter name is "${skill.frontmatter.name}"`);
  return { slug, frontmatter: skill.frontmatter, files };
}

/** Every skill directory under a root, in name order. A directory without a `SKILL.md` is not a skill and is skipped. */
export function readSkillsRoot(root: string): CatalogSkill[] {
  const out: CatalogSkill[] = [];
  for (const entry of readdirSync(root).sort()) {
    if (entry.startsWith(".")) continue;
    const full = join(root, entry);
    if (!statSync(full).isDirectory()) continue;
    try {
      statSync(join(full, "SKILL.md"));
    } catch {
      continue;
    }
    out.push(readSkillDirectory(full));
  }
  return out;
}

let cached: CatalogSkill[] | null = null;

/** The skills shipped with the product, read once. */
export function shippedSkills(): CatalogSkill[] {
  cached ??= readSkillsRoot(SKILLS_DIR);
  return cached;
}
