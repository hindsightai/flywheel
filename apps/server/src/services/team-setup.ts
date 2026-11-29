import { and, eq, inArray } from "drizzle-orm";
import { agents, deliverableTypes, skillVersions, skills, type Database } from "@hindsight-os/db";
import type { StageDefinition, StageDefinitionList } from "@hindsight-os/shared";
import type { AgentPrincipal } from "../auth/current-actor";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { findFunction } from "../repos/business-functions";
import { functionsOfItsTeam, pipelineIdsOfFunction, scopeOfCall } from "../repos/function-of-task";
import { listActiveRules } from "../repos/rules";
import { forwardOf, graphOfPipeline, isTerminal } from "../repos/work-products";

/** How a team works, as its agents read it: the stages of a function in full. */
export interface TeamSetupDeps {
  db: Database;
}

export function createTeamSetupService(deps: TeamSetupDeps) {
  const { db } = deps;

  /**
   * The function of a call. A function that the agent gives must be one that the agent works for. With none, the
   * function of the run's task, else the only function of the agent.
   */
  async function functionOfCall(p: AgentPrincipal, given: string | undefined): Promise<string> {
    if (given) {
      if (!(await functionsOfItsTeam(db, p.companyId, p.agentId)).includes(given)) throw new ForbiddenError("That business function belongs to another team.", { code: "forbidden", functionId: given });
      return given;
    }
    const scope = await scopeOfCall(db, p.companyId, { agentId: p.agentId, taskId: p.taskId });
    if (!scope.businessFunctionId) throw new ValidationError("Give businessFunctionId. You work for more than 1 business function, or for none.", { field: "businessFunctionId", businessFunctionIds: scope.functionIds });
    return scope.businessFunctionId;
  }

  return {
    /**
     * `list_stages`: each stage of the function in full, in the order of the work. A function has the stages of each
     * of its work product types. A rule with a stage key is on each stage of the function that has the key.
     */
    async listStages(p: AgentPrincipal, given: string | undefined): Promise<StageDefinitionList> {
      const businessFunctionId = await functionOfCall(p, given);
      const fn = await findFunction(db, p.companyId, businessFunctionId);
      if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId });
      const [types, rules] = await Promise.all([
        db.select({ key: deliverableTypes.key, pipelineId: deliverableTypes.pipelineId }).from(deliverableTypes).where(and(eq(deliverableTypes.companyId, p.companyId), eq(deliverableTypes.businessFunctionId, businessFunctionId))),
        listActiveRules(db, p.companyId, [businessFunctionId]),
      ]);
      const stages: StageDefinition[] = [];
      const pipelineIds = new Set([...(await pipelineIdsOfFunction(db, p.companyId, fn)), ...types.flatMap((type) => (type.pipelineId ? [type.pipelineId] : []))]);
      for (const pipelineId of pipelineIds) {
        const graph = await graphOfPipeline(db, pipelineId);
        if (!graph) continue;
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
        const typeKeys = types.filter((type) => type.pipelineId === pipelineId).map((type) => type.key).sort();
        graph.stages.forEach((stage, at) => {
          const owner = owners.find((agent) => agent.id === stage.ownerAgentId);
          const skill = stageSkills.find((row) => row.id === stage.skillId);
          const targets = new Set(graph.edges.filter((edge) => edge.fromStageId === stage.id).map((edge) => edge.toStageId));
          const back = graph.stages.slice(0, at).reverse().find((earlier) => targets.has(earlier.id));
          stages.push({
            key: stage.key,
            name: stage.name,
            position: stage.position,
            isLast: isTerminal(graph, stage),
            typeKeys,
            owner: owner ? { id: owner.id, name: owner.name } : null,
            description: stage.description,
            skill: skill ? { slug: skill.slug, name: skill.name, description: skill.description, version: skill.version } : null,
            nextStageKeys: forwardOf(graph, stage.id).map((next) => next.key),
            goesBackTo: back?.key ?? null,
            rules: rules.filter((rule) => rule.stageKey === stage.key).map((rule) => ({ text: rule.text, roleKey: rule.roleKey, checkQuestion: rule.checkQuestion })),
          });
        });
      }
      return { businessFunctionId, stages };
    },
  };
}

export type TeamSetupService = ReturnType<typeof createTeamSetupService>;
