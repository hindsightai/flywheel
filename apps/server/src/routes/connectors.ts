import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ConnectorCategory, ConnectorPage, ConnectorSource } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ConnectorsService } from "../services/connectors";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Connectors"];

/** Coerced from strings because these arrive in a query string, where every value is a string. */
const ConnectorQueryParams = z.object({
  q: z.string().max(200).optional(),
  source: ConnectorSource.optional(),
  category: ConnectorCategory.optional(),
  cursor: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/connectors",
  tags,
  summary: "Browse every service this company could connect, with counts per source and category",
  request: { params: CompanyIdParam, query: ConnectorQueryParams },
  responses: { 200: { description: "A page of the catalogue", content: { "application/json": { schema: ConnectorPage } } }, 404: errorResponse("Company not found") },
});

export function connectorRoutes(deps: { connectors: ConnectorsService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.connectors.list(c.req.valid("param").companyId, c.req.valid("query")), 200));
  return app;
}
