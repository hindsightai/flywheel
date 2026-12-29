import { authorizeMutation } from "../auth/run-authority";
import { ownerHandoffsByStage } from "./delivery-scope";
import { and, desc, eq, gte, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import { businessFunctions, decisions, deliverableTypes, newId, pipelineStages, pipelines, skills, tasks, workProducts, type Database } from "@hindsightai/db";
import { PERSON_NOTES_PAGE, type AgentStageAdd, type AgentStageRemove, type AgentStageUpdate, type PersonNote, type PersonNoteList, type PersonNotesQuery, type PipelineStagePatch, type StageDefinition, type StageDefinitionList, type TeamRuleList } from "@hindsightai/shared";
import type { AgentPrincipal } from "../auth/current-actor";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findFunction } from "../repos/business-functions";
import { functionsOfItsTeam, leadOfFunction, pipelineIdsOfFunction, scopeOfCall } from "../repos/function-of-task";
import { listActiveRules } from "../repos/rules";
import { stagesInFullOf } from "../repos/stage-definitions";
import { findTask } from "../repos/tasks";
import { forwardOf, graphOfPipeline, isTerminal } from "../repos/work-products";
import type { PersonNotes } from "./person-notes";
import type { PipelineService } from "./pipelines";

/** How a team works, as its agents read it and as its lead changes it: the stages of a function, the rules of the team and the notes of the person. */
export interface TeamSetupDeps {
  db: Database;
  log: Logger;
  pipelines: Pick<PipelineService, "patchStage" | "putTransitionsWithin">;
  notes: Pick<PersonNotes, "readNote">;
}

type FunctionRow = NonNullable<Awaited<ReturnType<typeof findFunction>>>;

const ONLY_THE_LEAD_CHANGES_A_STAGE = "Only the team lead changes a stage. Tell the lead what should change.";
/** A task with one of these statuses is not open. */
const CLOSED = ["done", "cancelled"] as const;
const ONLY_THE_LEAD_CHANGES_THE_FLOW = "Only the team lead adds or removes a stage. Tell the lead what should change.";
const ONLY_THE_LEAD_READS_THE_NOTES = "Only the team lead reads the notes of the boss. Ask the lead what the boss said.";
/** How many rows of `decisions` 1 read takes. The notes of other functions are in the rows too. */
const NOTES_READ_AT_ONCE = 100;

export function createTeamSetupService(deps: TeamSetupDeps) {
  const { db, log } = deps;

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
      const typeKeys = types.filter((type) => type.pipelineId === pipelineId).map((type) => type.key).sort();
      for (const { stageId, stage } of await stagesInFullOf(db, pipelineId, rules)) stages.push({ pipelineId, stageId, definition: { ...stage, typeKeys } });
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

  type StageOfCall = { pipelineId: string; stageId: string; definition: StageDefinition };

  /** The one stage that a key gives, among the stages of the function. `typeKey` chooses when 2 types have the key. */
  function stageWithKey(all: StageOfCall[], stageKey: string, typeKey: string | undefined): StageOfCall {
    const withKey = all.filter((stage) => stage.definition.key === stageKey);
    if (withKey.length === 0) throw new ValidationError(`Your function has no stage ${stageKey}. Its stages: ${all.map((stage) => stage.definition.key).join(", ")}.`, { field: "stageKey", stageKeys: all.map((stage) => stage.definition.key) });
    const matches = typeKey === undefined ? withKey : withKey.filter((stage) => stage.definition.typeKeys.includes(typeKey));
    if (matches.length === 0) throw new ValidationError(`The work product type ${typeKey} has no stage ${stageKey}. Give the typeKey of a type that has it.`, { field: "typeKey", typeKeys: withKey.flatMap((stage) => stage.definition.typeKeys) });
    if (matches.length > 1) throw new ValidationError(`More than 1 work product type has a stage ${stageKey}. Give typeKey.`, { field: "typeKey", typeKeys: matches.flatMap((stage) => stage.definition.typeKeys) });
    return matches[0]!;
  }

  /** The function of a change to the flow, for its lead only. */
  async function functionOfLead(p: AgentPrincipal, given: string | undefined): Promise<FunctionRow> {
    const businessFunctionId = await functionOfCall(p, given);
    if ((await leadOfFunction(db, p.companyId, businessFunctionId)) !== p.agentId) throw new ForbiddenError(ONLY_THE_LEAD_CHANGES_THE_FLOW, { code: "forbidden", businessFunctionId });
    return requireFunction(p.companyId, businessFunctionId);
  }

  return {
    /**
     * `list_stages`: each stage of the function in full, in the order of the work. A function has the stages of each
     * of its work product types. A rule with a stage key is on each stage of the function that has the key.
     */
    async listStages(p: AgentPrincipal, given: string | undefined): Promise<StageDefinitionList> {
      const businessFunctionId = await functionOfCall(p, given);
      const fn = await requireFunction(p.companyId, businessFunctionId);
      const [stages, handoffs] = await Promise.all([stagesOf(p.companyId, fn), ownerHandoffsByStage(db, fn)]);
      return { businessFunctionId, stages: stages.map(({ stageId, definition }) => {
        const ownerHandoffFor = handoffs.get(stageId);
        return ownerHandoffFor ? { ...definition, ownerHandoffFor } : definition;
      }) };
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
      const stage = stageWithKey(await stagesOf(p.companyId, fn), input.stageKey, input.typeKey);
      const patch: PipelineStagePatch = {
        ...(input.review !== undefined ? { review: input.review } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.ownerAgentId !== undefined ? { ownerAgentId: input.ownerAgentId } : {}),
        ...(input.skillSlug !== undefined ? { skillId: input.skillSlug === null ? null : await skillOfSlug(p.companyId, fn.teamId, input.skillSlug) } : {}),
      };
      await deps.pipelines.patchStage(p.companyId, stage.pipelineId, stage.stageId, patch, { expectedDescription: input.expectedDescription, actor: { kind: "agent", id: p.agentId, runId: p.runId }, taskId: p.taskId });
      return (await stagesOf(p.companyId, fn)).find((after) => after.stageId === stage.stageId)!.definition;
    },

    /**
     * `add_stage`: the team lead puts a new stage into the flow, before the stage `beforeStageKey`. Each stage that
     * sent work forward to that stage now sends it to the new stage, and the new stage sends it on. The stages from
     * `beforeStageKey` on move 1 place later. No rule act covers a change of the flow, so the server writes it at once.
     */
    async addStage(p: AgentPrincipal & { runId: string }, input: AgentStageAdd): Promise<StageDefinition> {
      const fn = await functionOfLead(p, input.businessFunctionId);
      const before = stageWithKey(await stagesOf(p.companyId, fn), input.beforeStageKey, input.typeKey);
      if (input.ownerAgentId !== null && !(await findAgent(db, p.companyId, input.ownerAgentId))) throw new NotFoundError("Agent not found. Give the id of an agent of this organization as the owner.", { field: "ownerAgentId", agentId: input.ownerAgentId });
      const skillId = input.skillSlug === null ? null : await skillOfSlug(p.companyId, fn.teamId, input.skillSlug);
      const stageId = newId();
      try {
        await db.transaction(async (tx) => {
          await authorizeMutation(tx, p, { companyId: p.companyId, functionIds: [fn.id] });
        if (await leadOfFunction(tx, p.companyId, fn.id) !== p.agentId) throw new ForbiddenError(ONLY_THE_LEAD_CHANGES_THE_FLOW);
          // The lock keeps 2 changes of one flow apart.
          await tx.select({ id: pipelines.id }).from(pipelines).where(eq(pipelines.id, before.pipelineId)).for("update");
          const graph = (await graphOfPipeline(tx, before.pipelineId))!;
          const at = graph.stages.find((stage) => stage.id === before.stageId)!;
          const earlier = new Set(graph.stages.slice(0, graph.stages.indexOf(at)).map((stage) => stage.id));
          await tx.update(pipelineStages).set({ position: sql`${pipelineStages.position} + 1`, updatedAt: new Date() }).where(and(eq(pipelineStages.pipelineId, before.pipelineId), gte(pipelineStages.position, at.position)));
          await tx.insert(pipelineStages).values({ id: stageId, companyId: p.companyId, pipelineId: before.pipelineId, key: input.key, name: input.name, description: input.description, position: at.position, ownerAgentId: input.ownerAgentId, isTerminal: false, slaMinutes: null, skillId });
          // A flow with no transition at all orders its stages by position alone, so it gets no transition here.
          if (graph.edges.length === 0) return;
          const edges = graph.edges.map((edge) => (edge.toStageId === at.id && earlier.has(edge.fromStageId) ? { fromStageId: edge.fromStageId, toStageId: stageId } : edge));
          await deps.pipelines.putTransitionsWithin(tx, p.companyId, before.pipelineId, [...edges, { fromStageId: stageId, toStageId: at.id }]);
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError(`Your flow already has a stage ${input.key}. Give another key.`, { field: "key" });
        throw err;
      }
      log.info("the lead added a stage", { companyId: p.companyId, businessFunctionId: fn.id, agentId: p.agentId, stageKey: input.key, beforeStageKey: input.beforeStageKey, reason: input.reason });
      return (await stagesOf(p.companyId, fn)).find((after) => after.stageId === stageId)!.definition;
    },

    /**
     * `remove_stage`: the team lead takes a stage out of the flow. Each stage that sent work forward to it now sends
     * the work to the stages that followed it. The server refuses while open work is in the stage or waits for it, and
     * it refuses the last stage, because the work finishes there.
     */
    async removeStage(p: AgentPrincipal & { runId: string }, input: AgentStageRemove): Promise<StageDefinitionList> {
      const fn = await functionOfLead(p, input.businessFunctionId);
      const stage = stageWithKey(await stagesOf(p.companyId, fn), input.stageKey, input.typeKey);
      await db.transaction(async (tx) => {
        await authorizeMutation(tx, p, { companyId: p.companyId, functionIds: [fn.id] });
        if (await leadOfFunction(tx, p.companyId, fn.id) !== p.agentId) throw new ForbiddenError(ONLY_THE_LEAD_CHANGES_THE_FLOW);
        await tx.select({ id: pipelines.id }).from(pipelines).where(eq(pipelines.id, stage.pipelineId)).for("update");
        const graph = (await graphOfPipeline(tx, stage.pipelineId))!;
        const row = graph.stages.find((candidate) => candidate.id === stage.stageId)!;
        if (isTerminal(graph, row)) throw new ConflictError(`${row.name} is the last stage of the flow. The work finishes there, so the flow keeps it. To change what the stage does, use update_stage.`, { field: "stageKey", code: "last_stage" });
        if (graph.stages.length <= 2) throw new ConflictError(`${row.name} is the only stage before the last one. A flow needs a stage where the work is done. Add the new stage with add_stage first, then remove this one.`, { field: "stageKey", code: "only_stage" });
        const inStage = await tx.select({ id: workProducts.id }).from(workProducts).where(and(eq(workProducts.companyId, p.companyId), eq(workProducts.stageId, row.id), isNull(workProducts.sentOutAt), isNull(workProducts.closedAt)));
        if (inStage.length > 0) throw new ConflictError(`${inStage.length} open work ${inStage.length === 1 ? "product is" : "products are"} in ${row.name}. Move each one to another stage with move_work_product, or stop it with stop_work_product. Then remove the stage.`, { field: "stageKey", code: "open_work", workProductIds: inStage.map((work) => work.id) });
        const waiting = await tx.select({ identifier: tasks.identifier }).from(tasks).where(and(eq(tasks.companyId, p.companyId), eq(tasks.workProductStageId, row.id), notInArray(tasks.status, [...CLOSED])));
        if (waiting.length > 0) throw new ConflictError(`${waiting.length} open ${waiting.length === 1 ? "task was" : "tasks were"} written for ${row.name}: ${waiting.map((task) => task.identifier).join(", ")}. Finish or cancel each one. Then remove the stage.`, { field: "stageKey", code: "open_tasks" });
        const earlier = new Set(graph.stages.slice(0, graph.stages.indexOf(row)).map((candidate) => candidate.id));
        const from = graph.edges.filter((edge) => edge.toStageId === row.id && earlier.has(edge.fromStageId)).map((edge) => edge.fromStageId);
        const to = forwardOf(graph, row.id).map((next) => next.id);
        const kept = graph.edges.filter((edge) => edge.fromStageId !== row.id && edge.toStageId !== row.id);
        const joined = from.flatMap((fromStageId) => to.map((toStageId) => ({ fromStageId, toStageId }))).filter((edge) => !kept.some((other) => other.fromStageId === edge.fromStageId && other.toStageId === edge.toStageId));
        await tx.delete(pipelineStages).where(and(eq(pipelineStages.companyId, p.companyId), inArray(pipelineStages.id, [row.id])));
        if (graph.edges.length > 0) await deps.pipelines.putTransitionsWithin(tx, p.companyId, stage.pipelineId, [...kept, ...joined]);
      });
      log.info("the lead removed a stage", { companyId: p.companyId, businessFunctionId: fn.id, agentId: p.agentId, stageKey: input.stageKey, reason: input.reason });
      return { businessFunctionId: fn.id, stages: (await stagesOf(p.companyId, fn)).map((after) => after.definition) };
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
              before ? sql`(${decisions.createdAt}, ${decisions.id}) < (select c.created_at, c.id from flywheel.decisions c where c.id = ${before})` : undefined,
              // A note that the server sorts 2 times has 2 rows. The newest row is the answer.
              sql`not exists (select 1 from flywheel.decisions n where n.company_id = ${decisions.companyId} and n.decision = 'd1' and n.subject_ref = ${decisions.subjectRef} and (n.created_at, n.id) > (${decisions.createdAt}, ${decisions.id}))`,
            ),
          )
          .orderBy(desc(decisions.createdAt), desc(decisions.id))
          .limit(NOTES_READ_AT_ONCE);
        for (const row of rows) {
          before = row.id;
          const note = await deps.notes.readNote({ companyId: p.companyId, sourceId: row.sourceId! }).catch(() => null);
          if (note?.businessFunctionId !== businessFunctionId) continue;
          const [on, [opened]] = await Promise.all([
            note.taskId ? findTask(db, p.companyId, note.taskId) : null,
            db.select({ identifier: tasks.identifier, status: tasks.status, resolution: tasks.resolution }).from(tasks).where(and(eq(tasks.companyId, p.companyId), eq(tasks.noteSourceId, note.sourceId))).limit(1),
          ]);
          if (!on && !note.inboxSubject) continue;
          items.push({
            at: note.at.toISOString(),
            task: on ? { identifier: on.identifier, title: on.title } : { identifier: "Inbox", title: note.inboxSubject! },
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
