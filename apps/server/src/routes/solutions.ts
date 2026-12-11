import { retryPackageProvisioning } from "../services/package-provisioning";
import { resolvePackageRelease } from "../services/package-installations";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  PackageAdoption,
  InstallPreview,
  InstalledPackage,
  UpgradePreview,
  PackageRevisionResult,
  PackageApplyRequest,
  PackagePreviewRequest,
  Solution,
  SolutionInstantiate,
  SolutionInstantiated,
  SolutionSummaryList,
} from "@hindsight-os/shared";
import { requireCapability, type CapabilityDeps } from "../auth/capabilities";
import { requireUser, type CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { CompanyService } from "../services/companies";
import type { SolutionService } from "../services/solutions";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface SolutionRouteDeps {
  solutions: SolutionService;
  capabilities: CapabilityDeps;
  /** For `start`: the organization an install already has, or the one it makes now. */
  companies: CompanyService;
  currentActor: CurrentActorResolver;
}

const tags = ["Solutions"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

/** The catalog key, as the path spells it. */
const SolutionKeyParam = z.object({ key: z.string().min(2).max(256) });
const CompanySolutionParam = z.object({ companyId: CompanyIdParam.shape.companyId, key: SolutionKeyParam.shape.key });

const installation = z.object({ companyId: z.uuid(), functionId: z.uuid() });
const upgrade = PackagePreviewRequest.omit({ teamId: true }).extend(installation.shape);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const conflicts = UpgradePreview.shape.conflicts;

const upgradeRoute = <P extends string, I extends z.ZodType, O extends z.ZodType>(path: P, summary: string, input: I, output: O) =>
  createRoute({
    method: "post",
    path,
    tags,
    summary,
    request: { body: { required: true, content: { "application/json": { schema: input } } } },
    responses: {
      200: json(summary, output),
      400: errorResponse("Invalid selections"),
      404: errorResponse("Installation not found"),
      409: errorResponse("Installation conflict"),
    },
  });
const r = {
  retry: upgradeRoute(
    "/api/v1/solutions/retry-provisioning",
    "Retry failed package provisioning",
    installation,
    z.object({ retried: z.int().nonnegative() }),
  ),
  bind: upgradeRoute(
    "/api/v1/solutions/bind-account",
    "Authorize an account for a package slot",
    installation.extend({
      revisionId: z.uuid().optional(),
      slot: z.string(),
      targetId: z.string(),
      connectionId: z.uuid().nullable(),
      scopes: z.array(z.string()).default([]),
      maxCostCents: z.int().positive().nullable().optional(),
    }),
    z.object({ bound: z.boolean() }),
  ),
  installation: upgradeRoute("/api/v1/solutions/installation", "Read an active package revision", installation, InstalledPackage),
  previewUpgrade: upgradeRoute("/api/v1/solutions/preview-upgrade", "Preview a package revision", upgrade, UpgradePreview),
  stageUpgrade: upgradeRoute(
    "/api/v1/solutions/stage-upgrade",
    "Prepare a candidate package revision",
    upgrade.extend({ previewDigest: digest }),
    PackageRevisionResult,
  ),
  activateUpgrade: upgradeRoute(
    "/api/v1/solutions/activate-upgrade",
    "Activate a ready package revision",
    installation.extend({
      revisionId: z.uuid(),
      expectedRevisionId: z.uuid(),
      revert: z.boolean().optional(),
    }),
    z.object({ revisionId: z.uuid(), conflicts }),
  ),
  adopt: upgradeRoute(
    "/api/v1/solutions/adopt",
    "Match legacy installation sources",
    installation.extend({
      releaseId: z.string(),
      apply: z.boolean().default(false),
    }),
    PackageAdoption,
  ),
  preview: createRoute({
    method: "post",
    path: "/api/v1/solutions/preview",
    tags,
    summary: "Preview package selections and execution targets",
    request: { body: { required: true, content: { "application/json": { schema: PackagePreviewRequest } } } },
    responses: {
      200: json("Package preview", InstallPreview),
      400: errorResponse("Invalid selections"),
      404: errorResponse("Release or team not found"),
    },
  }),
  apply: createRoute({
    method: "post",
    path: "/api/v1/solutions/apply",
    tags,
    summary: "Apply a checked package preview",
    request: { body: { required: true, content: { "application/json": { schema: PackageApplyRequest } } } },
    responses: {
      201: json("Installed team", SolutionInstantiated),
      400: errorResponse("Invalid selections"),
      409: errorResponse("Stale preview or request conflict"),
    },
  }),
  list: createRoute({
    method: "get",
    path: "/api/v1/solutions",
    tags,
    summary: "The solutions the boss can pick",
    responses: { 200: json("Solutions", SolutionSummaryList) },
  }),
  get: createRoute({
    method: "get",
    path: "/api/v1/solutions/{key}",
    tags,
    summary: "One solution, with all thirteen parts",
    request: { params: SolutionKeyParam },
    responses: { 200: json("Solution", Solution), 404: errorResponse("No solution with that key") },
  }),
  instantiate: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/solutions/{key}/instantiate",
    tags,
    summary: "Pick it: the team, the function, its agents, its routines, its documents and its first tasks",
    request: { params: CompanySolutionParam, body: { required: true, content: { "application/json": { schema: SolutionInstantiate } } } },
    responses: {
      201: json("What it created", SolutionInstantiated),
      400: errorResponse("Validation failed"),
      404: errorResponse("Organization or solution not found"),
      409: errorResponse("A team or a function with that slug already exists; nothing was created"),
    },
  }),
  /**
   * Pick it, without naming an organization.
   *
   * There is no sign-in, so a person opens the catalog and presses a button. Asking the screen to thread an
   * organization id meant the button did nothing at all when there was no organization: the request went to
   * `/companies//solutions/...` and came back 404 with nobody told. This makes the organization first.
   */
  start: createRoute({
    method: "post",
    path: "/api/v1/solutions/{key}/start",
    tags,
    summary: "Pick it in this install's organization, making the organization if there is none",
    request: { params: SolutionKeyParam, body: { required: true, content: { "application/json": { schema: SolutionInstantiate } } } },
    responses: {
      201: json("What it created", SolutionInstantiated),
      400: errorResponse("Validation failed"),
      404: errorResponse("No solution with that key"),
      409: errorResponse("A team or a function with that slug already exists; nothing was created"),
    },
  }),
};

export function solutionRoutes(deps: SolutionRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.retry, async (c) => {
    const { companyId, functionId } = c.req.valid("json");
    await requireCapability(deps.capabilities, c, companyId, "agents:hire");
    return c.json(await retryPackageProvisioning(deps.capabilities.db, companyId, functionId), 200);
  });
  app.openapi(r.bind, async (c) => {
    const input = c.req.valid("json");
    await requireCapability(deps.capabilities, c, input.companyId, "connections:configure");
    if (input.maxCostCents) await requireCapability(deps.capabilities, c, input.companyId, "budgets:configure");
    await deps.solutions.upgrades.bind(input.companyId, input.functionId, input);
    return c.json({ bound: input.connectionId !== null }, 200);
  });
  app.openapi(r.installation, async (c) => {
    const { companyId, functionId } = c.req.valid("json");
    await requireCapability(deps.capabilities, c, companyId, "agents:hire");
    return c.json(await deps.solutions.upgrades.installation(companyId, functionId), 200);
  });
  app.openapi(r.previewUpgrade, async (c) => {
    const input = c.req.valid("json");
    await requireCapability(deps.capabilities, c, input.companyId, "agents:hire");
    return c.json(
      await deps.solutions.upgrades.preview({ ...input, release: await resolvePackageRelease(deps.capabilities.db, input.releaseId) }),
      200,
    );
  });
  app.openapi(r.stageUpgrade, async (c) => {
    const input = c.req.valid("json");
    await requireCapability(deps.capabilities, c, input.companyId, "agents:hire");
    const revisionId = await deps.solutions.upgrades.stage(
      { ...input, release: await resolvePackageRelease(deps.capabilities.db, input.releaseId) },
      input.previewDigest,
    );
    return c.json({ revisionId }, 200);
  });
  app.openapi(r.activateUpgrade, async (c) => {
    const input = c.req.valid("json");
    const { user } = await requireCapability(deps.capabilities, c, input.companyId, "agents:hire");
    return c.json(
      await deps.solutions.upgrades.activate(
        input.companyId,
        input.functionId,
        input.revisionId,
        input.expectedRevisionId,
        { kind: "user", id: user.id },
        input.revert,
      ),
      200,
    );
  });
  app.openapi(r.adopt, async (c) => {
    const input = c.req.valid("json");
    await requireCapability(deps.capabilities, c, input.companyId, "agents:hire");
    const release = await resolvePackageRelease(deps.capabilities.db, input.releaseId);
    const result = await deps.solutions.upgrades.adoption(input.companyId, input.functionId, release, input.apply);
    return c.json({ ...result, releaseId: release.manifest.id + "@" + release.manifest.version }, 200);
  });
  app.openapi(r.preview, async (c) => {
    const request = c.req.valid("json");
    const user = await requireUser(deps.capabilities.principal, c);
    const companyId = request.companyId ?? (await deps.companies.list(user))[0]?.id;
    if (companyId) await requireCapability(deps.capabilities, c, companyId, "agents:hire");
    return c.json(await deps.solutions.previewPackage({ ...request, companyId }), 200);
  });
  app.openapi(r.apply, async (c) => {
    const request = c.req.valid("json");
    const user = await requireUser(deps.capabilities.principal, c);
    const result = await deps.solutions.applyPackage(request, { kind: "user", id: user.id }, async (tx) => {
      if (request.companyId) {
        await requireCapability(deps.capabilities, c, request.companyId, "agents:hire");
        return { id: request.companyId, created: false };
      }
      return deps.companies.firstWithin(tx, user);
    });
    return c.json(result, 201);
  });
  app.openapi(r.list, async (c) => c.json({ items: deps.solutions.list() }, 200));
  app.openapi(r.get, async (c) => c.json(deps.solutions.get(c.req.valid("param").key), 200));
  app.openapi(r.instantiate, async (c) => {
    const { companyId, key } = c.req.valid("param");
    return c.json(await deps.solutions.instantiate(companyId, key, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(r.start, async (c) => {
    const { key } = c.req.valid("param");
    const user = await requireUser(deps.capabilities.principal, c);
    return c.json(
      await deps.solutions.instantiate(async (tx) => (await deps.companies.firstWithin(tx, user)).id, key, c.req.valid("json"), {
        kind: "user",
        id: user.id,
      }),
      201,
    );
  });
  return app;
}
