import { eq, inArray } from "drizzle-orm";
import { agents, skillVersions, skills, type Executor } from "@hindsight-os/db";
import type { StageDefinition } from "@hindsight-os/shared";
import type { RuleRow } from "./rules";
import { forwardOf, graphOfPipeline, isTerminal } from "./work-products";

/** One stage in full, without the work product types that use it. */
export type StageInFull = Omit<StageDefinition, "typeKeys">;

/**
 * Each stage of 1 pipeline in full, in the order of the work, with its id. `rules` holds the active rules of the
 * function. A rule with a stage key is on the stage that has the key. `list_stages` and the run prompt read this.
 */
export async function stagesInFullOf(db: Executor, pipelineId: string, rules: ReadonlyArray<Pick<RuleRow, "text" | "stageKey" | "roleKey" | "checkQuestion">>): Promise<Array<{ stageId: string; stage: StageInFull }>> {
  const graph = await graphOfPipeline(db, pipelineId);
  if (!graph) return [];
  const ownerIds = graph.stages.flatMap((stage) => (stage.ownerAgentId ? [stage.ownerAgentId] : []));
  const skillIds = graph.stages.flatMap((stage) => (stage.skillId ? [stage.skillId] : []));
  const owners = ownerIds.length > 0 ? await db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, ownerIds)) : [];
  const stageSkills =
    skillIds.length > 0
      ? await db
          .select({ id: skills.id, slug: skills.slug, name: skills.name, description: skills.description, version: skillVersions.versionNumber })
          .from(skills)
          .leftJoin(skillVersions, eq(skillVersions.id, skills.currentVersionId))
          .where(inArray(skills.id, skillIds))
      : [];
  return graph.stages.map((stage, at) => {
    const owner = owners.find((agent) => agent.id === stage.ownerAgentId);
    const skill = stageSkills.find((row) => row.id === stage.skillId);
    const targets = new Set(graph.edges.filter((edge) => edge.fromStageId === stage.id).map((edge) => edge.toStageId));
    const back = graph.stages.slice(0, at).reverse().find((earlier) => targets.has(earlier.id));
    return {
      stageId: stage.id,
      stage: {
        key: stage.key,
        name: stage.name,
        position: stage.position,
        isLast: isTerminal(graph, stage),
        owner: owner ? { id: owner.id, name: owner.name } : null,
        description: stage.description,
        ...(stage.review ? { review: stage.review } : {}),
        skill: skill ? { slug: skill.slug, name: skill.name, description: skill.description, version: skill.version } : null,
        nextStageKeys: forwardOf(graph, stage.id).map((next) => next.key),
        goesBackTo: back?.key ?? null,
        rules: rules.filter((rule) => rule.stageKey === stage.key).map((rule) => ({ text: rule.text, roleKey: rule.roleKey, checkQuestion: rule.checkQuestion })),
      },
    };
  });
}
