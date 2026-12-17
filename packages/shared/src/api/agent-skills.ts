import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { ReasonLinkFields } from "./reason-link";
import { TaskInteraction } from "./interactions";
import { Skill, SkillFile, SkillVersionSummary } from "./skills";

/** Part C1: the skills of the agent's team, each with its version and the agents that have it. */
export const TeamSkillList = z.object({ items: z.array(Skill) }).meta({ id: "TeamSkillList" });
export type TeamSkillList = z.infer<typeof TeamSkillList>;

/** One file of a skill with no text: its path and the number of characters of its text. */
export const SkillFileSize = z.object({ path: z.string(), characters: z.number().int().min(0) }).meta({ id: "SkillFileSize" });
export type SkillFileSize = z.infer<typeof SkillFileSize>;

/** A skill with the agents that have it and its versions. It carries no text of a file. */
const TeamSkill = Skill.extend({ agentIds: z.array(Id), versions: z.array(SkillVersionSummary) });

/**
 * `get_skill` with no path: one skill of the agent's team at one version. `versionNumber` names that version.
 * `file` is `SKILL.md`. `otherFiles` gives the path and the size of each other file, and the agent reads one of
 * them with `path`. The answer never carries every file, because the harness of an agent refuses a large result.
 */
export const TeamSkillRead = TeamSkill.extend({ versionNumber: z.number().int().positive(), file: SkillFile, otherFiles: z.array(SkillFileSize) }).meta({ id: "TeamSkillRead" });
export type TeamSkillRead = z.infer<typeof TeamSkillRead>;

/** `get_skill` with a path: that one file of the skill, at the version named. */
export const TeamSkillFileRead = z.object({ slug: Slug, versionNumber: z.number().int().positive(), file: SkillFile }).meta({ id: "TeamSkillFileRead" });
export type TeamSkillFileRead = z.infer<typeof TeamSkillFileRead>;

export const TeamSkillReadQuery = z.object({ catalogReview: z.enum(["base", "incoming"]).optional(), version: z.coerce.number().int().positive().optional(), path: z.string().min(1).max(200).optional() });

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
    reviewVersion: z.number().int().positive().optional(),
    /** PRD 4.11: the hypothesis, goal or test the change names as its reason. */
    ...ReasonLinkFields,
  })
  .meta({ id: "AgentSkillWrite" });
export type AgentSkillWrite = z.infer<typeof AgentSkillWrite>;

/**
 * An agent changes 1 part of 1 file of a skill of its team, as a new version. `replace` puts `text` in place of
 * `find`, which must match exactly 1 place in the file, or in place of the whole file when `find` is left out.
 * `append` puts `text` under the file, after 1 empty line. The reason is the summary of the version.
 */
export const AgentSkillEdit = z
  .object({
    file: z.string().min(1).max(200),
    mode: z.enum(["replace", "append"]),
    find: z.string().min(1).max(200_000).optional(),
    text: z.string().max(200_000),
    reason: z.string().trim().min(1).max(500),
    reviewVersion: z.number().int().positive().optional(),
    ...ReasonLinkFields,
  })
  .meta({ id: "AgentSkillEdit" });
export type AgentSkillEdit = z.infer<typeof AgentSkillEdit>;

/** The skill in the answer of `write_skill`: the path and the size of each file, and no text of a file. */
export const TeamSkillWritten = TeamSkill.extend({ files: z.array(SkillFileSize) }).meta({ id: "TeamSkillWritten" });
export type TeamSkillWritten = z.infer<typeof TeamSkillWritten>;

/**
 * What `write_skill` answers. With no rule, `skill` is the skill after the write, and `request` is null. When a rule
 * holds the change, `skill` is the skill as it is now, or null for a new skill. `request` names the approval the
 * person decides and its task, and `message` says what the agent does next. The answer carries no text of a file:
 * the agent sent the files, and the request of a held change holds them twice.
 */
export const AgentSkillWriteResult = z
  .object({
    skill: TeamSkillWritten.nullable(),
    request: TaskInteraction.pick({ id: true, taskId: true, status: true, title: true }).nullable(),
    message: z.string().nullable(),
  })
  .meta({ id: "AgentSkillWriteResult" });
export type AgentSkillWriteResult = z.infer<typeof AgentSkillWriteResult>;
