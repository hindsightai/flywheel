import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { rules, type Executor } from "@hindsight-os/db";
import { HINDSIGHT_OS_GUARDRAILS, ToolPermissionClear, ToolPermissionList, ToolPermissionWrite, ToolPermissionWriteResult, WebToolPermissionClear, WebToolPermissionWrite, WebToolSetting, type HindsightOsGroup } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ToolPermissionService } from "../services/tool-permissions";
import type { WebToolService } from "../services/web-tools";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const personOnly = errorResponse("Only a person with tools:configure can change the setting of a tool");
const notFound = errorResponse("No such team, connection or tool in this organization");

/**
 * Task A8: the setting of each tool. With `businessFunctionId`, the list is the page of that team: each connection
 * that the team can reach, and the team's rows and the rows for every team. With no `businessFunctionId`, the list
 * holds each connection and only the rows for every team.
 */
const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-permissions",
  tags,
  summary: "The setting of each tool, for one team or for every team",
  request: { params: CompanyIdParam, query: z.object({ businessFunctionId: z.uuid().optional() }) },
  responses: { 200: json("The settings", ToolPermissionList), 404: notFound },
});

/**
 * Sets the person's choice for one tool. A null `businessFunctionId` sets it for every team, and the answer's
 * `scope` is `everyTeam`, and `overriddenBy` lists each team whose own row still decides. A choice of Allow lets go
 * each waiting call of the connection that every check now passes. An Allow on the `*` row of a Composio connection
 * needs `confirmAllowsRisky`.
 */
const putRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/tool-permissions",
  tags,
  summary: "The boss sets one tool to Allow, Ask me first or Off, for one team or for every team",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ToolPermissionWrite } } } },
  responses: { 200: json("The setting, and the calls it let go", ToolPermissionWriteResult), 400: errorResponse("Validation failed"), 403: personOnly, 404: notFound },
});

/**
 * Clears the person's choice for one tool. With no `businessFunctionId`, it clears the choice for every team. Each
 * waiting call of the connection that every check now passes goes ahead.
 */
const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-permissions",
  tags,
  summary: "The boss clears the choice for one tool, so the tool goes back to a wider row or to its default",
  request: { params: CompanyIdParam, query: ToolPermissionClear },
  responses: { 200: json("The cleared setting", ToolPermissionWriteResult), 400: errorResponse("Validation failed"), 403: personOnly, 404: notFound },
});

/**
 * Sets web search or web fetch to Allow or Off, for one team or for every team. A web tool runs inside the agent's
 * own runtime, so the server cannot hold a call for a card. The body takes no "Ask me first".
 */
const putWebRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/web-tool-permissions",
  tags,
  summary: "The boss sets web search or web fetch to Allow or Off, for one team or for every team",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: WebToolPermissionWrite } } } },
  responses: { 200: json("The setting", WebToolSetting), 400: errorResponse("Validation failed"), 403: personOnly, 404: notFound },
});

const deleteWebRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/web-tool-permissions",
  tags,
  summary: "The boss clears the choice for web search or web fetch, so it goes back to the setting for every team or to Allow",
  request: { params: CompanyIdParam, query: WebToolPermissionClear },
  responses: { 200: json("The setting after the clear", WebToolSetting), 400: errorResponse("Validation failed"), 403: personOnly, 404: notFound },
});

/** The name of the group of Hindsight OS's own acts. It is the product's name. */
export const HINDSIGHT_OS_GROUP = "Hindsight OS";

/**
 * Task C2: the group "Hindsight OS" of one team. One row for each standard guardrail on an act inside Hindsight OS,
 * in guardrail order. The rules decide each row: an active hold of the act for the team, or for every team, is Ask me
 * first. Else the row is Allow. One query, whatever the count of acts.
 *
 * The page changes a row through the rules routes only: a drop of each guardrail of the team, or a restore of
 * the team's removed guardrail. A rule of the person on the act is listed apart, and the page never drops it. This
 * route writes nothing.
 */
export async function hindsightOsGroup(db: Executor, companyId: string, businessFunctionId: string): Promise<HindsightOsGroup> {
  const acts = HINDSIGHT_OS_GUARDRAILS.map((guardrail) => guardrail.act);
  const rows = await db
    .select({ id: rules.id, businessFunctionId: rules.businessFunctionId, act: rules.act, effect: rules.effect, source: rules.source, status: rules.status })
    .from(rules)
    .where(and(eq(rules.companyId, companyId), isNull(rules.retiredAt), inArray(rules.act, acts), or(isNull(rules.businessFunctionId), eq(rules.businessFunctionId, businessFunctionId))))
    .orderBy(asc(rules.createdAt), asc(rules.id));
  return {
    name: HINDSIGHT_OS_GROUP,
    acts: HINDSIGHT_OS_GUARDRAILS.map((guardrail) => {
      const own = rows.filter((row) => row.act === guardrail.act);
      const holding = own.filter((row) => row.status === "active" && row.effect === "hold");
      const ofTeam = holding.filter((row) => row.businessFunctionId === businessFunctionId);
      const everyTeam = holding.some((row) => row.businessFunctionId === null);
      // The newest removed guardrail of the team. A restore brings back its text and its setting.
      const removed = own.filter((row) => row.businessFunctionId === businessFunctionId && row.status === "dropped" && row.source === "guardrail").at(-1);
      const scope = everyTeam ? "everyTeam" : ofTeam.length > 0 ? "team" : null;
      return {
        act: guardrail.act,
        phrase: guardrail.phrase,
        text: guardrail.text,
        setting: guardrail.setting ?? null,
        permission: scope === null ? "allow" : "ask",
        scope,
        holdingRuleIds: ofTeam.filter((row) => row.source === "guardrail").map((row) => row.id),
        ownRuleIds: ofTeam.filter((row) => row.source !== "guardrail").map((row) => row.id),
        restoreRuleId: removed?.id ?? null,
      };
    }),
  };
}

/**
 * The capability table gives each write `tools:configure`. The route also reads the principal: only a person writes
 * a setting. An agent's token gets 403 from the agent surface before the route runs.
 */
export function toolPermissionRoutes(deps: { db: Executor; toolPermissions: ToolPermissionService; webTools: WebToolService; principal: PrincipalResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  const person = async (c: Parameters<typeof requireUser>[1]) => ({ kind: "user" as const, id: (await requireUser(deps.principal, c)).id });
  app.openapi(listRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const businessFunctionId = c.req.valid("query").businessFunctionId ?? null;
    // The list checks the team first, so a team of another organization gets 404 before the rules are read.
    const list = await deps.toolPermissions.list(companyId, businessFunctionId);
    return c.json({ ...list, hindsightOs: businessFunctionId ? await hindsightOsGroup(deps.db, companyId, businessFunctionId) : null }, 200);
  });
  app.openapi(putRoute, async (c) => {
    const by = await person(c);
    const { companyId } = c.req.valid("param");
    const { permission, confirmAllowsRisky, ...key } = c.req.valid("json");
    return c.json(await deps.toolPermissions.set(companyId, key, permission, by, confirmAllowsRisky === true), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const by = await person(c);
    const { companyId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(await deps.toolPermissions.clear(companyId, { businessFunctionId: query.businessFunctionId ?? null, connectionId: query.connectionId, toolName: query.toolName }, by), 200);
  });
  app.openapi(putWebRoute, async (c) => {
    const by = await person(c);
    const { companyId } = c.req.valid("param");
    const { permission, ...key } = c.req.valid("json");
    return c.json(await deps.webTools.set(companyId, key, permission, by), 200);
  });
  app.openapi(deleteWebRoute, async (c) => {
    const by = await person(c);
    const { companyId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(await deps.webTools.clear(companyId, { businessFunctionId: query.businessFunctionId ?? null, toolName: query.toolName }, by), 200);
  });
  return app;
}
