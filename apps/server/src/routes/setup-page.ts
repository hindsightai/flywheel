import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { SetupPrompt } from "@hindsight-os/shared";
import type { Config } from "../config";
import type { AppEnv } from "../env";
import { setupHtml, setupMarkdown } from "../services/setup-page";
import { errorResponse } from "./responses";

const promptRoute = createRoute({
  method: "get",
  path: "/api/v1/setup-prompt",
  tags: ["Setup"],
  summary: "The address of the setup page an assistant follows, for the web app's copy button",
  responses: {
    200: { description: "The setup page address", content: { "application/json": { schema: SetupPrompt } } },
    500: errorResponse("Unexpected failure"),
  },
});

/**
 * The setup page for an assistant, and its address for the web app.
 *
 * The addresses come from the server's own configuration. They never come from a request header, so a request
 * cannot make the page send an assistant somewhere else.
 */
export function setupPageRoutes(config: Config) {
  const app = new OpenAPIHono<AppEnv>();
  const urls = { api: config.publicUrl, web: config.webUrl };
  app.get("/setup.md", (c) => c.body(setupMarkdown(urls), 200, { "Content-Type": "text/markdown; charset=utf-8" }));
  app.get("/setup", (c) => c.html(setupHtml(urls)));
  app.openapi(promptRoute, (c) => c.json({ setupUrl: `${config.publicUrl}/setup.md` }, 200));
  return app;
}
