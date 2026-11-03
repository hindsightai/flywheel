import { z } from "zod";
import { Id } from "../domain/slug";
import { SecretKey } from "./secrets";

/**
 * The two tool aggregators a company can hold an account with. An aggregator is not a connector: it is the thing
 * that offers connectors, and the ones a company connects through it are its children.
 */
/** In the order the Connectors page offers them, which is Paperclip's own priority: the two with catalogues first. */
export const AGGREGATOR_PROVIDERS = ["composio", "arcade", "zapier", "executor"] as const;
export const AggregatorProvider = z.enum(AGGREGATOR_PROVIDERS);
export type AggregatorProvider = z.infer<typeof AggregatorProvider>;

/**
 * Four states, and the two failures are kept apart on purpose. `rejected` means the provider answered and said the
 * key is no good — the operator has something to do. `unreachable` means no answer came back — nobody need do
 * anything but retry. Collapsing them into one "failed" is what makes an operator rotate a key that was fine.
 */
export const AGGREGATOR_STATUSES = ["not_connected", "connected", "unreachable", "rejected"] as const;
/**
 * How an account authenticates. `oauth` is the path where no key is ever made — the operator signs in through
 * the browser and the tokens land in the vault — and it is what a provider offers first where it offers both.
 */
export const AGGREGATOR_AUTH_KINDS = ["api_key", "oauth"] as const;
export const AggregatorAuthKind = z.enum(AGGREGATOR_AUTH_KINDS);
export type AggregatorAuthKind = z.infer<typeof AggregatorAuthKind>;
export const AggregatorStatus = z.enum(AGGREGATOR_STATUSES);
export type AggregatorStatus = z.infer<typeof AggregatorStatus>;

/**
 * What the operator reads about the last check, as a code the web renders — the server does not compose copy.
 * Asserted by exact equality in `aggregators.test.ts` against the `connectors.account.message.*` keys, the way
 * `BLOCKED_REASON_CODES` is, because a code with no sentence renders as a raw identifier on the page.
 */
export const AGGREGATOR_MESSAGE_CODES = [
  /** Never checked, or the key was removed. */
  "not_connected",
  /** The handshake succeeded. Params: `tools`. */
  "connected",
  /** The provider answered and refused the credential. */
  "key_rejected",
  /** The provider answered with something we could not use, and it was not about the key. */
  "provider_error",
  /** No answer at all: DNS, connection refused, or our own timeout. */
  "unreachable",
] as const;
export const AggregatorMessageCode = z.enum(AGGREGATOR_MESSAGE_CODES);
export type AggregatorMessageCode = z.infer<typeof AggregatorMessageCode>;
export const AggregatorMessageParams = z.record(z.string(), z.union([z.string(), z.number()]));
export type AggregatorMessageParams = z.infer<typeof AggregatorMessageParams>;

/** What a listing may say about an account: that it exists, whose it is, and how the last check went. Never the key. */
export const AggregatorAccount = z
  .object({
    provider: AggregatorProvider,
    status: AggregatorStatus,
    authKind: AggregatorAuthKind,
    /** Whether this provider can be connected by signing in, so the page can lead with that rather than a key. */
    supportsOAuth: z.boolean(),
    /** Which vault key holds the credential. The name, so this page and the Secrets page agree; never the value. */
    secretKey: SecretKey,
        /**
     * The MCP endpoint this account was checked against. Composio has one address for everybody and it is
     * prefilled; an Arcade gateway is created by the operator, so theirs is the only one that exists.
     */
    url: z.string().nullable(),
    /**
     * Who the tools act as. Arcade resolves every authorization against a user, so its gateway is told on every
     * request; Composio identifies the account from the key alone and leaves this null.
     */
    userId: z.string().nullable(),
    /** How many tools the endpoint exposed at the last check — the same handshake a tool catalogue reads. */
    toolCount: z.number().int().nonnegative().nullable(),
    messageCode: AggregatorMessageCode,
    messageParams: AggregatorMessageParams.default({}),
    checkedAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "AggregatorAccount" });
export type AggregatorAccount = z.infer<typeof AggregatorAccount>;
export const AggregatorAccountList = z.object({ items: z.array(AggregatorAccount) }).meta({ id: "AggregatorAccountList" });

/**
 * The one request in this file that carries a credential, and it is write-only: the key goes to the vault and the
 * response is an `AggregatorAccount`, which has no field it could come back in.
 */
/** Begin a browser sign-in. The answer is a URL for the operator's browser and nothing else. */
/** `pendingId` names a pending connect. The callback resumes it when the sign-in finishes. */
export const AggregatorOAuthStart = z.object({ url: z.url().max(2048).optional(), pendingId: Id.optional() }).meta({ id: "AggregatorOAuthStart" });
export type AggregatorOAuthStart = z.infer<typeof AggregatorOAuthStart>;
export const AggregatorOAuthStarted = z.object({ authorizationUrl: z.url() }).meta({ id: "AggregatorOAuthStarted" });
export type AggregatorOAuthStarted = z.infer<typeof AggregatorOAuthStarted>;

export const AggregatorAccountConnect = z
  .object({
    /**
     * Omitted by a provider whose credential is its address.
     *
     * Zapier issues one generated URL with the token inside it and no key at all, so requiring this field would
     * be requiring something the operator cannot produce. The server decides which of the two is the credential
     * from the provider, and refuses when the one it needs is missing.
     */
    apiKey: z.string().trim().min(1).max(4096).optional(),
    /** Omitted where the provider has a default. Required for Arcade, whose gateway only the operator knows, and for Zapier, where it is the credential. */
    url: z.url().max(2048).optional(),
    /** Required for Arcade, which has no notion of a request that is not on somebody's behalf. */
    userId: z.string().trim().min(1).max(500).optional(),
  })
  .meta({ id: "AggregatorAccountConnect" });
export type AggregatorAccountConnect = z.infer<typeof AggregatorAccountConnect>;
