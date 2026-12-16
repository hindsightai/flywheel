import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Tx } from "@hindsight-os/db";
import type { Context } from "hono";
import { CustomMcpDraftCreate, CustomMcpDraftResult, CustomMcpOAuth, CustomMcpOAuthResult, CustomMcpProbe, CustomMcpProbeResult, CustomMcpSave, CustomMcpSaveResult, type AccessConnectBinding } from "@hindsight-os/shared";
import { requireCapability, type CapabilityDeps } from "../auth/capabilities";
import type { AppEnv } from "../env";
import { customMcpCallbackPath, type CustomMcpService } from "../services/custom-mcp";
import { CompanyIdParam } from "./params";

const tags = ["Connectors"];
const base = "/api/v1/companies/{companyId}/connectors/custom-mcp/drafts";
const draft = base + "/{draftId}";
const params = CompanyIdParam.extend({ draftId: z.uuid() });
const body = <T extends z.ZodType>(schema: T) => ({ required: true, content: { "application/json": { schema } } });
const ok = <T extends z.ZodType>(schema: T) => ({ 200: { description: "Setup result", content: { "application/json": { schema } } } });

export function customMcpRoutes(service: CustomMcpService, caps: CapabilityDeps, handoff: (companyId: string, userId: string, binding: AccessConnectBinding, connectionId: string, tx: Tx, researchQuestion?: string) => Promise<unknown>) {
  const app = new OpenAPIHono<AppEnv>();
  const admin = async (c: Context<AppEnv>, companyId: string) => (await requireCapability(caps, c, companyId, "connections:configure")).user.id;
  app.openapi(createRoute({ method: "post", path: "/api/v1/companies/{companyId}/connectors/custom-mcp/connections/{connectionId}/reconnect", tags, request: { params: CompanyIdParam.extend({ connectionId: z.uuid() }) }, responses: ok(CustomMcpDraftResult) }), async c => {
    const { companyId, connectionId } = c.req.valid("param");
    return c.json(await service.reconnect(companyId, await admin(c, companyId), connectionId), 200);
  });
  app.openapi(createRoute({ method: "post", path: base, tags, request: { params: CompanyIdParam, body: body(CustomMcpDraftCreate) }, responses: ok(CustomMcpDraftResult) }), async c => {
    const { companyId } = c.req.valid("param");
    return c.json(await service.create(companyId, await admin(c, companyId), c.req.valid("json")), 200);
  });
  app.openapi(createRoute({ method: "post", path: draft + "/probe", tags, request: { params, body: body(CustomMcpProbe) }, responses: ok(CustomMcpProbeResult) }), async c => {
    const { companyId, draftId } = c.req.valid("param");
    const userId = await admin(c, companyId);
    const { credential } = c.req.valid("json");
    if (credential?.kind === "saved_bearer") await requireCapability(caps, c, companyId, "secrets:write");
    return c.json(await service.probe(companyId, userId, draftId, credential), 200);
  });
  app.openapi(createRoute({ method: "post", path: draft + "/oauth", tags, request: { params, body: body(CustomMcpOAuth) }, responses: ok(CustomMcpOAuthResult) }), async c => {
    const { companyId, draftId } = c.req.valid("param");
    return c.json(await service.oauth(companyId, await admin(c, companyId), draftId, c.req.valid("json")), 200);
  });
  app.openapi(createRoute({ method: "post", path: draft + "/save", tags, request: { params, body: body(CustomMcpSave) }, responses: ok(CustomMcpSaveResult) }), async c => {
    const { companyId, draftId } = c.req.valid("param");
    const userId = await admin(c, companyId);
    const saved = await service.save(companyId, userId, draftId, c.req.valid("json"), (binding, connectionId, tx) => handoff(companyId, userId, binding, connectionId, tx, c.req.valid("json").researchQuestion));
    return c.json(saved, 200);
  });
  app.openapi(createRoute({ method: "delete", path: draft, tags, request: { params }, responses: { 204: { description: "Draft removed" } } }), async c => {
    const { companyId, draftId } = c.req.valid("param");
    await service.cancel(companyId, await admin(c, companyId), draftId);
    return c.body(null, 204);
  });
  app.get(customMcpCallbackPath, async c => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    try {
      const state = c.req.query("state");
      if (state && await service.complete(state, c.req.query("error") ? undefined : c.req.query("code"), companyId => admin(c, companyId))) {
        return c.text("Signed in. Close this tab and return to the custom connection dialog to review the account.");
      }
    } catch { /* All callback failures share one response, including a different administrator. */ }
    return c.text("Sign-in did not finish. Close this tab and retry from the custom connection dialog.", 400);
  });
  return app;
}
