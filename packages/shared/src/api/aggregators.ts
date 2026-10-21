import { z } from "zod";
import { SecretKey } from "./secrets";

/**
 * The two tool aggregators a company can hold an account with. An aggregator is not a connector: it is the thing
 * that offers connectors, and the ones a company connects through it are its children.
 */
export const AGGREGATOR_PROVIDERS = ["composio", "arcade"] as const;
export const AggregatorProvider = z.enum(AGGREGATOR_PROVIDERS);
export type AggregatorProvider = z.infer<typeof AggregatorProvider>;

/**
 * Four states, and the two failures are kept apart on purpose. `rejected` means the provider answered and said the
 * key is no good — the operator has something to do. `unreachable` means no answer came back — nobody need do
 * anything but retry. Collapsing them into one "failed" is what makes an operator rotate a key that was fine.
 */
export const AGGREGATOR_STATUSES = ["not_connected", "connected", "unreachable", "rejected"] as const;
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
  /** The provider answered and the account is usable. Params: `services`. */
  "connected",
  /** The provider answered and refused the key: 401 or 403. */
  "key_rejected",
  /** The provider answered with something else — a 500, a 429, a body we could not read. Params: `status`. */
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
    /** Which vault key holds the credential. The name, so this page and the Secrets page agree; never the value. */
    secretKey: SecretKey,
    /** What the provider calls this account, in its own words. Null until one check has succeeded. */
    accountLabel: z.string().nullable(),
    /**
     * How many services the account can reach, as the provider last reported. Composio counts toolkits and Arcade
     * counts apps; they are the same question asked of two catalogues, which is why this is not named after either.
     */
    catalogCount: z.number().int().nonnegative().nullable(),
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
export const AggregatorAccountConnect = z.object({ apiKey: z.string().trim().min(1).max(4096) }).meta({ id: "AggregatorAccountConnect" });
export type AggregatorAccountConnect = z.infer<typeof AggregatorAccountConnect>;
