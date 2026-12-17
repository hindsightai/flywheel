import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  Routine,
  RoutineCreate,
  RoutineFireResult,
  RoutineList,
  RoutineNextFires,
  RoutinePatch,
  RoutineRevisionList,
  RoutineRunList,
  RoutineTrigger,
  RoutineTriggerCreate,
  RoutineTriggerPatch,
  RoutineTriggerSecret,
} from "@hindsightai/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { FireLimiter } from "../services/fire-limit";
import type { RoutineService } from "../services/routines";
import { secretFromRequest } from "../services/routine-secrets";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface RoutineRouteDeps {
  routines: RoutineService;
  currentActor: CurrentActorResolver;
  /** Per-address, in this process. Injected so a test can drive its clock. */
  fireLimit: FireLimiter;
}

const tags = ["Routines"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");
const invalid = errorResponse("Not a schedule this product can keep");
const forbidden = errorResponse("Only the team lead changes the team's routines");
const kept = errorResponse("The server keeps this routine for every business function");

const TriggerParam = z.object({ companyId: z.uuid(), id: z.uuid(), triggerId: z.uuid() });
const RevisionParam = z.object({ companyId: z.uuid(), id: z.uuid(), n: z.coerce.number().int().min(1) });

/**
 * The body a public fire may send, and the cap on it.
 *
 * 16 KiB. A trigger does not read the body — it fires a routine that was written in advance — so anything
 * larger is either a mistake or an attempt to make this process do work on somebody else's behalf. The cap is
 * checked before the body is read into memory, which is the only place checking it does any good.
 */
export const MAX_PUBLIC_FIRE_BYTES = 16 * 1024;

const routes = {
  list: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/routines", tags, summary: "The organization's routines, with who owns each, when it last ran and when it next will", request: { params: CompanyIdParam }, responses: { 200: json("Routines", RoutineList), 404: notFound } }),
  create: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/routines", tags, summary: "Write a recurring piece of work, with its first trigger", request: { params: CompanyIdParam, ...body(RoutineCreate) }, responses: { 201: json("Routine", Routine.extend({ secret: z.string().nullable() })), 400: invalid, 404: notFound } }),
  get: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/routines/{id}", tags, summary: "One routine", request: { params: CompanyScopedIdParam }, responses: { 200: json("Routine", Routine), 404: notFound } }),
  patch: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/routines/{id}", tags, summary: "Change it; every change writes a revision", request: { params: CompanyScopedIdParam, ...body(RoutinePatch) }, responses: { 200: json("Routine", Routine), 400: invalid, 403: forbidden, 404: notFound } }),
  remove: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/routines/{id}", tags, summary: "Delete it. Turning it off is usually what was meant", request: { params: CompanyScopedIdParam, query: z.object({ reason: z.string().max(1000).optional() }) }, responses: { 204: { description: "Gone" }, 400: invalid, 403: forbidden, 404: notFound, 409: kept } }),

  nextFires: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/routines/{id}/next-fires", tags, summary: "The next five fires, and what the routine's policy does with each", request: { params: CompanyScopedIdParam }, responses: { 200: json("Next fires", RoutineNextFires), 404: notFound } }),
  revisions: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/routines/{id}/revisions", tags, summary: "Every version of the definition, newest first", request: { params: CompanyScopedIdParam }, responses: { 200: json("Revisions", RoutineRevisionList), 404: notFound } }),
  restore: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/routines/{id}/revisions/{n}/restore", tags, summary: "Put a revision back; the restore is itself a revision", request: { params: RevisionParam }, responses: { 200: json("Routine", Routine), 404: notFound } }),

  addTrigger: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/routines/{id}/triggers", tags, summary: "A clock, or an address something outside can post to", request: { params: CompanyScopedIdParam, ...body(RoutineTriggerCreate) }, responses: { 201: json("Trigger", RoutineTriggerSecret.partial({ secret: true })), 400: invalid, 404: notFound } }),
  patchTrigger: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/routines/{id}/triggers/{triggerId}", tags, summary: "Change a schedule, or turn a trigger off", request: { params: TriggerParam, ...body(RoutineTriggerPatch) }, responses: { 200: json("Trigger", RoutineTrigger), 400: invalid, 404: notFound } }),
  removeTrigger: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/routines/{id}/triggers/{triggerId}", tags, summary: "Remove a trigger", request: { params: TriggerParam }, responses: { 204: { description: "Gone" }, 404: notFound, 409: kept } }),
  rotate: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/routines/{id}/triggers/{triggerId}/rotate-secret", tags, summary: "A new secret; the previous one stops working at once", request: { params: TriggerParam }, responses: { 200: json("Trigger", RoutineTriggerSecret), 400: invalid, 404: notFound } }),
  testTrigger: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/routines/{id}/triggers/{triggerId}/test", tags, summary: "Prove the wiring without creating anything", request: { params: TriggerParam }, responses: { 200: json("Fired", RoutineFireResult), 404: notFound } }),

  runNow: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/routines/{id}/run", tags, summary: "Run it now", request: { params: CompanyScopedIdParam }, responses: { 200: json("Fired", RoutineFireResult), 404: notFound } }),
  runs: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/routine-runs", tags, summary: "Every firing, newest first, including the ones that produced nothing", request: { params: CompanyIdParam, query: z.object({ routineId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }) }, responses: { 200: json("Runs", RoutineRunList), 404: notFound } }),
  routineRuns: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/routines/{id}/runs", tags, summary: "This routine's firings", request: { params: CompanyScopedIdParam }, responses: { 200: json("Runs", RoutineRunList), 404: notFound } }),
};

export function routineRoutes(deps: RoutineRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { routines } = deps;

  app.openapi(routes.list, async (c) => c.json({ items: await routines.list(c.req.valid("param").companyId) }, 200));
  app.openapi(routes.create, async (c) => {
    const { routine, secret } = await routines.create(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c));
    return c.json({ ...routine, secret }, 201);
  });
  app.openapi(routes.get, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await routines.get(companyId, id), 200);
  });
  app.openapi(routes.patch, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await routines.patch(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(routes.remove, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await routines.remove(companyId, id, await deps.currentActor(c), c.req.valid("query").reason);
    return c.body(null, 204);
  });

  app.openapi(routes.nextFires, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await routines.nextFires(companyId, id), 200);
  });
  app.openapi(routes.revisions, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await routines.revisions(companyId, id) }, 200);
  });
  app.openapi(routes.restore, async (c) => {
    const { companyId, id, n } = c.req.valid("param");
    return c.json(await routines.restore(companyId, id, n, await deps.currentActor(c)), 200);
  });

  app.openapi(routes.addTrigger, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const { trigger, secret } = await routines.addTrigger(companyId, id, c.req.valid("json"));
    // The secret is in the answer to the request that minted it and nowhere else, ever again.
    return c.json(secret === null ? trigger : { ...trigger, secret }, 201);
  });
  app.openapi(routes.patchTrigger, async (c) => {
    const { companyId, id, triggerId } = c.req.valid("param");
    return c.json(await routines.patchTrigger(companyId, id, triggerId, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(routes.removeTrigger, async (c) => {
    const { companyId, id, triggerId } = c.req.valid("param");
    await routines.removeTrigger(companyId, id, triggerId);
    return c.body(null, 204);
  });
  app.openapi(routes.rotate, async (c) => {
    const { companyId, id, triggerId } = c.req.valid("param");
    const { trigger, secret } = await routines.rotateSecret(companyId, id, triggerId);
    return c.json({ ...trigger, secret }, 200);
  });
  app.openapi(routes.testTrigger, async (c) => {
    const { companyId, id, triggerId } = c.req.valid("param");
    return c.json({ run: await routines.testFire(companyId, id, triggerId, await deps.currentActor(c)) }, 200);
  });

  app.openapi(routes.runNow, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ run: await routines.runNow(companyId, id, await deps.currentActor(c)) }, 200);
  });
  app.openapi(routes.runs, async (c) => {
    const { companyId } = c.req.valid("param");
    const { routineId, limit } = c.req.valid("query");
    return c.json({ items: await routines.runs(companyId, { ...(routineId ? { routineId } : {}), limit }) }, 200);
  });
  app.openapi(routes.routineRuns, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await routines.runs(companyId, { routineId: id }) }, 200);
  });

  /**
   * The unauthenticated door.
   *
   * Written with `app.post` rather than `openapi`, deliberately: it is not part of the operator's API surface
   * and it must not be described in a document that lists what exists. Five properties, and each has a test:
   *
   *   1. **The secret is compared in constant time** (`secretMatches`), because on an endpoint anybody can
   *      reach, a byte-at-a-time compare is a byte-at-a-time disclosure.
   *   2. **The body is capped** before it is read, at `MAX_PUBLIC_FIRE_BYTES`. A trigger does not read the
   *      body at all, so a large one is either a mistake or an attempt to make this process do work.
   *   3. **The answer never says whether the routine exists.** An unknown address, a wrong secret and a
   *      disabled trigger all answer the same, because anything else is an enumeration tool.
   *   4. **Every fire is rate-limited per address**, counted even when refused, so a flood cannot hold its
   *      own window open.
   *   5. **A rotated secret is dead at once**, which is a property of the single UPDATE in `rotateSecret`.
   *
   * `202` on success: the work is a task that an agent will pick up, not something done by the time this
   * answers. A caller that got `200` would be entitled to think the routine had finished.
   */
  app.post("/api/v1/routine-triggers/public/:publicId/fire", async (c) => {
    const publicId = c.req.param("publicId");
    // Before anything else, and before the body: a caller over its limit learns nothing and costs nothing.
    if (!deps.fireLimit.take(publicId)) return c.json({ ok: false }, 429);
    const declared = Number.parseInt(c.req.header("content-length") ?? "0", 10);
    if (Number.isFinite(declared) && declared > MAX_PUBLIC_FIRE_BYTES) return c.json({ ok: false }, 413);
    // A header only: a secret in a query string is logged by everything it passes through. See `routine-secrets.ts`.
    const secret = secretFromRequest({ authorization: c.req.header("authorization"), routineSecret: c.req.header("x-flywheel-routine-secret") });
    const { accepted } = await routines.firePublic(publicId, secret);
    // One refusal for every reason there could be. The caller learns about its own request and nothing else.
    return accepted ? c.json({ ok: true }, 202) : c.json({ ok: false }, 401);
  });

  return app;
}
