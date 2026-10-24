import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { AssumptionList, FindingList } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { EvidenceService } from "../services/evidence";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface EvidenceRouteDeps {
  evidence: Pick<EvidenceService, "listFindings" | "listAssumptions">;
}

const tags = ["Evidence"];

const findingsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/findings",
  tags,
  summary: "What the company has established, newest first: the facts its numbers rest on",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Finding list", content: { "application/json": { schema: FindingList } } },
    404: errorResponse("Company not found"),
  },
});

const assumptionsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/assumptions",
  tags,
  summary: "What the company is acting on without knowing it, and where each stands",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Assumption list", content: { "application/json": { schema: AssumptionList } } },
    404: errorResponse("Company not found"),
  },
});

/**
 * P10b Task 4: the Boss's side of the evidence. Read-only on purpose — a fact is recorded by whoever did the
 * reading, and the operator's move on one that has gone out of date is to have it superseded, not edited (D9).
 */
export function evidenceRoutes(deps: EvidenceRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(findingsRoute, async (c) => {
    return c.json({ items: await deps.evidence.listFindings(c.req.valid("param").companyId) }, 200);
  });
  app.openapi(assumptionsRoute, async (c) => {
    return c.json({ items: await deps.evidence.listAssumptions(c.req.valid("param").companyId) }, 200);
  });
  return app;
}
