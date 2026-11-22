import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { z } from "@hono/zod-openapi";
import { LearnedRuleList, RepeatRate, ReplayNotesCount, ReplayNotesRequest, ReplayNotesResult, Rule, RuleChange, RuleCreate, RuleHolding, RuleList, RuleProposal, RuleReason } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { PersonRules } from "../services/person-rules";
import type { ReplayNotes } from "../services/replay-notes";
import type { RuleHoldService } from "../services/rule-holds";
import type { RuleService } from "../services/rules";
import { errorResponse } from "./responses";
import { requireCapability, type CapabilityDeps } from "../auth/capabilities";

export interface RuleRouteDeps {
  principal: PrincipalResolver;
  /** Task A5: an accept that sets a tool to Allow needs `tools:configure`, so the route reads the person's role. */
  capabilities: CapabilityDeps;
  rules: Pick<RuleService, "list" | "history" | "holding" | "create" | "change" | "drop" | "accept" | "propose" | "stopHolding" | "restore" | "acceptSetsPermission">;
  ruleHolds: Pick<RuleHoldService, "declineOffer" | "acceptAllowTool">;
  personRules: Pick<PersonRules, "learned" | "repeatRate">;
  replayNotes: Pick<ReplayNotes, "count" | "replay">;
}

const tags = ["Rules"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { "application/json": { schema } } } });
/** Drop and accept take a body only to carry an optional reason. */
const optionalReason = { body: { required: false, content: { "application/json": { schema: RuleReason } } } };
const notFound = errorResponse("Organization or rule not found");
const replaced = errorResponse("A later change replaced this rule, or the rule was dropped");
const personOnly = errorResponse("An agent cannot change a rule");

const CompanyParam = z.object({ companyId: z.uuid() });
const RuleParam = z.object({ companyId: z.uuid(), id: z.uuid() });
const KeyParam = z.object({ companyId: z.uuid(), key: z.uuid() });

/**
 * The current rules that are active or proposed.
 *
 * With `businessFunctionId`, the list holds that function's rules and the rules for every team.
 */
const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/rules",
  tags,
  summary: "The current rules, active or proposed; with a function, its rules and the rules for every team",
  request: { params: CompanyParam, query: z.object({ businessFunctionId: z.uuid().optional() }) },
  responses: { 200: json("Rules", RuleList), 400: errorResponse("Malformed id") },
});

/**
 * Plan Part C, Task C4: what the team learned from the person. The active person rules that quote a note, and the
 * ones the person removed in the last 30 days, with the stages and the roles an edit can choose.
 */
const learnedRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/rules/learned",
  tags,
  summary: "The rules the team learned from the person, and the ones the person removed in the last 30 days",
  request: { params: CompanyParam, query: z.object({ teamId: z.uuid() }) },
  responses: { 200: json("What the team learned from the person", LearnedRuleList), 400: errorResponse("Malformed id"), 404: errorResponse("Organization or team not found") },
});

/**
 * Plan Part K, Task K1: how often the person repeated themself. It reads one function, or each function of one
 * team. The window is the last `days` days, 30 by default.
 */
const repeatRateRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/rules/repeat-rate",
  tags,
  summary: "How many of the person's notes in the window restate a rule the team already had",
  request: {
    params: CompanyParam,
    query: z
      .object({ businessFunctionId: z.uuid().optional(), teamId: z.uuid().optional(), days: z.coerce.number().int().min(1).max(365).default(30) })
      .refine((query) => (query.businessFunctionId === undefined) !== (query.teamId === undefined), { message: "Name a business function or a team, and only one" }),
  },
  responses: { 200: json("The notes and the repeats", RepeatRate), 400: errorResponse("Name a business function or a team, and only one"), 404: errorResponse("Organization, business function or team not found") },
});

/**
 * Plan Part L, Task L4: how many notes of the person in one function have no outcome hit. A replay calls the
 * distiller once for each. Only a person reads it.
 */
const replayCountRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/business-functions/{id}/replay-notes",
  tags,
  summary: "How many notes of the person a replay sends to the distiller",
  request: { params: RuleParam },
  responses: { 200: json("The count of notes", ReplayNotesCount), 400: errorResponse("Malformed id"), 401: errorResponse("An agent key cannot replay notes"), 404: errorResponse("Organization or business function not found") },
});

/**
 * Plan Part L, Task L4: a person replays the notes of one function into rules, oldest first. Each note with no
 * outcome hit goes through the distiller, then the rules, then the sweep. A dry run says what it would do and writes
 * nothing.
 */
const replayRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/business-functions/{id}/replay-notes",
  tags,
  summary: "Replay the notes of the person in one function into rules; a dry run writes nothing",
  request: { params: RuleParam, ...body(ReplayNotesRequest) },
  responses: { 200: json("What each note made, or would make", ReplayNotesResult), 400: errorResponse("Validation failed"), 401: errorResponse("An agent key cannot replay notes"), 404: errorResponse("Organization or business function not found") },
});

/**
 * Plan Part C, Task C4: a person restores a removed person rule. The server writes a new active row under the same
 * key. Any row of the chain names the rule. Tool permissions, Task C2: a removed guardrail can be restored too. The
 * Tools page does this when the person sets an act of Hindsight OS to Ask me first.
 */
const restoreRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/rules/{key}/restore",
  tags,
  summary: "A person restores a removed rule from the person or a removed guardrail; the server writes a new active row under the same key",
  request: { params: KeyParam },
  responses: { 200: json("The active row", Rule), 403: personOnly, 404: notFound, 409: errorResponse("The rule is not a removed rule from the person or a removed guardrail") },
});

/** Every row of one rule, oldest first. Any row of the chain names the whole chain. */
const historyRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/rules/{id}/history",
  tags,
  summary: "Every row of one rule, oldest first",
  request: { params: RuleParam },
  responses: { 200: json("The rows of the rule", RuleList), 400: errorResponse("Malformed id"), 404: notFound },
});

/** A person writes a rule. It is active at once. The agent surface refuses an agent key here with 403. */
const createRuleRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/rules",
  tags,
  summary: "A person writes a rule; it is active at once",
  request: { params: CompanyParam, ...body(RuleCreate) },
  responses: { 201: json("The rule", Rule), 400: errorResponse("Validation failed"), 403: personOnly, 404: errorResponse("Organization or business function not found") },
});

/** A person changes a rule. The server writes a new row and retires the old one. */
const changeRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/rules/{id}",
  tags,
  summary: "A person changes a rule; the server writes a new row and retires the old one",
  request: { params: RuleParam, ...body(RuleChange) },
  responses: { 200: json("The new row", Rule), 400: errorResponse("Validation failed"), 403: personOnly, 404: notFound, 409: replaced },
});

/** A person drops a rule or a proposal. The history keeps a row with the status `dropped`. A request that no rule holds now is released. */
const dropRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/rules/{id}/drop",
  tags,
  summary: "A person drops a rule or a proposal; the history keeps it as dropped",
  request: { params: RuleParam, ...optionalReason },
  responses: { 200: json("The dropped row", Rule), 403: personOnly, 404: notFound, 409: replaced },
});

/** A person accepts a proposal from an agent. The rule becomes active. */
const acceptRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/rules/{id}/accept",
  tags,
  summary: "A person accepts a proposal from an agent; the rule becomes active",
  request: { params: RuleParam, ...optionalReason },
  responses: { 200: json("The active row", Rule), 403: personOnly, 404: notFound, 409: errorResponse("The rule is not a proposal") },
});

/**
 * A person declines the offer to hold a sample. The rule and its count stay as they are.
 *
 * To accept the offer, the person changes the rule to the setting the offer names.
 */
const declineOfferRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/rules/{id}/decline-offer",
  tags,
  summary: "A person declines the offer to hold a sample; the product waits 30 days before it offers again",
  request: { params: RuleParam },
  responses: { 200: json("The rule", Rule), 403: personOnly, 404: notFound, 409: errorResponse("The product is not making an offer on this rule, or a later change replaced it") },
});

/**
 * Task A5: a person accepts the offer to allow the tool of the last approval. The server sets the tool to Allow for
 * the rule's function, or for every team on a rule for every team. It writes no rule.
 */
const allowToolRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/rules/{id}/allow-tool",
  tags,
  summary: "A person accepts the offer to allow a tool; the server sets the tool to Allow for the rule's team",
  request: { params: RuleParam },
  responses: { 200: json("The rule, with the offer gone", Rule), 403: personOnly, 404: notFound, 409: errorResponse("The product is not offering to allow a tool on this rule, or a later change replaced it") },
});

/**
 * Part 1, Task 9: "Stop asking me for this". A person retires a rule that holds an act, from the card it holds. A
 * request that no rule holds now is released, as on a drop. It returns the dropped rule, so the card can undo with a
 * new rule.
 */
const stopHoldingRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/rules/{id}/stop-holding",
  tags,
  summary: "A person stops a hold; the rule is dropped, and a request that no rule holds now is released",
  request: { params: RuleParam },
  responses: { 200: json("The dropped rule", Rule), 403: personOnly, 404: notFound, 409: errorResponse("The rule holds no act the server holds, or a later change replaced it") },
});

/**
 * What a stop of this rule lets go ahead now. The card and the rules screen read it before the person stops the rule.
 * With `requestId`, the count splits by that request's function. With `businessFunctionId`, it splits by that function.
 */
const holdingRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/rules/{id}/holding",
  tags,
  summary: "Where the rule applies, and the pending requests it holds now, here and in other functions",
  request: { params: RuleParam, query: z.object({ requestId: z.uuid().optional(), businessFunctionId: z.uuid().optional() }) },
  responses: { 200: json("What the rule holds now", RuleHolding), 400: errorResponse("Malformed id"), 404: notFound },
});

/**
 * An agent proposes a rule for its own organization, and says why.
 *
 * The proposal waits for a person. Only a person accepts it, and only then do the agents obey it.
 */
const proposeRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/rules",
  tags: ["Agent (rules)"],
  summary: "propose_rule: an agent proposes a rule; it waits for a person to accept it",
  request: body(RuleProposal),
  responses: { 201: json("The proposal", Rule), 400: errorResponse("Validation failed, the proposal has no reason, or it holds an act its sentence allows"), 401: errorResponse("No agent key"), 404: errorResponse("The business function is not this organization's") },
});

export function ruleRoutes(deps: RuleRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const person = async (c: Parameters<typeof requireUser>[1]) => ({ kind: "user" as const, id: (await requireUser(deps.principal, c)).id });

  app.openapi(listRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json({ items: await deps.rules.list(companyId, c.req.valid("query").businessFunctionId) }, 200);
  });
  app.openapi(learnedRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await deps.personRules.learned(companyId, c.req.valid("query").teamId), 200);
  });
  app.openapi(repeatRateRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const { businessFunctionId, teamId, days } = c.req.valid("query");
    return c.json(await deps.personRules.repeatRate(companyId, businessFunctionId ? { businessFunctionId } : { teamId: teamId! }, days), 200);
  });
  app.openapi(replayCountRoute, async (c) => {
    await person(c);
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.replayNotes.count(companyId, id), 200);
  });
  app.openapi(replayRoute, async (c) => {
    await person(c);
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.replayNotes.replay(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(restoreRoute, async (c) => {
    const actor = await person(c);
    const { companyId, key } = c.req.valid("param");
    return c.json(await deps.rules.restore(companyId, key, actor), 200);
  });
  app.openapi(historyRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.rules.history(companyId, id) }, 200);
  });
  app.openapi(holdingRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.rules.holding(companyId, id, c.req.valid("query")), 200);
  });
  app.openapi(createRuleRoute, async (c) => {
    const actor = await person(c);
    return c.json(await deps.rules.create(c.req.valid("param").companyId, c.req.valid("json"), actor), 201);
  });
  app.openapi(changeRoute, async (c) => {
    const actor = await person(c);
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.rules.change(companyId, id, c.req.valid("json"), actor), 200);
  });
  app.openapi(dropRoute, async (c) => {
    const actor = await person(c);
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.rules.drop(companyId, id, actor, c.req.valid("json")?.reason), 200);
  });
  app.openapi(acceptRoute, async (c) => {
    const actor = await person(c);
    const { companyId, id } = c.req.valid("param");
    // The capability table gives this route `approvals:decide`. An allow proposal sets a tool to Allow, as the Tools page does.
    if (await deps.rules.acceptSetsPermission(companyId, id)) await requireCapability(deps.capabilities, c, companyId, "tools:configure");
    return c.json(await deps.rules.accept(companyId, id, actor, c.req.valid("json")?.reason), 200);
  });
  app.openapi(declineOfferRoute, async (c) => {
    await person(c);
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.ruleHolds.declineOffer(companyId, id), 200);
  });
  app.openapi(allowToolRoute, async (c) => {
    const actor = await person(c);
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.ruleHolds.acceptAllowTool(companyId, id, actor), 200);
  });
  app.openapi(stopHoldingRoute, async (c) => {
    const actor = await person(c);
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.rules.stopHolding(companyId, id, actor), 200);
  });
  app.openapi(proposeRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.rules.propose(p.companyId, c.req.valid("json"), { kind: "agent", id: p.agentId }), 201);
  });
  return app;
}
