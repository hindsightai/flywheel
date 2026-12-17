import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Artifact, ArtifactCreate, ArtifactGallery, ArtifactKind, Id } from "@hindsightai/shared";
import { type CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ArtifactService } from "../services/artifacts";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface ArtifactRouteDeps {
  artifacts: ArtifactService;
  currentActor: CurrentActorResolver;
}

const tags = ["Artifacts"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

const galleryRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/artifacts",
  tags,
  summary: "Everything the agents produced: a flat list and the same items grouped by task",
  request: {
    params: CompanyIdParam,
    // Repeatable, so `?kind=image&kind=video` is "either", which is what the filter row offers.
    query: z.object({ kind: z.union([ArtifactKind, z.array(ArtifactKind)]).optional(), q: z.string().optional(), taskId: Id.optional(), agentId: Id.optional() }),
  },
  responses: { 200: json("Gallery", ArtifactGallery), 404: errorResponse("Organization not found") },
});

const createRouteDef = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/artifacts",
  tags,
  summary: "Record something produced",
  request: { params: CompanyIdParam, body: { content: { "application/json": { schema: ArtifactCreate } } } },
  responses: { 201: json("Artifact", Artifact), 400: errorResponse("Not exactly one source, or the wrong one for the kind"), 404: errorResponse("Organization, file or document not found") },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/artifacts/{id}",
  tags,
  summary: "One artifact",
  request: { params: CompanyScopedIdParam },
  responses: { 200: json("Artifact", Artifact), 404: errorResponse("Artifact not found") },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/artifacts/{id}",
  tags,
  summary: "Remove an artifact from the gallery",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("Artifact not found") },
});

export function artifactRoutes(deps: ArtifactRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(galleryRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const { kind, q, taskId, agentId } = c.req.valid("query");
    const kinds = kind === undefined ? undefined : Array.isArray(kind) ? kind : [kind];
    return c.json(await deps.artifacts.gallery(companyId, { kinds, search: q, taskId, agentId }), 200);
  });

  app.openapi(createRouteDef, async (c) => {
    const { companyId } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    // The run and the agent come from who is calling, never from the body: an artifact's provenance is not
    // something its creator gets to assert.
    const agentId = actor?.kind === "agent" ? actor.id : null;
    const runId = c.req.header("x-flywheel-run-id") ?? null;
    return c.json(await deps.artifacts.create(companyId, c.req.valid("json"), { runId, agentId }), 201);
  });

  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.artifacts.get(companyId, id), 200);
  });

  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.artifacts.remove(companyId, id);
    return c.body(null, 204);
  });

  return app;
}
