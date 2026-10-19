import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Agent, AgentHire, AgentList, AgentMemory, AgentPatch, OrgChart } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { AgentService } from "../services/agents";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface AgentRouteDeps {
  agents: AgentService;
}

const tags = ["Agents"];
const agentJson = (description: string) => ({ description, content: { "application/json": { schema: Agent } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents",
  tags,
  summary: "List a company's agents",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Agent list", content: { "application/json": { schema: AgentList } } },
    404: errorResponse("Company not found"),
  },
});

const hireRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents",
  tags,
  summary: "Hire an agent from a role; name, title, charter, and manager default from it",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: AgentHire } } } },
  responses: {
    201: agentJson("Hired"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company or manager not found"),
    409: errorResponse("Explicit slug in use or retired manager"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}",
  tags,
  summary: "Get an agent",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Agent"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/agents/{id}",
  tags,
  summary: "Edit an agent; reporting-line changes are cycle-checked",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: AgentPatch } } } },
  responses: {
    200: agentJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Agent or manager not found"),
    409: errorResponse("Cycle, self-report, retired manager, or retired agent"),
  },
});

const retireRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/retire",
  tags,
  summary: "Retire an agent and re-parent its direct reports",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Retired"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const orgChartRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/org-chart",
  tags,
  summary: "The org chart as a tree of non-retired agents",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Org chart", content: { "application/json": { schema: OrgChart } } },
    404: errorResponse("Company not found"),
  },
});

const memoryRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}/memory",
  tags,
  summary: "The agent's memory scope tags and its tag-filtered document count",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "Agent memory", content: { "application/json": { schema: AgentMemory } } },
    404: errorResponse("Not found"),
    502: errorResponse("Hindsight unavailable"),
  },
});

export function agentRoutes(deps: AgentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.agents.list(c.req.valid("param").companyId) }, 200));
  app.openapi(hireRoute, async (c) => c.json(await deps.agents.hire(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(retireRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.retire(companyId, id), 200);
  });
  app.openapi(orgChartRoute, async (c) => c.json(await deps.agents.orgChart(c.req.valid("param").companyId), 200));
  app.openapi(memoryRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.memory(companyId, id), 200);
  });
  return app;
}
