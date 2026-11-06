import { createRoute, OpenAPIHono, type z } from "@hono/zod-openapi";
import { FunctionDeliveryList, RepositoryDeliver, RepositoryDelivered, Slug } from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { CodeDeliveryService } from "../services/code-delivery";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface RepositoryRouteDeps {
  codeDelivery: CodeDeliveryService;
  currentActor: CurrentActorResolver;
}

const tags = ["Business functions"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

const r = {
  list: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/deliveries",
    tags,
    summary: "Where this function delivers its work",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("Deliveries", FunctionDeliveryList), 404: errorResponse("No such function") },
  }),
  deliver: createRoute({
    method: "put",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/deliveries/{key}/repository",
    tags,
    summary: "A person picks a repository for a delivery. The server hires the engineer and adds the stages, on a live team too",
    request: { params: CompanyScopedIdParam.extend({ key: Slug }), body: { required: true, content: { "application/json": { schema: RepositoryDeliver } } } },
    responses: {
      200: json("The delivery", RepositoryDelivered),
      400: errorResponse("The function has no such delivery, or the App cannot reach the repository"),
      404: errorResponse("No such function or channel"),
      409: errorResponse("The App cannot change code, the lead's harness cannot, the stages have no one end, or another repository holds this delivery"),
    },
  }),
};

/** Person-facing routes. They are not on the agent's list, so `agentSurfaceGuard` refuses an agent's key. */
export function repositoryRoutes(deps: RepositoryRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.list, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.codeDelivery.list(companyId, id) }, 200);
  });
  app.openapi(r.deliver, async (c) => {
    const { companyId, id, key } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    return c.json(await deps.codeDelivery.deliverToRepository(companyId, id, key, c.req.valid("json"), { kind: actor.kind, id: actor.id }), 200);
  });
  return app;
}
