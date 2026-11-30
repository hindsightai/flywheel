import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { CompanyExport, CompanyExportList, ExportPreview, ExportRequest, FidelityReport, ImportJob, ImportJobList, ImportPreview, ImportRequest, ImportResult } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { PortabilityService } from "../services/portability";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface PortabilityRouteDeps {
  portability: PortabilityService;
  principal: PrincipalResolver;
}

const tags = ["Portability"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");
const ExportParam = z.object({ companyId: z.uuid(), exportId: z.uuid() });
const JobParam = z.object({ companyId: z.uuid(), jobId: z.uuid() });

const r = {
  fidelity: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/export/fidelity", tags, summary: "What an export of this organization leaves behind, by count", request: { params: CompanyIdParam }, responses: { 200: json("Fidelity", FidelityReport), 404: notFound } }),
  previewExport: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/exports/preview", tags, summary: "What a bundle would hold, and what it would not", request: { params: CompanyIdParam, ...body(ExportRequest) }, responses: { 200: json("Preview", ExportPreview), 404: notFound } }),
  export: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/exports", tags, summary: "Build the bundle and keep it", request: { params: CompanyIdParam, ...body(ExportRequest) }, responses: { 201: json("Export", CompanyExport), 404: notFound } }),
  listExports: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/exports", tags, summary: "Exports taken, newest first", request: { params: CompanyIdParam }, responses: { 200: json("Exports", CompanyExportList), 404: notFound } }),
  getExport: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/exports/{exportId}", tags, summary: "One export, without its bundle", request: { params: ExportParam }, responses: { 200: json("Export", CompanyExport), 404: notFound } }),
  content: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/exports/{exportId}/content", tags, summary: "The bundle, as a file", request: { params: ExportParam }, responses: { 200: { description: "application/json; the bundle, with a content-disposition that names the file" }, 404: notFound } }),
  previewImport: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/imports/preview", tags, summary: "What an import would do, collision by collision, before it does it", request: { params: CompanyIdParam, ...body(ImportRequest) }, responses: { 200: json("Preview", ImportPreview), 400: errorResponse("The bundle was refused"), 404: notFound } }),
  applyImport: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/imports/apply", tags, summary: "Do it, and record what landed", request: { params: CompanyIdParam, ...body(ImportRequest) }, responses: { 201: json("Result", ImportResult), 400: errorResponse("The bundle was refused"), 404: notFound, 409: errorResponse("A slug the import needs is taken") } }),
  listJobs: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/import-jobs", tags, summary: "Imports previewed and applied here, newest first", request: { params: CompanyIdParam }, responses: { 200: json("Jobs", ImportJobList), 404: notFound } }),
  getJob: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/import-jobs/{jobId}", tags, summary: "One import job, with its preview and result", request: { params: JobParam }, responses: { 200: json("Job", ImportJob), 404: notFound } }),
};

export function portabilityRoutes(deps: PortabilityRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { portability } = deps;

  app.openapi(r.fidelity, async (c) => c.json(await portability.fidelity(c.req.valid("param").companyId), 200));
  app.openapi(r.previewExport, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await portability.previewExport(c.req.valid("param").companyId, c.req.valid("json"), user), 200);
  });
  app.openapi(r.export, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await portability.export(c.req.valid("param").companyId, c.req.valid("json"), user), 201);
  });
  app.openapi(r.listExports, async (c) => c.json({ items: await portability.listExports(c.req.valid("param").companyId) }, 200));
  app.openapi(r.getExport, async (c) => {
    const { companyId, exportId } = c.req.valid("param");
    return c.json(await portability.getExport(companyId, exportId), 200);
  });
  app.openapi(r.content, async (c) => {
    const { companyId, exportId } = c.req.valid("param");
    const { bundle, filename } = await portability.content(companyId, exportId);
    return c.body(JSON.stringify(bundle, null, 2), 200, { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="${filename}"` });
  });
  app.openapi(r.previewImport, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await portability.previewImport(c.req.valid("param").companyId, c.req.valid("json"), user), 200);
  });
  app.openapi(r.applyImport, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await portability.applyImport(c.req.valid("param").companyId, c.req.valid("json"), user), 201);
  });
  app.openapi(r.listJobs, async (c) => c.json({ items: await portability.listJobs(c.req.valid("param").companyId) }, 200));
  app.openapi(r.getJob, async (c) => {
    const { companyId, jobId } = c.req.valid("param");
    return c.json(await portability.getJob(companyId, jobId), 200);
  });
  return app;
}
