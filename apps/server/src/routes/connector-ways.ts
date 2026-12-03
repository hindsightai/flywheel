import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AccessRequest, ConnectTaskConnection, ConnectTaskPick, ConnectTaskView, ConnectorConnectResult, KindTools, PendingConnect, PendingConnectCreate, ToolWays } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import type { ConnectTasksService } from "../services/connect-tasks";
import type { PendingConnectsService } from "../services/pending-connects";
import type { WaysToConnectService } from "../services/ways-to-connect";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Connectors"];

/** The catalogue's own merge key: lower-case letters and digits, nothing else. */
const IdentityParam = z.object({ companyId: z.uuid(), identity: z.string().min(1).max(120).regex(/^[a-z0-9]+$/u) });
const KindParam = z.object({ companyId: z.uuid(), kind: z.string().min(1).max(64) });

const waysRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/connectors/{identity}/ways",
  tags,
  summary: "Every way to connect one tool, best first",
  request: { params: IdentityParam },
  responses: { 200: { description: "The tool and its ways", content: { "application/json": { schema: ToolWays } } }, 404: errorResponse("Organization or tool not found") },
});

const kindToolsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/connector-kinds/{kind}/tools",
  tags,
  summary: "The tools of one kind, each with its ways: connected first, then the suggested one, then the rest by name",
  request: { params: KindParam, query: z.object({ suggested: z.string().min(1).max(120).optional() }) },
  responses: { 200: { description: "The tools of the kind", content: { "application/json": { schema: KindTools } } }, 404: errorResponse("Organization or kind not found") },
});

/** `{id}`, as every other task path names it. */
const TaskParam = z.object({ companyId: z.uuid(), id: z.uuid() });

const connectTaskRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/connect",
  tags,
  summary: "A connect task: its slot, the tool the boss picked, and the tools of the slot's kind",
  request: { params: TaskParam },
  responses: { 200: { description: "The connect task", content: { "application/json": { schema: ConnectTaskView } } }, 404: errorResponse("Organization or connect task not found") },
});

const connectTaskPickRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/tasks/{id}/connect",
  tags,
  summary: "Pick the tool of the slot's kind that the boss will connect",
  request: { params: TaskParam, body: { required: true, content: { "application/json": { schema: ConnectTaskPick } } } },
  responses: {
    200: { description: "The connect task, with the pick", content: { "application/json": { schema: ConnectTaskView } } },
    400: errorResponse("That tool does not do the job of this slot"),
    404: errorResponse("Organization or connect task not found"),
  },
});

const connectTaskConnectionRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/tasks/{id}/connect/connection",
  tags,
  summary: "Say which connection the team of a connect task uses for its tool: an aggregator account or the browser login",
  request: { params: TaskParam, body: { required: true, content: { "application/json": { schema: ConnectTaskConnection } } } },
  responses: {
    200: { description: "The connect task, with the connection", content: { "application/json": { schema: ConnectTaskView } } },
    400: errorResponse("That tool does not do the job of this slot"),
    404: errorResponse("Organization or connect task not found"),
    409: errorResponse("The organization holds no such connection, or the aggregator is not set up"),
  },
});

const connectTaskSignInRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/connect/sign-in-request",
  tags,
  summary: "Raise a sign-in request for the browser way of a connect task. A request still pending for the task is the answer",
  request: { params: TaskParam, body: { required: true, content: { "application/json": { schema: ConnectTaskPick } } } },
  responses: {
    200: { description: "The sign-in request", content: { "application/json": { schema: AccessRequest } } },
    400: errorResponse("That tool does not do the job of this slot, or it has no sign-in page"),
    404: errorResponse("Organization or connect task not found"),
    409: errorResponse("Another sign-in for the same account waits on the boss"),
  },
});

const pendingCreateRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/pending-connects",
  tags,
  summary: "Save a connect through an aggregator while the organization sets the aggregator up",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: PendingConnectCreate } } } },
  responses: {
    201: { description: "The pending connect", content: { "application/json": { schema: PendingConnect } } },
    400: errorResponse("That tool is not offered through this aggregator, or the return path leaves the app"),
    404: errorResponse("Organization not found"),
  },
});

const pendingReadRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/pending-connects/{id}",
  tags,
  summary: "A pending connect and the tool's status now. When the tool is connected, the pending connect is gone",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "The pending connect", content: { "application/json": { schema: PendingConnect } } }, 404: errorResponse("No connect is waiting, or it is 1 hour old") },
});

const pendingFinishRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/pending-connects/{id}/finish",
  tags,
  summary: "Connect the tool of a pending connect, now that the aggregator is set up",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "What the aggregator answered", content: { "application/json": { schema: ConnectorConnectResult } } },
    404: errorResponse("No connect is waiting, it is 1 hour old, or another person made it"),
    409: errorResponse("No aggregator account is connected, or it is waiting on a credential"),
  },
});

export function connectorWaysRoutes(deps: { waysToConnect: WaysToConnectService; connectTasks: ConnectTasksService; pendingConnects: PendingConnectsService; currentUser: CurrentUserResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(waysRoute, async (c) => {
    const { companyId, identity } = c.req.valid("param");
    return c.json(await deps.waysToConnect.waysFor(companyId, identity), 200);
  });
  app.openapi(kindToolsRoute, async (c) => {
    const { companyId, kind } = c.req.valid("param");
    return c.json(await deps.waysToConnect.toolsOfKind(companyId, kind, c.req.valid("query").suggested ?? null), 200);
  });
  app.openapi(connectTaskRoute, async (c) => {
    const { companyId, id: taskId } = c.req.valid("param");
    const user = await deps.currentUser(c);
    return c.json(await deps.connectTasks.view(companyId, taskId, user.id), 200);
  });
  app.openapi(connectTaskPickRoute, async (c) => {
    const { companyId, id: taskId } = c.req.valid("param");
    const user = await deps.currentUser(c);
    return c.json(await deps.connectTasks.pick(companyId, taskId, c.req.valid("json"), { kind: "user", id: user.id }), 200);
  });
  app.openapi(connectTaskConnectionRoute, async (c) => {
    const { companyId, id: taskId } = c.req.valid("param");
    const user = await deps.currentUser(c);
    return c.json(await deps.connectTasks.useConnection(companyId, taskId, c.req.valid("json"), { kind: "user", id: user.id }), 200);
  });
  app.openapi(connectTaskSignInRoute, async (c) => {
    const { companyId, id: taskId } = c.req.valid("param");
    const user = await deps.currentUser(c);
    return c.json(await deps.connectTasks.signInRequest(companyId, taskId, c.req.valid("json"), { kind: "user", id: user.id }), 200);
  });
  app.openapi(pendingCreateRoute, async (c) => {
    const user = await deps.currentUser(c);
    return c.json(await deps.pendingConnects.create(c.req.valid("param").companyId, user.id, c.req.valid("json")), 201);
  });
  app.openapi(pendingReadRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await deps.currentUser(c);
    return c.json(await deps.pendingConnects.read(companyId, id, user.id), 200);
  });
  app.openapi(pendingFinishRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await deps.currentUser(c);
    return c.json(await deps.pendingConnects.finish(companyId, id, user.id), 200);
  });
  return app;
}
