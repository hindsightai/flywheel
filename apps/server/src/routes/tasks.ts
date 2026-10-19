import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Task, TaskCreate, TaskDetail, TaskList, TaskListQuery, TaskPatch, TaskRelation, TaskRelationCreate } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import { userActor } from "../services/actors";
import type { TaskService } from "../services/tasks";
import { CompanyIdParam, CompanyScopedIdentifierParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface TaskRouteDeps {
  tasks: TaskService;
  currentUser: CurrentUserResolver;
}

const tags = ["Tasks"];
const taskJson = (description: string) => ({ description, content: { "application/json": { schema: Task } } });
const detailJson = (description: string) => ({ description, content: { "application/json": { schema: TaskDetail } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks",
  tags,
  summary: "List tasks, newest first, with filters and cursor pagination",
  request: { params: CompanyIdParam, query: TaskListQuery },
  responses: {
    200: { description: "Task page", content: { "application/json": { schema: TaskList } } },
    400: errorResponse("Malformed filter or cursor"),
    404: errorResponse("Company not found"),
  },
});

const createTaskRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks",
  tags,
  summary: "Create a task; the identifier is allocated from the project or company counter",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: TaskCreate } } } },
  responses: {
    201: taskJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company, project, goal, parent task, or assignee not found"),
  },
});

const byIdentifierRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/by-identifier/{identifier}",
  tags,
  summary: "Resolve a task by identifier such as OPS-12",
  request: { params: CompanyScopedIdentifierParam },
  responses: { 200: detailJson("Task"), 404: errorResponse("Not found") },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}",
  tags,
  summary: "Get a task with its relations, parent, and children",
  request: { params: CompanyScopedIdParam },
  responses: { 200: detailJson("Task"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/tasks/{id}",
  tags,
  summary: "Edit a task; every change writes activity in the same transaction",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TaskPatch } } } },
  responses: {
    200: taskJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Task, project, goal, parent task, or assignee not found"),
    409: errorResponse("Self-parent or cycle"),
  },
});

const addRelationRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/relations",
  tags,
  summary: "Relate two tasks; blocks is directional, relates_to and duplicates are stored once",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TaskRelationCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: TaskRelation } } },
    400: errorResponse("Validation failed or self-relation"),
    404: errorResponse("Task or related task not found"),
    409: errorResponse("Already related this way"),
  },
});

const removeRelationRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/relations/{id}",
  tags,
  summary: "Remove a relation",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Removed" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

export function taskRoutes(deps: TaskRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.tasks.list(c.req.valid("param").companyId, c.req.valid("query")), 200));
  app.openapi(createTaskRoute, async (c) => {
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.tasks.create(c.req.valid("param").companyId, c.req.valid("json"), actor), 201);
  });
  // Static segment before `{id}`.
  app.openapi(byIdentifierRoute, async (c) => {
    const { companyId, identifier } = c.req.valid("param");
    return c.json(await deps.tasks.getByIdentifier(companyId, identifier), 200);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.tasks.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.tasks.patch(companyId, id, c.req.valid("json"), actor), 200);
  });
  app.openapi(addRelationRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.tasks.addRelation(companyId, id, c.req.valid("json"), actor), 201);
  });
  app.openapi(removeRelationRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.removeRelation(companyId, id, userActor(await deps.currentUser(c)));
    return c.body(null, 204);
  });
  return app;
}
