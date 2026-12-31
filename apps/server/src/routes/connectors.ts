import { requireCapability, type CapabilityDeps } from "../auth/capabilities";
import { ConnectorOAuthClientPut, ConnectorOAuthClientStatus } from "@hindsightai/shared";
import type { AccessRequestService } from "../services/access-requests";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AggregatorProvider, ConnectorAppSyncState, ConnectorCategory, InstalledServiceAccounts, LOCAL_BROWSER_IDENTITY, ConnectorConnectRequest, ConnectorConnectResult, ConnectorPage, ConnectorRoute, ConnectorSource } from "@hindsightai/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import type { ConnectTasksService } from "../services/connect-tasks";
import type { ConnectorAppsService } from "../services/connector-apps";
import type { ConnectorConnectService } from "../services/connector-connect";
import type { ConnectorDirectService } from "../services/connector-direct";
import type { ConnectorsService } from "../services/connectors";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Connectors"];

/** The catalogue's own merge key, which is what a card is addressed by: lower-case letters and digits, nothing else. */
const IdentityParam = z.object({
  companyId: z.uuid(),
  identity: z.string().min(1).max(120).regex(/^[a-z0-9]+$/u)
    .overwrite(identity => identity === "hindsightbrowser" ? LOCAL_BROWSER_IDENTITY : identity),
});

/** Coerced from strings because these arrive in a query string, where every value is a string. */
const ConnectorQueryParams = z.object({
  q: z.string().max(200).optional(),
  source: ConnectorSource.optional(),
  category: ConnectorCategory.optional(),
  cursor: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/connectors",
  tags,
  summary: "Browse every service this organization could connect, with counts per source and category",
  request: { params: CompanyIdParam, query: ConnectorQueryParams },
  responses: { 200: { description: "A page of the catalogue", content: { "application/json": { schema: ConnectorPage } } }, 404: errorResponse("Organization not found") },
});

/**
 * Connecting a service is authorizing its toolkit inside an aggregator the company already holds, so this is a
 * `POST` against the catalogue entry rather than a create: nothing of ours comes into existence, and running it
 * twice against an authorized toolkit answers the same thing.
 */
const connectRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/connectors/{identity}/connect",
  tags,
  summary: "Connect this service — through the chosen aggregator, or directly by one of its own methods — and say whether it is connected or needs a sign-in",
  request: { params: IdentityParam, body: { required: true, content: { "application/json": { schema: ConnectorConnectRequest } } } },
  responses: {
    200: { description: "What the aggregator answered", content: { "application/json": { schema: ConnectorConnectResult } } },
    400: errorResponse("That aggregator does not offer this service"),
    404: errorResponse("Organization or connector not found"),
    409: errorResponse("No aggregator account is connected, or it is waiting on a credential"),
  },
});

const statusRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/connectors/{identity}/status",
  tags,
  summary: "What the aggregator already holds for this service, so a card can show which account is authorized",
  request: { params: IdentityParam, query: z.object({ provider: ConnectorRoute }) },
  responses: {
    200: { description: "What the aggregator answered, or the state of the organization's own connection on the direct route", content: { "application/json": { schema: ConnectorConnectResult } } },
    400: errorResponse("That aggregator does not offer this service"),
    404: errorResponse("Organization or connector not found"),
    409: errorResponse("No aggregator account is connected, or it is waiting on a credential"),
  },
});

/**
 * What the aggregator says this company has already authorized, as progress rather than as an answer.
 *
 * A sweep is forty-eight round trips to Composio, so the `POST` starts one and answers `202` with the state;
 * the page polls this `GET` and the cards fill in as rows land. One request cannot answer "which of these fifteen
 * hundred services am I connected to?".
 */
const appsStateRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/connectors/apps/sync",
  tags,
  summary: "How recently this organization's aggregator accounts were checked, and how many services are authorized",
  request: { params: CompanyIdParam, query: z.object({ provider: AggregatorProvider }) },
  responses: { 200: { description: "The state of the last check", content: { "application/json": { schema: ConnectorAppSyncState } } }, 404: errorResponse("Organization not found") },
});

const appsSyncRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/connectors/apps/sync",
  tags,
  summary: "Ask the aggregator which services it has authorized, in the background",
  request: {
    params: CompanyIdParam,
    body: {
      required: true,
      content: {
        "application/json": {
          // `force` is the operator pressing "Check again". Without it a check that finished recently is a
          // no-op, so opening the page does not re-ask Composio about fifteen hundred services.
          schema: z.object({ provider: AggregatorProvider, force: z.boolean().default(false) }).meta({ id: "ConnectorAppSyncRequest" }),
        },
      },
    },
  },
  responses: { 202: { description: "The check has started, or one was already current", content: { "application/json": { schema: ConnectorAppSyncState } } }, 404: errorResponse("Organization not found") },
});

export function connectorRoutes(deps: { capabilities: CapabilityDeps; connectTasks: Pick<ConnectTasksService, "connected">; connectors: ConnectorsService; connectorConnect: ConnectorConnectService; accessRequests?: Pick<AccessRequestService, "beginConnector" | "noteConnectorConnected" | "noteDirectConnection">; connectorDirect: ConnectorDirectService; connectorApps: ConnectorAppsService; currentUser: CurrentUserResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(createRoute({
    method: "get", path: "/api/v1/companies/{companyId}/connectors/accounts", tags,
    summary: "List the service accounts observed for this operator",
    request: { params: CompanyIdParam },
    responses: { 200: { description: "Observed accounts", content: { "application/json": { schema: InstalledServiceAccounts } } } },
  }), async c => {
    const user = await deps.currentUser(c);
    return c.json({ items: await deps.connectorApps.accounts(c.req.valid("param").companyId, user.id) }, 200);
  });
  const clientPath = "/api/v1/companies/{companyId}/connectors/oauth-clients/google";
  const clientStatus = { 200: { description: "Organization OAuth client configuration", content: { "application/json": { schema: ConnectorOAuthClientStatus } } } };
  app.openapi(createRoute({ method: "get", path: clientPath, tags, request: { params: CompanyIdParam }, responses: clientStatus }), async c => {
    const { companyId } = c.req.valid("param");
    await requireCapability(deps.capabilities, c, companyId, "connections:configure");
    return c.json(await deps.connectorDirect.googleRegistration(companyId), 200);
  });
  app.openapi(createRoute({ method: "put", path: clientPath, tags, request: { params: CompanyIdParam,
    body: { required: true, content: { "application/json": { schema: ConnectorOAuthClientPut } } } }, responses: clientStatus }), async c =>
    c.json(await deps.connectorDirect.configureGoogle(c.req.valid("param").companyId, c.req.valid("json")), 200));
  app.openapi(listRoute, async (c) => {
    const user = await deps.currentUser(c);
    return c.json(await deps.connectors.list(c.req.valid("param").companyId, user.id, c.req.valid("query")), 200);
  });
  app.openapi(connectRoute, async (c) => {
    const { companyId, identity } = c.req.valid("param");
    const user = await deps.currentUser(c);
    const body = c.req.valid("json");
    if ("provider" in body && body.accessRequest && deps.accessRequests) {
      return c.json(await deps.accessRequests.beginConnector(companyId, user.id, body.accessRequest, identity, body.provider), 200);
    }
    if ("method" in body) {
      await requireCapability(deps.capabilities, c, companyId, "connections:configure");
      if (body.savedSecretKey) await requireCapability(deps.capabilities, c, companyId, "secrets:write");
    }
    const binding = body.accessRequest;
    const access = deps.accessRequests;
    const result = "provider" in body ? await deps.connectorConnect.connect(companyId, user.id, identity, body.provider, { another: body.another, alias: body.alias }) : await deps.connectorDirect.connect(companyId, identity, body,
      binding && access ? (tx, connectionId, verified) => access.noteDirectConnection(tx, companyId, user.id, binding, identity, body.method, connectionId, verified) : undefined);
    // §4.3: a connect task closes when the server reads its tool as connected.
    if (result.status === "connected" && !binding) await deps.connectTasks.connected(companyId, identity, { kind: "user", id: user.id }, "organization");
    return c.json(result, 200);
  });
  app.openapi(statusRoute, async (c) => {
    const { companyId, identity } = c.req.valid("param");
    const user = await deps.currentUser(c);
    const { provider } = c.req.valid("query");
    if (provider === "direct") return c.json(await deps.connectorDirect.status(companyId, identity), 200);
    const result = await deps.connectorConnect.status(companyId, user.id, identity, provider);
    const accessHandoffMatched = await deps.accessRequests?.noteConnectorConnected(companyId, user.id, result);
    // A tool authorized while the person was away closes its connect task, as a connect does.
    if (result.status === "connected") await deps.connectTasks.connected(companyId, identity, { kind: "user", id: user.id }, "organization");
    return c.json(accessHandoffMatched ? { ...result, accessHandoffMatched } : result, 200);
  });
  app.openapi(appsStateRoute, async (c) => {
    const user = await deps.currentUser(c);
    return c.json(await deps.connectorApps.state(c.req.valid("param").companyId, c.req.valid("query").provider, user.id), 200);
  });
  app.openapi(appsSyncRoute, async (c) => {
    const user = await deps.currentUser(c);
    const { provider, force } = c.req.valid("json");
    return c.json(await deps.connectorApps.sync(c.req.valid("param").companyId, provider, user.id, force), 202);
  });
  return app;
}
