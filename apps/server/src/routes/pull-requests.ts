import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AgentPullRequest, PullRequestOpen, PullRequestSummary, PullRequestView } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { PullRequestService } from "../services/pull-requests";
import type { TrustService } from "../services/trust";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface PullRequestRouteDeps {
  pullRequests: PullRequestService;
  principal: PrincipalResolver;
  trust: Pick<TrustService, "assertInsideBoundary">;
}

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

const r = {
  open: createRoute({
    method: "post",
    path: "/api/v1/agents/me/pull-requests",
    tags: ["Agent (code)"],
    summary: "open_pull_request: the server pushes the agent's commits and opens or updates a draft pull request",
    request: { body: { required: true, content: { "application/json": { schema: PullRequestOpen } } } },
    responses: {
      200: json("The pull request after the push", PullRequestSummary),
      202: json("The push still runs. Read the outcome with get_pull_request.", PullRequestSummary),
      400: errorResponse("A field is not valid, such as a preview path that is not a path"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The agent is not the task's assignee, or the run works on another task"),
      404: errorResponse("Task not found"),
      409: errorResponse("Someone changed the branch, or the pull request is merged"),
      422: errorResponse("No repository, no clone, no new commit, another driver, or GitHub refused the push"),
      502: errorResponse("GitHub or the repository did not answer"),
    },
  }),
  read: createRoute({
    method: "get",
    path: "/api/v1/agents/me/pull-requests/{taskId}",
    tags: ["Agent (code)"],
    summary: "get_pull_request: the state, checks, comments and preview of the task's pull request",
    request: { params: z.object({ taskId: z.uuid() }) },
    responses: { 200: json("The pull request", AgentPullRequest), 401: errorResponse("No agent key"), 403: errorResponse("The task is outside the agent's boundary"), 404: errorResponse("Task not found"), 422: errorResponse("The task has no work product") },
  }),
  ofWorkProduct: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/work-products/{id}/pull-request",
    tags: ["Work products"],
    summary: "The pull request of one work product",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("The pull request", PullRequestView), 404: errorResponse("No such work product, or it has no pull request") },
  }),
};

export function pullRequestRoutes(deps: PullRequestRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.open, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const body = c.req.valid("json");
    await deps.trust.assertInsideBoundary(p, { taskId: body.taskId });
    const { pushing, pullRequest } = await deps.pullRequests.open({ companyId: p.companyId, agentId: p.agentId, taskId: p.taskId ?? null, runId: p.runId }, body);
    return pushing ? c.json(pullRequest, 202) : c.json(pullRequest, 200);
  });
  app.openapi(r.read, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { taskId } = c.req.valid("param");
    await deps.trust.assertInsideBoundary(p, { taskId });
    return c.json(await deps.pullRequests.read({ companyId: p.companyId, agentId: p.agentId, taskId: p.taskId ?? null }, taskId), 200);
  });
  app.openapi(r.ofWorkProduct, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.pullRequests.ofWorkProduct(companyId, id), 200);
  });
  return app;
}
