import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AgentRetireByAgent, FunctionCreateByAgent, HeldActResult, PacingChangeByAgent, RepositoryChoose, SolutionInstallByAgent, TaskCancelByAgent, TeamCreateByAgent, TestingChange } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { HeldActService } from "../services/held-acts";
import type { TrustService } from "../services/trust";
import { errorResponse } from "./responses";

interface HeldActRouteDeps {
  heldActs: HeldActService;
  principal: PrincipalResolver;
  trust: Pick<TrustService, "assertInsideBoundary">;
}

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { "application/json": { schema } } } });

/** Part C5: acts an agent asks for. A rule of the act decides whether a person approves first. */
const r = {
  cancel: createRoute({
    method: "post",
    path: "/api/v1/agents/me/tasks/{id}/cancel",
    tags: ["Agent (tasks)"],
    summary: "cancel_task: an agent cancels a task it created, or the lead cancels a task of its function. A rule with the act cancel_task holds the lead's cancel for a person",
    request: { params: z.object({ id: z.uuid() }), ...body(TaskCancelByAgent) },
    responses: {
      200: json("The task is cancelled", HeldActResult),
      202: json("A rule holds the cancel. The request waits for a person", HeldActResult),
      400: errorResponse("No reason"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the task's function, or outside the agent's boundary"),
      404: errorResponse("Task not found"),
      409: errorResponse("The task is closed, or it waits on the person"),
    },
  }),
  testing: createRoute({
    method: "post",
    path: "/api/v1/agents/me/testing",
    tags: ["Agent (plan)"],
    summary: "change_testing: the lead turns testing of its function on or off. A rule with the act change_testing holds the change for a person",
    request: body(TestingChange),
    responses: {
      200: json("Testing changed, or it had that value already", HeldActResult),
      202: json("A rule holds the change. The request waits for a person", HeldActResult),
      400: errorResponse("No reason"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the function"),
      404: errorResponse("Business function not found"),
    },
  }),
  pacing: createRoute({
    method: "patch",
    path: "/api/v1/agents/me/pacing",
    tags: ["Agent (plan)"],
    summary: "change_pacing: an agent of the team changes some pacing settings of its function. A rule with the act change_pacing holds the change for a person",
    request: body(PacingChangeByAgent),
    responses: {
      200: json("The pacing changed, or it had those values already", HeldActResult),
      202: json("A rule holds the change. The request waits for a person", HeldActResult),
      400: errorResponse("No reason, a key that is not a setting, or a value out of range"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Business function not found"),
    },
  }),
  repository: createRoute({
    method: "post",
    path: "/api/v1/agents/me/repository",
    tags: ["Agent (code)"],
    summary: "choose_repository: the lead picks the repository of its function. The server hires the engineer and adds the stages. A rule with the act choose_repository holds the pick for a person",
    request: body(RepositoryChoose),
    responses: {
      200: json("The function delivers to the repository", HeldActResult),
      202: json("A rule holds the pick. The request waits for a person", HeldActResult),
      400: errorResponse("No reason, no such delivery, or no GitHub App reaches the repository"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the function"),
      404: errorResponse("Business function or channel not found"),
      409: errorResponse("The App cannot change code, the lead's harness cannot, the stages have no one end, or another repository holds this delivery"),
    },
  }),
  retire: createRoute({
    method: "post",
    path: "/api/v1/agents/me/agents/{id}/retire",
    tags: ["Agent (tasks)"],
    summary: "retire_agent: the lead retires an agent of its function. A rule with the act retire_agent holds the retirement for a person",
    request: { params: z.object({ id: z.uuid() }), ...body(AgentRetireByAgent) },
    responses: {
      200: json("The agent is retired, or it was retired already", HeldActResult),
      202: json("A rule holds the retirement. The request waits for a person", HeldActResult),
      400: errorResponse("No reason"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the agent's function, or the agent itself"),
      404: errorResponse("Agent not found"),
    },
  }),
  team: createRoute({
    method: "post",
    path: "/api/v1/agents/me/teams",
    tags: ["Agent (plan)"],
    summary: "create_team: a lead or a supervisor creates a team. A rule with the act create_function holds the creation for a person",
    request: body(TeamCreateByAgent),
    responses: {
      200: json("The team exists", HeldActResult),
      202: json("A rule holds the creation. The request waits for a person", HeldActResult),
      400: errorResponse("No reason, or a slug that is not valid"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The agent leads no team and no function, and is not a supervisor"),
      409: errorResponse("A team with that slug exists already"),
    },
  }),
  function: createRoute({
    method: "post",
    path: "/api/v1/agents/me/business-functions",
    tags: ["Agent (plan)"],
    summary: "create_function: the lead of a team or of one of its functions adds a function to the team, with the standard guardrails. A rule with the act create_function holds the creation for a person",
    request: body(FunctionCreateByAgent),
    responses: {
      200: json("The function exists", HeldActResult),
      202: json("A rule holds the creation. The request waits for a person", HeldActResult),
      400: errorResponse("No reason, or a slug that is not valid"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The agent leads neither the team nor one of its functions"),
      404: errorResponse("Team not found"),
      409: errorResponse("A function with that slug exists already"),
    },
  }),
  install: createRoute({
    method: "post",
    path: "/api/v1/agents/me/solutions/install",
    tags: ["Agent (plan)"],
    summary: "install_catalog_entry: a lead or a supervisor installs a catalog entry, as a person's pick does. A rule with the act create_function holds the install for a person",
    request: body(SolutionInstallByAgent),
    responses: {
      200: json("The entry is installed", HeldActResult),
      202: json("A rule holds the install. The request waits for a person", HeldActResult),
      400: errorResponse("No reason, or a pick that is not valid"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The agent leads no team and no function, or not the team it names"),
      404: errorResponse("No catalog entry with that key, or the team is not found"),
      409: errorResponse("A team or a function with that slug exists already"),
    },
  }),
};

export function heldActRoutes(deps: HeldActRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.cancel, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const { id } = c.req.valid("param");
    await deps.trust.assertInsideBoundary(p, { taskId: id });
    const result = await deps.heldActs.cancelTask({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, id, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.testing, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.changeTesting({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.pacing, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.changePacing({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.repository, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.chooseRepository({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.retire, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.retireAgent({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("param").id, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.team, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.createTeam({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.function, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.createFunction({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.install, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.installCatalogEntry({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  return app;
}
