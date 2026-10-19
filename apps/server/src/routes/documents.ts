import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  Document,
  DocumentCreate,
  DocumentDetail,
  DocumentList,
  DocumentOwnerQuery,
  DocumentPatch,
  DocumentRevise,
  DocumentRevision,
  DocumentRevisionList,
} from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import { userActor } from "../services/actors";
import type { DocumentService } from "../services/documents";
import { CompanyIdParam, CompanyScopedIdParam, RevisionParam } from "./params";
import { errorResponse } from "./responses";

export interface DocumentRouteDeps {
  documents: DocumentService;
  currentUser: CurrentUserResolver;
}

const tags = ["Documents"];
const documentJson = (description: string) => ({ description, content: { "application/json": { schema: Document } } });
const detailJson = (description: string) => ({ description, content: { "application/json": { schema: DocumentDetail } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/documents",
  tags,
  summary: "List an owner's documents (company, agent, goal, or task)",
  request: { params: CompanyIdParam, query: DocumentOwnerQuery },
  responses: {
    200: { description: "Document list", content: { "application/json": { schema: DocumentList } } },
    400: errorResponse("Missing or malformed owner"),
    404: errorResponse("Company or owner not found"),
  },
});

const createDocumentRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/documents",
  tags,
  summary: "Create a document with revision 1, authored by the current user",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: DocumentCreate } } } },
  responses: {
    201: detailJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company or owner not found"),
    409: errorResponse("Key already used by this owner"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Get a document with its current body and author",
  request: { params: CompanyScopedIdParam },
  responses: { 200: detailJson("Document"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const reviseRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Write a new revision (body plus optional summary)",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: DocumentRevise } } } },
  responses: { 200: detailJson("Revised"), 400: errorResponse("Validation failed"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Rename a document; creates no revision",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: DocumentPatch } } } },
  responses: { 200: documentJson("Renamed"), 400: errorResponse("Validation failed"), 404: errorResponse("Not found") },
});

const revisionsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/documents/{id}/revisions",
  tags,
  summary: "Revision history, newest first, with authors",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "Revisions", content: { "application/json": { schema: DocumentRevisionList } } },
    400: errorResponse("Malformed id"),
    404: errorResponse("Not found"),
  },
});

const revisionRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/documents/{id}/revisions/{n}",
  tags,
  summary: "One revision in full",
  request: { params: RevisionParam },
  responses: {
    200: { description: "Revision", content: { "application/json": { schema: DocumentRevision } } },
    400: errorResponse("Malformed id or number"),
    404: errorResponse("Not found"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Delete a document and its revisions",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

export function documentRoutes(deps: DocumentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const { ownerKind, ownerId } = c.req.valid("query");
    return c.json({ items: await deps.documents.list(c.req.valid("param").companyId, ownerKind, ownerId) }, 200);
  });
  app.openapi(createDocumentRoute, async (c) => {
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.documents.create(c.req.valid("param").companyId, c.req.valid("json"), actor), 201);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.documents.get(companyId, id), 200);
  });
  app.openapi(reviseRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.documents.revise(companyId, id, c.req.valid("json"), actor), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.documents.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(revisionsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.documents.revisions(companyId, id), 200);
  });
  app.openapi(revisionRoute, async (c) => {
    const { companyId, id, n } = c.req.valid("param");
    return c.json(await deps.documents.revision(companyId, id, n), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.documents.remove(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
