import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AggregatorProvider, ConnectorCategory, ConnectorConnectRequest, ConnectorConnectResult, ConnectorPage, ConnectorSource } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ConnectorConnectService } from "../services/connector-connect";
import type { ConnectorsService } from "../services/connectors";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Connectors"];

/** The catalogue's own merge key, which is what a card is addressed by: lower-case letters and digits, nothing else. */
const IdentityParam = z.object({ companyId: z.uuid(), identity: z.string().min(1).max(120).regex(/^[a-z0-9]+$/u) });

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

/**
 * Connecting a service is authorizing its toolkit inside an aggregator the company already holds, so this is a
 * `POST` against the catalogue entry rather than a create: nothing of ours comes into existence, and running it
 * twice against an authorized toolkit answers the same thing.
 */
const connectRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/connectors/{identity}/connect",
  tags,
  summary: "Authorize this service inside the chosen aggregator, and say whether it is connected or needs a sign-in",
  request: { params: IdentityParam, body: { required: true, content: { "application/json": { schema: ConnectorConnectRequest } } } },
  responses: {
    200: { description: "What the aggregator answered", content: { "application/json": { schema: ConnectorConnectResult } } },
    400: errorResponse("That aggregator does not offer this service"),
    404: errorResponse("Company or connector not found"),
    409: errorResponse("No aggregator account is connected, or it is waiting on a credential"),
  },
});

const statusRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/connectors/{identity}/status",
  tags,
  summary: "What the aggregator already holds for this service, so a card can show which account is authorized",
  request: { params: IdentityParam, query: z.object({ provider: AggregatorProvider }) },
  responses: {
    200: { description: "What the aggregator answered", content: { "application/json": { schema: ConnectorConnectResult } } },
    400: errorResponse("That aggregator does not offer this service"),
    404: errorResponse("Company or connector not found"),
    409: errorResponse("No aggregator account is connected, or it is waiting on a credential"),
  },
});

export function connectorRoutes(deps: { connectors: ConnectorsService; connectorConnect: ConnectorConnectService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.connectors.list(c.req.valid("param").companyId, c.req.valid("query")), 200));
  app.openapi(connectRoute, async (c) => {
    const { companyId, identity } = c.req.valid("param");
    return c.json(await deps.connectorConnect.connect(companyId, identity, c.req.valid("json").provider), 200);
  });
  app.openapi(statusRoute, async (c) => {
    const { companyId, identity } = c.req.valid("param");
    return c.json(await deps.connectorConnect.status(companyId, identity, c.req.valid("query").provider), 200);
  });
  return app;
}
