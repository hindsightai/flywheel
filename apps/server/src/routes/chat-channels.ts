import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ChatConversationList,
  ChatDeliveryList,
  ChatDiscordInstallStart,
  ChatDiscordInstallStarted,
  ChatEndpoint,
  ChatEndpointList,
  ChatEndpointPatch,
  ChatExternalPrincipalList,
  ChatGithubInstallStart,
  ChatGithubInstallStarted,
  ChatGithubRepositoryList,
  ChatIdentityLinkCreate,
  ChatProvider,
  ChatSlackInstallStart,
  ChatSlackInstallStarted,
  ChatTeamsInstallStart,
  ChatTelegramInstallStart,
} from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { NATIVE_CHAT_PROVIDERS, type ChatChannelsService, type NativeChatProvider } from "../services/chat-channels";
import { toErrorResponse, UnauthorizedError } from "../errors";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Connectors"];
const EndpointParam = z.object({ companyId: z.uuid(), id: z.uuid() });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/chat/endpoints",
  tags,
  summary: "The channels this company has, and which agent speaks on each (never their credentials)",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Channels", content: { "application/json": { schema: ChatEndpointList } } }, 404: errorResponse("Company not found") },
});

const installRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chat/endpoints/slack/install",
  tags,
  summary: "Begin a Slack install: the three credentials go to the vault and the operator gets a URL",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ChatSlackInstallStart } } } },
  responses: {
    200: { description: "Where to send the browser", content: { "application/json": { schema: ChatSlackInstallStarted } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Company or agent not found"),
  },
});

const discordInstallRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chat/endpoints/discord/install",
  tags,
  summary: "Begin a Discord install: the credentials go to the vault and the operator gets a URL to add the bot to a server",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ChatDiscordInstallStart } } } },
  responses: {
    200: { description: "Where to send the browser", content: { "application/json": { schema: ChatDiscordInstallStarted } } },
    400: errorResponse("Validation failed, or Discord did not accept the bot token"),
    404: errorResponse("Company or agent not found"),
  },
});

/** Telegram and Teams finish in one call, so both answer with the channel itself rather than a URL to visit. */
const telegramInstallRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chat/endpoints/telegram/install",
  tags,
  summary: "Install a Telegram channel: the bot token goes to the vault and the bot is pointed at this channel's address",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ChatTelegramInstallStart } } } },
  responses: {
    200: { description: "The channel, listening", content: { "application/json": { schema: ChatEndpoint } } },
    400: errorResponse("Validation failed, or Telegram did not accept the bot token"),
    404: errorResponse("Company or agent not found"),
    409: errorResponse("Telegram would not accept this channel's address"),
  },
});

const teamsInstallRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chat/endpoints/teams/install",
  tags,
  summary: "Install a Microsoft Teams channel: the app password goes to the vault and the channel's address is returned to paste into Azure",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ChatTeamsInstallStart } } } },
  responses: {
    200: { description: "The channel, listening", content: { "application/json": { schema: ChatEndpoint } } },
    400: errorResponse("Validation failed, or Microsoft did not accept the app id and password"),
    404: errorResponse("Company or agent not found"),
  },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/chat/endpoints/{id}",
  tags,
  summary: "Change who answers a channel, or who may talk to it",
  request: { params: EndpointParam, body: { required: true, content: { "application/json": { schema: ChatEndpointPatch } } } },
  responses: {
    200: { description: "The channel as it now stands", content: { "application/json": { schema: ChatEndpoint } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Company, channel or agent not found"),
  },
});

const conversationsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/chat/endpoints/{id}/conversations",
  tags,
  summary: "The threads a channel is holding, and the task each one is",
  request: { params: EndpointParam },
  responses: { 200: { description: "Conversations", content: { "application/json": { schema: ChatConversationList } } }, 404: errorResponse("Company not found") },
});

const deliveriesRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/chat/endpoints/{id}/deliveries",
  tags,
  summary: "What came in, and what this channel's rules decided about it",
  request: { params: EndpointParam },
  responses: { 200: { description: "Deliveries", content: { "application/json": { schema: ChatDeliveryList } } }, 404: errorResponse("Company not found") },
});

const principalsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/chat/endpoints/{id}/principals",
  tags,
  summary: "People on the other side nobody here has linked yet",
  request: { params: EndpointParam },
  responses: { 200: { description: "Principals", content: { "application/json": { schema: ChatExternalPrincipalList } } }, 404: errorResponse("Company not found") },
});

const linkRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chat/endpoints/{id}/identity-links",
  tags,
  summary: "Say that an external account belongs to a person here",
  request: { params: EndpointParam, body: { required: true, content: { "application/json": { schema: ChatIdentityLinkCreate } } } },
  responses: { 204: { description: "Linked" }, 400: errorResponse("Validation failed"), 404: errorResponse("Company or channel not found") },
});

/**
 * What the browser lands on when a provider is finished with it.
 *
 * A dead end rather than a redirect, for the reason the aggregator callback is: this handler knows a company id
 * and not the slug its pages live under, and inventing a URL to bounce to is one more thing to get wrong. Nothing
 * from the query string reaches this markup — `code` and `state` are attacker-supplied in the general case, and a
 * callback page that echoes them is a reflected-XSS hole in the one place a token is being minted.
 */
const callbackPage = (heading: string, detail: string): string =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading}</title>` +
  `<style>body{font:14px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#17171a;color:#e8e8ea}` +
  `div{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.125rem;margin:0 0 .5rem}p{margin:0;color:#a1a1aa}</style>` +
  `<div><h1>${heading}</h1><p>${detail}</p></div>`;

/** A provider's own name for an account, on a page a browser renders. Its characters are not ours to trust. */
const plainText = (value: string): string => value.replace(/[<>&"']/g, "");

const githubInstallRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chat/endpoints/github/install",
  tags,
  summary: "Begin a GitHub install: GitHub creates the App, and the operator gets a URL to submit it from",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ChatGithubInstallStart } } } },
  responses: {
    200: { description: "Where to send the browser", content: { "application/json": { schema: ChatGithubInstallStarted } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Company or agent not found"),
  },
});

const githubRepositoriesRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/chat/endpoints/{id}/repositories",
  tags,
  summary: "The repositories this channel's GitHub installation reaches, read live from GitHub",
  request: { params: EndpointParam },
  responses: {
    200: { description: "Repositories", content: { "application/json": { schema: ChatGithubRepositoryList } } },
    404: errorResponse("Company or channel not found"),
    409: errorResponse("GitHub could not be reached"),
  },
});

/** Every client-supplied string in the install page below goes through this: a form is markup, not a template. */
const escapeHtml = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function chatChannelRoutes(deps: { channels: ChatChannelsService; currentActor: CurrentActorResolver }) {
  const app = new OpenAPIHono<AppEnv>();

  /**
   * The inbound door, for all four providers. Outside the OpenAPI surface, and outside the zod body parsing, on
   * purpose, and one handler rather than four.
   *
   * Three of the four providers sign the bytes they sent. A validated-and-reserialized body is a different
   * sequence of bytes, so a route that parses before it verifies cannot verify at all — which is why this reads
   * `c.req.text()` and hands the raw string to the service. There is no authentication middleware in front of it
   * either: the proof the provider offers *is* the authentication, and it is checked inside, before the body is
   * looked at. The headers are passed as a lookup rather than a shape, so each adapter asks for the ones it needs
   * and this handler stays ignorant of which provider proves itself how.
   */
  /**
   * The path pattern names the providers this door serves, rather than matching any provider and refusing the
   * rest. Email's door is a different route with this same shape, and a handler that *ran* and refused would
   * claim the path — Hono does not try the next match once a handler has answered — so an email webhook would
   * get a 401 from the wrong door. Naming them in the pattern means this route is never asked.
   */
  app.post(`/api/v1/chat/:provider{${NATIVE_CHAT_PROVIDERS.join("|")}}/events/:publicId`, async (c) => {
    const provider = ChatProvider.safeParse(c.req.param("provider"));
    try {
      // An address with no provider behind it answers exactly as an address with no channel behind it does. Which
      // providers this instance serves is not a thing to hand out at the door.
      // The pattern above already excluded every provider this service has no adapter for, so an unparseable one
      // here is impossible rather than merely unexpected. Refused the same way regardless: which providers this
      // instance serves is not a thing to hand out at the door.
      if (!provider.success || !NATIVE_CHAT_PROVIDERS.includes(provider.data as NativeChatProvider)) throw new UnauthorizedError("This request was not accepted");
      const result = await deps.channels.handleInbound(provider.data as NativeChatProvider, {
        publicId: c.req.param("publicId"),
        rawBody: await c.req.text(),
        header: (name) => c.req.header(name),
      });
      // Slack's URL check wants the nonce back as plain text and nothing else around it.
      if (result.kind === "challenge") return c.text(result.challenge, 200);
      /**
       * Discord's handshake. It posts a signed PING when an operator saves the endpoint's URL and refuses to accept
       * the URL at all unless the answer is the PONG — so this is the one inbound answer that is not an
       * acknowledgement, and it is why a Discord channel can be registered before it has ever seen a message.
       */
      if (result.kind === "answer") return result.payload === null ? c.body(null, 204) : c.json(result.payload as Record<string, unknown>, 200);
      /**
       * 200 for a refusal as much as for a delivery. Every one of these providers retries anything else, and a
       * channel whose rules are working as configured must not look to the provider like a channel that is broken —
       * the refusal is recorded in `chat_deliveries`, which is where an operator reads it.
       */
      return c.json({ ok: true }, 200);
    } catch (err) {
      return toErrorResponse(err, c);
    }
  });

  /** The browser's half of a Slack install. HTML to a person, not JSON to a client, so it is not in the document. */
  app.get("/api/v1/chat/slack/callback", async (c) => {
    const state = c.req.query("state");
    const code = c.req.query("code");
    const error = c.req.query("error");
    if (error || !state || !code) {
      return c.html(callbackPage("Install did not finish", "Nothing was changed. Close this tab and start again from the Connectors page."), 400);
    }
    try {
      const { teamName } = await deps.channels.completeSlackInstall(state, code);
      return c.html(callbackPage("Slack is connected", `Your agent can now talk to people in ${plainText(teamName)}. You can close this tab.`));
    } catch {
      // Slack's own words are not repeated here: this page is reached by a browser following a link from somewhere
      // we do not control, and it renders next to a freshly minted token.
      return c.html(callbackPage("Install did not finish", "Close this tab and start again from the Connectors page."), 400);
    }
  });

  /** And Discord's, which is the same page with the same silence about why anything failed. */
  app.get("/api/v1/chat/discord/callback", async (c) => {
    const state = c.req.query("state");
    const code = c.req.query("code");
    const error = c.req.query("error");
    if (error || !state || !code) {
      return c.html(callbackPage("Install did not finish", "Nothing was changed. Close this tab and start again from the Connectors page."), 400);
    }
    try {
      const { guildName } = await deps.channels.completeDiscordInstall(state, code);
      return c.html(callbackPage("Discord is connected", `Your agent can now talk to people in ${plainText(guildName)}. You can close this tab.`));
    } catch {
      return c.html(callbackPage("Install did not finish", "Close this tab and start again from the Connectors page."), 400);
    }
  });

  app.openapi(listRoute, async (c) => c.json({ items: await deps.channels.list(c.req.valid("param").companyId) }, 200));
  app.openapi(installRoute, async (c) => c.json(await deps.channels.startSlackInstall(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 200));
  app.openapi(discordInstallRoute, async (c) => c.json(await deps.channels.startDiscordInstall(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 200));
  app.openapi(telegramInstallRoute, async (c) => c.json(await deps.channels.installTelegram(c.req.valid("param").companyId, c.req.valid("json")), 200));
  app.openapi(teamsInstallRoute, async (c) => c.json(await deps.channels.installTeams(c.req.valid("param").companyId, c.req.valid("json")), 200));
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.channels.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(conversationsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.channels.conversations(companyId, id) }, 200);
  });
  app.openapi(deliveriesRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.channels.deliveries(companyId, id) }, 200);
  });
  app.openapi(principalsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.channels.unlinkedPrincipals(companyId, id) }, 200);
  });
  app.openapi(linkRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.channels.linkIdentity(companyId, id, c.req.valid("json"));
    return c.body(null, 204);
  });
  app.openapi(githubInstallRoute, async (c) => c.json(await deps.channels.startGithubInstall(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 200));
  app.openapi(githubRepositoriesRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.channels.githubRepositories(companyId, id), 200);
  });
  app.get("/api/v1/chat/github/registered", async (c) => {
    const state = c.req.query("state");
    const code = c.req.query("code");
    if (!state || !code) {
      return c.html(callbackPage("Install did not finish", "Nothing was changed. Close this tab and start again from the Connectors page."), 400);
    }
    try {
      const { installUrl } = await deps.channels.completeGithubRegistration(state, code);
      return c.redirect(installUrl, 302);
    } catch {
      // GitHub's own words are not repeated here: this page is reached by a browser following a link from
      // somewhere we do not control, and it renders next to a freshly minted private key.
      return c.html(callbackPage("Install did not finish", "Close this tab and start again from the Connectors page."), 400);
    }
  });
  app.get("/api/v1/chat/github/installed/:publicId", async (c) => {
    try {
      const { accountLabel } = await deps.channels.completeGithubInstall(c.req.param("publicId"));
      return c.html(callbackPage("GitHub is connected", `Your agent can now take part in review on ${accountLabel.replace(/[<>&]/g, "")}. You can close this tab.`));
    } catch {
      return c.html(callbackPage("Install did not finish", "If you were asked to wait for an owner to approve it, come back to this page once they have."), 400);
    }
  });
  app.post("/api/v1/chat/github/events/:publicId", async (c) => {
    try {
      await deps.channels.handleGithubRequest({
        publicId: c.req.param("publicId"),
        rawBody: await c.req.text(),
        signature: c.req.header("x-hub-signature-256"),
        event: c.req.header("x-github-event"),
        deliveryId: c.req.header("x-github-delivery"),
      });
      /**
       * 200 for a refusal as much as for a delivery. GitHub retries nothing on a 5xx and retries a 4xx forever,
       * and a channel whose rules are working as configured must not look to GitHub like a channel that is
       * broken — the refusal is recorded in `chat_deliveries`, which is where an operator reads it.
       */
      return c.json({ ok: true }, 200);
    } catch (err) {
      return toErrorResponse(err, c);
    }
  });
  app.get("/api/v1/chat/github/register/:state", async (c) => {
    try {
      const { action, manifest } = await deps.channels.githubRegistration(c.req.param("state"));
      return c.html(
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Creating a GitHub App</title>` +
          `<style>body{font:14px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#17171a;color:#e8e8ea}` +
          `div{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.125rem;margin:0 0 .5rem}p{margin:0 0 1rem;color:#a1a1aa}` +
          `button{font:inherit;padding:.5rem 1rem;border-radius:.375rem;border:0;background:#e8e8ea;color:#17171a;cursor:pointer}</style>` +
          `<div><h1>Creating a GitHub App</h1><p>GitHub will ask you to confirm. Nothing is read from your repositories until you install it.</p>` +
          `<form method="post" action="${escapeHtml(action)}"><input type="hidden" name="manifest" value="${escapeHtml(manifest)}">` +
          `<button type="submit">Continue to GitHub</button></form><script>document.forms[0].submit()</script></div>`,
      );
    } catch {
      return c.html(callbackPage("Install did not finish", "Close this tab and start again from the Connectors page."), 404);
    }
  });
  return app;
}

/**
 * The door for a provider nothing serves.
 *
 * Mounted after every real one, which is the whole of why it is a separate function: the routes above name the
 * providers they serve in their path patterns so that no provider's door can shadow another's, and the cost of
 * that precision is that an unserved provider matches nothing and would answer 404. A 404 here and a 401 next
 * door is a way to ask this instance which providers it serves, one guess at a time.
 *
 * So this answers exactly what an unknown address answers, and says nothing else.
 */
export function chatUnknownProviderRoute() {
  const app = new OpenAPIHono<AppEnv>();
  app.all("/api/v1/chat/:provider/events/:publicId", (c) => toErrorResponse(new UnauthorizedError("This request was not accepted"), c));
  return app;
}
