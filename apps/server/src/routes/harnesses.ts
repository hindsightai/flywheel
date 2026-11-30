import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ClaudeLoginCode, ClaudeLoginSession, ClaudeLoginStart, DetectedHarnessList } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import { NotFoundError } from "../errors";
import type { ClaudeLoginService } from "../services/claude-login";
import type { HarnessService } from "../services/harnesses";
import type { SecretsService } from "../services/secrets";
import { errorResponse } from "./responses";

const tags = ["Instance"];
const SessionParam = z.object({ id: z.uuid() });
const sessionJson = (description: string) => ({ description, content: { "application/json": { schema: ClaudeLoginSession } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/instance/harnesses",
  tags,
  summary: "The coding agents on this machine: what is installed, whether each is signed in, its config fields, and the recommended one",
  request: { query: z.object({ companyId: z.uuid().optional() }) },
  responses: { 200: { description: "Detected harnesses", content: { "application/json": { schema: DetectedHarnessList } } } },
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

export function harnessRoutes(deps: { harnesses: HarnessService; claudeLogin: ClaudeLoginService; secrets: SecretsService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const { companyId } = c.req.valid("query");
    // The company's stored keys count as a sign-in, so a pasted key makes its harness usable without a CLI login.
    const secrets = companyId ? await deps.secrets.keys(companyId) : [];
    return c.json(await deps.harnesses.list({ secrets }), 200);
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
