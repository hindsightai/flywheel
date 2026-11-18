import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { ReasonLinkFields } from "./reason-link";
import { TaskInteraction } from "./interactions";
import { Skill, SkillDetail, SkillFile } from "./skills";

/** Part C1: the skills of the agent's team, each with its version and the agents that have it. */
export const TeamSkillList = z.object({ items: z.array(Skill) }).meta({ id: "TeamSkillList" });
export type TeamSkillList = z.infer<typeof TeamSkillList>;

/** Part C1: one skill of the agent's team, with the files of one version. `versionNumber` names that version. */
export const TeamSkillRead = SkillDetail.extend({ versionNumber: z.number().int().positive() }).meta({ id: "TeamSkillRead" });
export type TeamSkillRead = z.infer<typeof TeamSkillRead>;

export const TeamSkillReadQuery = z.object({ version: z.coerce.number().int().positive().optional() });

/**
 * Part C1: an agent writes a new skill of its team, or a new version of one.
 *
 * The slug is the frontmatter's name in `SKILL.md`. `agentIds` is the set of agents of the team that get the skill.
 * Leave it out to keep the set. A new skill with no `agentIds` goes to the agent that writes it. The reason is
 * required: it cites the findings behind the change, and it is the summary of the version.
 */
export const AgentSkillWrite = z
  .object({
    slug: Slug,
    files: z.array(SkillFile).min(1).max(100),
    agentIds: z.array(Id).max(500).optional(),
    reason: z.string().trim().min(1).max(500),
    /** PRD 4.11: the hypothesis, goal or test the change names as its reason. */
    ...ReasonLinkFields,
  })
  .meta({ id: "AgentSkillWrite" });
export type AgentSkillWrite = z.infer<typeof AgentSkillWrite>;

/**
 * What `write_skill` answers. With no rule, `skill` is the skill after the write, and `request` is null. When a rule
 * holds the change, `skill` is the skill as it is now, or null for a new skill. `request` is the approval the person
 * decides, and `message` says what the agent does next.
 */
export const AgentSkillWriteResult = z
  .object({ skill: SkillDetail.nullable(), request: TaskInteraction.nullable(), message: z.string().nullable() })
  .meta({ id: "AgentSkillWriteResult" });
export type AgentSkillWriteResult = z.infer<typeof AgentSkillWriteResult>;
