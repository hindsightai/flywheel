import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { SearchResults } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { SearchService } from "../services/search";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface SearchRouteDeps {
  search: SearchService;
}

const tags = ["Search"];

/**
 * The person's search. It is an operator route: the agent surface does not list it, so an agent key is refused.
 * An agent finds tasks and documents through its own list tools.
 */
const r = {
  search: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/search",
    tags,
    summary: "Tasks, work items, documents and agents whose name, identifier or text holds the query",
    request: { params: CompanyIdParam, query: z.object({ q: z.string().default("") }) },
    responses: { 200: { description: "Results", content: { "application/json": { schema: SearchResults } } }, 404: errorResponse("Company not found") },
  }),
};

export function searchRoutes(deps: SearchRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.search, async (c) => c.json(await deps.search.search(c.req.valid("param").companyId, c.req.valid("query").q), 200));
  return app;
}
