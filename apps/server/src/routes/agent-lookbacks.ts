import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  CompleteLookbackInput, CompleteLookbackResult, LookbackSource, LookbackSourceRef, ReflectOnLookbacksInput, ReflectOnLookbacksResult,
} from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type AgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { TrustService } from "../services/trust";
import { errorResponse } from "./responses";

type BoundAgent = AgentPrincipal & { runId: string };
interface LookbackActions {
  complete(principal: BoundAgent, input: CompleteLookbackInput): Promise<z.infer<typeof CompleteLookbackResult>>;
  reflect(principal: BoundAgent, input: ReflectOnLookbacksInput): Promise<z.infer<typeof ReflectOnLookbacksResult>>;
}

const errors = {
  400: errorResponse("Invalid review input"),
  401: errorResponse("Agent run required"),
  403: errorResponse("Outside the assigned review"),
  404: errorResponse("Lookback not found"),
  409: errorResponse("Lookback unavailable"),
};
const complete = createRoute({
  method: "post", path: "/api/v1/agents/me/lookback/complete", tags: ["Agent (work products)"],
  summary: "Save the assigned lead's review",
  request: { body: { required: true, content: { "application/json": { schema: CompleteLookbackInput } } } },
  responses: { 200: { description: "Review saved", content: { "application/json": { schema: CompleteLookbackResult } } }, ...errors },
});
const reflect = createRoute({
  method: "post", path: "/api/v1/agents/me/lookback/reflect", tags: ["Agent (work products)"],
  summary: "Search earlier lookbacks for the assigned review",
  request: { body: { required: true, content: { "application/json": { schema: ReflectOnLookbacksInput } } } },
  responses: { 200: { description: "Answer and sources", content: { "application/json": { schema: ReflectOnLookbacksResult } } }, ...errors },
});

const readSource = createRoute({
  method: "get", path: "/api/v1/agents/me/lookback/source", tags: ["Agent (work products)"],
  summary: "Read an original source from the assigned review",
  request: { query: z.strictObject({ sourceRef: LookbackSourceRef }) },
  responses: { 200: { description: "Review evidence", content: { "application/json": { schema: LookbackSource } } }, ...errors },
});

export function agentLookbackRoutes(deps: { principal: PrincipalResolver; trust: Pick<TrustService, "assertInsideBoundary">; lookbacks: LookbackActions; readSource(p: BoundAgent, sourceRef: string): Promise<LookbackSource> }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(readSource, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.readSource(p, c.req.valid("query").sourceRef), 200);
  });
  app.openapi(complete, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.lookbacks.complete(p, c.req.valid("json")), 200);
  });
  app.openapi(reflect, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.lookbacks.reflect(p, c.req.valid("json")), 200);
  });
  return app;
}
