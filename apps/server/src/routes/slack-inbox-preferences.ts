import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { Database } from "@hindsight-os/db";
import { SlackInboxAlertDestination, SlackInboxAlertStatus, SlackInboxLinkProof } from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ForbiddenError } from "../errors";
import type { ChatChannelsService } from "../services/chat-channels";
import { slackInboxPreferencesService } from "../services/slack-inbox-preferences";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const path = "/api/v1/companies/{companyId}/chat/inbox-alerts";
const base = {
  tags: ["Connectors"], request: { params: CompanyIdParam },
  responses: {
    200: { description: "Your Slack inbox alert settings", content: { "application/json": { schema: SlackInboxAlertStatus } } },
    400: errorResponse("Invalid input"), 403: errorResponse("Account access denied"), 409: errorResponse("Connection unavailable"),
  },
};
const destination = { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: SlackInboxAlertDestination } } } };
export function slackInboxPreferenceRoutes(deps: { db: Database; channels: ChatChannelsService; currentActor: CurrentActorResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  const service = slackInboxPreferencesService(deps.db, deps.channels);
  async function person(c: Context<AppEnv>, companyId: string) {
    const actor = await deps.currentActor(c);
    if (actor.kind !== "user") throw new ForbiddenError("Sign in as a person to manage your Slack alerts.");
    return service.personal(companyId, actor.id);
  }
  app.openapi(createRoute({ ...base, path, method: "get", summary: "Read personal Slack inbox alert settings" }), async (c) =>
    c.json(await (await person(c, c.req.valid("param").companyId)).status(), 200));
  app.openapi(createRoute({ ...base, path, method: "put", summary: "Enable inbox alerts for your linked Slack account", request: destination }), async (c) => {
    const mine = await person(c, c.req.valid("param").companyId);
    await mine.enable(c.req.valid("json"));
    return c.json(await mine.status(), 200);
  });
  app.openapi(createRoute({ ...base, path, method: "delete", summary: "Disable personal Slack inbox alerts" }), async (c) => {
    const mine = await person(c, c.req.valid("param").companyId);
    await mine.disable();
    return c.json(await mine.status(), 200);
  });
  app.openapi(createRoute({ ...base, path: `${path}/test`, method: "post", summary: "Send a test to your verified destination" }), async (c) => {
    const mine = await person(c, c.req.valid("param").companyId);
    await mine.test();
    return c.json(await mine.status(), 200);
  });
  app.openapi(createRoute({ ...base, path: `${path}/link`, method: "post", request: destination, summary: "DM a one-time personal link code" }), async (c) => {
    const mine = await person(c, c.req.valid("param").companyId);
    await mine.beginLink(c.req.valid("json"));
    return c.json(await mine.status(), 200);
  });
  app.openapi(createRoute({ ...base, path: `${path}/verify`, method: "post", summary: "Verify a Slack link code and enable alerts",
    request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: SlackInboxLinkProof } } } } }), async (c) => {
    const mine = await person(c, c.req.valid("param").companyId);
    await mine.verify(c.req.valid("json").code);
    return c.json(await mine.status(), 200);
  });
  return app;
}
