import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ToolPermissionClear, ToolPermissionList, ToolPermissionWrite, ToolPermissionWriteResult } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ToolPermissionService } from "../services/tool-permissions";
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
  summary: "A person sets one tool to Allow, Ask me first or Off, for one team or for every team",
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
  summary: "A person clears the choice for one tool, so the tool goes back to a wider row or to its default",
  request: { params: CompanyIdParam, query: ToolPermissionClear },
  responses: { 200: json("The cleared setting", ToolPermissionWriteResult), 400: errorResponse("Validation failed"), 403: personOnly, 404: notFound },
});

/**
 * The capability table gives each write `tools:configure`. The route also reads the principal: only a person writes
 * a setting. An agent's token gets 403 from the agent surface before the route runs.
 */
export function toolPermissionRoutes(deps: { toolPermissions: ToolPermissionService; principal: PrincipalResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  const person = async (c: Parameters<typeof requireUser>[1]) => ({ kind: "user" as const, id: (await requireUser(deps.principal, c)).id });
  app.openapi(listRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await deps.toolPermissions.list(companyId, c.req.valid("query").businessFunctionId ?? null), 200);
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
  return app;
}
