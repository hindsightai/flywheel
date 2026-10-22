import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * The inbound public MCP server: someone outside this company points their assistant at Hindsight OS itself.
 *
 * This is the mirror of `tool-access.ts`'s gateway. The gateway is *outbound* — us as a client of a company's
 * tools, speaking as one of its agents. This is *inbound* — us as the MCP server, and the thing on the other end
 * is an assistant somebody signed into with their own browser. The two directions share nothing but the protocol
 * envelope, and deliberately so: outbound is about the tool layer, inbound is about this company's own work.
 *
 * Nothing on any shape in this file is a credential. The token endpoint's answer is the one exception and it is
 * the protocol's own shape, answered once per exchange and never read back — there is no endpoint anywhere that
 * returns a token that already exists.
 */

/**
 * What a person can grant, in the words the consent screen uses.
 *
 * Coarse on purpose. A scope is a **cap** on what the consenting person could already do, never a grant of
 * anything new — see the long comment at the top of `apps/server/src/services/public-mcp.ts` — so the only
 * question a scope answers is "how much of my own authority am I lending this assistant". Five answers is
 * something a person can read in one breath; a per-tool matrix is something they would click through.
 *
 * `offline_access` is the standard OAuth name for "and let it come back without asking me again", which is a
 * genuinely separate decision from any of the data scopes and so is listed beside them rather than assumed.
 */
export const PUBLIC_MCP_SCOPES = ["directory:read", "tasks:read", "tasks:write", "documents:read", "documents:write", "offline_access"] as const;
export const PublicMcpScope = z.enum(PUBLIC_MCP_SCOPES);
export type PublicMcpScope = z.infer<typeof PublicMcpScope>;

/** The sentence the consent screen shows for each scope, and the same sentence the grant list shows afterwards. */
export const PUBLIC_MCP_SCOPE_SENTENCES: Record<PublicMcpScope, string> = {
  "directory:read": "See the company's agents, projects and goals",
  "tasks:read": "Read tasks and their comment threads",
  "tasks:write": "Create tasks, change them, and comment on them as you",
  "documents:read": "Read documents and their revision history",
  "documents:write": "Write documents as you",
  offline_access: "Stay connected without asking you again, until you revoke it",
};

/** The data scopes, in the order the consent screen lists them. `offline_access` is not one of them. */
export const PUBLIC_MCP_DATA_SCOPES = PUBLIC_MCP_SCOPES.filter((s) => s !== "offline_access");

/**
 * One connection a person has authorized: which assistant, acting as whom, in which company, with what.
 *
 * `userId` is the subject and it is not optional, because an inbound caller is a person and a connection with
 * nobody behind it would be a principal of its own. `clientName` is what the client called itself at
 * registration — untrusted text, displayed and never matched on.
 */
export const PublicMcpGrant = z
  .object({
    id: Id,
    companyId: Id,
    userId: Id,
    userName: z.string(),
    clientId: z.string(),
    clientName: z.string(),
    scopes: z.array(PublicMcpScope),
    /** What the person was shown at the moment they approved, kept verbatim so an audit reads what they read. */
    consentShown: z.array(z.string()),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "PublicMcpGrant" });
export type PublicMcpGrant = z.infer<typeof PublicMcpGrant>;
export const PublicMcpGrantList = z.object({ items: z.array(PublicMcpGrant) }).meta({ id: "PublicMcpGrantList" });

/**
 * The consent form's body, posted by the page the authorize endpoint rendered. A form body, not JSON: this is
 * submitted by an HTML form with no script on the page, which is the smallest thing that can carry a decision.
 *
 * `nonce` is the one-time value that page carried. It is what makes this a decision the person took on a page
 * they were looking at, rather than a form another site posted on their behalf.
 *
 * The scope field is spelled `scopes[]` because that is how an HTML form spells a field that may appear more
 * than once, and it is the spelling the server collects into an array rather than keeping only the last tick.
 */
export const PublicMcpConsent = z
  .object({
    requestId: z.string().min(8).max(200),
    nonce: z.string().min(8).max(200),
    decision: z.enum(["approve", "deny"]),
    companyId: Id,
    /** Exactly what they left ticked. A scope the client never asked for is dropped, not granted. */
    "scopes[]": z.array(PublicMcpScope).max(PUBLIC_MCP_SCOPES.length).optional(),
  })
  .meta({ id: "PublicMcpConsent" });
export type PublicMcpConsent = z.infer<typeof PublicMcpConsent>;

/**
 * RFC 7591 dynamic client registration, as much of it as we store. Everything else a client sends is ignored
 * rather than rejected: a registration that failed because of a field we do not read would be a dead end for a
 * client that is otherwise perfectly able to talk to us.
 */
export const PublicMcpClientRegistration = z
  .object({
    client_name: z.string().trim().min(1).max(200).default("An MCP client"),
    redirect_uris: z.array(z.string().url().max(2000)).min(1).max(10),
    grant_types: z.array(z.string().max(80)).max(10).optional(),
    response_types: z.array(z.string().max(80)).max(10).optional(),
    token_endpoint_auth_method: z.string().max(80).optional(),
    scope: z.string().max(500).optional(),
  })
  .meta({ id: "PublicMcpClientRegistration" });
export type PublicMcpClientRegistration = z.infer<typeof PublicMcpClientRegistration>;

/** What registration answers. There is no `client_secret`: this server has no confidential clients. */
export const PublicMcpClientRegistered = z
  .object({
    client_id: z.string(),
    client_id_issued_at: z.number().int(),
    client_name: z.string(),
    redirect_uris: z.array(z.string()),
    grant_types: z.array(z.string()),
    response_types: z.array(z.string()),
    token_endpoint_auth_method: z.literal("none"),
  })
  .meta({ id: "PublicMcpClientRegistered" });

/**
 * The token endpoint's body, for both grants it serves.
 *
 * `code_verifier` is not optional in any meaningful sense: it is typed optional only so that a request without
 * one reaches our own refusal instead of the framework's validation error, which would answer the wrong shape to
 * an OAuth client. The handler refuses a missing verifier outright — see `publicMcp.exchangeCode`.
 */
export const PublicMcpTokenRequest = z
  .object({
    grant_type: z.string().min(1).max(80),
    code: z.string().max(400).optional(),
    code_verifier: z.string().max(200).optional(),
    redirect_uri: z.string().max(2000).optional(),
    refresh_token: z.string().max(400).optional(),
    /** RFC 8628's grant: the code the device was handed, polled until a person has decided. */
    device_code: z.string().max(400).optional(),
    client_id: z.string().max(200).optional(),
    resource: z.string().max(2000).optional(),
  })
  .meta({ id: "PublicMcpTokenRequest" });
export type PublicMcpTokenRequest = z.infer<typeof PublicMcpTokenRequest>;

export const PublicMcpTokenResponse = z
  .object({
    access_token: z.string(),
    token_type: z.literal("Bearer"),
    expires_in: z.number().int().positive(),
    scope: z.string(),
    refresh_token: z.string().optional(),
  })
  .meta({ id: "PublicMcpTokenResponse" });

/** RFC 7009. `client_id` is required because a token may only be revoked by the client it was issued to. */
export const PublicMcpRevocation = z.object({ token: z.string().min(1).max(400), client_id: z.string().min(1).max(200) }).meta({ id: "PublicMcpRevocation" });
export type PublicMcpRevocation = z.infer<typeof PublicMcpRevocation>;

/** RFC 9728, which is how an MCP client finds the authorization server from a 401 it got at the resource. */
export const PublicMcpProtectedResourceMetadata = z
  .object({
    resource: z.string(),
    authorization_servers: z.array(z.string()),
    scopes_supported: z.array(z.string()),
    bearer_methods_supported: z.array(z.string()),
    resource_name: z.string(),
  })
  .meta({ id: "PublicMcpProtectedResourceMetadata" });

/**
 * RFC 8414. `code_challenge_methods_supported` lists `S256` and nothing else, which is the advertised half of a
 * rule the authorize and token endpoints both enforce: there is no `plain` and no absent-challenge path.
 */
export const PublicMcpAuthorizationServerMetadata = z
  .object({
    issuer: z.string(),
    authorization_endpoint: z.string(),
    token_endpoint: z.string(),
    registration_endpoint: z.string(),
    revocation_endpoint: z.string(),
    device_authorization_endpoint: z.string(),
    scopes_supported: z.array(z.string()),
    response_types_supported: z.array(z.string()),
    grant_types_supported: z.array(z.string()),
    token_endpoint_auth_methods_supported: z.array(z.string()),
    code_challenge_methods_supported: z.array(z.literal("S256")),
  })
  .meta({ id: "PublicMcpAuthorizationServerMetadata" });

// ---- P5b close: the leftovers ----

/** RFC 8628 §3.1: what a device asks for. `scope` is space-delimited like everywhere else in OAuth. */
export const PublicMcpDeviceAuthorizationRequest = z
  .object({ client_id: z.string().min(1).max(200), scope: z.string().max(500).optional(), resource: z.string().max(2000).optional() })
  .meta({ id: "PublicMcpDeviceAuthorizationRequest" });
export type PublicMcpDeviceAuthorizationRequest = z.infer<typeof PublicMcpDeviceAuthorizationRequest>;

/** RFC 8628 §3.2: the two codes, where to type the short one, and how often to ask. */
export const PublicMcpDeviceAuthorizationResponse = z
  .object({ device_code: z.string(), user_code: z.string(), verification_uri: z.string(), verification_uri_complete: z.string(), expires_in: z.number().int(), interval: z.number().int() })
  .meta({ id: "PublicMcpDeviceAuthorizationResponse" });

/** The decision taken on the device page: the code, the page's nonce, the company, the scopes left ticked. */
export const PublicMcpDeviceConsent = z
  .object({ userCode: z.string().min(1).max(20), nonce: z.string().min(1).max(200), decision: z.enum(["approve", "deny"]), companyId: Id, "scopes[]": z.union([z.array(PublicMcpScope), PublicMcpScope]).optional().transform((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v])) })
  .meta({ id: "PublicMcpDeviceConsent" });
export type PublicMcpDeviceConsent = z.infer<typeof PublicMcpDeviceConsent>;

/** A subscription as the operator sees it: which assistant asked, for what, and whether it is still being served. */
export const PublicMcpSubscription = z
  .object({ id: Id, companyId: Id, grantId: Id, clientName: z.string(), userName: z.string(), taskId: Id.nullable(), urlOrigin: z.string(), cursorAt: z.iso.datetime(), expiresAt: z.iso.datetime(), stoppedAt: z.iso.datetime().nullable(), stopReason: z.string().nullable(), delivered: z.number().int(), failed: z.number().int(), createdAt: z.iso.datetime() })
  .meta({ id: "PublicMcpSubscription" });
export type PublicMcpSubscription = z.infer<typeof PublicMcpSubscription>;
export const PublicMcpSubscriptionList = z.object({ items: z.array(PublicMcpSubscription) }).meta({ id: "PublicMcpSubscriptionList" });
