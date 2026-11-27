import { and, eq, isNull, or, type SQL } from "drizzle-orm";
import { agents, skills, type Executor } from "@hindsight-os/db";
import type { CatalogSkill } from "@hindsight-os/skills-catalog";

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
