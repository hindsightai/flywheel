import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { CompanySecretProposal, CompanySecretProposalApprove, CompanySecretProposalList, SecretProposalStatus } from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { SecretProposalService } from "../services/secret-proposals";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Secrets"];
const ProposalIdParam = z.object({ companyId: z.uuid(), id: z.uuid() });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/secret-proposals",
  tags,
  summary: "Credentials the agents have asked for, oldest first",
  request: { params: CompanyIdParam, query: z.object({ status: z.union([SecretProposalStatus, z.literal("all")]).default("pending") }) },
  responses: { 200: { description: "Proposals", content: { "application/json": { schema: CompanySecretProposalList } } }, 404: errorResponse("Organization not found") },
});

const approveRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/secret-proposals/{id}/approve",
  tags,
  summary: "Answer a credential question: store the value the agent asked for, or let it use a key the organization already has",
  request: { params: ProposalIdParam, body: { required: true, content: { "application/json": { schema: CompanySecretProposalApprove } } } },
  responses: {
    200: { description: "Answered", content: { "application/json": { schema: CompanySecretProposal } } },
    400: errorResponse("A secret needs a value to store"),
    404: errorResponse("No such proposal"),
    409: errorResponse("Already decided"),
    503: errorResponse("Secrets are not configured on this instance"),
  },
});

const rejectRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/secret-proposals/{id}/reject",
  tags,
  summary: "Decline a credential question; the agent is told so it stops waiting",
  request: { params: ProposalIdParam },
  responses: {
    200: { description: "Declined", content: { "application/json": { schema: CompanySecretProposal } } },
    404: errorResponse("No such proposal"),
    409: errorResponse("Already decided"),
  },
});

export function secretProposalRoutes(deps: { secretProposals: SecretProposalService; currentActor: CurrentActorResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json({ items: await deps.secretProposals.list(companyId, c.req.valid("query").status) }, 200);
  });
  app.openapi(approveRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.secretProposals.approve(companyId, id, await deps.currentActor(c), c.req.valid("json")), 200);
  });
  app.openapi(rejectRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.secretProposals.reject(companyId, id, await deps.currentActor(c)), 200);
  });
  return app;
}
