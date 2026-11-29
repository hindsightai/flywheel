import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { agents, businessFunctions, decisions, deliverableTypes, skillVersions, skills, tasks, type Database } from "@hindsight-os/db";
import { PERSON_NOTES_PAGE, type AgentStageUpdate, type PersonNote, type PersonNoteList, type PersonNotesQuery, type PipelineStagePatch, type StageDefinition, type StageDefinitionList, type TeamRuleList } from "@hindsight-os/shared";
import type { AgentPrincipal } from "../auth/current-actor";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import { findFunction } from "../repos/business-functions";
import { functionsOfItsTeam, leadOfFunction, pipelineIdsOfFunction, scopeOfCall } from "../repos/function-of-task";
import { listActiveRules } from "../repos/rules";
import { findTask } from "../repos/tasks";
import { forwardOf, graphOfPipeline, isTerminal } from "../repos/work-products";
import type { PersonNotes } from "./person-notes";
import type { PipelineService } from "./pipelines";

/** How a team works, as its agents read it and as its lead changes it: the stages of a function, the rules of the team and the notes of the person. */
export interface TeamSetupDeps {
  db: Database;
  pipelines: Pick<PipelineService, "patchStage">;
  notes: Pick<PersonNotes, "readNote">;
}

type FunctionRow = NonNullable<Awaited<ReturnType<typeof findFunction>>>;

const ONLY_THE_LEAD_CHANGES_A_STAGE = "Only the team lead changes a stage. Tell the lead what should change.";
const ONLY_THE_LEAD_READS_THE_NOTES = "Only the team lead reads the notes of the person. Ask the lead what the person said.";
/** How many rows of `decisions` 1 read takes. The notes of other functions are in the rows too. */
const NOTES_READ_AT_ONCE = 100;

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

  /** Each stage of each pipeline of the function, in the order of the work, with the ids that a change needs. */
  async function stagesOf(companyId: string, fn: FunctionRow): Promise<Array<{ pipelineId: string; stageId: string; definition: StageDefinition }>> {
    const [types, rules] = await Promise.all([
      db.select({ key: deliverableTypes.key, pipelineId: deliverableTypes.pipelineId }).from(deliverableTypes).where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, fn.id))),
      listActiveRules(db, companyId, [fn.id]),
    ]);
    const stages: Array<{ pipelineId: string; stageId: string; definition: StageDefinition }> = [];
    const pipelineIds = new Set([...(await pipelineIdsOfFunction(db, companyId, fn)), ...types.flatMap((type) => (type.pipelineId ? [type.pipelineId] : []))]);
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
          pipelineId,
          stageId: stage.id,
          definition: {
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
          },
        });
      });
    }
    return stages;
  }

  async function requireFunction(companyId: string, businessFunctionId: string): Promise<FunctionRow> {
    const fn = await findFunction(db, companyId, businessFunctionId);
    if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId });
    return fn;
  }

  /** The skill that a slug gives a stage of this team: the skill of the team, else the skill of the organization. */
  async function skillOfSlug(companyId: string, teamId: string, slug: string): Promise<string> {
    const rows = await db.select({ id: skills.id, teamId: skills.teamId }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.slug, slug), or(eq(skills.teamId, teamId), isNull(skills.teamId))));
    const found = rows.find((row) => row.teamId === teamId) ?? rows[0];
    if (!found) throw new NotFoundError(`Your team has no skill called ${slug}. To see the skills of your team, use list_skills.`, { field: "skillSlug", slug });
    return found.id;
  }

  return {
    /**
     * `list_stages`: each stage of the function in full, in the order of the work. A function has the stages of each
     * of its work product types. A rule with a stage key is on each stage of the function that has the key.
     */
    async listStages(p: AgentPrincipal, given: string | undefined): Promise<StageDefinitionList> {
      const businessFunctionId = await functionOfCall(p, given);
      const stages = await stagesOf(p.companyId, await requireFunction(p.companyId, businessFunctionId));
      return { businessFunctionId, stages: stages.map((stage) => stage.definition) };
    },

    /**
     * `update_stage`: the team lead changes the description, the owner or the skill of 1 stage. The change goes
     * through `patchStage`, so it gets the checks of a change by a person, and the same row in `stage_changes`.
     * No guardrail act covers a stage change, so the server writes it at once.
     */
    async updateStage(p: AgentPrincipal & { runId: string }, input: AgentStageUpdate): Promise<StageDefinition> {
      const businessFunctionId = await functionOfCall(p, input.businessFunctionId);
      if ((await leadOfFunction(db, p.companyId, businessFunctionId)) !== p.agentId) throw new ForbiddenError(ONLY_THE_LEAD_CHANGES_A_STAGE, { code: "forbidden", businessFunctionId });
      const fn = await requireFunction(p.companyId, businessFunctionId);
      const all = await stagesOf(p.companyId, fn);
      const withKey = all.filter((stage) => stage.definition.key === input.stageKey);
      if (withKey.length === 0) throw new ValidationError(`Your function has no stage ${input.stageKey}. Its stages: ${all.map((stage) => stage.definition.key).join(", ")}.`, { field: "stageKey", stageKeys: all.map((stage) => stage.definition.key) });
      const matches = input.typeKey === undefined ? withKey : withKey.filter((stage) => stage.definition.typeKeys.includes(input.typeKey!));
      if (matches.length === 0) throw new ValidationError(`The work product type ${input.typeKey} has no stage ${input.stageKey}. Give the typeKey of a type that has it.`, { field: "typeKey", typeKeys: withKey.flatMap((stage) => stage.definition.typeKeys) });
      if (matches.length > 1) throw new ValidationError(`More than 1 work product type has a stage ${input.stageKey}. Give typeKey.`, { field: "typeKey", typeKeys: matches.flatMap((stage) => stage.definition.typeKeys) });
      const stage = matches[0]!;
      const patch: PipelineStagePatch = {
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.ownerAgentId !== undefined ? { ownerAgentId: input.ownerAgentId } : {}),
        ...(input.skillSlug !== undefined ? { skillId: input.skillSlug === null ? null : await skillOfSlug(p.companyId, fn.teamId, input.skillSlug) } : {}),
      };
      await deps.pipelines.patchStage(p.companyId, stage.pipelineId, stage.stageId, patch, { actor: { kind: "agent", id: p.agentId }, taskId: p.taskId });
      return (await stagesOf(p.companyId, fn)).find((after) => after.stageId === stage.stageId)!.definition;
    },

    /**
     * `list_rules`: each active rule that binds the team of the agent, oldest first. The list has the rules of the
     * organization and the rules of each function of the team. An agent on no team gets the rules of the organization.
     */
    async listRules(p: AgentPrincipal): Promise<TeamRuleList> {
      const agent = await findAgent(db, p.companyId, p.agentId);
      const functions = agent?.teamId ? await db.select({ id: businessFunctions.id, name: businessFunctions.name }).from(businessFunctions).where(and(eq(businessFunctions.companyId, p.companyId), eq(businessFunctions.teamId, agent.teamId))) : [];
      const rows = await listActiveRules(db, p.companyId, functions.map((fn) => fn.id));
      return {
        items: rows.map((row) => ({
          text: row.text,
          businessFunction: functions.find((fn) => fn.id === row.businessFunctionId) ?? null,
          stageKey: row.stageKey,
          roleKey: row.roleKey,
          checkQuestion: row.checkQuestion,
          source: row.source,
          act: row.act,
          effect: row.act || row.tool ? row.effect : null,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },

    /**
     * `list_notes_of_the_person`: the notes that the person wrote for the function, newest first. Only the team lead
     * reads them. Each sorted note has a row in `decisions`, with the source id of the note as its subject. That row
     * has no function, so the server reads each note of the organization with `readNote`, which gives the function,
     * and keeps the notes of this function. A note that `readNote` cannot read is left out.
     */
    async listNotes(p: AgentPrincipal, query: PersonNotesQuery): Promise<PersonNoteList> {
      const businessFunctionId = await functionOfCall(p, query.businessFunctionId);
      if ((await leadOfFunction(db, p.companyId, businessFunctionId)) !== p.agentId) throw new ForbiddenError(ONLY_THE_LEAD_READS_THE_NOTES, { code: "forbidden", businessFunctionId });
      if (query.before) {
        const [cursor] = await db.select({ id: decisions.id }).from(decisions).where(and(eq(decisions.companyId, p.companyId), eq(decisions.id, query.before))).limit(1);
        if (!cursor) throw new ValidationError("No note has that cursor. Give the nextBefore of the answer before, or leave before out.", { field: "before" });
      }
      const items: PersonNote[] = [];
      let before = query.before ?? null;
      for (;;) {
        const rows = await db
          .select({ id: decisions.id, sourceId: decisions.subjectRef, answer: decisions.answer, confidence: decisions.confidence })
          .from(decisions)
          .where(
            and(
              eq(decisions.companyId, p.companyId),
              eq(decisions.decision, "d1"),
              isNotNull(decisions.subjectRef),
              before ? sql`(${decisions.createdAt}, ${decisions.id}) < (select c.created_at, c.id from hindsight_os.decisions c where c.id = ${before})` : undefined,
              // A note that the server sorts 2 times has 2 rows. The newest row is the answer.
              sql`not exists (select 1 from hindsight_os.decisions n where n.company_id = ${decisions.companyId} and n.decision = 'd1' and n.subject_ref = ${decisions.subjectRef} and (n.created_at, n.id) > (${decisions.createdAt}, ${decisions.id}))`,
            ),
          )
          .orderBy(desc(decisions.createdAt), desc(decisions.id))
          .limit(NOTES_READ_AT_ONCE);
        for (const row of rows) {
          before = row.id;
          const note = await deps.notes.readNote({ companyId: p.companyId, sourceId: row.sourceId! }).catch(() => null);
          if (note?.businessFunctionId !== businessFunctionId) continue;
          const [on, [opened]] = await Promise.all([
            findTask(db, p.companyId, note.taskId),
            db.select({ identifier: tasks.identifier, status: tasks.status, resolution: tasks.resolution }).from(tasks).where(and(eq(tasks.companyId, p.companyId), eq(tasks.noteSourceId, note.sourceId))).limit(1),
          ]);
          if (!on) continue;
          items.push({
            at: note.at.toISOString(),
            task: { identifier: on.identifier, title: on.title },
            text: note.text,
            answer: row.answer,
            confidence: row.confidence,
            leadTask: opened ? { identifier: opened.identifier, status: opened.status, resolution: opened.status === "done" ? opened.resolution : null } : null,
          });
          if (items.length === PERSON_NOTES_PAGE) return { items, nextBefore: row.id };
        }
        if (rows.length < NOTES_READ_AT_ONCE) return { items, nextBefore: null };
      }
    },
  };
}

export type TeamSetupService = ReturnType<typeof createTeamSetupService>;
