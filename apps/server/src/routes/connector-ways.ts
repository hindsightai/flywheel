import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { KindTools, ToolWays } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { WaysToConnectService } from "../services/ways-to-connect";
import { errorResponse } from "./responses";

const tags = ["Connectors"];

/** The catalogue's own merge key: lower-case letters and digits, nothing else. */
const IdentityParam = z.object({ companyId: z.uuid(), identity: z.string().min(1).max(120).regex(/^[a-z0-9]+$/u) });
const KindParam = z.object({ companyId: z.uuid(), kind: z.string().min(1).max(64) });

const waysRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/connectors/{identity}/ways",
  tags,
  summary: "Every way to connect one tool, best first",
  request: { params: IdentityParam },
  responses: { 200: { description: "The tool and its ways", content: { "application/json": { schema: ToolWays } } }, 404: errorResponse("Company or tool not found") },
});

const kindToolsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/connector-kinds/{kind}/tools",
  tags,
  summary: "The tools of one kind, each with its ways: connected first, then the suggested one, then the rest by name",
  request: { params: KindParam, query: z.object({ suggested: z.string().min(1).max(120).optional() }) },
  responses: { 200: { description: "The tools of the kind", content: { "application/json": { schema: KindTools } } }, 404: errorResponse("Company or kind not found") },
});

export function connectorWaysRoutes(deps: { waysToConnect: WaysToConnectService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(waysRoute, async (c) => {
    const { companyId, identity } = c.req.valid("param");
    return c.json(await deps.waysToConnect.waysFor(companyId, identity), 200);
  });
  app.openapi(kindToolsRoute, async (c) => {
    const { companyId, kind } = c.req.valid("param");
    return c.json(await deps.waysToConnect.toolsOfKind(companyId, kind, c.req.valid("query").suggested ?? null), 200);
  });
  return app;
}
