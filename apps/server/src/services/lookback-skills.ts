import { skills as skillRows, type Executor } from "@hindsight-os/db";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { ConflictError } from "../errors";
import type { SkillService } from "./skills";

export const lookbackSkillSlug = "reviewing-a-completed-work-product";
export type LookbackSkills = Pick<SkillService, "entryFor" | "installForAgentsWithin">;

/** Custom functions and functions installed before the pilot need the same review instructions. */
export async function ensureLookbackSkills(tx: Executor, skills: LookbackSkills, companyId: string, teamId: string, agentId: string) {
  const granted = new Set<string>();
  async function grant(slug: string) {
    if (granted.has(slug)) return;
    granted.add(slug);
    const skill = skills.entryFor(slug, null);
    if (!skill) throw new Error(`Missing catalog skill: ${slug}`);
    const [available] = await tx.select({ enabled: skillRows.enabled }).from(skillRows)
      .where(and(eq(skillRows.companyId, companyId), eq(skillRows.slug, slug), or(eq(skillRows.teamId, teamId), isNull(skillRows.teamId))))
      .orderBy(desc(sql`${skillRows.teamId} is not null`)).limit(1);
    if (available?.enabled === false || (skill.frontmatter.builtIn && !available)) {
      throw new ConflictError(`Required lookback skill is missing or disabled: ${slug}`);
    }
    if (skill.frontmatter.builtIn) return;
    for (const required of skill.frontmatter.requires) await grant(required);
    const skillId = await skills.installForAgentsWithin(tx, companyId, teamId, skill, [agentId], null);
    const [installed] = await tx.select({ enabled: skillRows.enabled }).from(skillRows)
      .where(and(eq(skillRows.companyId, companyId), eq(skillRows.id, skillId)));
    if (!installed?.enabled) throw new ConflictError(`Required lookback skill is disabled: ${slug}`);
  }
  await grant(lookbackSkillSlug);
}
