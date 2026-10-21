import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AggregatorAccount, AggregatorAccountConnect, AggregatorAccountList, AggregatorProvider } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { AggregatorsService } from "../services/aggregators";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Connectors"];
const ProviderParam = z.object({ companyId: z.uuid(), provider: AggregatorProvider });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/aggregators",
  tags,
  summary: "The aggregator accounts this company can hold, connected or not (never their keys)",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Accounts", content: { "application/json": { schema: AggregatorAccountList } } }, 404: errorResponse("Company not found") },
});

const connectRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/aggregators/{provider}",
  tags,
  summary: "Store this company's key for an aggregator and check it against its MCP endpoint",
  request: { params: ProviderParam, body: { required: true, content: { "application/json": { schema: AggregatorAccountConnect } } } },
  responses: {
    200: { description: "Stored, with what the check found", content: { "application/json": { schema: AggregatorAccount } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Company not found"),
  },
});

const recheckRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/aggregators/{provider}/check",
  tags,
  summary: "Check the stored key again",
  request: { params: ProviderParam },
  responses: { 200: { description: "What the check found", content: { "application/json": { schema: AggregatorAccount } } }, 404: errorResponse("Company not found, or nothing is connected") },
});

const disconnectRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/aggregators/{provider}",
  tags,
  summary: "Remove this company's key for an aggregator",
  request: { params: ProviderParam },
  responses: {
    200: { description: "Disconnected", content: { "application/json": { schema: AggregatorAccount } } },
    404: errorResponse("Company not found"),
    409: errorResponse("Something still needs this key"),
  },
});

export function aggregatorRoutes(deps: { aggregators: AggregatorsService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.aggregators.list(c.req.valid("param").companyId) }, 200));
  app.openapi(connectRoute, async (c) => {
    const { companyId, provider } = c.req.valid("param");
    return c.json(await deps.aggregators.connect(companyId, provider, c.req.valid("json")), 200);
  });
  app.openapi(recheckRoute, async (c) => {
    const { companyId, provider } = c.req.valid("param");
    return c.json(await deps.aggregators.recheck(companyId, provider), 200);
  });
  app.openapi(disconnectRoute, async (c) => {
    const { companyId, provider } = c.req.valid("param");
    return c.json(await deps.aggregators.disconnect(companyId, provider), 200);
  });
  return app;
}
