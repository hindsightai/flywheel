import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  CommentReaction,
  QueuedComment,
  QueuedCommentCreate,
  QueuedCommentList,
  QueuedCommentOrder,
  RunElsewhereList,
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
  TaskMove,
  TaskPatch,
  TaskRelation,
  TaskRelationCreate,
  TaskThread,
} from "@hindsight-os/shared";
import { agents, businessFunctions, tasks, type Database } from "@hindsight-os/db";
import { and, eq } from "drizzle-orm";
import { ForbiddenError } from "../errors";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { RunEventBus } from "../runtime/event-bus";
import type { RunService } from "../runtime/runs";
import type { AgentApiService } from "../services/agent-api";
import type { TaskService } from "../services/tasks";
import type { TrustService } from "../services/trust";
import { CompanyIdParam, CompanyScopedIdentifierParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";
import { streamRunEvents } from "./runs";

export interface TaskRouteDeps {
  tasks: TaskService;
  currentActor: CurrentActorResolver;
  principal: PrincipalResolver;
  agentApi: AgentApiService;
  runs: RunService;
  bus: RunEventBus;
  /** Assignment authorization, the quarantine stamp on an agent's comment, and the redaction on an agent's read. */
  trust: TrustService;
  db: Database;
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
    200: taskJson("The deliverable already has a home task: that task, and no new one"),
    201: taskJson("Created"),
    400: errorResponse("Validation failed, or a field the type does not declare"),
    403: errorResponse("The assignee takes no work assigned from outside"),
    404: errorResponse("Company, project, parent task, assignee, function or type not found"),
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
    403: errorResponse("The assignee takes no work assigned from outside"),
    404: errorResponse("Task, project, goal, parent task, or assignee not found"),
    409: errorResponse("Self-parent or cycle"),
  },
});

const moveRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/move",
  tags,
  summary: "Move a task to a stage of its function, along an edge somebody drew; the stage's owner gets the task",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TaskMove } } } },
  responses: {
    200: taskJson("Moved"),
    400: errorResponse("A move along an edge nobody drew; the sentence names both stages"),
    403: errorResponse("The task is outside the agent's boundary, or outside its team"),
    404: errorResponse("Task or stage not found"),
    409: errorResponse("The task is finished, or its function has no stages"),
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

const reactToCommentRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/comments/{id}/reaction",
  tags,
  summary: "Operator: thumbs up or down on an agent's comment; remembered in the agent's scope like an operator comment",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: CommentReaction } } } },
  responses: { 204: { description: "Remembered" }, 400: errorResponse("Validation failed"), 404: errorResponse("Not found") },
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

const runsElsewhereRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/runs/elsewhere",
  tags,
  summary: "The runs that changed the task while they ran on another task or on none, newest first, each with its own task and what it did here",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Runs", content: { "application/json": { schema: RunElsewhereList } } }, 404: errorResponse("Not found") },
});

const runsStreamRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/runs/stream",
  tags,
  summary: "Server-sent events for every run of the task, so the thread opens one connection",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "text/event-stream of RunEvent frames; `event` is the kind, `id` the seq", content: { "text/event-stream": { schema: z.string() } } }, 404: errorResponse("Not found") },
});

const ForceReleaseBody = z.object({ clearAssignee: z.boolean().default(false) });
const forceReleaseRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/force-release",
  tags,
  summary: "Operator: clear a stuck checkout (and optionally the assignee); a run holding it is cancelled",
  request: { params: CompanyScopedIdParam, body: { required: false, content: { "application/json": { schema: ForceReleaseBody } } } },
  responses: { 200: taskJson("Released"), 401: errorResponse("Operator only"), 404: errorResponse("Not found") },
});
const listQueuedRoute = createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tasks/{id}/queued-comments", tags, summary: "Comments queued for the agent's next run, and those already delivered", request: { params: CompanyScopedIdParam }, responses: { 200: { description: "Queue", content: { "application/json": { schema: QueuedCommentList } } }, 404: errorResponse("Not found") } });
const queueRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/queued-comments",
  tags,
  summary: "Queue a comment for the active run's successor (steer), or interrupt the run and deliver it now; posts plainly when no run is active",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: QueuedCommentCreate } } } },
  responses: { 201: { description: "Queued or delivered", content: { "application/json": { schema: QueuedComment } } }, 400: errorResponse("Validation failed"), 404: errorResponse("Not found") },
});
const orderQueuedRoute = createRoute({ method: "put", path: "/api/v1/companies/{companyId}/tasks/{id}/queued-comments/order", tags, summary: "Reorder the queued comments", request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: QueuedCommentOrder } } } }, responses: { 204: { description: "Reordered" }, 400: errorResponse("Must list every queued comment once"), 404: errorResponse("Not found") } });
const discardQueuedRoute = createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/queued-comments/{id}", tags, summary: "Discard a queued comment before it is delivered", request: { params: CompanyScopedIdParam }, responses: { 204: { description: "Discarded" }, 404: errorResponse("Not found or already delivered") } });

/**
 * An agent moves a task it holds, or a task of a function its team runs. Any other move is refused with 403.
 * A move hands the task to the stage's owner, so a move outside the team would take work from another team.
 */
async function assertTeamMoves(db: Database, companyId: string, taskId: string, agentId: string): Promise<void> {
  const [task] = await db
    .select({ assigneeKind: tasks.assigneeKind, assigneeId: tasks.assigneeId, teamId: businessFunctions.teamId })
    .from(tasks)
    .leftJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)))
    .limit(1);
  // A task that is not here gets the service's own 404.
  if (!task) return;
  if (task.assigneeKind === "agent" && task.assigneeId === agentId) return;
  const [agent] = await db.select({ teamId: agents.teamId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
  if (agent?.teamId && task.teamId === agent.teamId) return;
  throw new ForbiddenError("You can move only your team's tasks.", { taskId });
}

export function taskRoutes(deps: TaskRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.tasks.list(c.req.valid("param").companyId, c.req.valid("query")), 200));
  app.openapi(createTaskRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const body = c.req.valid("json");
    await deps.trust.assertCanAssign(deps.db, companyId, body.assignee ?? null);
    const { reused, ...task } = await deps.tasks.create(companyId, body, await deps.currentActor(c));
    return reused ? c.json(task, 200) : c.json(task, 201);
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
    const body = c.req.valid("json");
    // The agent's `update_task`: a reviewed agent retitles, moves and closes the tasks the operator listed for it, no others.
    const p = await deps.principal(c);
    if (p.kind === "agent") await deps.trust.assertInsideBoundary(p, { taskId: id });
    if (body.assignee !== undefined) await deps.trust.assertCanAssign(deps.db, companyId, body.assignee);
    return c.json(await deps.tasks.patch(companyId, id, body, await deps.currentActor(c)), 200);
  });
  app.openapi(moveRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    // The agent's `move_task`: a reviewed agent moves only the tasks inside its boundary.
    const p = await deps.principal(c);
    if (p.kind === "agent") {
      await deps.trust.assertInsideBoundary(p, { taskId: id });
      await assertTeamMoves(deps.db, companyId, id, p.agentId);
    }
    return c.json(await deps.tasks.move(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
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
  // An agent reads the same thread the operator does, with another reviewed agent's unpublished words replaced by one sentence.
  app.openapi(threadRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const thread = await deps.tasks.thread(companyId, id);
    const p = await deps.principal(c);
    if (p.kind !== "agent") return c.json(thread, 200);
    return c.json({ items: thread.items.map((item) => (item.type === "comment" ? { ...item, comment: deps.trust.redactForAgent(item.comment, p) } : item)) }, 200);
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
  app.openapi(runsElsewhereRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.get(companyId, id);
    return c.json(await deps.runs.elsewhere(companyId, id), 200);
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
    const p = await deps.principal(c);
    const actor = await deps.currentActor(c);
    // The agent's commenting, progress reporting and task suggestions all arrive here, so the boundary is checked here
    // too: the quarantine holds a reviewed agent's words, the boundary says which task it may speak on.
    if (p.kind === "agent") await deps.trust.assertInsideBoundary(p, { taskId: id });
    const sourceTrust = p.kind === "agent" ? await deps.trust.sourceTrustFor(deps.db, companyId, p.agentId, p.runId) : null;
    return c.json(await deps.tasks.addComment(companyId, id, c.req.valid("json"), actor, sourceTrust ? { sourceTrust } : {}), 201);
  });
  app.openapi(editCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.tasks.editComment(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(reactToCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    await deps.tasks.reactToComment(companyId, id, c.req.valid("json"), actor);
    return c.body(null, 204);
  });
  app.openapi(removeCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.removeComment(companyId, id);
    return c.body(null, 204);
  });
  app.openapi(forceReleaseRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    const body = c.req.valid("json") ?? { clearAssignee: false };
    return c.json(await deps.agentApi.forceRelease(companyId, id, { kind: "user", id: user.id }, body.clearAssignee), 200);
  });
  app.openapi(listQueuedRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agentApi.listQueued(companyId, id), 200);
  });
  app.openapi(queueRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agentApi.queueComment(companyId, id, await deps.currentActor(c), c.req.valid("json")), 201);
  });
  app.openapi(orderQueuedRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.agentApi.reorderQueued(companyId, id, c.req.valid("json").orderedIds);
    return c.body(null, 204);
  });
  app.openapi(discardQueuedRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.agentApi.discardQueued(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
