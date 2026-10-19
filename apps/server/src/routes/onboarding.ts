import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { OnboardingRequest, OnboardingResult } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import type { OnboardingService } from "../services/onboarding";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const route = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/onboarding",
  tags: ["Onboarding"],
  summary: "Finish onboarding: hire the CEO, create the goal, the Onboarding project, and the first task. Idempotent per company.",
  request: {
    params: CompanyIdParam,
    // Not required: onboarding runs on defaults, so an empty POST is the whole call. The wizard sends what it connected.
    body: { required: false, content: { "application/json": { schema: OnboardingRequest } } },
  },
  responses: {
    201: { description: "Onboarded", content: { "application/json": { schema: OnboardingResult } } },
    200: { description: "Already onboarded; the same records", content: { "application/json": { schema: OnboardingResult } } },
    400: errorResponse("Validation failed, or no adapter on this instance can run the harness"),
    404: errorResponse("Company not found"),
  },
});

export function onboardingRoutes(deps: { onboarding: OnboardingService; currentUser: CurrentUserResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => {
    const user = await deps.currentUser(c);
    const result = await deps.onboarding.apply(c.req.valid("param").companyId, c.req.valid("json"), user.id);
    return c.json(result, result.changed ? 201 : 200);
  });
  return app;
}
