import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { createAgentToolInspection } from "../services/agent-tool-inspection";
import { AgentToolAccessInspection, AgentToolSwitch, AgentToolSwitchList, AgentToolSwitchPut, ComposioToolkitList, ToolScope, ToolScopeList, ToolScopePut } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ConnectionReachService } from "../services/connection-reach";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];

/** The catalogue's own merge key: lower-case letters and digits, nothing else. */
const Identity = z.string().min(1).max(120).regex(/^[a-z0-9]+$/u);
const ScopeParam = z.object({ companyId: z.uuid(), id: z.uuid(), identity: Identity });
const SwitchParam = z.object({ companyId: z.uuid(), id: z.uuid(), connectionId: z.uuid(), identity: Identity });

const scopesRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/scopes",
  tags,
  summary: "Who can use each tool of a connection",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "One scope per tool", content: { "application/json": { schema: ToolScopeList } } }, 404: errorResponse("Organization or connection not found") },
});

const composioToolkitsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/composio-toolkits",
  tags,
  summary: "The Composio toolkits a rule can name on a connection, each with its slug prefix. Empty for a connection that is not Composio",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "One item per toolkit", content: { "application/json": { schema: ComposioToolkitList } } }, 404: errorResponse("Organization or connection not found") },
});

const scopePutRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/scopes/{identity}",
  tags,
  summary: "Set who can use one tool of a connection: the organization, or some teams",
  request: { params: ScopeParam, body: { required: true, content: { "application/json": { schema: ToolScopePut } } } },
  responses: {
    200: { description: "The tool's scope", content: { "application/json": { schema: ToolScope } } },
    400: errorResponse("No team was picked, or a team is not of this organization"),
    404: errorResponse("Organization, connection or tool not found"),
  },
});

const switchesRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}/tool-switches",
  tags,
  summary: "The tools the agent's scope reaches, each with the switch that turns the agent off for it",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "The agent's tools", content: { "application/json": { schema: AgentToolSwitchList } } }, 404: errorResponse("Organization or agent not found") },
});

const switchPutRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/agents/{id}/tool-switches/{connectionId}/{identity}",
  tags,
  summary: "Turn one agent off or on for one tool. The tool's scope does not change",
  request: { params: SwitchParam, body: { required: true, content: { "application/json": { schema: AgentToolSwitchPut } } } },
  responses: { 200: { description: "The switch", content: { "application/json": { schema: AgentToolSwitch } } }, 404: errorResponse("Organization, agent, connection or tool not found") },
});

const inspectionRoute = createRoute({
  method: "get", path: "/api/v1/companies/{companyId}/agents/{id}/tool-access-inspection", tags,
  summary: "Inspect effective permissions for the services an agent uses",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Service groups and effective action decisions", content: { "application/json": { schema: AgentToolAccessInspection } } }, 404: errorResponse("Organization or agent not found") },
});

export function connectionReachRoutes(deps: { connectionReach: ConnectionReachService; inspect: ReturnType<typeof createAgentToolInspection> }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(inspectionRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.inspect(companyId, id), 200);
  });
  app.openapi(scopesRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.connectionReach.scopes(companyId, id) }, 200);
  });
  app.openapi(composioToolkitsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.connectionReach.composioToolkitsOf(companyId, id) }, 200);
  });
  app.openapi(scopePutRoute, async (c) => {
    const { companyId, id, identity } = c.req.valid("param");
    return c.json(await deps.connectionReach.setScope(companyId, id, identity, c.req.valid("json")), 200);
  });
  app.openapi(switchesRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.connectionReach.agentSwitches(companyId, id) }, 200);
  });
  app.openapi(switchPutRoute, async (c) => {
    const { companyId, id, connectionId, identity } = c.req.valid("param");
    return c.json(await deps.connectionReach.setAgentSwitch(companyId, id, connectionId, identity, c.req.valid("json").on), 200);
  });
  return app;
}
