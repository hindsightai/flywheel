import { authorizeMutation } from "../auth/run-authority";
import { openWorkSql } from "../repos/work-outcomes";
import { acceptedStageOverview } from "./catalog-stage-overviews";
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { agents, newId, pipelineStages, pipelineTransitions, pipelines, skills, stageChanges, tasks, workProducts, type Database, type Executor, type StageChangeField } from "@hindsightai/db";
import type {
  Actor,
  IntakeField,
  Pipeline,
  PipelineCreate,
  PipelineHealth,
  PipelinePatch,
  PipelineStage,
  PipelineStageCreate,
  PipelineStagePatch,
  PipelineTransition,
} from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { functionOfPipeline } from "../repos/function-of-task";
import { isBuiltInSlug, type SkillCatalog } from "../repos/skill-scope";

/**
 * A function's stages and the moves between them.
 *
 * The rows keep the name pipeline. A work product holds its stage, and the work products service moves it along
 * an edge and starts the task of the stage's owner. This service edits the stages and the edges, and counts the open
 * work products in each.
 */

export interface PipelineServiceDeps {
  db: Database;
  /** The shipped skills. A stage takes no skill with the slug of a built-in skill. */
  skillCatalog: SkillCatalog;
  now?: () => Date;
}

type PipelineRow = typeof pipelines.$inferSelect;

/** A work product that went out or closed is not in a stage's count. */
const stillOpen = () => and(isNull(workProducts.sentOutAt), isNull(workProducts.closedAt));

/** Who changes a stage. The team lead also gives the task of its run, and the change keeps the note of the person behind that task. */
export interface StageChangeBy {
  actor: Actor & { runId?: string | undefined };
  taskId?: string | null;
  expectedDescription?: string | undefined;
}

/** A stage as server code creates it. Only server code gives `skillId`: the route of a person sets a stage's skill with a patch, which checks it. */
export type StageToCreate = PipelineStageCreate & { skillId?: string | null; catalogOverview?: typeof pipelineStages.$inferSelect.catalogOverview };

export function createPipelineService(deps: PipelineServiceDeps) {
  const { db, skillCatalog } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  // ---- pipelines ----

  async function stagesOf(companyId: string, pipelineIds: string[]): Promise<Map<string, PipelineStage[]>> {
    const byPipeline = new Map<string, PipelineStage[]>();
    if (pipelineIds.length === 0) return byPipeline;
    const rows = await db.select().from(pipelineStages).where(inArray(pipelineStages.pipelineId, pipelineIds)).orderBy(asc(pipelineStages.position), asc(pipelineStages.key));
    const counts = await db
      .select({ stageId: workProducts.stageId, n: sql<number>`count(*)::int` })
      .from(workProducts)
      .where(and(eq(workProducts.companyId, companyId), isNotNull(workProducts.stageId), openWorkSql()))
      .groupBy(workProducts.stageId);
    const openIn = new Map(counts.map((row) => [row.stageId, Number(row.n)]));
    const owners = await db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
    const ownerName = new Map(owners.map((row) => [row.id, row.name]));
    for (const row of rows) {
      const stage: PipelineStage = {
        id: row.id,
        key: row.key,
        name: row.name,
        description: row.description,
        position: row.position,
        ownerAgentId: row.ownerAgentId,
        ownerAgentName: row.ownerAgentId ? (ownerName.get(row.ownerAgentId) ?? null) : null,
        isTerminal: row.isTerminal,
        ...(row.review ? { review: row.review } : {}),
        slaMinutes: row.slaMinutes,
        skillId: row.skillId,
        openCount: openIn.get(row.id) ?? 0,
      };
      byPipeline.set(row.pipelineId, [...(byPipeline.get(row.pipelineId) ?? []), stage]);
    }
    return byPipeline;
  }

  async function assemblePipelines(companyId: string, rows: PipelineRow[]): Promise<Pipeline[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const stages = await stagesOf(companyId, ids);
    const edges = await db.select().from(pipelineTransitions).where(inArray(pipelineTransitions.pipelineId, ids));
    const openCounts = await db
      .select({ pipelineId: pipelineStages.pipelineId, n: sql<number>`count(*)::int` })
      .from(workProducts)
      .innerJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
      .where(and(eq(workProducts.companyId, companyId), inArray(pipelineStages.pipelineId, ids), openWorkSql()))
      .groupBy(pipelineStages.pipelineId);
    const openOf = new Map(openCounts.map((row) => [row.pipelineId, Number(row.n)]));
    return rows.map((row) => ({
      id: row.id,
      key: row.key,
      name: row.name,
      description: row.description,
      enabled: row.enabled,
      intakeForm: (row.intakeForm as IntakeField[] | null) ?? [],
      stages: stages.get(row.id) ?? [],
      transitions: edges.filter((edge) => edge.pipelineId === row.id).map((edge) => ({ fromStageId: edge.fromStageId, toStageId: edge.toStageId })),
      openTaskCount: openOf.get(row.id) ?? 0,
      createdBy: row.createdByKind && row.createdById ? ({ kind: row.createdByKind, id: row.createdById } as Actor) : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  /**
   * Spec §6.7: a stage names a skill of its team or of the organization. A stage has no team of its own. Its team is
   * the team of its pipeline's function. Two links name that function: the pipeline's `businessFunctionId`, which a
   * solution sets, and the function's `pipelineId`, which a function made by hand sets. With no function, only an
   * organization skill fits.
   */
  async function requireStageSkill(tx: Executor, companyId: string, pipelineId: string, skillId: string): Promise<void> {
    const fn = await functionOfPipeline(tx, companyId, pipelineId);
    const teamId = fn?.teamId ?? null;
    const [skill] = await tx
      .select({ id: skills.id, slug: skills.slug, enabled: skills.enabled })
      .from(skills)
      .where(and(eq(skills.companyId, companyId), eq(skills.id, skillId), teamId === null ? isNull(skills.teamId) : or(isNull(skills.teamId), eq(skills.teamId, teamId))))
      .limit(1);
    if (!skill) {
      throw new ValidationError(teamId === null ? "This stage has no team, so it can use only a skill of the organization" : "A stage can use only a skill of its team or of the organization", { field: "skillId" });
    }
    // Every agent reads each built-in skill in every run. A stage with one gives its tasks no method of their own.
    if (isBuiltInSlug(skillCatalog, skill.slug)) throw new ConflictError(`${skill.slug} is a built-in skill. Every agent reads it in every run. Give the stage a skill for the work of this stage.`, { code: "built_in_skill", field: "skillId", skillId: skill.id });
    // The run of a stage task loads only a skill that is on. A skill that is off would give the stage no method.
    if (!skill.enabled) throw new ValidationError("This skill is turned off. Turn it on, or give the stage another skill.", { field: "skillId" });
  }

  /**
   * The executor every read below takes.
   *
   * It defaults to `db`, which is what every caller outside a transaction wants. A caller that is mid
   * transaction passes its own `tx`, because a pipeline created a line earlier is not visible through `db`.
   * P2 added that caller: picking a solution makes the pipeline, the function and the first tasks on one
   * transaction.
   */
  async function loadPipelineRow(companyId: string, pipelineId: string, on: Executor = db): Promise<PipelineRow> {
    const [row] = await on.select().from(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId))).limit(1);
    if (!row) throw new NotFoundError("Pipeline not found", { pipelineId });
    return row;
  }

  async function onePipeline(companyId: string, pipelineId: string): Promise<Pipeline> {
    const assembled = await assemblePipelines(companyId, [await loadPipelineRow(companyId, pipelineId)]);
    const found = assembled[0];
    if (!found) throw new NotFoundError("Pipeline not found", { pipelineId });
    return found;
  }

  /**
   * A pipeline and its stages, on the caller's transaction.
   *
   * P2: picking a solution makes the pipeline, the function, the agents and the first tasks together, and
   * a stage's owner is an agent hired a few lines earlier. So the write takes the caller's transaction and
   * answers the stage ids by key, which is how the transitions and the first tasks name a stage.
   *
   * The caller checks a stage's skill. The install gives the id of a skill it wrote for the team in the same transaction.
   */
  async function createPipelineWithin(
    tx: Executor,
    companyId: string,
    input: Omit<PipelineCreate, "stages"> & { stages: StageToCreate[] },
    actor: RequestActor | null,
    options: { businessFunctionId?: string | null } = {},
  ): Promise<{ id: string; stageIds: Map<string, string> }> {
    const id = newId();
    const stageIds = new Map<string, string>();
    try {
      await tx.insert(pipelines).values({
        id,
        companyId,
        key: input.key,
        name: input.name.trim(),
        description: input.description,
        intakeForm: input.intakeForm,
        businessFunctionId: options.businessFunctionId ?? null,
        createdByKind: actor?.kind ?? null,
        createdById: actor?.id ?? null,
      });
      for (const [index, stage] of input.stages.entries()) {
        const stageId = newId();
        stageIds.set(stage.key, stageId);
        await tx.insert(pipelineStages).values({
          id: stageId,
          companyId,
          pipelineId: id,
          key: stage.key,
          name: stage.name.trim(),
          description: stage.description,
          catalogOverview: stage.catalogOverview,
          position: stage.position || index,
          ownerAgentId: stage.ownerAgentId,
          isTerminal: stage.isTerminal,
          review: stage.review ?? null,
        slaMinutes: stage.slaMinutes,
          skillId: stage.skillId ?? null,
        });
      }
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A pipeline with that key already exists", { field: "key" });
      throw err;
    }
    return { id, stageIds };
  }

  /** The transition graph, replaced, on the caller's transaction. Every edge is checked before anything is written. */
  async function putTransitionsWithin(tx: Executor, companyId: string, pipelineId: string, transitions: PipelineTransition[]): Promise<void> {
    const stages = await tx.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId));
    const known = new Set(stages.map((row) => row.id));
    for (const edge of transitions) {
      if (!known.has(edge.fromStageId) || !known.has(edge.toStageId)) throw new ValidationError("A transition must join two stages of this pipeline", { field: "transitions" });
      if (edge.fromStageId === edge.toStageId) throw new ValidationError("A stage cannot follow itself", { field: "transitions" });
    }
    await tx.delete(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, pipelineId));
    if (transitions.length > 0) {
      await tx.insert(pipelineTransitions).values(
        transitions.map((edge) => ({ companyId, pipelineId, fromStageId: edge.fromStageId, toStageId: edge.toStageId })),
      );
    }
  }

  /**
   * Which function these stages belong to, on the caller's transaction.
   *
   * The two rows point at each other: the function names its pipeline and the pipeline names its function. One
   * of them has to be written second, and this is it.
   */
  async function setPipelineFunctionWithin(tx: Executor, companyId: string, pipelineId: string, businessFunctionId: string | null): Promise<void> {
    await tx.update(pipelines).set({ businessFunctionId, updatedAt: now() }).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId)));
  }

  const service = {
    // ---- the transactional seams the install writes through ----

    createPipelineWithin,
    putTransitionsWithin,
    setPipelineFunctionWithin,

    // ---- pipelines ----

    async listPipelines(companyId: string): Promise<Pipeline[]> {
      await requireCompany(companyId);
      const rows = await db.select().from(pipelines).where(eq(pipelines.companyId, companyId)).orderBy(asc(pipelines.name));
      return assemblePipelines(companyId, rows);
    },

    getPipeline: onePipeline,

    async createPipeline(companyId: string, input: PipelineCreate, actor: RequestActor | null): Promise<Pipeline> {
      await requireCompany(companyId);
      const { id } = await db.transaction((tx) => createPipelineWithin(tx, companyId, input, actor));
      return onePipeline(companyId, id);
    },

    async patchPipeline(companyId: string, pipelineId: string, input: PipelinePatch): Promise<Pipeline> {
      await loadPipelineRow(companyId, pipelineId);
      const changes: Record<string, unknown> = { updatedAt: now() };
      if (input.name !== undefined) changes.name = input.name.trim();
      if (input.description !== undefined) changes.description = input.description;
      if (input.enabled !== undefined) changes.enabled = input.enabled;
      if (input.intakeForm !== undefined) changes.intakeForm = input.intakeForm;
      await db.update(pipelines).set(changes).where(eq(pipelines.id, pipelineId));
      return onePipeline(companyId, pipelineId);
    },

    async removePipeline(companyId: string, pipelineId: string): Promise<void> {
      const deleted = await db.delete(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId))).returning({ id: pipelines.id });
      if (deleted.length === 0) throw new NotFoundError("Pipeline not found", { pipelineId });
    },

    async addStage(companyId: string, pipelineId: string, input: PipelineStageCreate): Promise<Pipeline> {
      await loadPipelineRow(companyId, pipelineId);
      try {
        await db.insert(pipelineStages).values({
          id: newId(),
          companyId,
          pipelineId,
          key: input.key,
          name: input.name.trim(),
          description: input.description,
          position: input.position,
          ownerAgentId: input.ownerAgentId,
          isTerminal: input.isTerminal,
          review: input.review ?? null,
        slaMinutes: input.slaMinutes,
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("A stage with that key already exists in this pipeline", { field: "key" });
        throw err;
      }
      return onePipeline(companyId, pipelineId);
    },

    /**
     * A change to a stage. Each change to the description, the owner or the skill writes a row in `stage_changes`,
     * with who made it. A person and the team lead both change a stage here, so both get the same checks.
     */
    async patchStage(companyId: string, pipelineId: string, stageId: string, input: PipelineStagePatch, by: StageChangeBy): Promise<Pipeline> {
      await db.transaction(async (tx) => {
        await authorizeMutation(tx, by.actor, { companyId, taskIds: [by.taskId] });
        const [stage] = await tx
          .select()
          .from(pipelineStages)
          .where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.pipelineId, pipelineId), eq(pipelineStages.id, stageId)))
          .for("update");
        if (!stage) throw new NotFoundError("Stage not found", { stageId });
        const changes: Record<string, unknown> = { updatedAt: now() };
        const history: Array<{ field: StageChangeField; earlierValue: string | null; newValue: string | null }> = [];
        if (input.name !== undefined) changes.name = input.name.trim();
        if (input.description !== undefined) {
          const base = stage.catalogOverview;
          const review = base?.review;
          const resolvesReview = review && review.taskId === by.taskId;
          const expected = by.expectedDescription ?? (resolvesReview ? review.local : undefined);
          if (expected !== undefined && expected !== stage.description) {
            throw new ConflictError("The stage overview changed. Read it with list_stages. Give its current text in expectedDescription.", { stageId });
          }
          if (resolvesReview) changes.catalogOverview = acceptedStageOverview(base, review.incoming, review.revision ?? 1);
          changes.description = input.description;
          if (resolvesReview || input.description !== stage.description) history.push({ field: "description", earlierValue: stage.description, newValue: input.description });
        }
        if (input.position !== undefined) changes.position = input.position;
        if (input.ownerAgentId !== undefined) {
          if (input.ownerAgentId !== null && !(await findAgent(tx, companyId, input.ownerAgentId))) throw new NotFoundError("Agent not found. Give the id of an agent of this organization as the owner.", { field: "ownerAgentId", agentId: input.ownerAgentId });
          changes.ownerAgentId = input.ownerAgentId;
          if (input.ownerAgentId !== stage.ownerAgentId) history.push({ field: "owner", earlierValue: stage.ownerAgentId, newValue: input.ownerAgentId });
        }
        if (input.isTerminal !== undefined) changes.isTerminal = input.isTerminal;
        if (input.review !== undefined) changes.review = input.review;
        if (input.slaMinutes !== undefined) changes.slaMinutes = input.slaMinutes;
        if (input.skillId !== undefined) {
          if (input.skillId !== null) await requireStageSkill(tx, companyId, pipelineId, input.skillId);
          changes.skillId = input.skillId;
          if (input.skillId !== stage.skillId) history.push({ field: "skill", earlierValue: stage.skillId, newValue: input.skillId });
        }
        const [task] = by.taskId && history.length > 0 ? await tx.select({ id: tasks.id, noteSourceId: tasks.noteSourceId }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, by.taskId))).limit(1) : [];
        await tx.update(pipelineStages).set(changes).where(eq(pipelineStages.id, stageId));
        if (history.length === 0) return;
        await tx.insert(stageChanges).values(history.map((change) => ({ id: newId(), companyId, stageId, ...change, actorKind: by.actor.kind, actorId: by.actor.id, taskId: task?.id ?? null, noteSourceId: task?.noteSourceId ?? null })));
      });
      return onePipeline(companyId, pipelineId);
    },

    /**
     * Removing a stage.
     *
     * Refused while an open work product is in it. Moving that work somewhere is a decision about somebody's work,
     * and the person who removes a stage did not make it. A work product that went out loses its stage.
     */
    async removeStage(companyId: string, pipelineId: string, stageId: string): Promise<Pipeline> {
      const occupied = await db
        .select({ id: workProducts.id })
        .from(workProducts)
        .where(and(eq(workProducts.companyId, companyId), eq(workProducts.stageId, stageId), stillOpen()))
        .limit(1);
      if (occupied.length > 0) throw new ConflictError("There are open work products in that stage. Move them first", { field: "stageId" });
      const deleted = await db
        .delete(pipelineStages)
        .where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.pipelineId, pipelineId), eq(pipelineStages.id, stageId)))
        .returning({ id: pipelineStages.id });
      if (deleted.length === 0) throw new NotFoundError("Stage not found", { stageId });
      return onePipeline(companyId, pipelineId);
    },

    /**
     * The whole transition graph, replaced.
     *
     * Every edge is checked against this pipeline's own stages first, and nothing is written until they all
     * pass: half a graph is a pipeline that routes work into a dead end.
     */
    async putTransitions(companyId: string, pipelineId: string, transitions: PipelineTransition[]): Promise<Pipeline> {
      await loadPipelineRow(companyId, pipelineId);
      await db.transaction((tx) => putTransitionsWithin(tx, companyId, pipelineId, transitions));
      return onePipeline(companyId, pipelineId);
    },

    /**
     * Per stage: how many open work products are in it, when the oldest entered, how many are late and how many are
     * blocked.
     *
     * The function's settings page reads it. A work product counts in the stage it holds.
     */
    async health(companyId: string, pipelineId: string): Promise<PipelineHealth> {
      await loadPipelineRow(companyId, pipelineId);
      const stages = await db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId)).orderBy(asc(pipelineStages.position));
      const ids = stages.map((stage) => stage.id);
      const open =
        ids.length === 0
          ? []
          : await db
              .select({ id: workProducts.id, stageId: workProducts.stageId, enteredStageAt: workProducts.enteredStageAt })
              .from(workProducts)
              .where(and(eq(workProducts.companyId, companyId), inArray(workProducts.stageId, ids), stillOpen()));
      // A work product is blocked when one of its tasks is.
      const blockedRows =
        open.length === 0
          ? []
          : await db
              .selectDistinct({ workProductId: tasks.workProductId })
              .from(tasks)
              .where(and(eq(tasks.companyId, companyId), inArray(tasks.workProductId, open.map((row) => row.id)), eq(tasks.status, "blocked")));
      const blocked = new Set(blockedRows.map((row) => row.workProductId));
      const at = now();
      return {
        pipelineId,
        stages: stages.map((stage) => {
          const here = open.filter((row) => row.stageId === stage.id);
          const entered = here.map((row) => row.enteredStageAt).filter((value): value is Date => value !== null);
          const oldest = entered.sort((a, b) => a.getTime() - b.getTime())[0];
          const sla = stage.slaMinutes;
          const overdue = sla === null ? 0 : entered.filter((value) => at.getTime() - value.getTime() > sla * 60_000).length;
          return {
            stageId: stage.id,
            stageName: stage.name,
            openCount: here.length,
            oldestEnteredAt: oldest?.toISOString() ?? null,
            overdueCount: overdue,
            blockedCount: here.filter((row) => blocked.has(row.id)).length,
          };
        }),
      };
    },
  };
  return service;
}

export type PipelineService = ReturnType<typeof createPipelineService>;
