import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  AutomationExecutionList,
  Case,
  CaseAnswer,
  CaseAttention,
  CaseBatchCreate,
  CaseBlockerCreate,
  CaseBlockerList,
  CaseContextPack,
  CaseCreate,
  CaseEventList,
  CaseLabelsPut,
  CaseList,
  CaseNote,
  CasePatch,
  CaseResolve,
  CaseRollup,
  CaseStatus,
  CaseTaskLinkPut,
  CaseTransition,
  CaseTree,
  Pipeline,
  PipelineCreate,
  PipelineHealth,
  PipelineList,
  PipelinePatch,
  PipelineStageCreate,
  PipelineStagePatch,
  PipelineTransitionsPut,
} from "@hindsight-os/shared";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { PipelineService } from "../services/pipelines";
import type { StopService } from "../services/stops";
import { CaseIdentifier, CompanyIdParam, CompanyScopedCaseParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface PipelineRouteDeps {
  pipelines: PipelineService;
  /** P5.1: the acts that wait for a person. `guard` answers before the act, and refuses it with a 409. */
  stops: Pick<StopService, "guard">;
  currentActor: CurrentActorResolver;
  principal: PrincipalResolver;
}

const tags = ["Cases"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");
const illegal = errorResponse("Not a move this pipeline allows");
const conflict = errorResponse("Already done, or taken");

const StageParam = z.object({ companyId: z.uuid(), id: z.uuid(), stageId: z.uuid() });
const CaseSlot = z.union([z.uuid(), CaseIdentifier]);
const CaseTaskParam = z.object({ companyId: z.uuid(), id: CaseSlot, taskId: z.uuid() });
const BlockerParam = z.object({ companyId: z.uuid(), id: CaseSlot, blockerId: z.uuid() });
const ExecutionParam = z.object({ companyId: z.uuid(), id: CaseSlot, executionId: z.uuid() });

const r = {
  // pipelines
  list: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/pipelines", tags, summary: "The company's pipelines, with their stages and how many cases are in each", request: { params: CompanyIdParam }, responses: { 200: json("Pipelines", PipelineList), 404: notFound } }),
  create: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/pipelines", tags, summary: "A pipeline, with its stages", request: { params: CompanyIdParam, ...body(PipelineCreate) }, responses: { 201: json("Pipeline", Pipeline), 404: notFound, 409: errorResponse("A pipeline with that key already exists") } }),
  get: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/pipelines/{id}", tags, summary: "One pipeline", request: { params: CompanyScopedIdParam }, responses: { 200: json("Pipeline", Pipeline), 404: notFound } }),
  patch: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/pipelines/{id}", tags, summary: "Rename it, turn it off, or change its intake form", request: { params: CompanyScopedIdParam, ...body(PipelinePatch) }, responses: { 200: json("Pipeline", Pipeline), 404: notFound } }),
  remove: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/pipelines/{id}", tags, summary: "Delete a pipeline; its cases keep their history and lose their stage", request: { params: CompanyScopedIdParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),
  health: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/pipelines/{id}/health", tags, summary: "Per stage: how many are open, how long the oldest has waited, how many are late and how many are stuck", request: { params: CompanyScopedIdParam }, responses: { 200: json("Health", PipelineHealth), 404: notFound } }),
  attention: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/pipelines/{id}/attention", tags, summary: "The cases in this pipeline that need somebody, and why", request: { params: CompanyScopedIdParam }, responses: { 200: json("Attention", CaseAttention), 404: notFound } }),
  addStage: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/pipelines/{id}/stages", tags, summary: "Add a stage", request: { params: CompanyScopedIdParam, ...body(PipelineStageCreate) }, responses: { 201: json("Pipeline", Pipeline), 404: notFound, 409: errorResponse("A stage with that key already exists") } }),
  patchStage: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/pipelines/{id}/stages/{stageId}", tags, summary: "Change a stage: its owner, its automation, its order, its deadline", request: { params: StageParam, ...body(PipelineStagePatch) }, responses: { 200: json("Pipeline", Pipeline), 404: notFound } }),
  removeStage: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/pipelines/{id}/stages/{stageId}", tags, summary: "Remove a stage; refused while cases are in it", request: { params: StageParam }, responses: { 200: json("Pipeline", Pipeline), 404: notFound, 409: errorResponse("There are cases in that stage") } }),
  putTransitions: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/pipelines/{id}/transitions", tags, summary: "Replace the whole transition graph; a case may only move along an edge that is here", request: { params: CompanyScopedIdParam, ...body(PipelineTransitionsPut) }, responses: { 200: json("Pipeline", Pipeline), 400: illegal, 404: notFound } }),
  pipelineCases: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/pipelines/{id}/cases", tags, summary: "File a case into this pipeline's first stage", request: { params: CompanyScopedIdParam, ...body(CaseCreate.omit({ pipelineId: true })) }, responses: { 201: json("Case", Case), 400: errorResponse("The intake form was not answered"), 404: notFound, 409: conflict } }),
  pipelineCasesBatch: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/pipelines/{id}/cases/batch", tags, summary: "File several at once; all or none", request: { params: CompanyScopedIdParam, ...body(CaseBatchCreate) }, responses: { 201: json("Cases", CaseList), 400: errorResponse("The intake form was not answered"), 404: notFound, 409: conflict } }),

  // cases
  cases: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/cases",
    tags,
    summary: "Cases, newest first, filtered by pipeline, stage, status or whether anybody has claimed them",
    request: { params: CompanyIdParam, query: z.object({ pipelineId: z.uuid().optional(), stageId: z.uuid().optional(), status: z.union([CaseStatus, z.literal("all")]).default("open"), claimed: z.enum(["true", "false"]).optional(), topLevel: z.enum(["true", "false"]).optional() }) },
    responses: { 200: json("Cases", CaseList), 404: notFound },
  }),
  createCase: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases", tags, summary: "File a case, with or without a pipeline", request: { params: CompanyIdParam, ...body(CaseCreate) }, responses: { 200: json("The open case of the same identity, updated", Case.extend({ reused: z.literal(true) })), 201: json("Case", Case), 400: errorResponse("The intake form was not answered"), 404: notFound, 409: conflict } }),
  getCase: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/cases/{id}", tags, summary: "One case, with its labels, blockers, linked tasks and where it may go next", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Case", Case), 404: notFound } }),
  patchCase: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/cases/{id}", tags, summary: "Change a case", request: { params: CompanyScopedCaseParam, ...body(CasePatch) }, responses: { 200: json("Case", Case), 400: errorResponse("Validation failed"), 404: notFound } }),
  removeCase: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/cases/{id}", tags, summary: "Delete a case and its history", request: { params: CompanyScopedCaseParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),
  claim: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases/{id}/claim", tags, summary: "Take a case; refused if somebody already has it", request: { params: CompanyScopedCaseParam, ...body(z.object({ agentId: z.uuid() })) }, responses: { 200: json("Case", Case), 404: notFound, 409: conflict } }),
  release: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases/{id}/release", tags, summary: "Put it back", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Case", Case), 404: notFound } }),
  transition: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases/{id}/transition", tags, summary: "Move it to the next stage; only along an edge somebody drew", request: { params: CompanyScopedCaseParam, ...body(CaseTransition) }, responses: { 200: json("Case", Case), 400: illegal, 404: notFound, 409: conflict } }),
  suggest: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/cases/{id}/suggest-transition", tags, summary: "Where it may go from here", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Stages", z.object({ items: Case.shape.nextStages })), 404: notFound } }),
  resolve: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases/{id}/resolve", tags, summary: "Finish it, with a sentence saying how", request: { params: CompanyScopedCaseParam, ...body(CaseResolve) }, responses: { 200: json("Case", Case), 404: notFound, 409: conflict } }),
  /**
   * P2: the person answers what the work item asked.
   *
   * One route for both verbs. The work item carries the ask, so the server knows which answer it waits for.
   * A caller that sends the other one gets a 400 naming the field it should have sent.
   */
  answer: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/cases/{id}/answer",
    tags,
    summary: "Answer it: the option a decide asks for, or the confirmation a do asks for",
    request: { params: CompanyScopedCaseParam, ...body(CaseAnswer) },
    responses: { 200: json("Case", Case), 400: errorResponse("The answer does not fit the ask"), 404: notFound, 409: errorResponse("It asks nothing, or it is already finished") },
  }),
  reopen: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases/{id}/reopen", tags, summary: "Open it again", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Case", Case), 404: notFound, 409: conflict } }),
  events: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/cases/{id}/events", tags, summary: "What happened to it, in order", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Events", CaseEventList), 404: notFound } }),
  note: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases/{id}/notes", tags, summary: "Leave a note on the timeline", request: { params: CompanyScopedCaseParam, ...body(CaseNote) }, responses: { 201: json("Events", CaseEventList), 404: notFound } }),
  blockers: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/cases/{id}/blockers", tags, summary: "Why it is not moving, including what has been cleared", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Blockers", CaseBlockerList), 404: notFound } }),
  block: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases/{id}/blockers", tags, summary: "Say what is in the way", request: { params: CompanyScopedCaseParam, ...body(CaseBlockerCreate) }, responses: { 201: json("Case", Case), 404: notFound } }),
  unblock: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/cases/{id}/blockers/{blockerId}", tags, summary: "Clear one", request: { params: BlockerParam }, responses: { 200: json("Case", Case), 404: notFound } }),
  putLabels: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/cases/{id}/labels", tags, summary: "The whole set of labels at once", request: { params: CompanyScopedCaseParam, ...body(CaseLabelsPut) }, responses: { 200: json("Case", Case), 404: notFound } }),
  linkTask: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/cases/{id}/tasks", tags, summary: "Link a task that is doing this case's work", request: { params: CompanyScopedCaseParam, ...body(CaseTaskLinkPut) }, responses: { 200: json("Case", Case), 404: notFound } }),
  unlinkTask: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/cases/{id}/tasks/{taskId}", tags, summary: "Unlink a task", request: { params: CaseTaskParam }, responses: { 200: json("Case", Case), 404: notFound } }),
  tree: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/cases/{id}/tree", tags, summary: "The case and its children", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Tree", CaseTree), 404: notFound } }),
  rollup: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/cases/{id}/rollup", tags, summary: "Where the whole thing stands, counting its children", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Rollup", CaseRollup), 404: notFound } }),
  contextPack: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/cases/{id}/context-pack", tags, summary: "Everything needed to work the case, in one read", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Context", CaseContextPack), 404: notFound } }),
  automation: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/cases/{id}/automation", tags, summary: "Every automation attempt on this case, including the ones that did nothing", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Attempts", AutomationExecutionList), 404: notFound } }),
  retryAutomation: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases/{id}/automation/{executionId}/retry", tags, summary: "Try a failed attempt again", request: { params: ExecutionParam }, responses: { 200: json("Attempts", AutomationExecutionList), 404: notFound, 409: conflict } }),
  rerunStage: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/cases/{id}/automation/rerun", tags, summary: "Run the current stage's automation again", request: { params: CompanyScopedCaseParam }, responses: { 200: json("Attempts", AutomationExecutionList), 404: notFound } }),

  reviewQueue: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/review-queue", tags, summary: "Every open case nobody has claimed, oldest first, across every pipeline", request: { params: CompanyIdParam }, responses: { 200: json("Cases", CaseList), 404: notFound } }),
  attentionAll: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/case-attention", tags, summary: "Every case that needs somebody, and why", request: { params: CompanyIdParam }, responses: { 200: json("Attention", CaseAttention), 404: notFound } }),
};

export function pipelineRoutes(deps: PipelineRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { pipelines } = deps;
  /** A case slot holds an id or an identifier (`CASE-7`). The service below reads only the id. */
  const caseParam = async <P extends { companyId: string; id: string }>(param: P): Promise<P> => ({ ...param, id: await pipelines.caseIdOf(param.companyId, param.id) });

  app.openapi(r.list, async (c) => c.json({ items: await pipelines.listPipelines(c.req.valid("param").companyId) }, 200));
  app.openapi(r.create, async (c) => c.json(await pipelines.createPipeline(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 201));
  app.openapi(r.get, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await pipelines.getPipeline(companyId, id), 200);
  });
  app.openapi(r.patch, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await pipelines.patchPipeline(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(r.remove, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await pipelines.removePipeline(companyId, id);
    return c.body(null, 204);
  });
  app.openapi(r.health, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await pipelines.health(companyId, id), 200);
  });
  app.openapi(r.attention, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await pipelines.attention(companyId, id), 200);
  });
  app.openapi(r.addStage, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await pipelines.addStage(companyId, id, c.req.valid("json")), 201);
  });
  app.openapi(r.patchStage, async (c) => {
    const { companyId, id, stageId } = c.req.valid("param");
    return c.json(await pipelines.patchStage(companyId, id, stageId, c.req.valid("json")), 200);
  });
  app.openapi(r.removeStage, async (c) => {
    const { companyId, id, stageId } = c.req.valid("param");
    return c.json(await pipelines.removeStage(companyId, id, stageId), 200);
  });
  app.openapi(r.putTransitions, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await pipelines.putTransitions(companyId, id, c.req.valid("json").transitions), 200);
  });
  app.openapi(r.pipelineCases, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await pipelines.createCase(companyId, { ...c.req.valid("json"), pipelineId: id }, await deps.currentActor(c)), 201);
  });
  /**
   * Several at once, all or none.
   *
   * A batch that filed four of five and refused the fifth would leave the caller to work out which four,
   * and a bulk intake is usually one import whose halves are not independently useful.
   */
  app.openapi(r.pipelineCasesBatch, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    const filed: Awaited<ReturnType<typeof pipelines.createCase>>[] = [];
    for (const input of c.req.valid("json").cases) filed.push(await pipelines.createCase(companyId, { ...input, pipelineId: id }, actor));
    return c.json({ items: filed }, 201);
  });

  app.openapi(r.cases, async (c) => {
    const { companyId } = c.req.valid("param");
    const { pipelineId, stageId, status, claimed, topLevel } = c.req.valid("query");
    return c.json(
      {
        items: await pipelines.listCases(companyId, {
          ...(pipelineId ? { pipelineId } : {}),
          ...(stageId ? { stageId } : {}),
          status,
          ...(claimed === undefined ? {} : { claimed: claimed === "true" }),
          ...(topLevel === "true" ? { parentCaseId: null } : {}),
        }),
      },
      200,
    );
  });
  /** A deliverable keeps one open version per identity. Filing it again updates that one and answers 200. */
  app.openapi(r.createCase, async (c) => {
    const filed = await pipelines.createCase(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c));
    return filed.reused ? c.json({ ...filed, reused: true as const }, 200) : c.json(filed, 201);
  });
  app.openapi(r.getCase, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.getCase(companyId, id), 200);
  });
  app.openapi(r.patchCase, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.patchCase(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(r.removeCase, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    await pipelines.removeCase(companyId, id);
    return c.body(null, 204);
  });
  app.openapi(r.claim, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.claim(companyId, id, c.req.valid("json").agentId, await deps.currentActor(c)), 200);
  });
  app.openapi(r.release, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.release(companyId, id, await deps.currentActor(c)), 200);
  });
  app.openapi(r.transition, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    const { toStageId, note, waitingOn } = c.req.valid("json");
    return c.json(await pipelines.transition(companyId, id, toStageId, note, await deps.currentActor(c), { waitingOn }), 200);
  });
  app.openapi(r.suggest, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json({ items: await pipelines.suggestTransitions(companyId, id) }, 200);
  });
  /**
   * Finishing a work item: the act path a stop guards.
   *
   * Finishing a deliverable is the act that sends it out of the company. The type names that act in
   * `completedBy`, as `publish`, so the stop on `publish` is the stop this act reads. An agent that runs into
   * an `every_one` stop gets a 409 and an approval a person decides; a person finishing their own work item is
   * never stopped.
   */
  app.openapi(r.resolve, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    const actor = await deps.currentActor(c);
    await deps.stops.guard(companyId, id, actor);
    return c.json(await pipelines.resolve(companyId, id, c.req.valid("json").resolution, actor), 200);
  });
  /**
   * Spec section 6.3: a question put to a person is not answered by the team.
   *
   * So the answer needs a signed-in person, the way the review queue does. An agent key reaching this would
   * be the team answering its own question. That is the one thing this work item exists to stop.
   */
  app.openapi(r.answer, async (c) => {
    await requireUser(deps.principal, c);
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.answer(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(r.reopen, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.reopen(companyId, id, await deps.currentActor(c)), 200);
  });
  app.openapi(r.events, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json({ items: await pipelines.events(companyId, id) }, 200);
  });
  app.openapi(r.note, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json({ items: await pipelines.note(companyId, id, c.req.valid("json").body, await deps.currentActor(c)) }, 201);
  });
  app.openapi(r.blockers, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json({ items: await pipelines.blockers(companyId, id) }, 200);
  });
  app.openapi(r.block, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.block(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(r.unblock, async (c) => {
    const { companyId, id, blockerId } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.unblock(companyId, id, blockerId, await deps.currentActor(c)), 200);
  });
  app.openapi(r.putLabels, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.putLabels(companyId, id, c.req.valid("json").labelIds), 200);
  });
  app.openapi(r.linkTask, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    const { taskId, role } = c.req.valid("json");
    return c.json(await pipelines.linkTask(companyId, id, taskId, role, await deps.currentActor(c)), 200);
  });
  app.openapi(r.unlinkTask, async (c) => {
    const { companyId, id, taskId } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.unlinkTask(companyId, id, taskId, await deps.currentActor(c)), 200);
  });
  app.openapi(r.tree, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.tree(companyId, id), 200);
  });
  app.openapi(r.rollup, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.rollup(companyId, id), 200);
  });
  app.openapi(r.contextPack, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json(await pipelines.contextPack(companyId, id), 200);
  });
  app.openapi(r.automation, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json({ items: await pipelines.automationExecutions(companyId, id) }, 200);
  });
  app.openapi(r.retryAutomation, async (c) => {
    const { companyId, id, executionId } = await caseParam(c.req.valid("param"));
    return c.json({ items: await pipelines.retryAutomation(companyId, id, executionId, await deps.currentActor(c)) }, 200);
  });
  app.openapi(r.rerunStage, async (c) => {
    const { companyId, id } = await caseParam(c.req.valid("param"));
    return c.json({ items: await pipelines.rerunStage(companyId, id, await deps.currentActor(c)) }, 200);
  });

  app.openapi(r.reviewQueue, async (c) => {
    // The operator's own queue: an agent key reads its work through its own door, not through this page.
    await requireUser(deps.principal, c);
    return c.json({ items: await pipelines.reviewQueue(c.req.valid("param").companyId) }, 200);
  });
  app.openapi(r.attentionAll, async (c) => c.json(await pipelines.attention(c.req.valid("param").companyId), 200));

  return app;
}
