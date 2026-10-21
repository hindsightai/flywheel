import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ChatConversationList,
  ChatDeliveryList,
  ChatEndpoint,
  ChatEndpointList,
  ChatEndpointPatch,
  ChatExternalPrincipalList,
  ChatGithubInstallStart,
  ChatGithubInstallStarted,
  ChatGithubRepositoryList,
  ChatIdentityLinkCreate,
  ChatSlackInstallStart,
  ChatSlackInstallStarted,
} from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ChatChannelsService } from "../services/chat-channels";
import { toErrorResponse } from "../errors";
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
 * What the browser lands on when Slack is finished with it.
 *
 * A dead end rather than a redirect, for the reason the aggregator callback is: this handler knows a company id
 * and not the slug its pages live under, and inventing a URL to bounce to is one more thing to get wrong. Nothing
 * from the query string reaches this markup — `code` and `state` are attacker-supplied in the general case, and a
 * callback page that echoes them is a reflected-XSS hole in the one place a token is being minted.
 */
/**
 * Everything that reaches an attribute on the GitHub registration page below goes through this first.
 *
 * Both values it escapes are built server-side, so this is not the only thing standing between a payload and the
 * markup — it is the thing that keeps it true after somebody changes how one of them is built.
 */
const escapeHtml = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const callbackPage = (heading: string, detail: string): string =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading}</title>` +
  `<style>body{font:14px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#17171a;color:#e8e8ea}` +
  `div{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.125rem;margin:0 0 .5rem}p{margin:0;color:#a1a1aa}</style>` +
  `<div><h1>${heading}</h1><p>${detail}</p></div>`;

export function chatChannelRoutes(deps: { channels: ChatChannelsService; currentActor: CurrentActorResolver }) {
  const app = new OpenAPIHono<AppEnv>();

  /**
   * The inbound door. Outside the OpenAPI surface, and outside the zod body parsing, on purpose.
   *
   * Slack signs the bytes it sent. A validated-and-reserialized body is a different sequence of bytes, so a route
   * that parses before it verifies cannot verify at all — which is why this reads `c.req.text()` and hands the raw
   * string to the service. There is no authentication middleware in front of it either: the signature *is* the
   * authentication, and it is checked inside, before the body is looked at.
   */
  app.post("/api/v1/chat/slack/events/:publicId", async (c) => {
    try {
      const result = await deps.channels.handleSlackRequest({
        publicId: c.req.param("publicId"),
        rawBody: await c.req.text(),
        signature: c.req.header("x-slack-signature"),
        timestamp: c.req.header("x-slack-request-timestamp"),
      });
      // Slack's URL check wants the nonce back as plain text and nothing else around it.
      if (result.kind === "challenge") return c.text(result.challenge, 200);
      /**
       * 200 for a refusal as much as for a delivery. Slack retries anything else, and a channel whose rules are
       * working as configured must not look to Slack like a channel that is broken — the refusal is recorded in
       * `chat_deliveries`, which is where an operator reads it.
       */
      return c.json({ ok: true }, 200);
    } catch (err) {
      return toErrorResponse(err, c);
    }
  });

  /**
   * The other inbound door, and the same shape for the same reasons.
   *
   * GitHub signs the bytes it sent, so this reads `c.req.text()` and hands the raw string to the service, which
   * checks the signature before anything is parsed. No authentication middleware in front of it: the signature
   * *is* the authentication. The event name and delivery id are headers rather than body fields, which is why
   * they are read here and passed through — the body cannot be trusted to say what kind of body it is.
   */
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

  /**
   * The page that hands GitHub a description of the App.
   *
   * It exists because GitHub's app-creation screen takes a manifest in a form field: there is no link an
   * operator can follow, so this submits the form on their behalf, in the same tab. Nothing from the URL is
   * rendered — the state is a lookup key and the manifest is built server-side from the row it finds — and both
   * values that do reach the markup are escaped, because this page renders next to a credential being minted.
   */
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

  /**
   * GitHub has created the App. Trade the code for its credentials, then send the operator on to install it.
   *
   * A redirect rather than a dead end, which is the one place this flow differs from Slack's: the App existing
   * is not the same as the App being on an account, and leaving the operator on a page saying "now go and do the
   * other half" is how an install stays half-finished. The URL redirected to is one this process built from
   * GitHub's own answer, never anything off the query string.
   */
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

  /**
   * The App has been installed. Which installation that was is read back from GitHub, not from this request.
   *
   * The channel is named in the path because GitHub bakes this URL into the App when it creates it and
   * round-trips nothing to it — so one URL per channel is the only way it can say which channel it belongs to.
   * `installation_id` and `setup_action` arrive in the query string and are deliberately ignored: they are
   * numbers on a request nobody signed, and an install is a thing to verify rather than be told about.
   */
  app.get("/api/v1/chat/github/installed/:publicId", async (c) => {
    try {
      const { accountLabel } = await deps.channels.completeGithubInstall(c.req.param("publicId"));
      return c.html(callbackPage("GitHub is connected", `Your agent can now take part in review on ${accountLabel.replace(/[<>&]/g, "")}. You can close this tab.`));
    } catch {
      return c.html(callbackPage("Install did not finish", "If you were asked to wait for an owner to approve it, come back to this page once they have."), 400);
    }
  });

  /** The browser's half of an install. HTML to a person, not JSON to a client, so it is not in the document. */
  app.get("/api/v1/chat/slack/callback", async (c) => {
    const state = c.req.query("state");
    const code = c.req.query("code");
    const error = c.req.query("error");
    if (error || !state || !code) {
      return c.html(callbackPage("Install did not finish", "Nothing was changed. Close this tab and start again from the Connectors page."), 400);
    }
    try {
      const { teamName } = await deps.channels.completeSlackInstall(state, code);
      return c.html(callbackPage("Slack is connected", `Your agent can now talk to people in ${teamName.replace(/[<>&]/g, "")}. You can close this tab.`));
    } catch {
      // Slack's own words are not repeated here: this page is reached by a browser following a link from somewhere
      // we do not control, and it renders next to a freshly minted token.
      return c.html(callbackPage("Install did not finish", "Close this tab and start again from the Connectors page."), 400);
    }
  });

  app.openapi(listRoute, async (c) => c.json({ items: await deps.channels.list(c.req.valid("param").companyId) }, 200));
  app.openapi(installRoute, async (c) => c.json(await deps.channels.startSlackInstall(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 200));
  app.openapi(githubInstallRoute, async (c) => c.json(await deps.channels.startGithubInstall(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 200));
  app.openapi(githubRepositoriesRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.channels.githubRepositories(companyId, id), 200);
  });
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
  return app;
}
