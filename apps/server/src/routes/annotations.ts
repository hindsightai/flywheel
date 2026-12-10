import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AnnotationCommentCreate, DocumentAnnotation, DocumentAnnotationCreate, DocumentAnnotationList, DocumentAnnotationPatch } from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { Context } from "hono";
import { actingMember, type CapabilityDeps } from "../auth/capabilities";
import type { AppEnv } from "../env";
import type { AnnotationService } from "../services/annotations";
import { errorResponse } from "./responses";

export interface AnnotationRouteDeps {
  capabilities: CapabilityDeps;
  annotations: AnnotationService;
  currentActor: CurrentActorResolver;
}

const tags = ["Documents"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");

const DocParam = z.object({ companyId: z.uuid(), id: z.uuid() });
const ThreadParam = z.object({ companyId: z.uuid(), id: z.uuid(), annotationId: z.uuid() });

const routes = {
  list: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/documents/{id}/annotations", tags, summary: "Comment threads anchored to passages of the document, with whether each passage is still there", request: { params: DocParam }, responses: { 200: json("Annotations", DocumentAnnotationList), 404: notFound } }),
  create: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/documents/{id}/annotations", tags, summary: "Start a thread on a passage; the passage must be in the document as it stands", request: { params: DocParam, ...body(DocumentAnnotationCreate) }, responses: { 201: json("Annotation", DocumentAnnotation), 400: errorResponse("That passage is not in the document"), 404: notFound } }),
  get: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/documents/{id}/annotations/{annotationId}", tags, summary: "One thread", request: { params: ThreadParam }, responses: { 200: json("Annotation", DocumentAnnotation), 404: notFound } }),
  comment: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/documents/{id}/annotations/{annotationId}/comments", tags, summary: "Reply on a thread", request: { params: ThreadParam, ...body(AnnotationCommentCreate) }, responses: { 201: json("Annotation", DocumentAnnotation), 404: notFound } }),
  patch: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/documents/{id}/annotations/{annotationId}", tags, summary: "Resolve a thread, or open it again", request: { params: ThreadParam, ...body(DocumentAnnotationPatch) }, responses: { 200: json("Annotation", DocumentAnnotation), 404: notFound } }),
  remove: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/documents/{id}/annotations/{annotationId}", tags, summary: "Delete a thread and its comments", request: { params: ThreadParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),
};

export function annotationRoutes(deps: AnnotationRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { annotations } = deps;

  async function viewer(c: Context<AppEnv>, companyId: string) {
    const { user, role } = await actingMember(deps.capabilities, c, companyId);
    return { companyId, userId: user.id, role };
  }

  app.openapi(routes.list, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await annotations.list(companyId, id, undefined, await viewer(c, companyId)) }, 200);
  });
  app.openapi(routes.create, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await annotations.create(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(routes.get, async (c) => {
    const { companyId, id, annotationId } = c.req.valid("param");
    return c.json(await annotations.get(companyId, id, annotationId, await viewer(c, companyId)), 200);
  });
  app.openapi(routes.comment, async (c) => {
    const { companyId, id, annotationId } = c.req.valid("param");
    return c.json(await annotations.comment(companyId, id, annotationId, c.req.valid("json"), await deps.currentActor(c), await viewer(c, companyId)), 201);
  });
  app.openapi(routes.patch, async (c) => {
    const { companyId, id, annotationId } = c.req.valid("param");
    // Who resolved it is the operator, not an agent: resolving is a judgement that the thread is finished.
    const member = await viewer(c, companyId);
    return c.json(await annotations.setResolved(companyId, id, annotationId, c.req.valid("json").resolved, member.userId, member), 200);
  });
  app.openapi(routes.remove, async (c) => {
    const { companyId, id, annotationId } = c.req.valid("param");
    await annotations.remove(companyId, id, annotationId);
    return c.body(null, 204);
  });
  return app;
}
