import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  RunList,
  Task,
  TaskBlockerList,
  TaskComment,
  TaskCommentCreate,
  TaskCommentPatch,
  TaskCreate,
  TaskDetail,
  TaskList,
  TaskListQuery,
  TaskPatch,
  TaskRelation,
  TaskRelationCreate,
  TaskThread,
} from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { RunEventBus } from "../runtime/event-bus";
import type { RunService } from "../runtime/runs";
import type { TaskService } from "../services/tasks";
import { CompanyIdParam, CompanyScopedIdentifierParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";
import { streamRunEvents } from "./runs";

export interface TaskRouteDeps {
  tasks: TaskService;
  currentActor: CurrentActorResolver;
  runs: RunService;
  bus: RunEventBus;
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

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tasks/{id}",
  tags,
  summary: "Delete a task and everything attached to it",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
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

const threadRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/thread",
  tags,
  summary: "Comments and activity merged by time, ascending",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "Thread", content: { "application/json": { schema: TaskThread } } },
    400: errorResponse("Malformed id"),
    404: errorResponse("Not found"),
  },
});

const blockersRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/blockers",
  tags,
  summary: "Why the task stopped, newest first: every stall cause with when it started and how it was resolved",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Blocker history", content: { "application/json": { schema: TaskBlockerList } } }, 404: errorResponse("Not found") },
});

const addCommentRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/comments",
  tags,
  summary: "Comment on a task as the caller: the operator, or the agent whose key is sent",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TaskCommentCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: TaskComment } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Task not found"),
  },
});

const editCommentRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/comments/{id}",
  tags,
  summary: "Edit a comment's body; stamps edited_at",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TaskCommentPatch } } } },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: TaskComment } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Not found"),
  },
});

const removeCommentRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/comments/{id}",
  tags,
  summary: "Delete a comment; its activity row stays",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const runsForTaskRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/runs",
  tags,
  summary: "The task's runs, newest first",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Runs", content: { "application/json": { schema: RunList } } }, 404: errorResponse("Not found") },
});

const runsStreamRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/runs/stream",
  tags,
  summary: "Server-sent events for every run of the task, so the thread opens one connection",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "text/event-stream of RunEvent frames; `event` is the kind, `id` the seq", content: { "text/event-stream": { schema: z.string() } } }, 404: errorResponse("Not found") },
});

export function taskRoutes(deps: TaskRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.tasks.list(c.req.valid("param").companyId, c.req.valid("query")), 200));
  app.openapi(createTaskRoute, async (c) => {
    const actor = await deps.currentActor(c);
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
    const actor = await deps.currentActor(c);
    return c.json(await deps.tasks.patch(companyId, id, c.req.valid("json"), actor), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.remove(companyId, id, await deps.currentActor(c));
    return c.body(null, 204);
  });
  app.openapi(addRelationRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    return c.json(await deps.tasks.addRelation(companyId, id, c.req.valid("json"), actor), 201);
  });
  app.openapi(removeRelationRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.removeRelation(companyId, id, await deps.currentActor(c));
    return c.body(null, 204);
  });
  app.openapi(threadRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.tasks.thread(companyId, id), 200);
  });
  app.openapi(blockersRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.tasks.blockers(companyId, id), 200);
  });
  app.openapi(runsForTaskRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.get(companyId, id);
    return c.json(await deps.runs.list(companyId, { taskId: id, limit: 200 }), 200);
  });
  app.openapi(runsStreamRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.get(companyId, id); // 404 before the stream opens
    // Live frames only: a status frame names its task in `data.taskId`; every other frame belongs to a run seen on this channel.
    const runIds = new Set((await deps.runs.list(companyId, { taskId: id, limit: 200 })).items.map((run) => run.id));
    return streamRunEvents(c, deps.bus, {
      channel: `company:${companyId}`,
      replay: async () => [],
      accept: (event) => {
        if (event.data.taskId === id) runIds.add(event.runId);
        return runIds.has(event.runId);
      },
    });
  });
  app.openapi(addCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    return c.json(await deps.tasks.addComment(companyId, id, c.req.valid("json"), actor), 201);
  });
  app.openapi(editCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.tasks.editComment(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(removeCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.removeComment(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
