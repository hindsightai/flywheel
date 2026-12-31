import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { DetectedHarnessKind, ClaudeLoginCode, ClaudeLoginSession, ClaudeLoginStart, DetectedHarnessList } from "@hindsightai/shared";
import { companies } from "@hindsightai/db";
import type { AppEnv } from "../env";
import { NotFoundError } from "../errors";
import type { ClaudeLoginService } from "../services/claude-login";
import type { HarnessDiscovery } from "../services/harness-discovery";
import { requireCapability, requireInstanceAdmin, type CapabilityDeps } from "../auth/capabilities";

import { errorResponse } from "./responses";

const tags = ["Instance"];
const SessionParam = z.object({ id: z.uuid() });
const sessionJson = (description: string) => ({ description, content: { "application/json": { schema: ClaudeLoginSession } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/instance/harnesses",
  tags,
  summary: "The coding agents on this machine: what is installed, whether each is signed in, its config fields, and the recommended one",
  request: { query: z.object({ companyId: z.uuid().optional(), runtimeId: z.string().max(255).optional(), agentId: z.uuid().optional() }) },
  responses: { 200: { description: "Detected harnesses", content: { "application/json": { schema: DetectedHarnessList } } } },
});

const refreshRoute = createRoute({
  method: "post", path: "/api/v1/instance/harnesses/refresh", tags,
  summary: "Refresh the release and model information on an execution runtime",
  request: { body: { required: true, content: { "application/json": { schema: z.object({
    companyId: z.uuid(), kind: DetectedHarnessKind, runtimeId: z.string().max(255).optional(), agentId: z.uuid().optional(),
  }) } } } },
  responses: { 202: { description: "Refresh queued", content: { "application/json": { schema: z.object({}) } } }, 403: errorResponse("Access denied"), 404: errorResponse("Unavailable harness or runtime") },
});

const startLoginRoute = createRoute({
  method: "post",
  path: "/api/v1/instance/harnesses/claude_local/login",
  tags,
  summary: "Start a Claude Code sign-in; the token is stored as the organization's CLAUDE_CODE_OAUTH_TOKEN",
  request: { body: { required: true, content: { "application/json": { schema: ClaudeLoginStart } } } },
  responses: { 201: sessionJson("Started"), 409: errorResponse("A sign-in is already in progress") },
});

const getLoginRoute = createRoute({
  method: "get",
  path: "/api/v1/instance/harnesses/claude_local/login/{id}",
  tags,
  summary: "Sign-in status",
  request: { params: SessionParam },
  responses: { 200: sessionJson("Session"), 404: errorResponse("Not found") },
});

const codeRoute = createRoute({
  method: "post",
  path: "/api/v1/instance/harnesses/claude_local/login/{id}/code",
  tags,
  summary: "Submit the code from the browser",
  request: { params: SessionParam, body: { required: true, content: { "application/json": { schema: ClaudeLoginCode } } } },
  responses: { 200: sessionJson("Completing"), 400: errorResponse("Validation failed"), 404: errorResponse("Not found"), 409: errorResponse("Not waiting for a code") },
});

const cancelRoute = createRoute({
  method: "post",
  path: "/api/v1/instance/harnesses/claude_local/login/{id}/cancel",
  tags,
  summary: "Cancel a sign-in",
  request: { params: SessionParam },
  responses: { 200: sessionJson("Cancelled"), 404: errorResponse("Not found") },
});

export function harnessRoutes(deps: { discovery: HarnessDiscovery; claudeLogin: ClaudeLoginService; capabilities: CapabilityDeps }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const input = c.req.valid("query");
    if (input.companyId) await requireCapability(deps.capabilities, c, input.companyId, "company:read");
    else await requireInstanceAdmin(deps.capabilities, c);
    return c.json(await deps.discovery.list(input), 200);
  });
  app.openapi(createRoute({
    method: "post", path: "/api/v1/instance/harnesses/check-installed", tags,
    summary: "Queue release and model checks for installed worker harnesses",
    request: { query: z.object({ kind: DetectedHarnessKind.optional() }) },
    responses: { 202: { description: "Checks scheduled", content: { "application/json": { schema: z.object({ workers: z.number() }) } } },
      403: errorResponse("Instance administrators only") },
  }), async c => {
    await requireInstanceAdmin(deps.capabilities, c);
    const orgs = await deps.capabilities.db.select({ id: companies.id }).from(companies);
    for (const org of orgs) await requireCapability(deps.capabilities, c, org.id, "agents:configure");
    return c.json({ workers: await deps.discovery.refreshInstalled(orgs.map(org => org.id), c.req.valid("query").kind) }, 202);
  });
  app.openapi(refreshRoute, async (c) => {
    const input = c.req.valid("json");
    await requireCapability(deps.capabilities, c, input.companyId, "agents:configure");
    await deps.discovery.refresh(input);
    return c.json({}, 202);
  });
  app.openapi(startLoginRoute, async (c) => c.json(await deps.claudeLogin.start(c.req.valid("json")), 201));
  app.openapi(getLoginRoute, async (c) => {
    const { id } = c.req.valid("param");
    const session = deps.claudeLogin.get(id);
    if (!session) throw new NotFoundError("Sign-in session not found", { sessionId: id });
    return c.json(session, 200);
  });
  app.openapi(codeRoute, async (c) => c.json(await deps.claudeLogin.submitCode(c.req.valid("param").id, c.req.valid("json").code), 200));
  app.openapi(cancelRoute, async (c) => c.json(deps.claudeLogin.cancel(c.req.valid("param").id), 200));
  return app;
}
