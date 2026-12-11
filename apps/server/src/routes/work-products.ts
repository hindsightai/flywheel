import { ForbiddenError } from "../errors";
import { createRoute, OpenAPIHono, type z } from "@hono/zod-openapi";
import { ConfirmPublication, WorkProductCreate, WorkProductDetail, WorkProductHistoryPage, WorkProductHistoryQuery, WorkProductList, WorkProductListQuery, WorkProductMove, WorkProductPatch, WorkProductStop } from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import { actingMember, type CapabilityDeps } from "../auth/capabilities";
import type { AppEnv } from "../env";
import type { WorkProductService } from "../services/work-products";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface WorkProductRouteDeps {
  workProducts: WorkProductService;
  capabilities: CapabilityDeps;
  currentActor: CurrentActorResolver;
}

/** Work products: what a function delivers or works. Each one is in one stage of its type. Its tasks are its steps. */
const tags = ["Work products"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");

const r = {
  list: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/work-products",
    tags,
    summary: "Work products, newest first, with their type, stage, task counts, the task worked on now, flags and newest facts",
    request: { params: CompanyIdParam, query: WorkProductListQuery },
    responses: { 200: json("Work products", WorkProductList), 400: errorResponse("Malformed filter"), 404: notFound },
  }),
  history: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/work-products/history",
    tags,
    summary: "Finished work by team, type and outcome, newest finish first",
    request: { params: CompanyIdParam, query: WorkProductHistoryQuery },
    responses: { 200: json("Work product history", WorkProductHistoryPage), 400: errorResponse("Invalid scope, filter or cursor") },
  }),
  get: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/work-products/{id}",
    tags,
    summary: "One work product with its type's stages, its tasks, what happened, its artifacts and its facts",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("Work product", WorkProductDetail), 404: notFound },
  }),
  create: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/work-products",
    tags,
    summary: "A new work product. It starts in its type's first stage, and the owner of that stage gets the given task",
    request: { params: CompanyIdParam, ...body(WorkProductCreate) },
    responses: { 201: json("Work product", WorkProductDetail), 400: errorResponse("A field the type does not declare, or a type of another function"), 404: notFound },
  }),
  patch: createRoute({
    method: "patch",
    path: "/api/v1/companies/{companyId}/work-products/{id}",
    tags,
    summary: "A new title or new field values. The fields are checked against the type",
    request: { params: CompanyScopedIdParam, ...body(WorkProductPatch) },
    responses: { 200: json("Work product", WorkProductDetail), 400: errorResponse("A field the type does not declare"), 404: notFound },
  }),
  move: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/work-products/{id}/move",
    tags,
    summary: "Move the work product to a stage. A later stage needs a transition. An earlier stage is a send-back",
    request: { params: CompanyScopedIdParam, ...body(WorkProductMove) },
    responses: {
      200: json("Work product", WorkProductDetail),
      400: errorResponse("No transition to that stage, or the type has no stages"),
      404: errorResponse("Work product or stage not found"),
      409: errorResponse("The work product is finished, or already in that stage"),
    },
  }),
  confirmPublication: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/work-products/{id}/confirm-publication",
    tags, summary: "Confirm the publication of a revision handed to the owner",
    request: { params: CompanyScopedIdParam, ...body(ConfirmPublication) },
    responses: { 200: json("Updated work product", WorkProductDetail), 403: errorResponse("A person must confirm"), 409: errorResponse("Revision or policy mismatch") },
  }),
  stop: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/work-products/{id}/stop",
    tags,
    summary: "Stop the work product before its last stage. Its open tasks are cancelled, and the reason stays in its history",
    request: { params: CompanyScopedIdParam, ...body(WorkProductStop) },
    responses: { 200: json("Work product", WorkProductDetail), 400: errorResponse("No reason"), 404: notFound, 409: errorResponse("The work product is finished") },
  }),
};

export function workProductRoutes(deps: WorkProductRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { workProducts } = deps;
  app.openapi(r.list, async (c) => c.json(await workProducts.list(c.req.valid("param").companyId, c.req.valid("query")), 200));
  app.openapi(r.history, async (c) => c.json(await workProducts.history(c.req.valid("param").companyId, c.req.valid("query")), 200));
  app.openapi(r.get, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    const member = actor.kind === "user" ? await actingMember(deps.capabilities, c, companyId) : null;
    return c.json(await workProducts.get(companyId, id, member ? { companyId, userId: member.user.id, role: member.role } : undefined), 200);
  });
  app.openapi(r.create, async (c) => c.json(await workProducts.create(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 201));
  app.openapi(r.patch, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await workProducts.patch(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(r.move, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await workProducts.move(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(r.confirmPublication, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const member = await actingMember(deps.capabilities, c, companyId);
    if (member.role !== "owner") throw new ForbiddenError("The organization owner confirms publication.");
    return c.json(await workProducts.confirmPublication(companyId, id, c.req.valid("json"), { kind: "user", id: member.user.id }), 200);
  });
  app.openapi(r.stop, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await workProducts.stop(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  return app;
}
