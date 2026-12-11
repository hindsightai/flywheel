import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { InstallPreview, PackageApplyRequest, PackagePreviewRequest, Solution, SolutionInstantiate, SolutionInstantiated, SolutionSummaryList } from "@hindsight-os/shared";
import { requireCapability, type CapabilityDeps } from "../auth/capabilities";
import { requireUser, type CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { CompanyService } from "../services/companies";
import type { SolutionService } from "../services/solutions";
import { CompanyIdParam } from "./params";
import { NotFoundError } from "../errors";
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
const SolutionKeyParam = z.object({ key: z.string().min(2).max(64) });
const CompanySolutionParam = z.object({ companyId: CompanyIdParam.shape.companyId, key: SolutionKeyParam.shape.key });

const r = {
  preview: createRoute({
    method: "post", path: "/api/v1/solutions/preview", tags,
    summary: "Preview package selections and execution targets",
    request: { body: { required:true, content:{ "application/json": {schema:PackagePreviewRequest} } } },
    responses: { 200:json("Package preview", InstallPreview), 400:errorResponse("Invalid selections"), 404:errorResponse("Release or team not found") },
  }),
  apply: createRoute({
    method:"post", path:"/api/v1/solutions/apply", tags,
    summary:"Apply a checked package preview",
    request: { body: { required:true, content:{ "application/json": {schema:PackageApplyRequest} } } },
    responses:{201:json("Installed team",SolutionInstantiated),400:errorResponse("Invalid selections"),409:errorResponse("Stale preview or request conflict")},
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
  app.openapi(r.preview, async c => {
    const request = c.req.valid("json");
    if (request.companyId) await requireCapability(deps.capabilities,c,request.companyId,"agents:hire");
    else await requireUser(deps.capabilities.principal,c);
    return c.json(await deps.solutions.previewPackage(request),200);
  });
  app.openapi(r.apply, async c => {
    const request = c.req.valid("json");
    const user = await requireUser(deps.capabilities.principal,c);
    const result = await deps.solutions.applyPackage(request,{kind:"user",id:user.id},async tx => {
      if (request.companyId) {
        await requireCapability(deps.capabilities,c,request.companyId,"agents:hire");
        return request.companyId;
      }
      return (await deps.companies.firstWithin(tx,user)).id;
    });
    return c.json(result,201);
  });
  app.openapi(r.list, async (c) => c.json({ items: deps.solutions.list() }, 200));
  app.openapi(r.get, async (c) => c.json(deps.solutions.get(c.req.valid("param").key), 200));
  app.openapi(r.instantiate, async (c) => {
    const { companyId, key } = c.req.valid("param");
    return c.json(await deps.solutions.instantiate(companyId, key, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(r.start, async (c) => {
    const { key } = c.req.valid("param");
    const organization = await deps.companies.ensureFirst();
    if (!organization) throw new NotFoundError("This install has no organization and none could be made");
    return c.json(await deps.solutions.instantiate(organization.id, key, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  return app;
}
