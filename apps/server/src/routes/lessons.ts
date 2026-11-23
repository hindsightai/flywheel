import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { LessonBoard, LessonEdit, LessonRevert, LessonVersionPreview, LessonWork } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { LessonService, LessonTarget } from "../services/lessons";
import { errorResponse } from "./responses";

/**
 * Plan Task B1: the lessons of a skill or of an agent. Any person who can read the organization reads them. An edit,
 * a removal and a revert need `skills:write`, which `capability-table.ts` gives each write. Only a person changes a
 * lesson. An agent key gets 401.
 */
export interface LessonRouteDeps {
  lessons: Pick<LessonService, "board" | "edit" | "remove" | "revert" | "preview" | "work">;
  principal: PrincipalResolver;
}

const tags = ["Lessons"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T, required = true) => ({ body: { required, content: { "application/json": { schema } } } });
const notFound = errorResponse("Organization, skill, agent or lesson not found");
const agentKey = errorResponse("An agent key cannot change a lesson");
const personOnly = errorResponse("The role does not allow it");
const replaced = errorResponse("A later version replaced this lesson, or there is no version to go back to");

const TargetParam = z.object({ companyId: z.uuid(), id: z.uuid() });
const LessonParam = z.object({ companyId: z.uuid(), id: z.uuid(), lessonId: z.uuid() });
const VersionParam = z.object({ companyId: z.uuid(), id: z.uuid(), versionNumber: z.coerce.number().int().positive() });

type Owner = "skills" | "agents";
const targetOf = (owner: Owner, id: string): LessonTarget => (owner === "skills" ? { skillId: id } : { agentId: id });

function routesFor(owner: Owner) {
  const of = owner === "skills" ? "a skill" : "an agent";
  return {
    board: createRoute({
      method: "get",
      path: `/api/v1/companies/{companyId}/${owner}/{id}/lessons`,
      tags,
      summary: `The lessons of ${of}: the active version with each lesson's sources, and every version`,
      request: { params: TargetParam },
      responses: { 200: json("The lessons", LessonBoard), 400: errorResponse("Malformed id"), 404: notFound },
    }),
    preview: createRoute({
      method: "get",
      path: `/api/v1/companies/{companyId}/${owner}/{id}/lessons/versions/{versionNumber}`,
      tags,
      summary: `What a revert to one version of the lessons of ${of} brings back, and which lessons a person removed since`,
      request: { params: VersionParam },
      responses: { 200: json("The lessons of the version", LessonVersionPreview), 400: errorResponse("Malformed id"), 404: notFound },
    }),
    work: createRoute({
      method: "get",
      path: `/api/v1/companies/{companyId}/${owner}/{id}/lessons/{lessonId}/work`,
      tags,
      summary: `Plan Task G3: the work made while one lesson of ${of} was in use, and each review answer to the lesson`,
      request: { params: LessonParam },
      responses: { 200: json("The work and the checks of the lesson", LessonWork), 400: errorResponse("Malformed id"), 404: notFound },
    }),
    edit: createRoute({
      method: "patch",
      path: `/api/v1/companies/{companyId}/${owner}/{id}/lessons/{lessonId}`,
      tags,
      summary: `A person changes one lesson of ${of}; the change makes a new version`,
      request: { params: LessonParam, ...body(LessonEdit) },
      responses: { 200: json("The lessons", LessonBoard), 400: errorResponse("Validation failed"), 401: agentKey, 403: personOnly, 404: notFound, 409: replaced },
    }),
    remove: createRoute({
      method: "delete",
      path: `/api/v1/companies/{companyId}/${owner}/{id}/lessons/{lessonId}`,
      tags,
      summary: `A person removes one lesson of ${of}; the removal makes a new version`,
      request: { params: LessonParam },
      responses: { 200: json("The lessons", LessonBoard), 401: agentKey, 403: personOnly, 404: notFound, 409: replaced },
    }),
    revert: createRoute({
      method: "post",
      path: `/api/v1/companies/{companyId}/${owner}/{id}/lessons/revert`,
      tags,
      summary: `A person goes back to an earlier version of the lessons of ${of}`,
      request: { params: TargetParam, ...body(LessonRevert, false) },
      responses: { 200: json("The lessons", LessonBoard), 401: agentKey, 403: personOnly, 404: notFound, 409: replaced },
    }),
  };
}

export function lessonRoutes(deps: LessonRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  for (const owner of ["skills", "agents"] as const) {
    const r = routesFor(owner);
    app.openapi(r.board, async (c) => {
      const { companyId, id } = c.req.valid("param");
      return c.json(await deps.lessons.board(companyId, targetOf(owner, id)), 200);
    });
    app.openapi(r.preview, async (c) => {
      const { companyId, id, versionNumber } = c.req.valid("param");
      return c.json(await deps.lessons.preview(companyId, targetOf(owner, id), versionNumber), 200);
    });
    app.openapi(r.work, async (c) => {
      const { companyId, id, lessonId } = c.req.valid("param");
      return c.json(await deps.lessons.work(companyId, targetOf(owner, id), lessonId), 200);
    });
    app.openapi(r.edit, async (c) => {
      const user = await requireUser(deps.principal, c);
      const { companyId, id, lessonId } = c.req.valid("param");
      await deps.lessons.edit(companyId, targetOf(owner, id), lessonId, c.req.valid("json").text, user.id);
      return c.json(await deps.lessons.board(companyId, targetOf(owner, id)), 200);
    });
    app.openapi(r.remove, async (c) => {
      const user = await requireUser(deps.principal, c);
      const { companyId, id, lessonId } = c.req.valid("param");
      await deps.lessons.remove(companyId, targetOf(owner, id), lessonId, user.id);
      return c.json(await deps.lessons.board(companyId, targetOf(owner, id)), 200);
    });
    app.openapi(r.revert, async (c) => {
      const user = await requireUser(deps.principal, c);
      const { companyId, id } = c.req.valid("param");
      // The body is optional. With no body, the version before the active one becomes active.
      const versionNumber = (c.req.valid("json") as { versionNumber?: number } | undefined)?.versionNumber;
      // The revert is a new version that names the person who went back.
      await deps.lessons.revert(companyId, targetOf(owner, id), versionNumber, user.id);
      return c.json(await deps.lessons.board(companyId, targetOf(owner, id)), 200);
    });
  }
  return app;
}
