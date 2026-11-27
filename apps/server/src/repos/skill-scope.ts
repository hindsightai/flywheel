import { and, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { agents, skillFiles, skills, type Executor } from "@hindsight-os/db";
import { parseSkillMarkdown, type CatalogSkill } from "@hindsight-os/skills-catalog";
import type { Logger } from "../log";

/**
 * The skills an agent reads, in one place. The run prompt and the agent's own tools use the same scope and the same
 * choice on a slug, so a tool never names a skill that the prompt does not hold.
 */

/** What an agent reads: the skills of its team, and the organization skills. */
export const readableBy = (teamId: string | null): SQL => (teamId ? (or(eq(skills.teamId, teamId), isNull(skills.teamId)) as SQL) : isNull(skills.teamId));

/** One skill per slug. A team skill wins over the organization skill of the same slug. */
export function bySlugFor<T extends { slug: string; teamId: string | null }>(rows: readonly T[]): Map<string, T> {
  const out = new Map<string, T>();
  for (const row of rows) {
    const have = out.get(row.slug);
    if (!have || (have.teamId === null && row.teamId !== null)) out.set(row.slug, row);
  }
  return out;
}

/** The team whose skills an agent reads: its own team. Null for an agent on no team. */
export async function skillTeamOfAgent(exec: Executor, companyId: string, agentId: string): Promise<string | null> {
  const [row] = await exec.select({ teamId: agents.teamId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
  return row?.teamId ?? null;
}

/** The shipped catalog, as a function. The server passes 1 function to each reader, so all of them see 1 set. */
export type SkillCatalog = () => readonly CatalogSkill[];

/** The built-in skills of a catalog: the entries whose own file says `builtIn: true`. */
export const builtInOf = (catalog: SkillCatalog): CatalogSkill[] => catalog().filter((entry) => entry.frontmatter.builtIn === true);

/** True when the slug is the slug of a built-in skill. */
export const isBuiltInSlug = (catalog: SkillCatalog, slug: string): boolean => builtInOf(catalog).some((entry) => entry.slug === slug);

export type SkillRow = typeof skills.$inferSelect;

/** A skill that every agent of a team reads. `builtIn`: Hindsight OS ships it. `always`: the prompt prints its body in every run. */
export type EveryAgentSkill = SkillRow & { builtIn: boolean; always: boolean };

/**
 * The skills that an agent reads beside the skills it holds. This is the 1 definition. The prompt, use_skill, the
 * note router, the rule check, the review text and the skill tools of an agent call it.
 *
 * The first set: each built-in skill. On a slug, the copy of the agent's team wins, so each agent of a team reads
 * 1 copy. A built-in skill always prints only when the shipped file says so. An edit of a copy cannot change that.
 *
 * The second set: each organization skill whose own file says `always: true`. The files are read in 1 query.
 *
 * The log gets an error for each built-in skill with no row that is on: the agent then has no such method, and the
 * start of the server writes the row again. It gets a warning for each organization skill whose file does not parse.
 * Such a skill has no flag.
 */
export async function skillsOfEveryAgent(exec: Executor, companyId: string, teamId: string | null, catalog: SkillCatalog, log: Pick<Logger, "warn" | "error">): Promise<EveryAgentSkill[]> {
  const all = await exec.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.enabled, true), readableBy(teamId)));
  const bySlug = bySlugFor(all);
  const out = new Map<string, EveryAgentSkill>();
  for (const entry of builtInOf(catalog)) {
    const row = bySlug.get(entry.slug);
    if (row) out.set(row.slug, { ...row, builtIn: true, always: entry.frontmatter.always === true });
    else log.error("a built-in skill has no row that is on, so the agent reads no such skill", { companyId, teamId, slug: entry.slug });
  }
  const own = all.filter((row) => row.teamId === null && !out.has(row.slug));
  const files = own.length === 0 ? [] : await exec.select({ skillId: skills.id, body: skillFiles.body }).from(skills).innerJoin(skillFiles, and(eq(skillFiles.versionId, skills.currentVersionId), eq(skillFiles.path, "SKILL.md"))).where(inArray(skills.id, own.map((row) => row.id)));
  for (const file of files) {
    const row = own.find((candidate) => candidate.id === file.skillId)!;
    let always = false;
    try {
      always = parseSkillMarkdown(file.body).frontmatter.always === true;
    } catch {
      log.warn("the frontmatter of a skill does not parse, so no agent reads a flag of it", { skillId: row.id, slug: row.slug });
    }
    // The team's copy of the slug is the one that the team reads, as for a built-in skill.
    if (always) out.set(row.slug, { ...bySlug.get(row.slug)!, builtIn: false, always: true });
  }
  return [...out.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}
