import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Goal, GoalChange, GoalCreate, GoalDecide, GoalHoldPlan, GoalList, GoalSetResult, GoalStatus, HeldActResult, Hypothesis, HypothesisCreate, HypothesisDecide, HypothesisList, HypothesisStatus, NorthStar, NorthStarChange, NorthStarRead, NorthStarSet, PlanNeeds, ScheduleChange, ScheduleCreate, ScheduleResult, TeamTest, TeamTestCreate, TeamTestDecide } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { GoalService } from "../services/goals";
import type { HeldActService } from "../services/held-acts";
import type { HypothesisService } from "../services/hypotheses";
import type { OutcomeLoop } from "../services/outcome-loop";
import type { NorthStarService } from "../services/north-stars";
import type { TeamTestService } from "../services/team-tests";
import { CompanyScopedIdParam, IdParam } from "./params";
import { errorResponse } from "./responses";

export interface OutcomeRouteDeps {
  northStars: NorthStarService;
  hypotheses: HypothesisService;
  goals: GoalService;
  heldActs: Pick<HeldActService, "changeNorthStar" | "decideHypothesis" | "setGoal" | "changeGoal" | "decideGoal" | "scheduleWork" | "changeScheduledWork">;
  outcomeLoop: Pick<OutcomeLoop, "holdPlan" | "planNeedsFor">;
  teamTests: Pick<TeamTestService, "start" | "decide">;
  principal: PrincipalResolver;
}

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { "application/json": { schema } } } });

/** The function goes in the query, so the route sits under `/agents/me`. */
const FunctionQuery = z.object({ businessFunctionId: z.uuid() });
const HypothesisQuery = FunctionQuery.extend({ status: HypothesisStatus.optional() });
const GoalQuery = FunctionQuery.extend({ status: GoalStatus.optional() });

/** PRD 4.1 and 5.1: the north star of a function. */
const r = {
  set: createRoute({
    method: "put",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/north-star",
    tags: ["Business functions"],
    summary: "The boss sets the north star of a function: the statement, the body and the measures. It ends the active north star and writes the new one, confirmed by the boss",
    request: { params: CompanyScopedIdParam, ...body(NorthStarSet) },
    responses: {
      200: json("The active north star", NorthStar),
      400: errorResponse("Validation failed, or the function does not declare one of the measures"),
      404: errorResponse("Organization or business function not found"),
    },
  }),
  read: createRoute({
    method: "get",
    path: "/api/v1/agents/me/north-star",
    tags: ["Agent (plan)"],
    summary: "read_north_star: the north star of a function, with the value and the trend of each measure from settled readings",
    request: { query: FunctionQuery },
    responses: {
      200: json("The north star and its values. Both are null for a function with no north star", NorthStarRead),
      401: errorResponse("No agent key"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Business function not found"),
    },
  }),
  change: createRoute({
    method: "post",
    path: "/api/v1/agents/me/north-star/changes",
    tags: ["Agent (plan)"],
    summary: "propose_north_star_change: an agent of the team proposes the north star: the statement, the body and the measures. A rule with the act change_north_star holds it for the boss, who approves it or sends it back with a note",
    request: body(NorthStarChange),
    responses: {
      200: json("The north star changed, or it had these values already", HeldActResult),
      202: json("A rule holds the change. The request waits for the boss", HeldActResult),
      400: errorResponse("No reason, or the function does not declare the measure"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Business function not found"),
      409: errorResponse("Another ask changed the request at the same time"),
    },
  }),
  // PRD 4.9 and 5.1: the hypotheses of a function.
  listHypotheses: createRoute({
    method: "get",
    path: "/api/v1/agents/me/hypotheses",
    tags: ["Agent (plan)"],
    summary: "list_hypotheses: the hypotheses of a function, the oldest first. status keeps only that status",
    request: { query: HypothesisQuery },
    responses: {
      200: json("The hypotheses", HypothesisList),
      401: errorResponse("No agent key"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Business function not found"),
    },
  }),
  proposeHypothesis: createRoute({
    method: "post",
    path: "/api/v1/agents/me/hypotheses",
    tags: ["Agent (plan)"],
    summary: "propose_hypothesis: an agent of the team proposes a hypothesis. The status is proposed. With no slug, the server takes one from the title",
    request: body(HypothesisCreate),
    responses: {
      201: json("The hypothesis", Hypothesis),
      400: errorResponse("Validation failed, or the function does not declare one of the measures"),
      401: errorResponse("No agent key"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Business function not found"),
      409: errorResponse("The team uses the slug, or the function has maxOpenHypotheses open hypotheses"),
    },
  }),
  decideHypothesis: createRoute({
    method: "patch",
    path: "/api/v1/agents/me/hypotheses/{id}",
    tags: ["Agent (plan)"],
    summary: "decide_hypothesis: an agent of the team changes the status of a hypothesis. A rule with the act decide_hypothesis holds the decision for the boss",
    request: { params: IdParam, ...body(HypothesisDecide) },
    responses: {
      200: json("The hypothesis has the new status, or it had these values already", HeldActResult),
      202: json("A rule holds the decision. The request waits for the boss", HeldActResult),
      400: errorResponse("No reason, no decision for held, failed or dropped, or too many links of evidence"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Hypothesis not found"),
      409: errorResponse("The hypothesis would open past maxOpenHypotheses, or another ask changed the request at the same time"),
    },
  }),
  // PRD 4.2, 4.3 and 5.1: the goals of a function.
  listGoals: createRoute({
    method: "get",
    path: "/api/v1/agents/me/goals",
    tags: ["Agent (plan)"],
    summary: "list_goals: the goals of a function, the oldest first, each with the numbers of its measure now. status keeps only that status",
    request: { query: GoalQuery },
    responses: {
      200: json("The goals", GoalList),
      401: errorResponse("No agent key"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Business function not found"),
    },
  }),
  setGoal: createRoute({
    method: "post",
    path: "/api/v1/agents/me/goals",
    tags: ["Agent (plan)"],
    summary: "set_goal: an agent of the team sets a goal. A rule with the act set_goal holds it for the boss, and the goal is proposed until the yes",
    request: body(GoalCreate),
    responses: {
      201: json("The goal is active", GoalSetResult),
      202: json("A rule holds the goal. It is proposed, and the request waits for the boss", GoalSetResult),
      400: errorResponse("Validation failed, the function does not declare the measure, the hypothesis is not open, or no start value"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Business function not found"),
      409: errorResponse("The function has maxActiveGoals active and proposed goals, or another ask changed the request at the same time"),
    },
  }),
  changeGoal: createRoute({
    method: "patch",
    path: "/api/v1/agents/me/goals/{id}",
    tags: ["Agent (plan)"],
    summary: "change_goal: an agent of the team changes the target, the end day or the approach of a goal. The act is set_goal. The goal keeps its values while the change waits",
    request: { params: IdParam, ...body(GoalChange) },
    responses: {
      200: json("The goal changed, or it had these values already", GoalSetResult),
      202: json("A rule holds the change. The request waits for the boss", GoalSetResult),
      400: errorResponse("No reason, no field, or an end day on or before the start day"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Goal not found"),
      409: errorResponse("The goal is not proposed or active, or another ask changed the request at the same time"),
    },
  }),
  decideGoal: createRoute({
    method: "post",
    path: "/api/v1/agents/me/goals/{id}/decide",
    tags: ["Agent (plan)"],
    summary: "decide_goal: an agent of the team ends an active goal: met, missed or dropped, with the reason. A rule with the act decide_goal holds it for the boss",
    request: { params: IdParam, ...body(GoalDecide) },
    responses: {
      200: json("The goal ended", GoalSetResult),
      202: json("A rule holds the end. The request waits for the boss", GoalSetResult),
      400: errorResponse("No reason, or a status that does not end a goal"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Goal not found"),
      409: errorResponse("The goal is not active, or another ask changed the request at the same time"),
    },
  }),
  holdPlan: createRoute({
    method: "post",
    path: "/api/v1/agents/me/goals/{id}/hold-plan",
    tags: ["Agent (plan)"],
    summary: "hold_plan: an agent of the team adds no work for an active goal now, with the reason. The goal gets planQuietSince and keeps the reason in planQuietReason. The reason also goes on the open \"Plan the schedule\" task",
    request: { params: IdParam, ...body(GoalHoldPlan) },
    responses: {
      200: json("The goal with planQuietSince", Goal),
      400: errorResponse("No reason, or a reason over 1,000 characters"),
      401: errorResponse("No agent key"),
      403: errorResponse("The goal's function is not the work of the agent's team"),
      404: errorResponse("Goal not found"),
      409: errorResponse("The goal is not active"),
    },
  }),
  planNeeds: createRoute({
    method: "get",
    path: "/api/v1/agents/me/plan-needs",
    tags: ["Agent (plan)"],
    summary: "read_plan_needs: why the team needs a plan now, and the active goals with their approach. The lead reads it, and the agent that the function's routine \"Plan the schedule\" is given to. An empty list of reasons means nothing to plan",
    request: { query: FunctionQuery },
    responses: {
      200: json("The reasons to plan, and the active goals", PlanNeeds),
      401: errorResponse("No agent key"),
      403: errorResponse("The agent is not the lead, and Plan the schedule is not given to it"),
      404: errorResponse("Business function not found"),
    },
  }),
  schedule: createRoute({
    method: "post",
    path: "/api/v1/agents/me/schedule",
    tags: ["Agent (plan)"],
    summary: "schedule_work: an agent of the team puts dated work on the schedule. Each item becomes a scheduled task that starts at its time. A rule with the act schedule_work holds the list for the boss",
    request: body(ScheduleCreate),
    responses: {
      201: json("The work is on the schedule", ScheduleResult),
      202: json("A rule holds the list. The request waits for the boss", ScheduleResult),
      400: errorResponse("A start time that has passed, or a deliverable type, goal or assignee the function does not have"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Business function not found"),
      409: errorResponse("Another ask changed the request at the same time"),
    },
  }),
  changeScheduled: createRoute({
    method: "patch",
    path: "/api/v1/agents/me/schedule/{id}",
    tags: ["Agent (plan)"],
    summary: "change_scheduled_work: an agent of the team moves a scheduled task to a new start time, or cancels it. The act is schedule_work",
    request: { params: IdParam, ...body(ScheduleChange) },
    responses: {
      200: json("The task moved, or it is cancelled", ScheduleResult),
      202: json("A rule holds the change. The request waits for the boss", ScheduleResult),
      400: errorResponse("A start time that has passed, or both a time and cancel"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("The task's function is not the work of the agent's team"),
      404: errorResponse("Task not found"),
      409: errorResponse("The task is not scheduled, or another ask changed the request at the same time"),
    },
  }),
  startTeamTest: createRoute({
    method: "post",
    path: "/api/v1/agents/me/team-tests",
    tags: ["Agent (plan)"],
    summary: "start_team_test: an agent of the team starts a team test of a hypothesis of scope team. The server compares the period before the start day with the periods after it, and opens \"Decide the team test\" on the review day",
    request: body(TeamTestCreate),
    responses: {
      201: json("The team test, with its periods, its switch days and its review day", TeamTest),
      400: errorResponse("A hypothesis that is not an open hypothesis of scope team of the function, or a measure the function does not declare"),
      401: errorResponse("No agent key"),
      403: errorResponse("The function is not the work of the agent's team"),
      404: errorResponse("Business function not found"),
      409: errorResponse("The function runs maxTeamTests team tests already"),
    },
  }),
  decideTeamTest: createRoute({
    method: "post",
    path: "/api/v1/agents/me/team-tests/{id}/decide",
    tags: ["Agent (plan)"],
    summary: "decide_team_test: an agent of the team decides a team test, kept or reverted, with the other causes it checked and the reason. The decision adds evidence to the hypothesis",
    request: { params: IdParam, ...body(TeamTestDecide) },
    responses: {
      200: json("The decided team test", TeamTest),
      400: errorResponse("No otherCausesChecked, no reason, or a decision that is not kept or reverted"),
      401: errorResponse("No agent key"),
      403: errorResponse("The test's function is not the work of the agent's team"),
      404: errorResponse("Team test not found"),
      409: errorResponse("The team test is decided already"),
    },
  }),
};

export function outcomeRoutes(deps: OutcomeRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.set, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.northStars.set(companyId, id, c.req.valid("json"), { kind: "user", id: user.id }), 200);
  });
  app.openapi(r.read, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.northStars.readForAgent(p.companyId, p.agentId, c.req.valid("query").businessFunctionId), 200);
  });
  app.openapi(r.change, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.changeNorthStar({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.listHypotheses, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { businessFunctionId, status } = c.req.valid("query");
    return c.json({ items: await deps.hypotheses.listForAgent(p.companyId, p.agentId, businessFunctionId, status) }, 200);
  });
  app.openapi(r.proposeHypothesis, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.hypotheses.propose(p.companyId, p.agentId, c.req.valid("json")), 201);
  });
  app.openapi(r.decideHypothesis, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.decideHypothesis({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("param").id, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.listGoals, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { businessFunctionId, status } = c.req.valid("query");
    return c.json({ items: await deps.goals.listForAgent(p.companyId, p.agentId, businessFunctionId, status) }, 200);
  });
  app.openapi(r.setGoal, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.setGoal({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 201);
  });
  app.openapi(r.changeGoal, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.changeGoal({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("param").id, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.decideGoal, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.decideGoal({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("param").id, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.holdPlan, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.outcomeLoop.holdPlan(p.companyId, p.agentId, c.req.valid("param").id, c.req.valid("json").reason), 200);
  });
  app.openapi(r.planNeeds, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.outcomeLoop.planNeedsFor(p.companyId, p.agentId, c.req.valid("query").businessFunctionId), 200);
  });
  app.openapi(r.schedule, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.scheduleWork({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 201);
  });
  app.openapi(r.changeScheduled, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const result = await deps.heldActs.changeScheduledWork({ companyId: p.companyId, agentId: p.agentId, runId: p.runId }, c.req.valid("param").id, c.req.valid("json"));
    return result.held ? c.json(result, 202) : c.json(result, 200);
  });
  app.openapi(r.startTeamTest, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.teamTests.start(p.companyId, p.agentId, c.req.valid("json")), 201);
  });
  app.openapi(r.decideTeamTest, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.teamTests.decide(p.companyId, p.agentId, c.req.valid("param").id, c.req.valid("json")), 200);
  });
  return app;
}
