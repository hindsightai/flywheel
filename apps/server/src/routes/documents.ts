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
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { DocumentService } from "../services/documents";
import type { TrustService } from "../services/trust";
import { CompanyIdParam, CompanyScopedIdParam, RevisionParam } from "./params";
import { errorResponse } from "./responses";

export interface DocumentRouteDeps {
  documents: DocumentService;
  currentActor: CurrentActorResolver;
  /** The operator guard on every write, and the redaction on an agent's read. */
  principal: PrincipalResolver;
  trust: TrustService;
}

const tags = ["Documents"];
const documentJson = (description: string) => ({ description, content: { "application/json": { schema: Document } } });
const detailJson = (description: string) => ({ description, content: { "application/json": { schema: DocumentDetail } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/documents",
  tags,
  summary: "List an owner's documents (company, agent, or task)",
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
  summary: "Create a document with revision 1, authored by the operator (an agent writes through POST /agents/me/documents)",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: DocumentCreate } } } },
  responses: {
    201: detailJson("Created"),
    400: errorResponse("Validation failed"),
    401: errorResponse("Operator only"),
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
  responses: { 200: detailJson("Revised"), 400: errorResponse("Validation failed"), 401: errorResponse("Operator only"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Rename a document; creates no revision",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: DocumentPatch } } } },
  responses: { 200: documentJson("Renamed"), 400: errorResponse("Validation failed"), 401: errorResponse("Operator only"), 404: errorResponse("Not found") },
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

const restoreRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/documents/{id}/revisions/{n}/restore",
  tags,
  summary: "Put an earlier revision back; the restore is a new revision authored by the person",
  request: { params: RevisionParam },
  responses: {
    200: detailJson("Restored"),
    400: errorResponse("Malformed id or number, or the revision is the current text"),
    401: errorResponse("Operator only"),
    404: errorResponse("Document or revision not found"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Delete a document and its revisions",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 400: errorResponse("Malformed id"), 401: errorResponse("Operator only"), 404: errorResponse("Not found") },
});

export function documentRoutes(deps: DocumentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  /** An agent reading another reviewed agent's unpublished body gets the one fixed sentence in its place. */
  const readable = async (c: Parameters<PrincipalResolver>[0], detail: DocumentDetail): Promise<DocumentDetail> => {
    const p = await deps.principal(c);
    const body = deps.trust.redactForAgent({ body: detail.currentRevision.body, sourceTrust: detail.sourceTrust }, p).body;
    return body === detail.currentRevision.body ? detail : { ...detail, currentRevision: { ...detail.currentRevision, body } };
  };
  app.openapi(listRoute, async (c) => {
    const { ownerKind, ownerId } = c.req.valid("query");
    return c.json({ items: await deps.documents.list(c.req.valid("param").companyId, ownerKind, ownerId) }, 200);
  });
  app.openapi(createDocumentRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    await requireUser(deps.principal, c);
    return c.json(await deps.documents.create(companyId, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await readable(c, await deps.documents.get(companyId, id)), 200);
  });
  app.openapi(reviseRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await requireUser(deps.principal, c);
    return c.json(await deps.documents.revise(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await requireUser(deps.principal, c);
    return c.json(await deps.documents.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(revisionsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.documents.revisions(companyId, id), 200);
  });
  app.openapi(revisionRoute, async (c) => {
    const { companyId, id, n } = c.req.valid("param");
    const revision = await deps.documents.revision(companyId, id, n);
    const p = await deps.principal(c);
    if (p.kind !== "agent") return c.json(revision, 200);
    // The stamp is on the document, so the body of any revision of a quarantined document is hidden with it.
    const { sourceTrust } = await deps.documents.get(companyId, id);
    return c.json({ ...revision, body: deps.trust.bodyForAgent(revision.body, sourceTrust, p.agentId) }, 200);
  });
  app.openapi(restoreRoute, async (c) => {
    const { companyId, id, n } = c.req.valid("param");
    await requireUser(deps.principal, c);
    return c.json(await deps.documents.restore(companyId, id, n, await deps.currentActor(c)), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await requireUser(deps.principal, c);
    await deps.documents.remove(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
