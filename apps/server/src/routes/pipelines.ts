import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Pipeline, PipelineCreate, PipelineHealth, PipelineList, PipelinePatch, PipelineStageCreate, PipelineStagePatch, PipelineTransitionsPut } from "@hindsight-os/shared";
import type { CurrentActorResolver, PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { PipelineService } from "../services/pipelines";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface PipelineRouteDeps {
  pipelines: PipelineService;
  currentActor: CurrentActorResolver;
  principal: PrincipalResolver;
}

/** A function's stages and the moves between them. A task holds its stage. The task routes move it. */
const tags = ["Stages"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");
const illegal = errorResponse("Not a move this pipeline allows");

const StageParam = z.object({ companyId: z.uuid(), id: z.uuid(), stageId: z.uuid() });

const r = {
  // pipelines
  list: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/pipelines", tags, summary: "The organization's pipelines, with their stages and how many open tasks are in each", request: { params: CompanyIdParam }, responses: { 200: json("Pipelines", PipelineList), 404: notFound } }),
  create: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/pipelines", tags, summary: "A pipeline, with its stages", request: { params: CompanyIdParam, ...body(PipelineCreate) }, responses: { 201: json("Pipeline", Pipeline), 404: notFound, 409: errorResponse("A pipeline with that key already exists") } }),
  get: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/pipelines/{id}", tags, summary: "One pipeline", request: { params: CompanyScopedIdParam }, responses: { 200: json("Pipeline", Pipeline), 404: notFound } }),
  patch: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/pipelines/{id}", tags, summary: "Rename it, turn it off, or change its intake form", request: { params: CompanyScopedIdParam, ...body(PipelinePatch) }, responses: { 200: json("Pipeline", Pipeline), 404: notFound } }),
  remove: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/pipelines/{id}", tags, summary: "Delete a pipeline. Its tasks keep their history and lose their stage", request: { params: CompanyScopedIdParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),
  health: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/pipelines/{id}/health", tags, summary: "Per stage: how many open tasks, when the oldest entered, how many are late and how many are blocked", request: { params: CompanyScopedIdParam }, responses: { 200: json("Health", PipelineHealth), 404: notFound } }),
  addStage: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/pipelines/{id}/stages", tags, summary: "Add a stage", request: { params: CompanyScopedIdParam, ...body(PipelineStageCreate) }, responses: { 201: json("Pipeline", Pipeline), 404: notFound, 409: errorResponse("A stage with that key already exists") } }),
  patchStage: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/pipelines/{id}/stages/{stageId}", tags, summary: "Change a stage: its owner, its order, its deadline, its skill", request: { params: StageParam, ...body(PipelineStagePatch) }, responses: { 200: json("Pipeline", Pipeline), 400: errorResponse("A skill that is not of the stage's team or of the organization"), 404: notFound } }),
  removeStage: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/pipelines/{id}/stages/{stageId}", tags, summary: "Remove a stage. Refused while an open work product is in it", request: { params: StageParam }, responses: { 200: json("Pipeline", Pipeline), 404: notFound, 409: errorResponse("There are open work products in that stage") } }),
  putTransitions: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/pipelines/{id}/transitions", tags, summary: "Replace the whole transition graph. A task moves only along an edge that is here", request: { params: CompanyScopedIdParam, ...body(PipelineTransitionsPut) }, responses: { 200: json("Pipeline", Pipeline), 400: illegal, 404: notFound } }),
};

export function pipelineRoutes(deps: PipelineRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { pipelines } = deps;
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
  app.openapi(r.addStage, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await pipelines.addStage(companyId, id, c.req.valid("json")), 201);
  });
  app.openapi(r.patchStage, async (c) => {
    const { companyId, id, stageId } = c.req.valid("param");
    return c.json(await pipelines.patchStage(companyId, id, stageId, c.req.valid("json"), { actor: await deps.currentActor(c) }), 200);
  });
  app.openapi(r.removeStage, async (c) => {
    const { companyId, id, stageId } = c.req.valid("param");
    return c.json(await pipelines.removeStage(companyId, id, stageId), 200);
  });
  app.openapi(r.putTransitions, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await pipelines.putTransitions(companyId, id, c.req.valid("json").transitions), 200);
  });
  return app;
}
