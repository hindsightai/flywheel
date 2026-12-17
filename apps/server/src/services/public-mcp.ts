import { newId, type Database } from "@hindsightai/db";
import {
  PUBLIC_MCP_DATA_SCOPES,
  PUBLIC_MCP_SCOPE_SENTENCES,
  PublicMcpScope,
  type PublicMcpClientRegistration,
  type PublicMcpConsent,
  type PublicMcpGrant,
  type PublicMcpTokenRequest,
  type TenancySlot,
  type User,
} from "@hindsightai/shared";
import { z } from "zod";
import {
  hashPublicMcpSecret,
  isPkceS256Challenge,
  isPkceVerifier,
  mintAccessToken,
  mintAuthorizationCode,
  mintConsentNonce,
  mintRefreshToken,
  newPublicMcpClientId,
  newPublicMcpRequestId,
  pkceMatches,
} from "../auth/public-mcp-tokens";
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/public-mcp";
import { insertAuditEvent } from "../repos/tool-audit-events";
import { findUserById } from "../repos/users";
import { PUBLIC_MCP_CATALOG, PUBLIC_MCP_CATALOG_SCOPES, type PublicMcpToolDescriptor } from "./public-mcp-catalog";
import { DEVICE_GRANT, EXTRA_TOOLS, type PublicMcpExtras } from "./public-mcp-extras";

/**
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * What an inbound caller *is*, and why there was only one answer
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
 *
 * This is the inbound half of P5b. Yesterday's outbound gateway (`services/tool-gateways.ts`) decided that a
 * door is **a door onto an existing subject, never a subject of its own**, and that decision is the one thing
 * carried over here. What is *not* carried over is its answer, because the two directions are asked about
 * different subjects, and copying the answer instead of the reasoning would have produced nonsense.
 *
 * The outbound gateway lets an assistant reach a *company's tools*. The decision engine for a tool call
 * (`decideToolAccess`) reasons about an agent and about nothing else — profiles, trust preset, boundary, rate
 * window and selector are all reached from an agent id — so a door onto the tool layer had to speak as an agent,
 * and it does.
 *
 * This door lets an assistant reach the *company's own work*: its tasks, its agents, its documents. That work
 * lives on the operator surface, `/api/v1`, and the only principal that surface answers to is a user
 * (`auth/agent-surface.ts` closes it to agent keys by default; `requireUser` refuses one outright). So the
 * question "what subject is this a door onto" has a different answer here, and the three candidates resolve
 * like this:
 *
 *   - **An agent** — the gateway's answer — is wrong, and wrong in two ways at once. Structurally, an agent
 *     principal is refused on almost every path this catalogue names, so a door onto an agent would be a door
 *     onto a locked surface. Morally it is worse: a stranger's writes would arrive in the thread attributed to a
 *     worker of this company that did not make them, and the person who signed in through the browser would be
 *     irrelevant to what the connection could do — which makes the consent screen theatre.
 *   - **A principal of its own** is the failure mode this feature exists to avoid. `Principal` is a two-member
 *     union (`auth/current-actor.ts`), and `Actor` is a `(kind, id)` pair written into two dozen tables under a
 *     check constraint. A third kind needs its own answer to "may it act in this company", its own answer to
 *     "what may it read", its own answer to "who is this write attributed to", and its own row shape in every
 *     one of those tables. Four new answers to four questions that already have one each: that *is* the second
 *     rulebook, written as an enum rather than an `if`.
 *   - **The person who signed in and pressed Approve** needs no new answer to anything. They already have a
 *     `Principal`, already have an `Actor`, already pass `companyGuard`, already satisfy `requireUser`, and
 *     every write they make is already attributed to them everywhere this product shows who did what. It is also
 *     what OAuth means: a resource owner lending a piece of software *their own* authority, which is the only
 *     authority they have to lend.
 *
 * So: **an inbound caller acts as the user whose consent it carries, in the one company that consent named.**
 *
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * How the structure enforces it, rather than asking nicely
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
 *
 * The gateway took `Pick<ToolInvocationsService, "listForAgent" | "invoke">` so that it structurally could not
 * grow a second rulebook. The equivalent here is narrower still: this service is handed no service at all. Its
 * only way to make anything happen is `PublicMcpSurfaceCall`, whose signature is
 *
 *     (actingAs: User, request: { method, path, body }) => Promise<{ status, body }>
 *
 * — a request on this server's own `/api/v1`, dispatched in-process as that user. There is no `Database` write
 * path to a task in this file, no task service, no document service, and nothing to add one with: every tool in
 * `public-mcp-catalog.ts` returns a *request*, and a `PublicMcpRequestSpec` cannot express a service call.
 *
 * What that buys, and it is the whole point: a tool call runs the same middleware, the same route handler, the
 * same validation, the same services, the same governance and the same activity rows as that person clicking in
 * the web app. Not "the same rules" by inspection — the same code, reached the same way. If a rule is added to
 * `/api/v1` tomorrow, it applies here the day it is added and nobody has to remember this file exists.
 *
 * Three consequences worth naming:
 *
 *   - **Narrowing a connection is narrowing the person**, or revoking the grant. There is no connection-shaped
 *     permission to edit, because there is no connection-shaped subject to hang one on.
 *   - **A scope can only subtract.** Scopes are checked here, before the dispatch, and cannot survive it — so a
 *     scope is a cap on what the person could already do, exactly as an agent key's `claims` cap the agent's own
 *     permissions. There is deliberately no mechanism by which a scope could permit something.
 *   - **The person is on the hook.** An audit row for an inbound call carries `actor_kind = 'user'` and that
 *     person's id, the same columns an agent's call fills with its own, plus the grant and the client name — so
 *     "who did this" and "through what" are both answerable from one row.
 *
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * Not in this slice
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
 *
 * Event subscriptions (a client asking to be called back when something changes), mutation receipts (the
 * idempotency ledger that lets a client retry a write it never saw the answer to), and file tickets (short-lived
 * single-purpose upload and download URLs) are all deliberately absent. So is RFC 8628's device-code grant: the
 * MCP authorization spec is built on authorization-code-with-PKCE in a browser, which is what this serves, and a
 * second grant type is a second set of refusals to get right.
 */

/** One request on the operator surface, and the one shape a tool is allowed to turn into. */
export interface PublicMcpSurfaceRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: Record<string, unknown> | undefined;
}

export interface PublicMcpSurfaceResponse {
  status: number;
  body: unknown;
}

/**
 * The only thing this service can do. Wired in `app.ts` to the app's own `fetch`, with the principal fixed to
 * the user handed in — see `AppEnv["Bindings"]` in `env.ts` for why that cannot be forged from outside.
 */
export type PublicMcpSurfaceCall = (actingAs: User, request: PublicMcpSurfaceRequest) => Promise<PublicMcpSurfaceResponse>;

/** Who is calling, once a token has been accepted. Everything about authority on it is the user. */
export interface PublicMcpCaller {
  grantId: string;
  companyId: string;
  companyName: string;
  /** The subject. The surface call takes exactly this and knows nothing about MCP, grants or scopes. */
  user: User;
  scopes: PublicMcpScope[];
  /** What the client called itself at registration. Shown in the trail; never matched on. */
  clientName: string;
}

export interface PublicMcpDeps {
  db: Database;
  log: Logger;
  /** Where this instance is reachable. Every URL in every metadata document is built from it. */
  publicUrl: string;
  /** P5b close: the device grant, receipts, subscriptions and tickets. */
  extras: PublicMcpExtras;
  /** The organizations a person may grant, and whether a grant still holds. */
  tenancy: TenancySlot;
}

/** Fifteen minutes: long enough for a session of work, short enough that a leaked one is a small window. */
const ACCESS_TTL_MS = 15 * 60 * 1000;
/** Thirty days of inactivity. Every use rotates it, so a connection in daily use never reaches this. */
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Ten minutes from the authorize redirect to the code exchange — RFC 6749's own advice, and generous for it. */
const REQUEST_TTL_MS = 10 * 60 * 1000;

/**
 * Registration is the only endpoint in this product an outsider reaches with no credential at all, and it
 * inserts a row. So it is bounded in both directions: a client that registered and never came back is
 * reclaimed after an hour, and the table has a ceiling that an instance with a thousand live connections would
 * not reach. The ceiling exists so the honest answer to "what stops somebody filling this table" is a number
 * rather than "the sweep, eventually".
 */
const MAX_CLIENTS = 10_000;
const ABANDONED_CLIENT_MS = 60 * 60 * 1000;
/** And one client cannot fill the request table either: ten unanswered sign-ins is already more than a person has. */
const MAX_LIVE_REQUESTS_PER_CLIENT = 10;

/** The protocol revision this door speaks. Answered in `initialize`. */
export const PUBLIC_MCP_PROTOCOL_VERSION = "2025-06-18";

/** Where the door and its authorization server live, in one place so routes and metadata cannot disagree. */
export const publicMcpPaths = {
  resource: "/mcp/public",
  authorize: "/mcp/public/oauth/authorize",
  consent: "/mcp/public/oauth/consent",
  token: "/mcp/public/oauth/token",
  register: "/mcp/public/oauth/register",
  revoke: "/mcp/public/oauth/revoke",
  /** RFC 8628 §3.1: where a device asks for its codes. */
  device: "/mcp/public/oauth/device",
  /** Where a person types the short code and consents. */
  devicePage: "/mcp/public/device",
  upload: "/mcp/public/files/upload",
  download: "/mcp/public/files/download",
} as const;

/** What the consent screen needs to show, and nothing it does not. */
export interface PublicMcpConsentView {
  requestId: string;
  /** The one-time value the page carries back. Not stored in the clear anywhere. */
  nonce: string;
  clientName: string;
  /** The origin of the URI the browser will be sent to, shown as text so a person can see where they land. */
  redirectOrigin: string;
  companies: repo.CompanyMembership[];
  /**
   * The sentences being granted, in order, exactly as they will be recorded. Every one of them is a checkbox
   * the person may untick: there is no scope a client can ask for that they are made to accept in order to
   * connect at all, which is the difference between consent and a terms-of-service dialog.
   */
  grants: { scope: PublicMcpScope; sentence: string }[];
  user: User;
}

/** Where to send the browser next, and whether anything was granted. */
export interface PublicMcpRedirect {
  url: string;
  granted: boolean;
}

/**
 * What an authorize request may carry. Everything is optional here and refused in `beginAuthorization` instead,
 * because a framework-level validation error on this endpoint would answer our error envelope to a browser that
 * needs a page, or to a client that needs an OAuth error on its own redirect.
 */
export const PublicMcpAuthorizeQuery = z.object({
  response_type: z.string().max(40).optional(),
  client_id: z.string().max(200).optional(),
  redirect_uri: z.string().max(2000).optional(),
  code_challenge: z.string().max(200).optional(),
  code_challenge_method: z.string().max(40).optional(),
  scope: z.string().max(500).optional(),
  state: z.string().max(500).optional(),
  resource: z.string().max(2000).optional(),
});
export type PublicMcpAuthorizeQuery = z.infer<typeof PublicMcpAuthorizeQuery>;

const originOf = (uri: string): string => {
  try {
    return new URL(uri).origin;
  } catch {
    return uri;
  }
};

/** Space-delimited scope strings, with anything this server does not know dropped rather than argued about. */
export const parseScopes = (scope: string | undefined): PublicMcpScope[] => {
  const asked = (scope ?? "").split(/\s+/).filter(Boolean);
  const known = asked.filter((s): s is PublicMcpScope => PublicMcpScope.safeParse(s).success);
  return [...new Set(known)];
};

export function createPublicMcpService(deps: PublicMcpDeps) {
  const { db } = deps;
  const base = deps.publicUrl.replace(/\/+$/, "");
  const url = (path: string): string => `${base}${path}`;

  /**
   * Set in `app.ts`, once the app exists. A throwing default rather than an optional, for the same reason the
   * four other late bindings in `createServices` throw: a dep that is a function type needs no guard at every
   * call site, and a missing wire-up should fail loudly on the first call rather than quietly on the hundredth.
   */
  let surface: PublicMcpSurfaceCall = () => {
    throw new Error("the operator surface is not attached to the public MCP service yet");
  };

  const audit = (row: Parameters<typeof insertAuditEvent>[1]) => insertAuditEvent(db, row);

  const grantView = (v: repo.PublicMcpGrantView): PublicMcpGrant => ({
    id: v.row.id,
    companyId: v.row.companyId,
    userId: v.row.userId,
    userName: v.userName,
    clientId: v.client.clientId,
    clientName: v.client.clientName,
    scopes: v.row.scopes.filter((s): s is PublicMcpScope => PublicMcpScope.safeParse(s).success),
    consentShown: v.row.consentShown,
    createdAt: v.row.createdAt.toISOString(),
    lastUsedAt: v.row.lastUsedAt?.toISOString() ?? null,
    revokedAt: v.row.revokedAt?.toISOString() ?? null,
  });

  /**
   * A refusal at the door. One sentence out, the reason in the trail.
   *
   * An outside client that could tell "no such token" from "that token was revoked" has been handed a way to
   * test guesses, so it is told neither. The company the row is written under is the grant's — a bearer that
   * matches nothing has no company, and inventing one for the row would put a stranger's knock in somebody's
   * audit page.
   */
  async function refuse(
    grant: repo.PublicMcpGrantRow | null,
    reasonCode: "token_unknown" | "token_revoked" | "token_expired" | "token_not_access" | "grant_revoked" | "membership_gone" | "user_gone",
    details: Record<string, unknown> = {},
  ): Promise<UnauthorizedError> {
    if (grant) {
      await audit({
        id: newId(),
        companyId: grant.companyId,
        type: "public_mcp_auth_failed",
        outcome: "denied",
        actorKind: "user",
        actorId: grant.userId,
        reasonCode: `public_mcp_${reasonCode}`,
        details: { grantId: grant.id, ...details },
      });
    }
    return new UnauthorizedError("This connection is no longer able to reach Flywheel");
  }

  /** An OAuth error, as the protocol wants it: a code and a description, on the redirect the client registered. */
  const redirectWithError = (redirectUri: string, state: string, error: string, description: string): PublicMcpRedirect => {
    const target = new URL(redirectUri);
    target.searchParams.set("error", error);
    target.searchParams.set("error_description", description);
    if (state) target.searchParams.set("state", state);
    return { url: target.toString(), granted: false };
  };

  const service = {
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // Discovery
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    /** RFC 9728. What a client reads off the 401 it got at the resource, to find out where to go and sign in. */
    protectedResourceMetadata() {
      return {
        resource: url(publicMcpPaths.resource),
        authorization_servers: [base],
        scopes_supported: [...PUBLIC_MCP_CATALOG_SCOPES],
        bearer_methods_supported: ["header"],
        resource_name: "Flywheel",
      };
    },

    /**
     * RFC 8414. `code_challenge_methods_supported` is `["S256"]` and there is no `plain`, which is the advertised
     * half of a rule the authorize and token endpoints both enforce in code.
     */
    authorizationServerMetadata() {
      return {
        issuer: base,
        authorization_endpoint: url(publicMcpPaths.authorize),
        token_endpoint: url(publicMcpPaths.token),
        registration_endpoint: url(publicMcpPaths.register),
        revocation_endpoint: url(publicMcpPaths.revoke),
        device_authorization_endpoint: url(publicMcpPaths.device),
        scopes_supported: [...PUBLIC_MCP_CATALOG_SCOPES],
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token", DEVICE_GRANT],
        token_endpoint_auth_methods_supported: ["none"],
        code_challenge_methods_supported: ["S256" as const],
      };
    },

    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // Registration
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    /**
     * RFC 7591. A client says who it is and where to send the browser back; it gets an id and no secret.
     *
     * Nothing about a registration is believed. The name is text we display and never match on, and the
     * redirect URIs are the only thing that matters — they are what the authorize endpoint checks a request
     * against, by exact string, so registering is how a client pins where its codes may be delivered and not a
     * way to ask for anything.
     */
    async register(input: PublicMcpClientRegistration) {
      // Reclaim before refusing, so an instance that has seen a lot of one-off clients does not stop serving
      // real ones. The prune only touches rows with no grant and nothing in flight.
      await repo.pruneAbandonedClients(db, new Date(Date.now() - ABANDONED_CLIENT_MS));
      if ((await repo.countClients(db)) >= MAX_CLIENTS) {
        throw new ValidationError("This instance is not accepting new client registrations right now", { oauthError: "invalid_client_metadata" });
      }
      const row = await repo.insertClient(db, {
        id: newId(),
        clientId: newPublicMcpClientId(),
        clientName: input.client_name.slice(0, 200),
        redirectUris: input.redirect_uris,
      });
      deps.log.info("public mcp client registered", { clientRowId: row.id, redirectUris: row.redirectUris.length });
      return {
        client_id: row.clientId,
        client_id_issued_at: Math.floor(row.createdAt.getTime() / 1000),
        client_name: row.clientName,
        redirect_uris: row.redirectUris,
        grant_types: ["authorization_code", "refresh_token", DEVICE_GRANT],
        response_types: ["code"],
        token_endpoint_auth_method: "none" as const,
      };
    },

    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // The browser flow
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    /**
     * The authorize endpoint. Two kinds of answer, and the split is a security rule rather than a style:
     *
     *   - A **page** when the client itself cannot be trusted yet — an unknown `client_id`, or a `redirect_uri`
     *     that is not one this client registered. Redirecting an error to an unverified URI is how an open
     *     redirector is built, so neither of those ever reaches a redirect.
     *   - A **redirect carrying an OAuth error** for everything after that, because by then we know where the
     *     client lives and the client is the thing that needs to hear about it.
     *
     * PKCE is refused here as well as at the exchange. A request with no challenge cannot be made to produce a
     * code at all, which means there is no code in existence that could be spent without a verifier.
     */
    async beginAuthorization(
      raw: PublicMcpAuthorizeQuery,
      /**
       * Who is at the browser, resolved by the route from the same resolver every operator route uses
       * (`auth/current-user.ts`). It is a parameter rather than a dependency so that this service holds no way
       * to reach a request, a header or a cookie: the identity of the person consenting is established by the
       * one thing that establishes it everywhere else, and handed in.
       */
      signedIn: User,
    ): Promise<{ kind: "consent"; view: PublicMcpConsentView } | { kind: "redirect"; redirect: PublicMcpRedirect } | { kind: "error"; message: string }> {
      const q = PublicMcpAuthorizeQuery.parse(raw);
      if (!q.client_id) return { kind: "error", message: "This authorization request named no client." };
      const client = await repo.findClientByClientId(db, q.client_id);
      if (!client) return { kind: "error", message: "This authorization request names a client Flywheel does not know. Register it first." };
      // Exact string match against what was registered. No prefix matching, no path-suffix tolerance: the one
      // place a code can be delivered is a place the client committed to before it asked for one.
      if (!q.redirect_uri || !client.redirectUris.includes(q.redirect_uri)) {
        return { kind: "error", message: "This authorization request wants the answer sent somewhere this client did not register." };
      }
      const redirectUri = q.redirect_uri;
      const state = q.state ?? "";
      if (q.response_type !== "code") return { kind: "redirect", redirect: redirectWithError(redirectUri, state, "unsupported_response_type", "This server issues authorization codes only.") };
      // PKCE, mandatory, S256 and nothing else. All three refusals say the same thing, because a client that
      // omitted the challenge and one that asked for `plain` both need the same fix.
      if (q.code_challenge_method !== "S256" || !q.code_challenge || !isPkceS256Challenge(q.code_challenge)) {
        return { kind: "redirect", redirect: redirectWithError(redirectUri, state, "invalid_request", "A PKCE code_challenge with code_challenge_method=S256 is required.") };
      }
      const requested = parseScopes(q.scope);
      if (requested.filter((s) => s !== "offline_access").length === 0) {
        return { kind: "redirect", redirect: redirectWithError(redirectUri, state, "invalid_scope", `Ask for at least one of: ${PUBLIC_MCP_DATA_SCOPES.join(", ")}.`) };
      }
      // A client that has started ten sign-ins nobody answered is not waiting on an eleventh.
      if ((await repo.countLiveRequestsOfClient(db, client.id, new Date())) >= MAX_LIVE_REQUESTS_PER_CLIENT) {
        return { kind: "redirect", redirect: redirectWithError(redirectUri, state, "temporarily_unavailable", "This client already has too many sign-ins waiting to be answered.") };
      }

      const user = signedIn;
      const companies = await repo.listMembershipsOf(db, deps.tenancy, user);
      if (companies.length === 0) {
        return { kind: "error", message: "You are not a member of any organization, so there is nothing here you can grant access to." };
      }

      const nonce = mintConsentNonce();
      const row = await repo.insertRequest(db, {
        id: newId(),
        publicId: newPublicMcpRequestId(),
        clientId: client.id,
        redirectUri,
        resource: q.resource ?? "",
        state,
        requestedScopes: requested,
        codeChallenge: q.code_challenge,
        consentNonceHash: nonce.hash,
        expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
      });

      return {
        kind: "consent",
        view: {
          requestId: row.publicId,
          nonce: nonce.value,
          clientName: client.clientName,
          redirectOrigin: originOf(redirectUri),
          companies,
          grants: requested.map((scope) => ({ scope, sentence: PUBLIC_MCP_SCOPE_SENTENCES[scope] })),
          user,
        },
      };
    },

    /**
     * What the person decided.
     *
     * The consent is the moment this whole feature turns on, so four things are checked and none of them is the
     * client's word: the request is still live, the nonce proves the decision was taken on the page we rendered,
     * the person is resolved again from the session rather than read out of the form, and the company they chose
     * is one they are a member of. Only then is a grant written — and the scopes on it are the intersection of
     * what the client asked for and what was left ticked, so a tick for something never requested grants
     * nothing and an untick is honoured.
     */
    async decideConsent(input: PublicMcpConsent, signedIn: User): Promise<PublicMcpRedirect> {
      const found = await repo.findRequestByPublicId(db, input.requestId);
      if (!found) throw new NotFoundError("That sign-in is no longer in progress");
      const { row, client } = found;
      if (row.decidedAt || row.expiresAt.getTime() <= Date.now()) throw new ValidationError("That sign-in has already been answered or has expired. Start again from your assistant.");
      // The page's own one-time value. Without it this endpoint would accept a form another site posted.
      if (hashPublicMcpSecret(input.nonce) !== row.consentNonceHash) throw new ForbiddenError("That consent did not come from the page it should have");

      // Resolved from the session by the route and handed in — never read out of the form. A form field saying
      // who approved would be a form field anybody could fill in.
      const user = signedIn;
      const now = new Date();

      if (input.decision === "deny") {
        await repo.updateRequest(db, row.id, { decidedAt: now });
        const membership = await repo.findMembership(db, deps.tenancy, input.companyId, user);
        if (membership) {
          await audit({
            id: newId(),
            companyId: input.companyId,
            type: "public_mcp_consent",
            outcome: "denied",
            actorKind: "user",
            actorId: user.id,
            reasonCode: "public_mcp_consent_denied",
            details: { clientId: client.clientId, clientName: client.clientName, requestedScopes: row.requestedScopes },
          });
        }
        return redirectWithError(row.redirectUri, row.state, "access_denied", "You said no.");
      }

      // The person chooses the organization on the page. It must be one the TENANCY slot gives them a role in, which
      // is the same fact the page's own list came from, asked again at the moment it counts.
      const membership = await repo.findMembership(db, deps.tenancy, input.companyId, user);
      if (!membership) throw new ForbiddenError("You are not a member of that organization", { companyId: input.companyId });

      const ticked = new Set(input["scopes[]"] ?? []);
      const granted = row.requestedScopes.filter((s): s is PublicMcpScope => PublicMcpScope.safeParse(s).success).filter((s) => ticked.has(s));
      if (granted.filter((s) => s !== "offline_access").length === 0) {
        // Approving nothing is denying. Said as a denial rather than an empty grant, because a connection that
        // can see nothing is a support ticket and a denial is an answer.
        await repo.updateRequest(db, row.id, { decidedAt: now });
        return redirectWithError(row.redirectUri, row.state, "access_denied", "Nothing was granted.");
      }

      const consentShown = granted.map((scope) => PUBLIC_MCP_SCOPE_SENTENCES[scope]);
      const grant = await repo.insertGrant(db, {
        id: newId(),
        companyId: membership.companyId,
        userId: user.id,
        clientId: client.id,
        resource: row.resource,
        scopes: granted,
        consentShown,
      });
      const code = mintAuthorizationCode();
      await repo.updateRequest(db, row.id, { decidedAt: now, grantId: grant.id, codeHash: code.hash });

      await audit({
        id: newId(),
        companyId: membership.companyId,
        type: "public_mcp_consent",
        outcome: "success",
        actorKind: "user",
        actorId: user.id,
        reasonCode: "public_mcp_consent_granted",
        // The record an auditor reads: who, through what, over what, and the sentences they were shown.
        details: { grantId: grant.id, clientId: client.clientId, clientName: client.clientName, scopes: granted, consentShown, redirectOrigin: originOf(row.redirectUri) },
      });
      deps.log.info("public mcp connection authorized", { companyId: membership.companyId, userId: user.id, grantId: grant.id, scopes: granted.length });

      const target = new URL(row.redirectUri);
      target.searchParams.set("code", code.value);
      if (row.state) target.searchParams.set("state", row.state);
      // `iss` so a client with more than one authorization server can tell which one answered (RFC 9207).
      target.searchParams.set("iss", base);
      return { url: target.toString(), granted: true };
    },

    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // The token endpoint
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    /**
     * Both grants this server serves, and one shared rule: a credential is spent by the statement that reads it,
     * so there is no window in which two exchanges of one value can both win.
     */
    async exchange(input: PublicMcpTokenRequest): Promise<{ access_token: string; token_type: "Bearer"; expires_in: number; scope: string; refresh_token?: string }> {
      if (input.grant_type === "authorization_code") return service.exchangeCode(input);
      if (input.grant_type === "refresh_token") return service.exchangeRefresh(input);
      if (input.grant_type === DEVICE_GRANT) return service.exchangeDevice(input);
      throw new ValidationError(`This server does not serve the ${input.grant_type} grant`, { oauthError: "unsupported_grant_type" });
    },

    /** RFC 8628 §3.4–3.5: the device's poll. Every refusal is the RFC's own code, so the device knows whether to wait, slow down or give up. */
    async exchangeDevice(input: PublicMcpTokenRequest) {
      if (!input.device_code) throw new ValidationError("This grant needs the device_code", { oauthError: "invalid_request" });
      const outcome = await deps.extras.deviceToken(input.device_code, input.client_id);
      if (!outcome.ok) {
        const sentence: Record<typeof outcome.error, string> = {
          authorization_pending: "Nobody has decided yet. Keep polling at the interval.",
          slow_down: `Polling too fast. Wait ${outcome.interval ?? 10} seconds between polls.`,
          expired_token: "That device code has expired. Start again.",
          access_denied: "The person said no.",
          invalid_grant: "That device code cannot be exchanged",
        };
        throw new ValidationError(sentence[outcome.error], { oauthError: outcome.error });
      }
      return service.issue(outcome.grant, new Date());
    },

    /**
     * The code exchange, and the one place PKCE is proved.
     *
     * Order matters and is deliberate. The verifier is required and shape-checked **before** the code is looked
     * up, so a request with no verifier cannot spend a code — if it could, "PKCE is mandatory" would mean "PKCE
     * is mandatory unless you leave it out". After that the code is claimed in one statement, which both spends
     * it and marks it spent; a verifier that then fails to match leaves the code spent, which is the right
     * outcome for a code that may have been stolen.
     */
    async exchangeCode(input: PublicMcpTokenRequest) {
      if (!input.code) throw new ValidationError("This grant needs the authorization code", { oauthError: "invalid_request" });
      if (!input.code_verifier) throw new ValidationError("This grant needs the PKCE code_verifier the challenge was made from", { oauthError: "invalid_request" });
      if (!isPkceVerifier(input.code_verifier)) throw new ValidationError("That is not a PKCE code_verifier: 43 to 128 unreserved characters", { oauthError: "invalid_request" });

      const now = new Date();
      const claimed = await repo.claimRequestByCodeHash(db, hashPublicMcpSecret(input.code), now);
      // One sentence for every failure past this point. An unknown code, a spent code and an expired one are the
      // same answer, because telling them apart is how a stolen code is probed.
      const bad = () => new ValidationError("That authorization code cannot be exchanged", { oauthError: "invalid_grant" });
      if (!claimed || !claimed.grantId) throw bad();
      if (claimed.expiresAt.getTime() <= now.getTime()) throw bad();
      if (input.redirect_uri !== undefined && input.redirect_uri !== claimed.redirectUri) throw bad();
      if (!pkceMatches(input.code_verifier, claimed.codeChallenge)) throw bad();

      const grant = await repo.findGrantById(db, claimed.grantId);
      if (!grant || grant.row.revokedAt) throw bad();
      if (input.client_id !== undefined && input.client_id !== grant.client.clientId) throw bad();
      return service.issue(grant.row, now);
    },

    /**
     * A refresh, which is single-use and rotated.
     *
     * The second presentation of a spent refresh token is not a mistake a client makes: the value was issued
     * once, handed over once, and replaced the moment it was used. So a replay means it leaked, and the answer
     * is to revoke the whole grant rather than refuse one request and let whoever has it keep trying.
     */
    async exchangeRefresh(input: PublicMcpTokenRequest) {
      if (!input.refresh_token) throw new ValidationError("This grant needs the refresh token", { oauthError: "invalid_request" });
      const now = new Date();
      const hash = hashPublicMcpSecret(input.refresh_token);
      const bad = () => new ValidationError("That refresh token cannot be exchanged", { oauthError: "invalid_grant" });
      const claimed = await repo.claimRefreshToken(db, hash, now);
      if (!claimed) {
        const existing = await repo.findTokenByHash(db, hash);
        if (existing && existing.token.kind === "refresh" && existing.token.usedAt && !existing.grant.revokedAt) {
          await service.revokeGrantRow(existing.grant, now, "public_mcp_refresh_replayed");
        }
        throw bad();
      }
      if (claimed.expiresAt && claimed.expiresAt.getTime() <= now.getTime()) throw bad();
      const grant = await repo.findGrantById(db, claimed.grantId);
      if (!grant || grant.row.revokedAt) throw bad();
      if (input.client_id !== undefined && input.client_id !== grant.client.clientId) throw bad();
      return service.issue(grant.row, now);
    },

    /**
     * Mint the pair. The plaintexts exist here, are answered once, and are never stored — only their sha256 is,
     * and neither reaches the log: what is logged is the grant.
     */
    async issue(grant: repo.PublicMcpGrantRow, now: Date) {
      const access = mintAccessToken();
      const scopes = grant.scopes;
      const offline = scopes.includes("offline_access");
      const refresh = offline ? mintRefreshToken() : null;
      await repo.insertTokens(db, [
        { id: newId(), companyId: grant.companyId, grantId: grant.id, kind: "access", tokenHash: access.hash, expiresAt: new Date(now.getTime() + ACCESS_TTL_MS) },
        ...(refresh ? [{ id: newId(), companyId: grant.companyId, grantId: grant.id, kind: "refresh", tokenHash: refresh.hash, expiresAt: new Date(now.getTime() + REFRESH_TTL_MS) }] : []),
      ]);
      deps.log.info("public mcp token issued", { companyId: grant.companyId, grantId: grant.id, withRefresh: offline });
      return {
        access_token: access.value,
        token_type: "Bearer" as const,
        expires_in: Math.floor(ACCESS_TTL_MS / 1000),
        scope: scopes.join(" "),
        ...(refresh ? { refresh_token: refresh.value } : {}),
      };
    },

    /**
     * RFC 7009. A client handing back a token it no longer wants.
     *
     * Revocation is at the **grant**, not the token: a client that is done with a connection is done with it,
     * and leaving a refresh token alive because the caller happened to present the access one would be a
     * surprise. Answered 200 whatever happens, as the RFC requires — a revocation endpoint that said "no such
     * token" would be an oracle for testing them.
     */
    async revokeByToken(token: string, clientId: string): Promise<void> {
      const found = await repo.findTokenByHash(db, hashPublicMcpSecret(token));
      if (!found || found.grant.revokedAt) return;
      // Only the client the grant was issued to may revoke it. Otherwise any registered client holding a token
      // of its own could cut off somebody else's connection, which is a denial of service for one request.
      if (found.client.clientId !== clientId) return;
      await service.revokeGrantRow(found.grant, new Date(), "public_mcp_revoked_by_client");
    },

    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // The protocol door
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    /**
     * Who is calling. Six refusals, one sentence.
     *
     * Everything is re-asked on every request and none of it is cached: the token is live, the grant is not
     * revoked, the person still exists, and they are still a member of the company the grant named. The last two
     * are the ones that matter most — a connection authorized when somebody was a member has to stop working the
     * moment they are not, and the only way for that to be true is to ask again every time.
     */
    async authenticate(bearer: string | null, now: Date = new Date()): Promise<PublicMcpCaller> {
      if (!bearer) throw await refuse(null, "token_unknown");
      const found = await repo.findTokenByHash(db, hashPublicMcpSecret(bearer));
      if (!found) throw await refuse(null, "token_unknown");
      const { token, grant } = found;
      if (token.kind !== "access") throw await refuse(grant, "token_not_access");
      if (token.revokedAt) throw await refuse(grant, "token_revoked");
      if (token.expiresAt && token.expiresAt.getTime() <= now.getTime()) throw await refuse(grant, "token_expired");
      if (grant.revokedAt) throw await refuse(grant, "grant_revoked");
      const user = await findUserById(db, grant.userId);
      if (!user) throw await refuse(grant, "user_gone");
      const membership = await repo.findMembership(db, deps.tenancy, grant.companyId, user);
      if (!membership) throw await refuse(grant, "membership_gone");
      await repo.touchGrant(db, grant.id, now);
      return {
        grantId: grant.id,
        companyId: grant.companyId,
        companyName: membership.companyName,
        user,
        scopes: grant.scopes.filter((s): s is PublicMcpScope => PublicMcpScope.safeParse(s).success),
        clientName: found.client.clientName,
      };
    },

    /**
     * What this connection may offer: every tool whose scopes the consent covers, and no others.
     *
     * Hiding a tool is not the enforcement — `callTool` checks the same scopes again, so an assistant that
     * guessed a name gets the same refusal. The list exists so a client does not advertise to its model
     * something it will then be told no about.
     */
    listTools(caller: PublicMcpCaller): PublicMcpToolDescriptor[] {
      const held = new Set(caller.scopes);
      return [...PUBLIC_MCP_CATALOG, ...EXTRA_TOOLS].filter((tool) => tool.scopes.every((scope) => held.has(scope)));
    },

    /**
     * One call.
     *
     * Four steps, and only the first two are this file's business. The scope check subtracts; the argument parse
     * is the catalogue's own declaration; the path assertion is a belt-and-braces guard that a tool cannot reach
     * out of the grant's company even if somebody writes a careless catalogue entry one day; and then the
     * request goes to the operator surface as the person, where every rule that applies to them applies to it.
     *
     * The audit row is written whatever happens, with `actor_kind = 'user'` and the person's id — the same two
     * columns an agent's call fills with its own — so one trail answers "what has this connection done" and
     * "what has this person done" without either question needing a second table.
     */
    async callTool(caller: PublicMcpCaller, name: string, args: Record<string, unknown>): Promise<{ ok: boolean; value: unknown; message: string }> {
      const tool = [...PUBLIC_MCP_CATALOG, ...EXTRA_TOOLS].find((t) => t.name === name);
      const trail = async (outcome: "success" | "failure" | "denied", reasonCode: string, details: Record<string, unknown> = {}) => {
        await audit({
          id: newId(),
          companyId: caller.companyId,
          type: "public_mcp_tool_called",
          outcome,
          actorKind: "user",
          actorId: caller.user.id,
          toolName: name.slice(0, 200),
          reasonCode,
          details: { grantId: caller.grantId, clientName: caller.clientName, ...details },
        });
      };

      if (!tool) {
        await trail("denied", "public_mcp_unknown_tool");
        return { ok: false, value: null, message: `This connection has no tool called ${name}` };
      }
      const held = new Set(caller.scopes);
      const missing = tool.scopes.filter((scope) => !held.has(scope));
      if (missing.length > 0) {
        await trail("denied", "public_mcp_scope_missing", { missingScopes: missing });
        return { ok: false, value: null, message: `${name} needs ${missing.join(" and ")}, which this connection was not granted. Reconnect and approve it.` };
      }

      if ("projectId" in args) {
        await trail("denied", "public_mcp_arguments_invalid");
        return { ok: false, value: null, message: "This tool no longer accepts projectId." };
      }
      const parsed = z.object(tool.input).safeParse(args);
      if (!parsed.success) {
        await trail("denied", "public_mcp_arguments_invalid");
        return { ok: false, value: null, message: `Those arguments are not what ${name} takes: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}. Nothing was done.` };
      }

      // The host's own tools (subscriptions, tickets): answered here, under the same scope cap and the same trail.
      if (tool.local) {
        const answer = await deps.extras.call(caller, name, parsed.data as Record<string, unknown>);
        await trail(answer.ok ? "success" : "denied", answer.ok ? "public_mcp_tool_ok" : "public_mcp_tool_refused");
        return answer;
      }
      const requestId = typeof (parsed.data as { requestId?: unknown }).requestId === "string" ? (parsed.data as { requestId: string }).requestId : undefined;
      return deps.extras.withReceipt(caller, name, tool.readOnly ? undefined : requestId, parsed.data as Record<string, unknown>, async () => service.dispatch(caller, tool, parsed.data, trail));
    },

    /** The dispatch into the surface, as the person; split out so a receipt can wrap it. */
    async dispatch(caller: PublicMcpCaller, tool: PublicMcpToolDescriptor, data: unknown, trail: (outcome: "success" | "failure" | "denied", reasonCode: string, details?: Record<string, unknown>) => Promise<void>): Promise<{ ok: boolean; value: unknown; message: string }> {
      const name = tool.name;
      const spec = tool.call(data as never, caller.companyId);
      // The grant is scoped to one company, and this is the line that makes that true no matter what a
      // catalogue entry says. No tool takes a company argument, so this can only ever fire on a code change.
      if (!spec.path.startsWith(`/api/v1/companies/${caller.companyId}/`)) {
        await trail("denied", "public_mcp_outside_company");
        throw new Error(`public mcp tool ${name} built a path outside its grant's company`);
      }

      const answer = await surface(caller.user, spec);
      if (answer.status >= 200 && answer.status < 300) {
        await trail("success", "public_mcp_tool_ok", { status: answer.status });
        return { ok: true, value: answer.body, message: "" };
      }
      // A refusal from the surface is the surface's own sentence, passed through untouched. The person on the
      // other end should read what the product would have told them, not a paraphrase invented here.
      const message = messageOf(answer) ?? `${name} answered ${answer.status}.`;
      await trail(answer.status >= 500 ? "failure" : "denied", "public_mcp_tool_refused", { status: answer.status });
      return { ok: false, value: answer.body, message };
    },

    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // The operator's side
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    async listGrants(companyId: string): Promise<PublicMcpGrant[]> {
      return (await repo.listGrants(db, companyId)).map(grantView);
    },

    /** Cutting a connection off. Immediate, because `authenticate` re-reads the grant on every single request. */
    async revokeGrant(companyId: string, id: string): Promise<void> {
      const found = await repo.findGrant(db, companyId, id);
      if (!found) throw new NotFoundError("No such connection", { grantId: id });
      if (found.row.revokedAt) throw new NotFoundError("That connection is already revoked", { grantId: id });
      await service.revokeGrantRow(found.row, new Date(), "public_mcp_revoked_by_operator");
    },

    /**
     * The one place a grant dies, whoever asked for it. The tokens are stamped too — not because anything reads
     * them without the grant, but because a forensic read of the token table should not suggest live credentials.
     */
    async revokeGrantRow(grant: repo.PublicMcpGrantRow, now: Date, reasonCode: string): Promise<void> {
      const revoked = await repo.revokeGrant(db, grant.id, now);
      if (!revoked) return;
      await repo.revokeTokensOfGrant(db, grant.id, now);
      await audit({
        id: newId(),
        companyId: grant.companyId,
        type: "public_mcp_grant_revoked",
        outcome: "success",
        actorKind: "user",
        actorId: grant.userId,
        reasonCode,
        details: { grantId: grant.id },
      });
      deps.log.info("public mcp connection revoked", { companyId: grant.companyId, grantId: grant.id, reasonCode });
    },

    /**
     * Authorizations nobody finished, and the clients that started them and never came back. Swept on the
     * runtime's minute, like the other deadlines in this product. A decided request is kept: it is the record
     * of a consent or a refusal, and a grant points at it.
     */
    async expireRequests(now: Date = new Date()): Promise<number> {
      const requests = await repo.deleteExpiredRequests(db, now);
      await repo.pruneAbandonedClients(db, new Date(now.getTime() - ABANDONED_CLIENT_MS));
      return requests;
    },

    /** Wired once, in `app.ts`, as the app is built. See the comment at the top of this file. */
    attachSurface(call: PublicMcpSurfaceCall): void {
      surface = call;
    },
  };

  return service;
}

/** Our error bodies are `{ error: { message } }`; anything else is handed back as the status it was. */
function messageOf(answer: PublicMcpSurfaceResponse): string | null {
  const body = answer.body;
  if (body === null || typeof body !== "object") return null;
  const error = (body as { error?: unknown }).error;
  if (error === null || typeof error !== "object") return null;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && message.length > 0 ? message : null;
}

export type PublicMcpService = ReturnType<typeof createPublicMcpService>;

/** Re-exported so the route module has one import for the catalogue's type. */
export type { PublicMcpToolDescriptor };
