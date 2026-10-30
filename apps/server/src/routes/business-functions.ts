import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { BusinessFunction, BusinessFunctionCreate, BusinessFunctionList, BusinessFunctionPatch, CalendarDay, CommitmentSlotDay, DeliverableTypeCreate } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { BusinessFunctionService } from "../services/business-functions";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface BusinessFunctionRouteDeps {
  businessFunctions: BusinessFunctionService;
}

const tags = ["Business functions"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");

const r = {
  list: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions",
    tags,
    summary: "The company's business functions, with their traits, types and promise",
    request: { params: CompanyIdParam },
    responses: { 200: json("Business functions", BusinessFunctionList), 404: notFound },
  }),
  create: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/business-functions",
    tags,
    summary: "A business function, with its types and its promise",
    request: { params: CompanyIdParam, ...body(BusinessFunctionCreate) },
    responses: {
      201: json("Business function", BusinessFunction),
      400: errorResponse("Validation failed"),
      404: errorResponse("Company, team or pipeline not found"),
      409: errorResponse("A function with that slug already exists"),
    },
  }),
  get: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}",
    tags,
    summary: "One business function",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("Business function", BusinessFunction), 400: errorResponse("Malformed id"), 404: notFound },
  }),
  patch: createRoute({
    method: "patch",
    path: "/api/v1/companies/{companyId}/business-functions/{id}",
    tags,
    summary: "Rename it, move it, change its traits, its stages or its promise; the slug is immutable",
    request: { params: CompanyScopedIdParam, ...body(BusinessFunctionPatch) },
    responses: { 200: json("Business function", BusinessFunction), 400: errorResponse("Validation failed"), 404: notFound },
  }),
  addType: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/deliverable-types",
    tags,
    summary: "A type this function tracks or produces, with its own field list",
    request: { params: CompanyScopedIdParam, ...body(DeliverableTypeCreate) },
    responses: {
      201: json("Business function", BusinessFunction),
      400: errorResponse("Validation failed"),
      404: notFound,
      409: errorResponse("A type with that key already exists in this function"),
    },
  }),
  slots: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/slots",
    tags,
    summary: "One day of clock slots in the promise's timezone, and the record since the first slot passed",
    request: { params: CompanyScopedIdParam, query: z.object({ day: CalendarDay.optional() }) },
    responses: { 200: json("The day's slots", CommitmentSlotDay), 400: errorResponse("Malformed id or day"), 404: notFound },
  }),
};

export function businessFunctionRoutes(deps: BusinessFunctionRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.list, async (c) => c.json({ items: await deps.businessFunctions.list(c.req.valid("param").companyId) }, 200));
  app.openapi(r.create, async (c) => c.json(await deps.businessFunctions.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(r.get, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.businessFunctions.get(companyId, id), 200);
  });
  app.openapi(r.patch, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.businessFunctions.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(r.addType, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.businessFunctions.addDeliverableType(companyId, id, c.req.valid("json")), 201);
  });
  app.openapi(r.slots, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.businessFunctions.slotsOfDay(companyId, id, c.req.valid("query").day), 200);
  });
  return app;
}
