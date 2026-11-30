import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ToolMcpGateway,
  ToolMcpGatewayCreate,
  ToolMcpGatewayList,
  ToolMcpGatewayPatch,
  ToolMcpGatewaySessionList,
  ToolMcpGatewayTokenCreate,
  ToolMcpGatewayTokenIssued,
  ToolMcpGatewayTokenList,
} from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ToolGatewaysService } from "../services/tool-gateways";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];

/** A token lives under its gateway, so its route carries both ids and neither is optional. */
const TokenParam = z.object({ ...CompanyScopedIdParam.shape, tokenId: z.uuid() });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-gateways",
  tags,
  summary: "Every outbound MCP gateway, the agent each speaks as, and the URL to paste into an assistant",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Gateways", content: { "application/json": { schema: ToolMcpGatewayList } } }, 404: errorResponse("Organization not found") },
});

const createGatewayRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-gateways",
  tags,
  summary: "Open a gateway onto one agent: what it may reach is what that agent may reach",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ToolMcpGatewayCreate } } } },
  responses: {
    201: { description: "The gateway", content: { "application/json": { schema: ToolMcpGateway } } },
    404: errorResponse("Organization or agent not found"),
    409: errorResponse("A gateway of that name already exists"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-gateways/{id}",
  tags,
  summary: "One gateway",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "The gateway", content: { "application/json": { schema: ToolMcpGateway } } }, 404: errorResponse("No such gateway") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/tool-gateways/{id}",
  tags,
  summary: "Rename a gateway, or turn it off so every token it has stops opening it",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ToolMcpGatewayPatch } } } },
  responses: {
    200: { description: "The gateway", content: { "application/json": { schema: ToolMcpGateway } } },
    404: errorResponse("No such gateway"),
    409: errorResponse("A gateway of that name already exists"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-gateways/{id}",
  tags,
  summary: "Delete the gateway and every token and session behind it",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 404: errorResponse("No such gateway") },
});

const listTokensRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-gateways/{id}/tokens",
  tags,
  summary: "The gateway's tokens — the prefix and what has happened to each, and never the token itself",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Tokens", content: { "application/json": { schema: ToolMcpGatewayTokenList } } }, 404: errorResponse("No such gateway") },
});

/**
 * The only response in the whole API that carries a gateway token. It is answered once, at creation, and the
 * operator either copies it then or issues another one: nothing reads it back, because nothing stores it.
 */
const issueTokenRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-gateways/{id}/tokens",
  tags,
  summary: "Issue a token, shown this once and never again",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ToolMcpGatewayTokenCreate } } } },
  responses: { 201: { description: "The token, in the clear, for the last time", content: { "application/json": { schema: ToolMcpGatewayTokenIssued } } }, 404: errorResponse("No such gateway") },
});

const revokeTokenRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-gateways/{id}/tokens/{tokenId}",
  tags,
  summary: "Revoke one token: the next request carrying it is refused",
  request: { params: TokenParam },
  responses: { 204: { description: "Revoked" }, 404: errorResponse("No such token, or it is already revoked") },
});

const listSessionsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-gateways/{id}/sessions",
  tags,
  summary: "Which assistants have opened this gateway, newest first",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Sessions", content: { "application/json": { schema: ToolMcpGatewaySessionList } } }, 404: errorResponse("No such gateway") },
});

export function toolGatewayRoutes(deps: { toolGateways: ToolGatewaysService }) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(listRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json({ items: await deps.toolGateways.list(companyId) }, 200);
  });

  app.openapi(createGatewayRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await deps.toolGateways.create(companyId, c.req.valid("json")), 201);
  });

  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolGateways.get(companyId, id), 200);
  });

  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolGateways.patch(companyId, id, c.req.valid("json")), 200);
  });

  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.toolGateways.remove(companyId, id);
    return c.body(null, 204);
  });

  app.openapi(listTokensRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.toolGateways.listTokens(companyId, id) }, 200);
  });

  app.openapi(issueTokenRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolGateways.issueToken(companyId, id, c.req.valid("json")), 201);
  });

  app.openapi(revokeTokenRoute, async (c) => {
    const { companyId, id, tokenId } = c.req.valid("param");
    await deps.toolGateways.revokeToken(companyId, id, tokenId);
    return c.body(null, 204);
  });

  app.openapi(listSessionsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.toolGateways.listSessions(companyId, id) }, 200);
  });

  return app;
}
