import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AggregatorAccount, AggregatorAccountConnect, AggregatorAccountList, AggregatorOAuthStart, AggregatorOAuthStarted, AggregatorProvider } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import { ConflictError, NotFoundError } from "../errors";
import type { ConnectorDirectService } from "../services/connector-direct";
import type { AggregatorsService } from "../services/aggregators";
import type { PendingConnectsService } from "../services/pending-connects";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Connectors"];
const ProviderParam = z.object({ companyId: z.uuid(), provider: AggregatorProvider });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/aggregators",
  tags,
  summary: "The aggregator accounts this organization can hold, connected or not (never their keys)",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Accounts", content: { "application/json": { schema: AggregatorAccountList } } }, 404: errorResponse("Organization not found") },
});

const connectRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/aggregators/{provider}",
  tags,
  summary: "Store this organization's key for an aggregator and check it against its MCP endpoint",
  request: { params: ProviderParam, body: { required: true, content: { "application/json": { schema: AggregatorAccountConnect } } } },
  responses: {
    200: { description: "Stored, with what the check found", content: { "application/json": { schema: AggregatorAccount } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Organization not found"),
  },
});

const recheckRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/aggregators/{provider}/check",
  tags,
  summary: "Check the stored key again",
  request: { params: ProviderParam },
  responses: { 200: { description: "What the check found", content: { "application/json": { schema: AggregatorAccount } } }, 404: errorResponse("Organization not found, or nothing is connected") },
});

const oauthStartRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/aggregators/{provider}/oauth/start",
  tags,
  summary: "Begin a browser sign-in and get the URL to send the boss to",
  request: { params: ProviderParam, body: { required: false, content: { "application/json": { schema: AggregatorOAuthStart } } } },
  responses: {
    200: { description: "Where to send the browser", content: { "application/json": { schema: AggregatorOAuthStarted } } },
    400: errorResponse("This provider is connected with a key, or is already signed in"),
    404: errorResponse("Organization not found"),
  },
});

const disconnectRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/aggregators/{provider}",
  tags,
  summary: "Remove this organization's key for an aggregator",
  request: { params: ProviderParam },
  responses: {
    200: { description: "Disconnected", content: { "application/json": { schema: AggregatorAccount } } },
    404: errorResponse("Organization not found"),
    409: errorResponse("Something still needs this key"),
  },
});

/**
 * What the browser lands on after an authorization server is done with it.
 *
 * Deliberately a dead end rather than a redirect: the callback knows a company id, not the slug its pages are
 * addressed by, and inventing a URL to bounce to would be one more thing to get wrong. The operator came from a
 * tab that is still open behind this one, so the useful thing is to say what happened and get out of the way.
 *
 * Nothing from the query string reaches this markup. `code` and `state` are attacker-supplied in the general
 * case, and a callback page that echoes them is a reflected-XSS hole in the one place a token is being minted.
 */
const callbackPage = (heading: string, detail: string): string =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading}</title>` +
  `<style>body{font:14px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#17171a;color:#e8e8ea}` +
  `div{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.125rem;margin:0 0 .5rem}p{margin:0;color:#a1a1aa}</style>` +
  `<div><h1>${heading}</h1><p>${detail}</p></div>`;

/** The return path as a URL on the web app, or null when it resolves to another origin. */
function returnUrl(returnPath: string, webUrl: string): string | null {
  try {
    const url = new URL(returnPath, webUrl);
    return url.origin === new URL(webUrl).origin ? url.href : null;
  } catch {
    return null;
  }
}

export function aggregatorRoutes(deps: { aggregators: AggregatorsService; connectorDirect?: ConnectorDirectService | undefined; pendingConnects?: Pick<PendingConnectsService, "findByState" | "finish"> | undefined; webUrl: string }) {
  const app = new OpenAPIHono<AppEnv>();

  /**
   * The browser's half of a sign-in. Outside the OpenAPI surface on purpose: it answers HTML to a person, not
   * JSON to a client, and it is reached by redirect rather than called by anything of ours.
   */
  app.get("/api/v1/oauth/callback", async (c) => {
    const state = c.req.query("state");
    const code = c.req.query("code");
    const error = c.req.query("error");
    if (error || !state || !code) {
      // The authorization server refused, or the operator cancelled. Either way nothing is wrong on this side.
      return c.html(callbackPage("Sign-in did not finish", "Nothing was changed. Close this tab and try again from the Connectors page."), 400);
    }
    try {
      // An aggregator's sign-in first; a direct connection's (P5b close) when no aggregator claims the state.
      try {
        const { provider } = await deps.aggregators.completeOAuth(state, code);
        // A pending connect carries this state: the person clicked Connect on a tool before the aggregator was
        // set up. The tool's connect starts now, as that person.
        const pending = await deps.pendingConnects?.findByState(state);
        if (pending && deps.pendingConnects) {
          try {
            // The OAuth state came back to the browser of the person who made the connect, so it finishes as them.
            const result = await deps.pendingConnects.finish(pending.companyId, pending.id, pending.userId);
            // `connector-connect.ts` checked the link with `safeLink` before it became `authorizationUrl`.
            if (result.status === "authorization_required" && result.authorizationUrl) return c.redirect(result.authorizationUrl, 302);
            // The return path is a page of the web app. The web app has its own origin, so the path resolves
            // against it. A path that resolves to any other origin gets the signed-in page.
            const back = returnUrl(pending.returnPath, deps.webUrl);
            if (result.status === "connected" && back) return c.redirect(back, 302);
          } catch {
            // The aggregator is signed in. The tool did not connect. The page says the first and stops.
          }
        }
        return c.html(callbackPage("Signed in", `Your ${provider === "arcade" ? "Arcade" : "Composio"} account is connected. You can close this tab.`));
      } catch (err) {
        if (!deps.connectorDirect || !(err instanceof NotFoundError)) throw err;
        const { name } = await deps.connectorDirect.completeOAuth(state, code);
        return c.html(callbackPage("Signed in", `${name} is connected. You can close this tab.`));
      }
    } catch (error) {
      if (error instanceof ConflictError && error.code === "connector_oauth_offline_required") {
        return c.html(callbackPage("Offline access is required", "Start sign-in again and grant Google access while you are away. The team needs it to keep working after your session expires."), 400);
      }
      if (error instanceof ConflictError && error.code === "connector_oauth_service_unavailable") {
        return c.html(callbackPage("Google Workspace tools are unavailable", "Check that your Google Cloud project enables this Workspace API and its MCP service, and that your Workspace administrator allows agent access. Then reconnect."), 400);
      }
      // The provider's own words are not repeated here: this page is reached by a browser that followed a link
      // from somewhere we do not control, and it is rendering next to a freshly minted token.
      return c.html(callbackPage("Sign-in did not finish", "Close this tab and try again from the Connectors page."), 400);
    }
  });
  app.openapi(listRoute, async (c) => c.json({ items: await deps.aggregators.list(c.req.valid("param").companyId) }, 200));
  app.openapi(connectRoute, async (c) => {
    const { companyId, provider } = c.req.valid("param");
    return c.json(await deps.aggregators.connect(companyId, provider, c.req.valid("json")), 200);
  });
  app.openapi(recheckRoute, async (c) => {
    const { companyId, provider } = c.req.valid("param");
    return c.json(await deps.aggregators.recheck(companyId, provider), 200);
  });
  app.openapi(oauthStartRoute, async (c) => {
    const { companyId, provider } = c.req.valid("param");
    const body = c.req.valid("json");
    return c.json(await deps.aggregators.startOAuth(companyId, provider, body?.url, body?.pendingId), 200);
  });
  app.openapi(disconnectRoute, async (c) => {
    const { companyId, provider } = c.req.valid("param");
    return c.json(await deps.aggregators.disconnect(companyId, provider), 200);
  });
  return app;
}
