import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { SetupChangeList, TeamInstruction, TeamInstructionList, TeamInstructionWrite } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { TeamInstructionService } from "../services/team-instructions";
import { errorResponse } from "./responses";

/**
 * Plan Task B4: the team's instructions. Any person of the organization reads them. An add, an edit and a removal
 * need `skills:write`, which `capability-table.ts` gives each write. Only a person writes a line.
 */
export interface TeamInstructionRouteDeps {
  instructions: Pick<TeamInstructionService, "list" | "add" | "edit" | "remove" | "setupChanges">;
  principal: PrincipalResolver;
}

const tags = ["Team instructions"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { "application/json": { schema } } } });
const notFound = errorResponse("Organization, team or instruction not found");
const agentKey = errorResponse("An agent key cannot write an instruction");
const forbidden = errorResponse("The role does not allow it");

const TeamParam = z.object({ companyId: z.uuid(), id: z.uuid() });
const LineParam = z.object({ companyId: z.uuid(), id: z.uuid(), instructionId: z.uuid() });
const path = "/api/v1/companies/{companyId}/teams/{id}/instructions";

const r = {
  list: createRoute({ method: "get", path, tags, summary: "The team's instructions, each with the person's quote and the date", request: { params: TeamParam }, responses: { 200: json("Instructions", TeamInstructionList), 404: notFound } }),
  add: createRoute({
    method: "post",
    path,
    tags,
    summary: "A person adds a line that says how the team works",
    request: { params: TeamParam, ...body(TeamInstructionWrite) },
    responses: { 201: json("The line", TeamInstruction), 400: errorResponse("Validation failed"), 401: agentKey, 403: forbidden, 404: notFound },
  }),
  edit: createRoute({
    method: "patch",
    path: `${path}/{instructionId}`,
    tags,
    summary: "A person changes the text of a line; the quote and the date stay",
    request: { params: LineParam, ...body(TeamInstructionWrite) },
    responses: { 200: json("The line", TeamInstruction), 400: errorResponse("Validation failed"), 401: agentKey, 403: forbidden, 404: notFound },
  }),
  setupChanges: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/teams/{id}/setup-changes",
    tags,
    summary: "The setup changes the lead made after a note of the person, each with the person's words",
    request: { params: TeamParam },
    responses: { 200: json("Setup changes", SetupChangeList), 404: notFound },
  }),
  remove: createRoute({
    method: "delete",
    path: `${path}/{instructionId}`,
    tags,
    summary: "A person removes a line",
    request: { params: LineParam },
    responses: { 204: { description: "Removed" }, 401: agentKey, 403: forbidden, 404: notFound },
  }),
};

export function teamInstructionRoutes(deps: TeamInstructionRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.list, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.instructions.list(companyId, id) }, 200);
  });
  app.openapi(r.setupChanges, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.instructions.setupChanges(companyId, id) }, 200);
  });
  app.openapi(r.add, async (c) => {
    const user = await requireUser(deps.principal, c);
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.instructions.add(companyId, id, { text: c.req.valid("json").text }, user.id), 201);
  });
  app.openapi(r.edit, async (c) => {
    await requireUser(deps.principal, c);
    const { companyId, id, instructionId } = c.req.valid("param");
    return c.json(await deps.instructions.edit(companyId, id, instructionId, c.req.valid("json").text), 200);
  });
  app.openapi(r.remove, async (c) => {
    await requireUser(deps.principal, c);
    const { companyId, id, instructionId } = c.req.valid("param");
    await deps.instructions.remove(companyId, id, instructionId);
    return c.body(null, 204);
  });
  return app;
}
