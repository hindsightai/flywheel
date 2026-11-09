import { createRoute, OpenAPIHono, type z } from "@hono/zod-openapi";
import type { Database } from "@hindsight-os/db";
import {
  CloudStackList,
  DatabaseBackup,
  DatabaseBackupList,
  InstanceExperimentalSettings,
  InstanceGeneralSettings,
  InstanceInfo,
  InstanceLifecycle,
  InstanceSettings,
  PatchInstanceExperimentalSettings,
  PatchInstanceGeneralSettings,
  PatchInstanceSettings,
  StartTaskDrain,
  TaskDrain,
  type SlotProvides,
} from "@hindsight-os/shared";
import { requireInstanceAdmin, type CapabilityDeps } from "../auth/capabilities";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { createInstanceService } from "../services/instance";
import type { Logger } from "../log";
import { errorResponse } from "./responses";

export interface InstanceRouteDeps {
  db: Database;
  instance: ReturnType<typeof createInstanceService>;
  principal: PrincipalResolver;
  /** Task 7.1: what the slots give the web. */
  provides: SlotProvides;
  /** The version of the package that runs. */
  version: string;
  log: Logger;
}

const tags = ["Instance"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const adminOnly = errorResponse("Instance administrators only");

const r = {
  info: createRoute({ method: "get", path: "/api/v1/instance", tags, summary: "What the slots of this instance give the web", responses: { 200: json("Instance", InstanceInfo), 401: errorResponse("Agent keys cannot read this"), 500: errorResponse("Unexpected failure") } }),
  settings: createRoute({ method: "get", path: "/api/v1/instance/settings", tags, summary: "Everything about this instance", responses: { 200: json("Settings", InstanceSettings), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  patchSettings: createRoute({ method: "patch", path: "/api/v1/instance/settings", tags, summary: "Change anything about this instance", request: body(PatchInstanceSettings), responses: { 200: json("Settings", InstanceSettings), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  general: createRoute({ method: "get", path: "/api/v1/instance/settings/general", tags, summary: "How this instance runs", responses: { 200: json("General", InstanceGeneralSettings), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  patchGeneral: createRoute({ method: "patch", path: "/api/v1/instance/settings/general", tags, summary: "Change how this instance runs", request: body(PatchInstanceGeneralSettings), responses: { 200: json("General", InstanceGeneralSettings), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  experimental: createRoute({ method: "get", path: "/api/v1/instance/settings/experimental", tags, summary: "Surfaces that are not finished", responses: { 200: json("Experimental", InstanceExperimentalSettings), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  patchExperimental: createRoute({ method: "patch", path: "/api/v1/instance/settings/experimental", tags, summary: "Turn an unfinished surface on or off", request: body(PatchInstanceExperimentalSettings), responses: { 200: json("Experimental", InstanceExperimentalSettings), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  drain: createRoute({ method: "get", path: "/api/v1/instance/task-drain", tags, summary: "Whether new work is being admitted", responses: { 200: json("Drain", TaskDrain), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  startDrain: createRoute({ method: "post", path: "/api/v1/instance/task-drain", tags, summary: "Finish what is running, start nothing new", request: body(StartTaskDrain), responses: { 200: json("Drain", TaskDrain), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  stopDrain: createRoute({ method: "delete", path: "/api/v1/instance/task-drain", tags, summary: "Admit work again", responses: { 200: json("Drain", TaskDrain), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  lifecycle: createRoute({ method: "get", path: "/api/v1/instance/lifecycle", tags, summary: "What is in flight, and whether a restart would lose anything", responses: { 200: json("Lifecycle", InstanceLifecycle), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  listBackups: createRoute({ method: "get", path: "/api/v1/instance/database-backups", tags, summary: "Backups taken", responses: { 200: json("Backups", DatabaseBackupList), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  takeBackup: createRoute({ method: "post", path: "/api/v1/instance/database-backups", tags, summary: "Take a backup now", responses: { 201: json("Backup", DatabaseBackup), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
  acknowledgeVersion: createRoute({ method: "post", path: "/api/v1/instance/acknowledge-version", tags, summary: "The person has seen what the running version changed", responses: { 204: { description: "Acknowledged" }, 401: errorResponse("Agent keys cannot do this"), 500: errorResponse("Unexpected failure") } }),
  stacks: createRoute({ method: "get", path: "/api/v1/instance/stacks", tags, summary: "Where this instance could be deployed", responses: { 200: json("Stacks", CloudStackList), 403: adminOnly, 500: errorResponse("Unexpected failure") } }),
};

export function instanceRoutes(deps: InstanceRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const caps: Pick<CapabilityDeps, "principal"> = { principal: deps.principal };
  const { instance } = deps;

  // Any person may read it: the web asks before it draws the shell, to know which screens to show.
  app.openapi(r.info, async (c) => {
    await requireUser(deps.principal, c);
    // The CLI's health check reads this route. A fault in the update state must not fail it.
    const versions = await instance.versionState().catch((err: unknown) => {
      deps.log.warn("could not read the update state", { error: err instanceof Error ? err.message : String(err) });
      return { update: null, updated: null, releaseCheck: null };
    });
    return c.json({ provides: deps.provides, version: deps.version, ...versions }, 200);
  });

  // Any person may close the news of a new version. The news is for the instance, so it closes for everyone.
  app.openapi(r.acknowledgeVersion, async (c) => {
    await requireUser(deps.principal, c);
    await instance.acknowledgeVersion();
    return c.body(null, 204);
  });

  app.openapi(r.settings, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await instance.settings(), 200);
  });

  app.openapi(r.patchSettings, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await instance.patch(c.req.valid("json")), 200);
  });

  app.openapi(r.general, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json((await instance.settings()).general, 200);
  });

  app.openapi(r.patchGeneral, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json((await instance.patch({ general: c.req.valid("json") })).general, 200);
  });

  /**
   * The experimental flags are readable by anybody signed in, not just an administrator.
   *
   * They have to be: every page asks whether its surface is turned on, and a 403 on that question would mean
   * the application could not render for an ordinary member. Writing them stays administrator-only, which is
   * where the authority actually matters.
   */
  app.openapi(r.experimental, async (c) => {
    await requireUser(deps.principal, c);
    return c.json((await instance.settings()).experimental, 200);
  });

  app.openapi(r.patchExperimental, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json((await instance.patch({ experimental: c.req.valid("json") })).experimental, 200);
  });

  app.openapi(r.drain, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await instance.drain(), 200);
  });

  app.openapi(r.startDrain, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await instance.startDrain(c.req.valid("json").reason), 200);
  });

  app.openapi(r.stopDrain, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await instance.stopDrain(), 200);
  });

  app.openapi(r.lifecycle, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json(await instance.lifecycle(), 200);
  });

  app.openapi(r.listBackups, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json({ items: await instance.listBackups() }, 200);
  });

  app.openapi(r.takeBackup, async (c) => {
    const user = await requireInstanceAdmin(caps, c);
    return c.json(await instance.takeBackup(user.id), 201);
  });

  app.openapi(r.stacks, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json({ items: await instance.stacks() }, 200);
  });

  return app;
}
