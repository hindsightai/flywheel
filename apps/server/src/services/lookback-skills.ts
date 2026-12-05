import type { Executor } from "@hindsight-os/db";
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
    if (skill.frontmatter.builtIn) return;
    for (const required of skill.frontmatter.requires) await grant(required);
    await skills.installForAgentsWithin(tx, companyId, teamId, skill, [agentId], null);
  }
  await grant(lookbackSkillSlug);
}
