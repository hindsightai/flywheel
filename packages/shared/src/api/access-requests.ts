import { RequestMessageDraft } from "./request-message";
import { z } from "zod";
import { Id } from "../domain/slug";
import { ConnectorKindKey } from "../connectors/kinds";
import { Actor } from "./actors";
import { ConnectAggregator, KindTools, ToolWays } from "./connectors";

/** An ask for an account: `pending` until the operator connects it or says no. */
export const AccessRequestStatus = z.enum(["pending", "connected", "declined", "answered"]);
export type AccessRequestStatus = z.infer<typeof AccessRequestStatus>;

/** The account as the team names it: `youtube`, `stripe`, `ahrefs`. Not a credential, and never a value. */
const AccountLabel = z.string().trim().min(1);
/** Why the work needs it, in the sentence the Boss will read: "the analyst reads watch hours from Studio; without it the gate is unmeasured". */
const Purpose = z.string().trim().min(1).max(600);
/** The sign-in pages the account is used on, so the browser door opens on the right one. Ten is more origins than one account has. */
const Origins = z.array(z.url().max(2048)).max(10);
/** What the agent saw in the browser with a saved login that already signs in: the page it opened and what the page showed. */
const SeenInBrowser = z.string().trim().min(1).max(600);

const TargetResourceId = z.string().trim().min(1).max(240);
const Operation = z.string().trim().min(1).max(200);
export const AccessOperationId = Operation.regex(/^[a-zA-Z][a-zA-Z0-9:._-]*$/, "Use read, write or a declared capability identifier. Put the reason for access in purpose.");
const RequiredAccount = z.object({ connectionId: Id.optional(), accountId: z.string().trim().min(1).max(200).optional(), identityId: Id.optional() })
  .refine(value => !!(value.connectionId || value.accountId || value.identityId), "Identify the required account")
  .refine(value => !(value.accountId && value.identityId), "Choose one provider account or browser identity");
const ServiceOrigin = z.url({ protocol: /^https?$/, normalize: true })
  .regex(/^https?:\/\/[^/?#@]+\/$/, "Supply only the service origin")
  .overwrite(value => value.slice(0, -1));

export const AccessNeed = z.object({
  serviceRef: z.string().trim().min(1).max(120), serviceOrigin: ServiceOrigin.optional(), operation: AccessOperationId,
  resource: z.discriminatedUnion("kind", [z.object({ kind: z.literal("account") }), z.object({ kind: z.literal("resource"), id: TargetResourceId })]),
  requiredAccount: RequiredAccount.optional(),
});
export type AccessNeed = z.infer<typeof AccessNeed>;
export const AccessRequestTarget = z.object({
  resourceId: TargetResourceId, name: z.string().trim().min(1).max(120), serviceOrigin: ServiceOrigin.optional(), operation: Operation.optional(), operationDescription: Operation.optional(),
  scope: z.enum(["account", "resource"]).optional(), requiredAccount: RequiredAccount.optional(),
});
export type AccessRequestTarget = z.infer<typeof AccessRequestTarget>;
/** Stored targets preserve historical prose. New assignments identify the operation the verifier must demonstrate. */
export const NewAccessRequestTarget = AccessRequestTarget.omit({ operationDescription: true }).extend({ operation: AccessOperationId.optional() });

/** Older fully identified targets name one exact resource. A missing identifier cannot stand for an entire account. */
export function declaredAccessNeed(service: string | null | undefined, target: AccessRequestTarget | null | undefined): AccessNeed | null {
  if (!service || !target?.operation || !AccessOperationId.safeParse(target.operation).success) return null;
  return { serviceRef: service, operation: target.operation, ...(target.serviceOrigin && { serviceOrigin: target.serviceOrigin }),
    resource: target.scope === "account" ? { kind: "account" } : { kind: "resource", id: target.resourceId },
    ...(target.requiredAccount && { requiredAccount: target.requiredAccount }) };
}

export function accessNeedKey(need: AccessNeed): string {
  const account = need.requiredAccount;
  return JSON.stringify([need.serviceRef, need.operation, need.resource.kind, need.resource.kind === "resource" ? need.resource.id : null,
    account?.connectionId ?? null, account?.accountId ?? null, account?.identityId ?? null, ...(need.serviceOrigin ? [need.serviceOrigin] : [])]);
}

export function matchesRequiredAccount(required: AccessNeed["requiredAccount"], actual: {
  connectionId: string | null; accountId?: string | undefined; identityId?: string | undefined;
}): boolean {
  return !required || ((!required.connectionId || required.connectionId === actual.connectionId) &&
    (!required.identityId || required.identityId === actual.identityId) && (!required.accountId || required.accountId === actual.accountId));
}

export const ClassifyAccessRequest = z.object({
  attemptId: Id, identity: z.string().trim().min(1).max(120),
  target: NewAccessRequestTarget.required({ operation: true }),
});
export type ClassifyAccessRequest = z.infer<typeof ClassifyAccessRequest>;
export const AccessResourceCheck = z.object({
  observationRef: Id.optional(), assignmentId: Id.optional(), bindingId: Id.optional(), bindingVersion: z.int().positive().optional(), scope: z.enum(["account", "resource"]).optional(),
  serviceOrigin: z.url().optional(), operation: z.string().trim().min(1).max(200).optional(),
  checkedAt: z.iso.datetime(), connectionId: Id.nullable(), identityId: Id.optional(),
  provider: z.literal("composio").optional(), registeredService: z.string().optional(), observedService: z.string().optional(),
  accountId: z.string().max(200).optional(), service: z.string().optional(),
  observed: TargetResourceId, evidence: SeenInBrowser, status: z.enum(["verified", "mismatch"]),
  resources: z.array(AccessRequestTarget).max(100).optional(),
});
export type AccessResourceCheck = z.infer<typeof AccessResourceCheck>;

export const AccessCheckReport = AccessResourceCheck.omit({ serviceOrigin: true, observationRef: true, assignmentId: true, bindingId: true, bindingVersion: true, scope: true, provider: true, registeredService: true, observedService: true, checkedAt: true, status: true, service: true }).extend({ connectionId: Id });
export const AccessRequestVerification = z.object({
  handoffId: Id, observationRef: Id.optional(), source: z.enum(["team_memory", "vault"]).optional(), bindingId: Id.optional(),
  operation: z.string().trim().min(1).max(200).optional(),
  status: z.enum(["verified", "mismatch"]),
  observed: TargetResourceId,
  evidence: SeenInBrowser,
  resources: z.array(AccessRequestTarget).max(100).optional(),
});
export type AccessRequestVerification = z.infer<typeof AccessRequestVerification>;

/**
 * P10b D7: "connect this account for me" — an agent naming an account the work needs, and why.
 *
 * Its own rows rather than an interaction or a secret proposal. The ask is about an *account*, not a value, and it
 * is answered through the two doors the product already has: a connector, or a saved login on the company's browser
 * connection. No credential passes through here, in this shape or any other; `request_credential` stays the only
 * door for a value. `connectionId` records which connection answered it, so the key result that was waiting on the
 * account can start reading its number.
 */
export const AccessRequest = z
  .object({
    id: Id,
    requestThreadId: Id.optional(),
    expectedAttemptId: Id.optional(),
    target: AccessRequestTarget.optional(),
    need: AccessNeed.optional(),
    lastCheck: AccessResourceCheck.optional(),
    bankGrantRequired: z.boolean().optional(),
    bankSetup: z.object({ sourceMessageId: Id, endpoint: z.url(), secretKey: z.string().optional() }).optional(),
    vaultBindings: z.array(z.object({ bindingId: Id, accountId: z.string() })).optional(),
    teamId: Id.optional(),
    businessFunctionId: Id.optional(),
    verifying: z.boolean().optional(),
    replyReceived: z.boolean().optional(),
    retryRequired: z.boolean().optional(),
    verificationBlocked: z.boolean().optional(),
    connectorPending: z.object({ identity: z.string(), provider: ConnectAggregator }).optional(),
    companyId: Id,
    // The stored display label can include the function name after the submitted account.
    account: AccountLabel,
    purpose: Purpose,
    origins: Origins,
    requestedBy: Actor.nullable(),
    status: AccessRequestStatus,
    connectionId: Id.nullable(),
    /** Part 3: the task this ask answers. Saving the login marks it done. Null for an ask with no task. */
    taskId: Id.nullable(),
    /** The tool the agent asked for, by catalogue identity. Null when the agent named none. */
    identity: z.string().min(1).max(120).nullable(),
    /** The kind of tool the agent asked for. Null when the agent named none. */
    kind: ConnectorKindKey.nullable(),
    /**
     * Every way to connect the tool, or every tool of the kind with its ways. Null when the ask names neither,
     * and null on the agent's own read.
     */
    ways: z.union([ToolWays, KindTools]).nullable(),
    /**
     * A saved login of the same account that does not hold the asked site yet. The person is asked once whether
     * that sign-in covers the site. The product does not decide it. Null when no saved login matches.
     */
    sameLogin: z.object({ identityId: Id, name: z.string() }).nullable(),
    /**
     * What the agent saw in the browser with a saved login that already signs in. The person reads it beside the
     * purpose. Null when the agent gave none.
     */
    seenInBrowser: SeenInBrowser.nullable(),
    decidedBy: Actor.nullable(),
    decidedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "AccessRequest" });
export type AccessRequest = z.infer<typeof AccessRequest>;

/** The next actor, derived from the same request snapshot on every surface. */
export function accessRequestAttention(request: Pick<AccessRequest, "status" | "replyReceived" | "verifying" | "verificationBlocked">) {
  if (request.status !== "pending") return "resolved";
  return request.verificationBlocked || request.verifying || request.replyReceived ? "team" : "person";
}

export const AccessRequestCreate = z
  .object({
    draft: RequestMessageDraft.optional(),
    checked: AccessCheckReport.optional(),
    target: NewAccessRequestTarget.optional(),
    need: AccessNeed.optional(),
    account: AccountLabel.max(80),
    purpose: Purpose,
    origins: Origins.default([]),
    /** The tool, by catalogue identity, when the agent knows it. */
    identity: z.string().min(1).max(120).nullable().default(null),
    /** The kind of tool, when any tool of the kind will do. */
    kind: ConnectorKindKey.nullable().default(null),
    /** The page the agent opened with the saved login that already signs in, and what the page showed. */
    seenInBrowser: SeenInBrowser.nullable().default(null),
  })
  .meta({ id: "AccessRequestCreate" });
export type AccessRequestCreate = z.infer<typeof AccessRequestCreate>;
export type AccessRequestCreateInput = z.input<typeof AccessRequestCreate>;

/**
 * The operator's answer. A `connected` decision names the connection that answered it: without one the request
 * would close with nothing for a `platform` measurement to read from, which is the state the ask existed to leave.
 */
/**
 * "Sign in once": what the Boss sends when he wants a browser open at the account's own sign-in page.
 *
 * The request already carries `origins`, so the body is empty for every ask whose asker named the sign-in page.
 * `url` is the fallback for an ask that named none, and it is the one thing the Boss types.
 */
export const AccessRequestSignIn = z.object({ url: z.url().max(2048).optional(), expectedAttemptId: Id.optional() }).meta({ id: "AccessRequestSignIn" });
export type AccessRequestSignIn = z.infer<typeof AccessRequestSignIn>;

/** Where the browser is: the sign-in task it runs on, and the saved login it writes to when the Boss keeps it. */
export const AccessRequestSignInResult = z
  .object({ taskId: Id, taskIdentifier: z.string().min(1).max(40), browserId: Id, connectionId: Id, identityId: Id })
  .meta({ id: "AccessRequestSignInResult" });
export type AccessRequestSignInResult = z.infer<typeof AccessRequestSignInResult>;

/** "Use your saved login for this site too": the yes to `sameLogin`. A no is a decline, through the decide route. */
export const RecheckAccessResource = z.object({ expectedAttemptId: Id, resourceId: TargetResourceId.optional() });
export type RecheckAccessResource = z.infer<typeof RecheckAccessResource>;

export const AccessRequestUseSavedLogin = z.object({ identityId: Id, expectedAttemptId: Id.optional() }).meta({ id: "AccessRequestUseSavedLogin" });
export type AccessRequestUseSavedLogin = z.infer<typeof AccessRequestUseSavedLogin>;

export const AccessRequestDecide = z
  .object({
    status: z.enum(["connected", "declined"]),
    expectedAttemptId: Id.optional(),
    connectionId: Id.optional(),
    /**
     * The operator's sentence, said back on the Chief's conversation beside the decision itself.
     *
     * It matters most on a decline: "we are not connecting this" is an answer she can act on, and "we are not
     * connecting this, use the public API instead" is the one she can act on *well*. Optional, because a decision
     * with nothing to add is still a decision, and never a place for a credential — the note is a sentence.
     */
    note: z.string().trim().max(600).optional(),
  })
  .refine((decision) => decision.status !== "connected" || decision.connectionId !== undefined, {
    path: ["connectionId"],
    message: "Say which connection answered the ask",
  })
  .meta({ id: "AccessRequestDecide" });
export type AccessRequestDecide = z.infer<typeof AccessRequestDecide>;
export type AccessRequestDecideInput = z.input<typeof AccessRequestDecide>;

/**
 * The requests with the doors beside them. Both doors are per company rather than per request, which is why they
 * sit on the list and not on each row.
 *
 * Only one of them is here: the web builds the Connectors href itself from the company slug it is already routing
 * on (`/c/{slug}/connectors`), so putting a href in a shape would be the server inventing the web's URLs. The
 * browser door it cannot derive — which connection is the company's browser is the server's to resolve.
 */
export const AccessRequestView = z
  .object({
    items: z.array(AccessRequest),
    /** The company's browser tool connection, whose page takes a saved login; null when the company has no browser connection yet. */
    browserConnectionId: Id.nullable(),
  })
  .meta({ id: "AccessRequestView" });
export type AccessRequestView = z.infer<typeof AccessRequestView>;

/**
 * The asks, with no doors beside them: what the agent reads to see what is still outstanding.
 *
 * Neither door is on it, because neither is the agent's to walk through — the Boss connects the account in their
 * own interface, and an agent that was told which connection to use would be an agent asked to configure one.
 */
export const AccessRequestList = z.object({ items: z.array(AccessRequest) }).meta({ id: "AccessRequestList" });
export type AccessRequestList = z.infer<typeof AccessRequestList>;
