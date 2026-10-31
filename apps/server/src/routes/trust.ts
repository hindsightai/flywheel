import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AgentTrust, AgentTrustPatch, PromotionArtifactKind, PromotionList } from "@hindsight-os/shared";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { TrustService } from "../services/trust";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Trust"];
const trustJson = (description: string) => ({ description, content: { "application/json": { schema: AgentTrust } } });

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}/trust",
  tags,
  summary: "The agent's trust: its preset, its boundary, who may assign to it, and the claims that result",
  request: { params: CompanyScopedIdParam },
  responses: { 200: trustJson("Trust"), 404: errorResponse("Agent not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/agents/{id}/trust",
  tags,
  summary: "Change the preset, the extra or revoked claims, the boundary, or who may assign to the agent",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: AgentTrustPatch } } } },
  responses: { 200: trustJson("Trust"), 400: errorResponse("Validation failed; a reviewed agent needs a boundary"), 401: errorResponse("Operator only: trust is the operator's to set"), 404: errorResponse("Agent not found") },
});

const promotionsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/promotions",
  tags,
  summary: "Comments and documents written under review that are waiting for Publish or Keep hidden, oldest first",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Promotions", content: { "application/json": { schema: PromotionList } } },
    401: errorResponse("Operator only: the list carries the quarantined text itself"),
    404: errorResponse("Company not found"),
  },
});

const DecideBody = z.object({ kind: PromotionArtifactKind, action: z.enum(["publish", "keep_hidden"]) });
const decideRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/promotions/{id}/decide",
  tags,
  summary: "Publish a quarantined comment or document, or keep it hidden; the question is asked once",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: DecideBody } } } },
  responses: { 204: { description: "Decided" }, 400: errorResponse("Validation failed"), 401: errorResponse("Operator only"), 404: errorResponse("Not found") },
});

export function trustRoutes(deps: { trust: TrustService; principal: PrincipalResolver; currentActor: CurrentActorResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.trust.get(companyId, id), 200);
  });
  // Who an agent is trusted to be is the operator's to decide: with a key an agent could otherwise set its own preset
  // back to standard, which drops the boundary and the quarantine, and every check that reads them with it.
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.trust.patch(companyId, id, c.req.valid("json"), user.id), 200);
  });
  // The row's own title is the first line of the quarantined text, so this list is the operator's alone.
  app.openapi(promotionsRoute, async (c) => {
    await requireUser(deps.principal, c);
    return c.json({ items: await deps.trust.promotions(c.req.valid("param").companyId) }, 200);
  });
  app.openapi(decideRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await requireUser(deps.principal, c);
    const body = c.req.valid("json");
    await deps.trust.decide(companyId, body.kind, id, body.action, await deps.currentActor(c));
    return c.body(null, 204);
  });
  return app;
}
