import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ChatEmailInstall, ChatEndpoint } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ChatEmailService } from "../services/chat-email";
import { toErrorResponse } from "../errors";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Connectors"];

const installRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chat/endpoints/email/install",
  tags,
  summary: "Connect an AgentMail inbox: the API key goes to the vault and the mailbox starts becoming tasks",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ChatEmailInstall } } } },
  responses: {
    200: { description: "The channel as it now stands", content: { "application/json": { schema: ChatEndpoint } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Organization or agent not found"),
    409: errorResponse("The mail provider did not accept this"),
  },
});

export function chatEmailRoutes(deps: { email: ChatEmailService }) {
  const app = new OpenAPIHono<AppEnv>();

  /**
   * The inbound door. Outside the OpenAPI surface, and outside the zod body parsing, on purpose.
   *
   * AgentMail signs the bytes it sent. A validated-and-reserialized body is a different sequence of bytes, so a
   * route that parses before it verifies cannot verify at all — which is why this reads `c.req.text()` and hands
   * the raw string to the service. There is no authentication middleware in front of it either: the signature
   * *is* the authentication, and it is checked inside, before the body is looked at.
   */
  app.post("/api/v1/chat/email/events/:publicId", async (c) => {
    try {
      await deps.email.handleEmailRequest({
        publicId: c.req.param("publicId"),
        rawBody: await c.req.text(),
        id: c.req.header("svix-id"),
        timestamp: c.req.header("svix-timestamp"),
        signature: c.req.header("svix-signature"),
      });
      /**
       * 200 for a refusal as much as for a delivery. A provider retries anything else, and a channel whose rules
       * are working as configured must not look to the provider like a channel that is broken — the refusal is
       * recorded in `chat_deliveries`, which is where an operator reads it.
       */
      return c.json({ ok: true }, 200);
    } catch (err) {
      return toErrorResponse(err, c);
    }
  });

  app.openapi(installRoute, async (c) => c.json(await deps.email.install(c.req.valid("param").companyId, c.req.valid("json")), 200));
  return app;
}
