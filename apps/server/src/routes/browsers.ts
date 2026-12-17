import type { Context } from "hono";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { BrowserControl, BrowserEgressPut, BrowserIdentity, BrowserIdentityCreate, BrowserIdentityList, BrowserIdentityPatch, BrowserInputBatch, BrowserNavigate, BrowserOpen, BrowserPage, BrowserProfileList, BrowserSaveLogin, BrowserSettings, BrowserSignIn, BrowserViewer, BrowserViewportPreset, BrowserViewportRequest, BrowserWindow, Company, CompanyBrowserList, QuestionsPayload, TaskBrowserList, TaskBrowser } from "@hindsightai/shared";
import { requireCapability, type CapabilityDeps } from "../auth/capabilities";
import type { ConnectorDirectService } from "../services/connector-direct";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { AccessRequestService } from "../services/access-requests";
import type { BrowserService } from "../services/browsers";
import type { CompanyService } from "../services/companies";
import type { InteractionService } from "../services/interactions";
import { ConflictError, ForbiddenError } from "../errors";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface BrowserRouteDeps {
  browsers: BrowserService;
  capabilities: CapabilityDeps;
  connectorDirect: Pick<ConnectorDirectService, "ensureLocalBrowser">;
  /** The egress route answers the company, so the page that set it sees "Set" without a second read. */
  companies: Pick<CompanyService, "get">;
  principal: PrincipalResolver;
  /** A saved login answers whatever the team asked for on those sites, so nobody has to say so twice. */
  accessRequests: Pick<AccessRequestService, "noteSignedIn">;
  /** A sign-in on a task answers the question the task waits on, so the agent wakes and goes on. */
  interactions: Pick<InteractionService, "list" | "respond">;
  currentActor: CurrentActorResolver;
}

const tags = ["Browsers"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const TaskParam = z.object({ companyId: z.uuid(), id: z.uuid() });
const BrowserParam = z.object({ companyId: z.uuid(), id: z.uuid(), browserId: z.uuid() });
const ConnectionParam = z.object({ companyId: z.uuid(), id: z.uuid() });
const IdentityContext = z.object({ taskId: z.uuid().optional() });
const IdentityParam = z.object({ companyId: z.uuid(), id: z.uuid(), identityId: z.uuid() });
const localOnly = errorResponse("Saved logins are for a browser this instance runs");
const gone = errorResponse("This browser is not open any more");
const notFound = errorResponse("Not found");

/**
 * The person's side of a browser an agent is driving. The live view is answered to the tab that asked and
 * carries a viewer credential, so it is never written anywhere by this server and is fetched again each time
 * the tab opens. Presence is a heartbeat from an open tab; control is the three things a person may do.
 */
const r = {
  listForCompany: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/browsers", tags, summary: "Every browser of this organization, newest first, with the task and the saved login named", request: { params: CompanyIdParam }, responses: { 200: json("Browsers", CompanyBrowserList), 404: notFound } }),
  open: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/browsers", tags, summary: "Open a browser as yourself, on the organization's sign-in task, at a URL or with a saved login", request: { params: CompanyIdParam, ...body(BrowserOpen) }, responses: { 200: json("Where to go", BrowserSignIn), 400: errorResponse("Invalid browser address"), 403: errorResponse("Insufficient permission to open or configure a browser"), 404: notFound, 409: errorResponse("The browser is disabled, unavailable, or at capacity") } }),
  list: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers", tags, summary: "The browsers agents have opened on this task", request: { params: TaskParam }, responses: { 200: json("Browsers", TaskBrowserList), 404: notFound } }),
  viewer: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/viewer", tags, summary: "The live view of one browser, for the tab that asked", request: { params: BrowserParam, query: z.object({ viewport: BrowserViewportPreset.optional() }) }, responses: { 200: json("Viewer", BrowserViewer), 404: notFound, 409: gone, 502: errorResponse("The provider could not be reached") } }),
  presence: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/presence", tags, summary: "Somebody is watching: keep an idle browser open a while longer", request: { params: BrowserParam }, responses: { 200: json("Accepted", z.object({ accepted: z.boolean() })), 404: notFound, 409: gone } }),
  control: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/control", tags, summary: "Cancel the run, close the browser, or keep it open", request: { params: BrowserParam, ...body(BrowserControl) }, responses: { 200: json("Browser", TaskBrowser), 404: notFound, 409: gone } }),
  viewport: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/viewport", tags, summary: "Resize the browser to a preset", request: { params: BrowserParam, ...body(BrowserViewportRequest) }, responses: { 200: json("Viewport", z.object({ preset: BrowserViewportPreset })), 404: notFound, 409: gone, 502: errorResponse("The browser could not be resized") } }),
  window: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/window-link", tags, summary: "A link that opens this browser in a tab, as a page served from here", request: { params: BrowserParam }, responses: { 200: json("Where to open it", BrowserWindow), 404: notFound, 409: gone } }),
  page: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/page", tags, summary: "Where this browser is: the address and the page title", request: { params: BrowserParam }, responses: { 200: json("Page", BrowserPage), 404: notFound, 409: gone } }),
  navigate: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/navigate", tags, summary: "Send this browser to an address, as the boss watching it", request: { params: BrowserParam, ...body(BrowserNavigate) }, responses: { 200: json("Page", BrowserPage), 400: errorResponse("Not a public http address"), 404: notFound, 409: gone } }),
  input: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/input", tags, summary: "The boss's mouse and keyboard, replayed in a self-hosted browser", request: { params: BrowserParam, ...body(BrowserInputBatch) }, responses: { 204: { description: "Replayed" }, 404: notFound, 409: gone } }),
  settings: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tool-connections/{id}/browser-settings", tags, summary: "Which saved profiles agents may open through this connection, and the most one run may cost", request: { params: ConnectionParam }, responses: { 200: json("Settings", BrowserSettings), 404: notFound } }),
  saveSettings: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/tool-connections/{id}/browser-settings", tags, summary: "Set them", request: { params: ConnectionParam, ...body(BrowserSettings) }, responses: { 200: json("Settings", BrowserSettings), 404: notFound } }),
  saveLogin: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/save-login", tags, summary: "Keep the login the boss just made in this browser, as a saved login", request: { params: BrowserParam, ...body(BrowserSaveLogin) }, responses: { 200: json("Identity", BrowserIdentity), 400: errorResponse("No site to save"), 404: notFound, 409: gone } }),
  signedIn: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tasks/{id}/browsers/{browserId}/signed-in", tags, summary: "The boss says that the boss signed in: the login is saved from the browser as it is, and each request it answers is connected", request: { params: BrowserParam }, responses: { 204: { description: "The login is saved" }, 404: notFound, 409: gone } }),
  listIdentities: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tool-connections/{id}/browser-identities", tags, summary: "The saved logins this connection holds, and whether each still holds", request: { params: ConnectionParam, query: IdentityContext.extend({ inventory: z.literal("1").optional() }) }, responses: { 200: json("Identities", BrowserIdentityList), 404: notFound, 409: localOnly } }),
  createIdentity: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tool-connections/{id}/browser-identities", tags, summary: "Name a saved login, to be signed in through the live view", request: { params: ConnectionParam, ...body(BrowserIdentityCreate) }, responses: { 201: json("Identity", BrowserIdentity), 404: notFound, 409: localOnly } }),
  patchIdentity: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/tool-connections/{id}/browser-identities/{identityId}", tags, summary: "Rename it, change its sites, set or clear its proxy", request: { params: IdentityParam, ...body(BrowserIdentityPatch) }, responses: { 200: json("Identity", BrowserIdentity), 404: notFound, 409: localOnly } }),
  deleteIdentity: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/tool-connections/{id}/browser-identities/{identityId}", tags, summary: "Forget it, state and proxy included", request: { params: IdentityParam }, responses: { 204: { description: "Forgotten" }, 404: notFound, 409: localOnly } }),
  checkIdentity: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tool-connections/{id}/browser-identities/{identityId}/check", tags, summary: "Does the login still hold? Loads the site with it and reads the answer", request: { params: IdentityParam, query: IdentityContext }, responses: { 200: json("Identity", BrowserIdentity), 404: notFound, 409: localOnly } }),
  signInIdentity: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tool-connections/{id}/browser-identities/{identityId}/sign-in", tags, summary: "Open a browser at the site, on the organization's sign-in task, for the boss to sign in", request: { params: IdentityParam, query: IdentityContext }, responses: { 200: json("Where to go", BrowserSignIn), 404: notFound, 409: localOnly } }),
  egress: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/browser-egress", tags, summary: "Set or clear the proxy the organization's self-hosted browsers leave through; the address is kept in the vault and never answered back", request: { params: CompanyIdParam, ...body(BrowserEgressPut) }, responses: { 200: json("Company", Company), 400: errorResponse("Not a proxy address"), 404: notFound, 409: errorResponse("The vault entry is still required by something that uses it") } }),
  profiles: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tool-connections/{id}/browser-profiles", tags, summary: "The saved profiles the provider holds for this connection's key", request: { params: ConnectionParam }, responses: { 200: json("Profiles", BrowserProfileList), 404: notFound, 409: errorResponse("The connection has no key"), 502: errorResponse("The provider could not be reached") } }),
};

export function browserRoutes(deps: BrowserRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { browsers } = deps;

  async function identityScope(c: Context<AppEnv>, companyId: string, taskId?: string) {
    const principal = await deps.principal(c);
    if (principal.kind === "agent") {
      if (taskId && taskId !== principal.taskId) throw new ForbiddenError("This task belongs to another run");
      return browsers.scopeOfCaller(companyId, principal);
    }
    return browsers.scopeOfPerson(companyId, taskId, principal.user.id);
  }

  app.use("/api/v1/companies/:companyId/tasks/:id/browsers/*", async (c, next) => {
    const principal = await deps.principal(c);
    if (principal.kind === "agent" && principal.taskId !== c.req.param("id")) throw new ForbiddenError("This browser belongs to another task");
    if (principal.kind === "user") await browsers.scopeOfPerson(c.req.param("companyId"), c.req.param("id"), principal.user.id);
    return next();
  });

  app.openapi(r.list, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await identityScope(c, companyId, id);
    return c.json({ items: await browsers.list(companyId, id) }, 200);
  });
  app.openapi(r.viewer, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    const { viewport } = c.req.valid("query");
    return c.json(await browsers.viewer(companyId, id, browserId, viewport ?? "fit"), 200, { "cache-control": "no-store" });
  });
  app.openapi(r.presence, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    return c.json(await browsers.presence(companyId, id, browserId), 200);
  });
  app.openapi(r.control, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    return c.json(await browsers.control(companyId, id, browserId, c.req.valid("json").action), 200);
  });
  app.openapi(r.viewport, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    return c.json({ preset: await browsers.resize(companyId, id, browserId, c.req.valid("json").preset) }, 200);
  });
  app.openapi(r.input, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    await browsers.input(companyId, id, browserId, c.req.valid("json").events);
    return c.body(null, 204);
  });
  app.openapi(r.settings, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await browsers.settings(companyId, id), 200);
  });
  app.openapi(r.saveSettings, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await browsers.saveSettings(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(r.listForCompany, async (c) => {
    const principal = await deps.principal(c);
    return c.json({ items: principal.kind === "agent" && !principal.taskId ? [] : await browsers.listForCompany(c.req.valid("param").companyId, 30, principal.kind === "agent" ? principal.taskId : null) }, 200);
  });

  app.openapi(r.open, async (c) => {
    const user = await requireUser(deps.principal, c);
    const { companyId } = c.req.valid("param");
    return c.json(await browsers.openForPerson(companyId, c.req.valid("json"), user, async () => {
      await requireCapability(deps.capabilities, c, companyId, "connections:configure");
      return deps.connectorDirect.ensureLocalBrowser(companyId);
    }), 200);
  });

  /*
   * The browser as a page, from this server's own origin.
   *
   * Everything under `window/` is noVNC's, carried from the relay with the relay's token added here. The
   * person's tab never learns where the relay is and never holds its token; the ticket in the address is what
   * admits them, and it lasts a minute. This is not in the OpenAPI document because it is a web page and its
   * own assets, not an endpoint anything generates a client for.
   */
  app.get("/api/v1/companies/:companyId/tasks/:id/browsers/:browserId/window/*", async (c) => {
    const { companyId, id, browserId } = c.req.param();
    /*
     * The ticket is in the link, and then in a cookie.
     *
     * The page noVNC serves loads its own files and opens its own socket, and none of those carry the query
     * string the person clicked. So the first request leaves the ticket in a cookie scoped to this browser's
     * own path, and everything after it is admitted by that.
     */
    const fromQuery = c.req.query("ticket") ?? "";
    const base = `/api/v1/companies/${companyId}/tasks/${id}/browsers/${browserId}/window/`;
    const fromCookie = /(?:^|;\s*)flywheel_window=([^;]+)/.exec(c.req.header("cookie") ?? "")?.[1] ?? "";
    const ticket = fromQuery || fromCookie;
    if (!browsers.acceptTicket(ticket, { companyId, taskId: id, browserId })) return c.json({ error: { code: "unauthorized", message: "That link has expired. Open the browser again." } }, 401);
    const relay = await browsers.windowRelay(companyId, id, browserId);
    if (!relay) return c.json({ error: { code: "conflict", message: "This browser has no window to open." } }, 409);
    /*
     * noVNC works out its socket's address from the root of the site, not from where its page was served. Here
     * the page is served deep under this browser's own path, so the page is opened with that path spelled out
     * and the rest of it follows from there.
     */
    const rest = c.req.path.split("/window/")[1] ?? "";
    if (rest === "") {
      const socketPath = `${base.replace(/^\//, "")}websockify`;
      const headers = new Headers({ location: `vnc.html?autoconnect=1&resize=remote&reconnect=1&path=${encodeURIComponent(socketPath)}` });
      if (fromQuery) headers.append("set-cookie", `flywheel_window=${fromQuery}; Path=${base}; HttpOnly; SameSite=Lax; Max-Age=43200`);
      return new Response(null, { status: 302, headers });
    }
    const query = new URL(c.req.url).searchParams;
    query.delete("ticket");
    const target = `${relay.relayUrl}/sessions/${encodeURIComponent(relay.sessionId)}/window/${rest}${query.size ? `?${query.toString()}` : ""}`;
    const answer = await fetch(target, { headers: { authorization: `Bearer ${relay.token}` } });
    const headers = new Headers();
    for (const name of ["content-type", "cache-control", "etag", "last-modified"]) {
      const value = answer.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (fromQuery) headers.append("set-cookie", `flywheel_window=${fromQuery}; Path=${base}; HttpOnly; SameSite=Lax; Max-Age=43200`);
    return new Response(answer.body, { status: answer.status, headers });
  });

  app.openapi(r.window, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    const where = await browsers.windowUrl(companyId, id, browserId);
    if (!where) throw new ConflictError("This browser has no window to open; it is not running in the full browser image");
    return c.json(where, 200);
  });

  app.openapi(r.page, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    return c.json(await browsers.page(companyId, id, browserId), 200);
  });

  app.openapi(r.navigate, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    return c.json(await browsers.navigate(companyId, id, browserId, c.req.valid("json").url), 200);
  });

  app.openapi(r.saveLogin, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    const identity = await browsers.saveLogin(companyId, id, browserId, c.req.valid("json"));
    // The person signed in, so each request that this saved login answers is connected.
    await deps.accessRequests.noteSignedIn(companyId, identity, await deps.currentActor(c), { taskId: id, browserId });
    return c.json(identity, 200);
  });
  app.openapi(r.signedIn, async (c) => {
    const { companyId, id, browserId } = c.req.valid("param");
    const identity = await browsers.confirmSignIn(companyId, id, browserId);
    // The same answer the person's Save gave: each request that this saved login answers is connected, and its task done.
    const actor = await deps.currentActor(c);
    await deps.accessRequests.noteSignedIn(companyId, identity, actor, { taskId: id, browserId });
    /*
     * On 2026-11-25 the person signed in on MYORGA-1022 and pressed I have signed in. The Publisher had asked for the
     * sign-in as a question, so the task stayed blocked. Each open question on this task now gets the answer.
     */
    const text = `I signed in to ${identity.name} in this task's Browser tab. The login is saved. Go on.`;
    for (const asked of await deps.interactions.list(companyId, id).then((list) => list.items)) {
      if (asked.status !== "pending" || asked.kind !== "questions") continue;
      const parsed = QuestionsPayload.safeParse(asked.payload);
      if (!parsed.success) continue;
      const questions = parsed.data.questions;
      // A question that takes only its options cannot take this answer. The person answers it.
      if (questions.some((question) => !question.allowOther && question.options.length > 0)) continue;
      await deps.interactions.respond(companyId, asked.id, { answers: questions.map((question) => ({ questionId: question.id, optionIds: [], otherText: text })) }, actor).catch((err) => {
        if (!(err instanceof ConflictError)) throw err;
      });
    }
    return c.body(null, 204);
  });
  app.openapi(r.listIdentities, async (c) => {
    const { companyId, id } = c.req.valid("param");
    if (c.req.valid("query").inventory) {
      const user = await requireUser(deps.principal, c);
      return c.json({ items: await browsers.identityInventory(companyId, id, user.id) }, 200);
    }
    return c.json({ items: await browsers.listIdentities(companyId, id, await identityScope(c, companyId, c.req.valid("query").taskId)) }, 200);
  });
  app.openapi(r.createIdentity, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await browsers.createIdentity(companyId, id, c.req.valid("json"), await identityScope(c, companyId)), 201);
  });
  app.openapi(r.patchIdentity, async (c) => {
    const { companyId, id, identityId } = c.req.valid("param");
    return c.json(await browsers.patchIdentity(companyId, id, identityId, c.req.valid("json"), await identityScope(c, companyId)), 200);
  });
  app.openapi(r.deleteIdentity, async (c) => {
    const { companyId, id, identityId } = c.req.valid("param");
    await browsers.deleteIdentity(companyId, id, identityId, await identityScope(c, companyId));
    return c.body(null, 204);
  });
  app.openapi(r.checkIdentity, async (c) => {
    const { companyId, id, identityId } = c.req.valid("param");
    return c.json(await browsers.checkIdentity(companyId, id, identityId, await identityScope(c, companyId, c.req.valid("query").taskId)), 200);
  });
  app.openapi(r.signInIdentity, async (c) => {
    const { companyId, id, identityId } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    const { taskId } = c.req.valid("query");
    return c.json(await browsers.signIn(companyId, id, identityId, user, await identityScope(c, companyId, taskId), taskId), 200);
  });
  app.openapi(r.profiles, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await browsers.profiles(companyId, id, await identityScope(c, companyId)) }, 200);
  });
  app.openapi(r.egress, async (c) => {
    const { companyId } = c.req.valid("param");
    // The operator's, like PATCH company: an agent that could set the door its own traffic leaves by could walk it out.
    await requireUser(deps.principal, c);
    await browsers.setEgress(companyId, c.req.valid("json").proxyUrl);
    return c.json(await deps.companies.get(companyId), 200);
  });
  return app;
}
