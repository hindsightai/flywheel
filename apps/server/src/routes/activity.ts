import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ActivityHub, AgentActionList, AgentActionResultFilter, CompanyNote, Timeline, TimelineEntry } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ActivityService } from "../services/activity";
import type { AuditService } from "../services/audit";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const notFound = errorResponse("Company not found");
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

const route = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/activity",
  tags: ["Activity"],
  summary: "The activity hub: recent runs, today's run and cost counts, and the activity feed",
  request: { params: CompanyIdParam },
  responses: { 200: json("Activity hub", ActivityHub), 404: notFound },
});

const auditRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/audit/agent-actions",
  tags: ["Activity"],
  summary: "What agents did, newest first; result=refused is the interesting one",
  request: {
    params: CompanyIdParam,
    query: z.object({ result: AgentActionResultFilter.default("all"), limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().optional() }),
  },
  responses: { 200: json("Actions", AgentActionList), 404: notFound },
});

const auditCsvRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/audit/agent-actions.csv",
  tags: ["Activity"],
  summary: "The same rows as a spreadsheet, every cell defused",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "CSV" }, 404: notFound },
});

const timelineRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/timeline",
  tags: ["Activity"],
  summary: "One chronological feed across tasks, runs, approvals, hires and notes",
  request: { params: CompanyIdParam, query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().optional() }) },
  responses: { 200: json("Timeline", Timeline), 404: notFound },
});

const noteRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/timeline/notes",
  tags: ["Activity"],
  summary: "Write a note on the company's own feed",
  request: { params: CompanyIdParam, body: { content: { "application/json": { schema: CompanyNote } } } },
  responses: { 201: json("Note", TimelineEntry), 404: notFound },
});

const runTasksRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/runs/{id}/tasks",
  tags: ["Activity"],
  summary: "Which tasks a run touched or made",
  request: { params: CompanyScopedIdParam },
  responses: { 200: json("Task ids", z.object({ taskIds: z.array(z.uuid()) })), 404: errorResponse("Run not found") },
});

export function activityRoutes(deps: { activity: ActivityService; audit: AuditService; principal: PrincipalResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => c.json(await deps.activity.get(c.req.valid("param").companyId), 200));

  app.openapi(auditRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const { result, limit, cursor } = c.req.valid("query");
    return c.json(await deps.audit.agentActions(companyId, { result, limit, ...(cursor ? { cursor } : {}) }), 200);
  });

  /**
   * The CSV, as a download.
   *
   * `text/csv` plus `Content-Disposition: attachment`, so a browser saves it rather than rendering it —
   * and every cell is already defused against the spreadsheet-formula problem by `csvCell`.
   */
  app.openapi(auditCsvRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const csv = await deps.audit.agentActionsCsv(companyId);
    c.header("content-type", "text/csv; charset=utf-8");
    c.header("content-disposition", `attachment; filename="agent-actions.csv"`);
    return c.body(csv, 200);
  });

  app.openapi(timelineRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const { limit, cursor } = c.req.valid("query");
    return c.json(await deps.audit.timeline(companyId, { limit, ...(cursor ? { cursor } : {}) }), 200);
  });

  app.openapi(noteRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.audit.note(companyId, c.req.valid("json").body, user.id), 201);
  });

  app.openapi(runTasksRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ taskIds: await deps.audit.tasksForRun(companyId, id) }, 200);
  });

  return app;
}
