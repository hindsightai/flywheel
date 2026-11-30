import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { streamSSE } from "hono/streaming";
import type { Database } from "@hindsight-os/db";
import {
  Plugin,
  PluginBridgeRequest,
  PluginBridgeResult,
  PluginConfigTestResult,
  PluginConfigValues,
  PluginConfigWrite,
  PluginDashboard,
  PluginExampleList,
  PluginHealth,
  PluginInstall,
  PluginJobRun,
  PluginJobRunList,
  PluginLifecycleAckList,
  PluginList,
  PluginLogLevel,
  PluginLogList,
  PluginManagedResourceList,
  PluginWebhookDeliveryList,
} from "@hindsight-os/shared";
import { requireInstanceAdmin, type CapabilityDeps } from "../auth/capabilities";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { PluginService } from "../plugins/service";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface PluginRouteDeps {
  db: Database;
  plugins: PluginService;
  principal: PrincipalResolver;
}

const tags = ["Plugins"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");
const adminOnly = errorResponse("Instance administrators only");
const refused = errorResponse("The plugin refused, naming why");

const PluginKey = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/);
const Key = z.string().min(1).max(64);
const IdParam = z.object({ id: z.uuid() });
const JobParam = z.object({ id: z.uuid(), jobKey: Key });
const CompanyPluginParam = z.object({ companyId: z.uuid(), pluginKey: PluginKey });
const CompanyJobParam = z.object({ companyId: z.uuid(), pluginKey: PluginKey, jobKey: Key });
const CompanyChannelParam = z.object({ companyId: z.uuid(), pluginKey: PluginKey, channel: Key });
const WebhookParam = z.object({ pluginKey: PluginKey, endpointKey: Key });
const ListQuery = z.object({ companyId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(500).optional() });
const LogQuery = z.object({ companyId: z.uuid().optional(), level: PluginLogLevel.optional(), limit: z.coerce.number().int().min(1).max(1000).optional() });
const RunBody = z.object({ companyId: z.uuid().nullable().default(null) });

const r = {
  // ---- instance ----
  list: createRoute({ method: "get", path: "/api/v1/plugins", tags, summary: "Every plugin installed on this instance", request: { query: z.object({ companyId: z.uuid().optional() }) }, responses: { 200: json("Plugins", PluginList), 403: adminOnly } }),
  examples: createRoute({ method: "get", path: "/api/v1/plugins/examples", tags, summary: "The plugins the product ships as examples, installable by key", responses: { 200: json("Examples", PluginExampleList), 403: adminOnly } }),
  install: createRoute({ method: "post", path: "/api/v1/plugins", tags, summary: "Install from a directory on this machine, or a shipped example", request: body(PluginInstall), responses: { 201: json("Plugin", Plugin), 400: errorResponse("The manifest was refused, naming the field"), 403: adminOnly, 404: notFound, 409: errorResponse("Already installed, or the install hook failed") } }),
  get: createRoute({ method: "get", path: "/api/v1/plugins/{id}", tags, summary: "One plugin", request: { params: IdParam }, responses: { 200: json("Plugin", Plugin), 403: adminOnly, 404: notFound } }),
  uninstall: createRoute({ method: "delete", path: "/api/v1/plugins/{id}", tags, summary: "Uninstall: the hook is told, the schema and the vault entries go", request: { params: IdParam }, responses: { 204: { description: "Gone" }, 403: adminOnly, 404: notFound } }),
  enable: createRoute({ method: "post", path: "/api/v1/plugins/{id}/enable", tags, summary: "Start the worker and the schedules", request: { params: IdParam }, responses: { 200: json("Plugin", Plugin), 403: adminOnly, 404: notFound, 409: refused } }),
  disable: createRoute({ method: "post", path: "/api/v1/plugins/{id}/disable", tags, summary: "Stop the worker; organizations keep their settings for when it is back", request: { params: IdParam }, responses: { 200: json("Plugin", Plugin), 403: adminOnly, 404: notFound } }),
  restart: createRoute({ method: "post", path: "/api/v1/plugins/{id}/restart", tags, summary: "Stop and start the worker; clears an error if it comes up", request: { params: IdParam }, responses: { 200: json("Plugin", Plugin), 403: adminOnly, 404: notFound, 409: refused } }),
  upgrade: createRoute({ method: "post", path: "/api/v1/plugins/{id}/upgrade", tags, summary: "Re-read the manifest from disk; a new version runs its migrations and the upgrade hook", request: { params: IdParam }, responses: { 200: json("Plugin", Plugin), 400: errorResponse("The manifest was refused"), 403: adminOnly, 404: notFound, 409: refused } }),
  health: createRoute({ method: "get", path: "/api/v1/plugins/{id}/health", tags, summary: "Ask the worker how it is", request: { params: IdParam }, responses: { 200: json("Health", PluginHealth), 403: adminOnly, 404: notFound } }),
  dashboard: createRoute({ method: "get", path: "/api/v1/plugins/{id}/dashboard", tags, summary: "The plugin, its health, and what it did lately", request: { params: IdParam }, responses: { 200: json("Dashboard", PluginDashboard), 403: adminOnly, 404: notFound } }),
  config: createRoute({ method: "get", path: "/api/v1/plugins/{id}/config", tags, summary: "Instance-wide config; a secret field says only whether it is set", request: { params: IdParam }, responses: { 200: json("Config", PluginConfigValues), 403: adminOnly, 404: notFound } }),
  putConfig: createRoute({ method: "put", path: "/api/v1/plugins/{id}/config", tags, summary: "Write instance-wide config", request: { params: IdParam, ...body(PluginConfigWrite) }, responses: { 200: json("Config", PluginConfigValues), 400: errorResponse("A field was refused"), 403: adminOnly, 404: notFound } }),
  testConfig: createRoute({ method: "post", path: "/api/v1/plugins/{id}/config/test", tags, summary: "Ask the worker whether the config as set works", request: { params: IdParam }, responses: { 200: json("Result", PluginConfigTestResult), 403: adminOnly, 404: notFound } }),
  logs: createRoute({ method: "get", path: "/api/v1/plugins/{id}/logs", tags, summary: "The plugin's log, newest first", request: { params: IdParam, query: LogQuery }, responses: { 200: json("Logs", PluginLogList), 403: adminOnly, 404: notFound } }),
  clearLogs: createRoute({ method: "delete", path: "/api/v1/plugins/{id}/logs", tags, summary: "Clear the log", request: { params: IdParam }, responses: { 204: { description: "Cleared" }, 403: adminOnly, 404: notFound } }),
  acks: createRoute({ method: "get", path: "/api/v1/plugins/{id}/acknowledgments", tags, summary: "What each lifecycle hook said, newest first", request: { params: IdParam }, responses: { 200: json("Acknowledgments", PluginLifecycleAckList), 403: adminOnly, 404: notFound } }),
  deliveries: createRoute({ method: "get", path: "/api/v1/plugins/{id}/deliveries", tags, summary: "Webhook deliveries and how each went", request: { params: IdParam, query: ListQuery }, responses: { 200: json("Deliveries", PluginWebhookDeliveryList), 403: adminOnly, 404: notFound } }),
  runJob: createRoute({ method: "post", path: "/api/v1/plugins/{id}/jobs/{jobKey}/run", tags, summary: "Run a job now, for the instance or a named organization", request: { params: JobParam, ...body(RunBody) }, responses: { 201: json("Run", PluginJobRun), 400: errorResponse("The job needs an organization, or must not have one"), 403: adminOnly, 404: notFound, 409: refused } }),
  jobRuns: createRoute({ method: "get", path: "/api/v1/plugins/{id}/jobs/{jobKey}/runs", tags, summary: "A job's runs, newest first", request: { params: JobParam, query: ListQuery }, responses: { 200: json("Runs", PluginJobRunList), 403: adminOnly, 404: notFound } }),

  // ---- company ----
  forCompany: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/plugins", tags, summary: "The plugins on for this organization, with their pages", request: { params: CompanyIdParam }, responses: { 200: json("Plugins", PluginList), 404: notFound } }),
  companyGet: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}", tags, summary: "One plugin as this organization sees it", request: { params: CompanyPluginParam }, responses: { 200: json("Plugin", Plugin), 404: notFound } }),
  companyEnable: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/enable", tags, summary: "Turn it on for this organization", request: { params: CompanyPluginParam }, responses: { 200: json("Plugin", Plugin), 404: notFound, 409: refused } }),
  companyDisable: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/disable", tags, summary: "Turn it off for this organization", request: { params: CompanyPluginParam }, responses: { 200: json("Plugin", Plugin), 404: notFound } }),
  companyConfig: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/config", tags, summary: "This organization's config; a secret field says only whether it is set", request: { params: CompanyPluginParam }, responses: { 200: json("Config", PluginConfigValues), 404: notFound } }),
  companyPutConfig: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/config", tags, summary: "Write this organization's config; a secret goes to the vault", request: { params: CompanyPluginParam, ...body(PluginConfigWrite) }, responses: { 200: json("Config", PluginConfigValues), 400: errorResponse("A field was refused"), 404: notFound } }),
  companyTestConfig: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/config/test", tags, summary: "Ask the worker whether this organization's config works", request: { params: CompanyPluginParam }, responses: { 200: json("Result", PluginConfigTestResult), 404: notFound } }),
  companyRunJob: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/jobs/{jobKey}/run", tags, summary: "Run a job now for this organization", request: { params: CompanyJobParam }, responses: { 201: json("Run", PluginJobRun), 400: errorResponse("The job runs for the instance, not an organization"), 404: notFound, 409: refused } }),
  companyJobRuns: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/jobs/{jobKey}/runs", tags, summary: "A job's runs for this organization", request: { params: CompanyJobParam, query: z.object({ limit: z.coerce.number().int().min(1).max(500).optional() }) }, responses: { 200: json("Runs", PluginJobRunList), 404: notFound } }),
  companyDashboard: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/dashboard", tags, summary: "The plugin and what it did lately, for this organization", request: { params: CompanyPluginParam }, responses: { 200: json("Dashboard", PluginDashboard), 404: notFound } }),
  managed: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/managed-resources", tags, summary: "What the plugin made in this organization", request: { params: CompanyPluginParam }, responses: { 200: json("Resources", PluginManagedResourceList), 404: notFound } }),
  bridgeData: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/bridge/data", tags, summary: "The bridge: ask the plugin for data, as this organization", request: { params: CompanyPluginParam, ...body(PluginBridgeRequest) }, responses: { 200: json("Result", PluginBridgeResult), 404: notFound, 409: refused } }),
  bridgeAction: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/bridge/action", tags, summary: "The bridge: ask the plugin to do something, as this organization", request: { params: CompanyPluginParam, ...body(PluginBridgeRequest) }, responses: { 200: json("Result", PluginBridgeResult), 404: notFound, 409: refused } }),
  stream: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/plugins/{pluginKey}/stream/{channel}", tags, summary: "The bridge: frames the plugin pushes on a channel, as server-sent events", request: { params: CompanyChannelParam }, responses: { 200: { description: "text/event-stream of plugin frames; `event` is the frame's event", content: { "text/event-stream": { schema: z.string() } } }, 404: notFound } }),

  // ---- the public door ----
  webhook: createRoute({ method: "post", path: "/api/v1/plugin-webhooks/{pluginKey}/{endpointKey}", tags, summary: "A webhook the plugin declared; the delivery is recorded and the plugin's answer is the answer", request: { params: WebhookParam, query: z.object({ companyId: z.uuid().optional() }) }, responses: { 200: { description: "What the plugin answered" }, 404: notFound, 413: errorResponse("Too large") } }),
};

/** A webhook body larger than this is refused before it is read into memory. */
export const WEBHOOK_MAX_BYTES = 1_048_576;

export function pluginRoutes(deps: PluginRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const caps: Pick<CapabilityDeps, "principal"> = { principal: deps.principal };
  const { plugins } = deps;

  // ---- instance ----
  app.openapi(r.list, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json({ items: await plugins.list(c.req.valid("query").companyId ?? null) }, 200);
  });
  app.openapi(r.examples, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json({ items: plugins.examples() }, 200);
  });
  app.openapi(r.install, async (c) => {
    const user = await requireInstanceAdmin(caps, c);
    return c.json(await plugins.install(c.req.valid("json"), user.id), 201);
  });
  app.openapi(r.get, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.get(c.req.valid("param").id), 200);
  });
  app.openapi(r.uninstall, async (c) => {
    await requireInstanceAdmin(caps, c);
    await plugins.uninstall(c.req.valid("param").id);
    return c.body(null, 204);
  });
  app.openapi(r.enable, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.enable(c.req.valid("param").id), 200);
  });
  app.openapi(r.disable, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.disable(c.req.valid("param").id), 200);
  });
  app.openapi(r.restart, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.restart(c.req.valid("param").id), 200);
  });
  app.openapi(r.upgrade, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.upgrade(c.req.valid("param").id), 200);
  });
  app.openapi(r.health, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.health(c.req.valid("param").id), 200);
  });
  app.openapi(r.dashboard, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.dashboard(c.req.valid("param").id, null), 200);
  });
  app.openapi(r.config, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.readConfig(c.req.valid("param").id, null), 200);
  });
  app.openapi(r.putConfig, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.writeConfig(c.req.valid("param").id, null, c.req.valid("json").values), 200);
  });
  app.openapi(r.testConfig, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await plugins.testConfig(c.req.valid("param").id, null), 200);
  });
  app.openapi(r.logs, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json({ items: await plugins.logs(c.req.valid("param").id, c.req.valid("query")) }, 200);
  });
  app.openapi(r.clearLogs, async (c) => {
    await requireInstanceAdmin(caps, c);
    await plugins.clearLogs(c.req.valid("param").id);
    return c.body(null, 204);
  });
  app.openapi(r.acks, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json({ items: await plugins.acknowledgments(c.req.valid("param").id) }, 200);
  });
  app.openapi(r.deliveries, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json({ items: await plugins.deliveries(c.req.valid("param").id, c.req.valid("query")) }, 200);
  });
  app.openapi(r.runJob, async (c) => {
    await requireInstanceAdmin(caps, c);
    const { id, jobKey } = c.req.valid("param");
    return c.json(await plugins.runJob(id, jobKey, c.req.valid("json").companyId), 201);
  });
  app.openapi(r.jobRuns, async (c) => {
    await requireInstanceAdmin(caps, c);
    const { id, jobKey } = c.req.valid("param");
    return c.json({ items: await plugins.jobRuns(id, jobKey, c.req.valid("query")) }, 200);
  });

  // ---- company (the company gate has already run) ----
  app.openapi(r.forCompany, async (c) => c.json({ items: await plugins.forCompany(c.req.valid("param").companyId) }, 200));
  app.openapi(r.companyGet, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    return c.json(await plugins.getByKey(pluginKey, companyId), 200);
  });
  app.openapi(r.companyEnable, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    return c.json(await plugins.enableForCompany(pluginKey, companyId), 200);
  });
  app.openapi(r.companyDisable, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    return c.json(await plugins.disableForCompany(pluginKey, companyId), 200);
  });
  app.openapi(r.companyConfig, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    const plugin = await plugins.getByKey(pluginKey, companyId);
    return c.json(await plugins.readConfig(plugin.id, companyId), 200);
  });
  app.openapi(r.companyPutConfig, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    const plugin = await plugins.getByKey(pluginKey, companyId);
    return c.json(await plugins.writeConfig(plugin.id, companyId, c.req.valid("json").values), 200);
  });
  app.openapi(r.companyTestConfig, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    const plugin = await plugins.getByKey(pluginKey, companyId);
    return c.json(await plugins.testConfig(plugin.id, companyId), 200);
  });
  app.openapi(r.companyRunJob, async (c) => {
    const { companyId, pluginKey, jobKey } = c.req.valid("param");
    const plugin = await plugins.getByKey(pluginKey, companyId);
    return c.json(await plugins.runJob(plugin.id, jobKey, companyId), 201);
  });
  app.openapi(r.companyJobRuns, async (c) => {
    const { companyId, pluginKey, jobKey } = c.req.valid("param");
    const plugin = await plugins.getByKey(pluginKey, companyId);
    return c.json({ items: await plugins.jobRuns(plugin.id, jobKey, { companyId, limit: c.req.valid("query").limit }) }, 200);
  });
  app.openapi(r.companyDashboard, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    const plugin = await plugins.getByKey(pluginKey, companyId);
    return c.json(await plugins.dashboard(plugin.id, companyId), 200);
  });
  app.openapi(r.managed, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    return c.json({ items: await plugins.managedResources(pluginKey, companyId) }, 200);
  });
  app.openapi(r.bridgeData, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    const { key, params } = c.req.valid("json");
    return c.json({ result: await plugins.data(pluginKey, companyId, user.id, key, params) }, 200);
  });
  app.openapi(r.bridgeAction, async (c) => {
    const { companyId, pluginKey } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    const { key, params } = c.req.valid("json");
    return c.json({ result: await plugins.action(pluginKey, companyId, user.id, key, params) }, 200);
  });
  app.openapi(r.stream, async (c) => {
    const { companyId, pluginKey, channel } = c.req.valid("param");
    const queue: { event: string; data: unknown; at: string }[] = [];
    let notify: (() => void) | null = null;
    const off = await plugins.subscribe(pluginKey, companyId, channel, (frame) => {
      queue.push(frame);
      notify?.();
    });
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => {
        off();
        notify?.();
      });
      try {
        let lastPing = Date.now();
        while (!stream.aborted) {
          const frame = queue.shift();
          if (frame) {
            await stream.writeSSE({ event: frame.event, data: JSON.stringify(frame) });
            continue;
          }
          if (Date.now() - lastPing > 15_000) {
            await stream.write(": ping\n\n");
            lastPing = Date.now();
          }
          await new Promise<void>((resolve) => {
            notify = resolve;
            setTimeout(resolve, 250);
          });
          notify = null;
        }
      } finally {
        off();
      }
    });
  });

  // ---- the public door ----
  app.openapi(r.webhook, async (c) => {
    const { pluginKey, endpointKey } = c.req.valid("param");
    const declared = Number(c.req.header("content-length") ?? "0");
    if (declared > WEBHOOK_MAX_BYTES) return c.json({ error: { code: "too_large", message: "The body is too large" } }, 413);
    const text = await c.req.text();
    if (Buffer.byteLength(text) > WEBHOOK_MAX_BYTES) return c.json({ error: { code: "too_large", message: "The body is too large" } }, 413);
    // Header names lower-cased, values as given; the signature header's value goes to the worker and nowhere else.
    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((value, name) => {
      if (name !== "authorization" && name !== "cookie") headers[name.toLowerCase()] = value;
    });
    const answer = await plugins.deliver(pluginKey, endpointKey, c.req.valid("query").companyId ?? null, headers, text);
    return c.body(JSON.stringify(answer.body ?? null), answer.status as 200, { "content-type": "application/json" });
  });

  return app;
}
