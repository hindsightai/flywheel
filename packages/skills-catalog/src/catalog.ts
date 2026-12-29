import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSkillMarkdown, type SkillFrontmatter } from "./frontmatter";

/** One skill as the catalog holds it: its parsed frontmatter and every file under its directory. */
export interface CatalogSkill {
  /** Immutable package resource, when the entry belongs to a versioned release. */
  sourceId?: string;
  slug: string;
  frontmatter: SkillFrontmatter;
  /** `SKILL.md` first, then the rest in path order. Paths are relative to the skill's directory. */
  files: { path: string; body: string }[];
}

const HERE = dirname(fileURLToPath(import.meta.url));
/** The published build copies both directories next to `dist/server.js`. In the workspace they are one up from `src/`. */
const ASSETS_DIR = existsSync(join(HERE, "skills")) ? HERE : join(HERE, "..");
const SKILLS_DIR = join(ASSETS_DIR, "skills");
const SOLUTIONS_DIR = join(ASSETS_DIR, "solutions");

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
  const slug = basename(dir);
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

/** The skills shipped with the product, read once. Every one teaches a method and names no trade. */
export function shippedSkills(): CatalogSkill[] {
  cached ??= readSkillsRoot(SKILLS_DIR);
  return cached;
}

/**
 * The built-in skills of a catalog: the entries whose own file says `builtIn: true`. The server passes the function
 * that reads its catalog. A skill of a solution is never built in.
 */
export const builtInOf = (catalog: () => readonly CatalogSkill[]): CatalogSkill[] => catalog().filter((entry) => entry.frontmatter.builtIn === true);

const cachedBySolution = new Map<string, CatalogSkill[]>();

/**
 * The skills one solution ships, under `solutions/<key>/skills`.
 *
 * A skill that teaches a trade names the trade: the video, the invoice, the alert. `CLAUDE.md` forbids that in
 * a general skill, and `installCatalog` puts every general skill in every organization, so a trade skill there
 * would reach teams that do none of that work. These are read only when somebody picks that solution.
 *
 * A key with no directory answers an empty list, so a solution may declare only general skills.
 */
export function solutionSkills(key: string): CatalogSkill[] {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)) return [];
  const have = cachedBySolution.get(key);
  if (have) return have;
  let read: CatalogSkill[];
  try {
    read = readSkillsRoot(join(SOLUTIONS_DIR, key, "skills"));
  } catch {
    read = [];
  }
  cachedBySolution.set(key, read);
  return read;
}

let cachedAllSolutions: CatalogSkill[] | null = null;

/**
 * The skills of every solution. A team's copy of a solution skill names only its slug, so its update is found here.
 *
 * On 2026-11-20 a video team still had the version 1 copies of its four video skills from its install, because an
 * update was looked for only in the general catalog. Each slug is shipped by one solution only.
 */
export function allSolutionSkills(): CatalogSkill[] {
  if (cachedAllSolutions) return cachedAllSolutions;
  let keys: string[];
  try {
    keys = readdirSync(SOLUTIONS_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch {
    keys = [];
  }
  cachedAllSolutions = keys.flatMap((key) => solutionSkills(key));
  return cachedAllSolutions;
}

let direct: CatalogSkill[] | undefined;
export function directVariant(slug: string) {
  direct ??= readSkillsRoot(join(SKILLS_DIR, ".direct-v1"));
  const source = direct.find(entry => entry.slug === slug);
  if (!source) throw new Error("Missing direct variant of " + slug);
  return source;
}
