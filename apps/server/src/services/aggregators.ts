import { and, asc, eq } from "drizzle-orm";
import { aggregatorAccounts, newId, type Database } from "@hindsight-os/db";
import { AGGREGATOR_PROVIDERS, type AggregatorAccount, type AggregatorMessageCode, type AggregatorProvider, type AggregatorStatus } from "@hindsight-os/shared";
import type { McpConnector } from "../mcp/client";
import { NotFoundError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { AGGREGATOR_DESCRIPTORS, PROBE_TIMEOUT_MS, probeAggregator, type AggregatorProbe } from "./aggregator-providers";

export interface AggregatorsServiceDeps {
  db: Database;
  /** Only the three methods this needs, so nothing here can reach the rest of the vault. */
  secrets: { put(companyId: string, key: string, value: string): Promise<void>; readValue(companyId: string, key: string): Promise<string | null>; remove(companyId: string, key: string): Promise<void> };
  log: { info(message: string, fields?: Record<string, unknown>): void; warn(message: string, fields?: Record<string, unknown>): void };
  /** The same connector the tool layer uses: an aggregator is an MCP server, and this is how we open one. */
  mcp: McpConnector;
}

type Row = typeof aggregatorAccounts.$inferSelect;

/** A probe's outcome, turned into the two columns the page reads: a status and a message code. */
function outcome(probe: AggregatorProbe): { status: AggregatorStatus; messageCode: AggregatorMessageCode; messageParams: Record<string, string | number> } {
  if (probe.ok) return { status: "connected", messageCode: "connected", messageParams: { tools: probe.toolCount } };
  // A refused credential is the operator's problem; everything else is the provider's, and the two must not read alike.
  if (probe.code === "key_rejected") return { status: "rejected", messageCode: "key_rejected", messageParams: {} };
  return { status: "unreachable", messageCode: probe.code, messageParams: probe.params };
}

export function createAggregatorsService(deps: AggregatorsServiceDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  const toAccount = (provider: AggregatorProvider, row: Row | undefined): AggregatorAccount => ({
    provider,
    status: (row?.status ?? "not_connected") as AggregatorStatus,
    secretKey: AGGREGATOR_DESCRIPTORS[provider].secretKey,
    url: row?.url ?? AGGREGATOR_DESCRIPTORS[provider].defaultUrl,
    userId: row?.userId ?? null,
    toolCount: row?.toolCount ?? null,
    messageCode: (row?.messageCode ?? "not_connected") as AggregatorMessageCode,
    messageParams: row?.messageParams ?? {},
    checkedAt: row?.checkedAt?.toISOString() ?? null,
    updatedAt: row?.updatedAt?.toISOString() ?? null,
  });

  const rows = async (companyId: string): Promise<Row[]> => db.select().from(aggregatorAccounts).where(eq(aggregatorAccounts.companyId, companyId)).orderBy(asc(aggregatorAccounts.provider));
  const findRow = async (companyId: string, provider: AggregatorProvider): Promise<Row | undefined> =>
    (await db.select().from(aggregatorAccounts).where(and(eq(aggregatorAccounts.companyId, companyId), eq(aggregatorAccounts.provider, provider))))[0];

  /**
   * Where to look. A provider with a fixed address needs nothing from the operator; a gateway is theirs, and
   * asking for it is better than guessing an address that will refuse them for a reason they cannot see.
   */
  function resolveUrl(provider: AggregatorProvider, supplied: string | undefined, existing: string | null | undefined): string {
    const url = supplied ?? existing ?? AGGREGATOR_DESCRIPTORS[provider].defaultUrl;
    if (!url) throw new ValidationError("This provider needs the address of your own gateway", { fields: [{ path: "url", message: "Enter the MCP gateway URL from your account" }] });
    return url;
  }

  /**
   * Who the tools act as. Refused rather than defaulted, because a gateway asked to act for nobody answers for
   * nobody: the handshake succeeds, no accounts resolve, and the operator is told everything is fine.
   */
  function resolveUserId(provider: AggregatorProvider, supplied: string | undefined, existing: string | null | undefined): string | null {
    if (!AGGREGATOR_DESCRIPTORS[provider].requiresUserId) return null;
    const userId = supplied ?? existing ?? null;
    if (!userId) throw new ValidationError("This provider needs to know who its tools act as", { fields: [{ path: "userId", message: "Enter the Arcade user the agents should act as" }] });
    return userId;
  }

  async function check(provider: AggregatorProvider, apiKey: string, url: string, userId: string | null): Promise<AggregatorProbe> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      return await probeAggregator({ provider, apiKey, userId, url, connector: deps.mcp, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Every write lands in one upsert, so a provider is never half-connected: the address, the state and the check move together. */
  async function save(companyId: string, provider: AggregatorProvider, url: string, userId: string | null, probe: AggregatorProbe): Promise<AggregatorAccount> {
    const { status, messageCode, messageParams } = outcome(probe);
    const common = { status, messageCode, messageParams, url, userId, checkedAt: new Date(), updatedAt: new Date() };
    const [row] = await db
      .insert(aggregatorAccounts)
      .values({ id: newId(), companyId, provider, secretKey: AGGREGATOR_DESCRIPTORS[provider].secretKey, toolCount: probe.ok ? probe.toolCount : null, ...common })
      .onConflictDoUpdate({
        target: [aggregatorAccounts.companyId, aggregatorAccounts.provider],
        // A failed check leaves the last good count alone: it was true when it was written, and blanking it turns
        // "we could not reach Composio" into "you have nothing", which is a different claim.
        set: probe.ok ? { ...common, toolCount: probe.toolCount } : common,
      })
      .returning();
    return toAccount(provider, row);
  }

  return {
    /** Both providers, always, connected or not: the page shows what a company *could* connect, not only what it has. */
    async list(companyId: string): Promise<AggregatorAccount[]> {
      await requireCompany(companyId);
      const existing = new Map((await rows(companyId)).map((row) => [row.provider, row]));
      return AGGREGATOR_PROVIDERS.map((provider) => toAccount(provider, existing.get(provider)));
    },

    /**
     * Store the key and check it, in that order and never only one of the two.
     *
     * Checking first and storing on success would be tidier and is wrong: a key that works but cannot be saved
     * leaves the operator looking at a success they do not have, and a provider that is briefly down would refuse
     * a key that is perfectly good. So the key is kept — it is the operator's, and they typed it deliberately —
     * and the row records what the check actually found.
     */
    async connect(companyId: string, provider: AggregatorProvider, input: { apiKey: string; url?: string | undefined; userId?: string | undefined }): Promise<AggregatorAccount> {
      await requireCompany(companyId);
      const existing = await findRow(companyId, provider);
      // Both resolved before anything is written, so a missing field refuses the whole connect rather than
      // storing a key against an account that cannot be opened.
      const url = resolveUrl(provider, input.url, existing?.url);
      const userId = resolveUserId(provider, input.userId, existing?.userId);
      await deps.secrets.put(companyId, AGGREGATOR_DESCRIPTORS[provider].secretKey, input.apiKey);
      const probe = await check(provider, input.apiKey, url, userId);
      const account = await save(companyId, provider, url, userId, probe);
      // The key is not a field here and never will be; `ok` is the only thing about it worth recording.
      deps.log.info("aggregator account connected", { companyId, provider, ok: probe.ok, status: account.status });
      return account;
    },

    /** Re-run the check against the key already in the vault. Nothing is written if there is no key to check. */
    async recheck(companyId: string, provider: AggregatorProvider): Promise<AggregatorAccount> {
      await requireCompany(companyId);
      const apiKey = await deps.secrets.readValue(companyId, AGGREGATOR_DESCRIPTORS[provider].secretKey);
      if (!apiKey) throw new NotFoundError("No account is connected for this provider", { provider });
      const existing = await findRow(companyId, provider);
      const url = resolveUrl(provider, undefined, existing?.url);
      const userId = resolveUserId(provider, undefined, existing?.userId);
      return save(companyId, provider, url, userId, await check(provider, apiKey, url, userId));
    },

    /** Disconnect: the key leaves the vault and the row goes back to never-connected rather than to a failure. */
    async disconnect(companyId: string, provider: AggregatorProvider): Promise<AggregatorAccount> {
      await requireCompany(companyId);
      try {
        await deps.secrets.remove(companyId, AGGREGATOR_DESCRIPTORS[provider].secretKey);
      } catch (error) {
        // The vault refuses to drop a key something still needs. That is a real answer, and it belongs to the caller.
        if (error instanceof NotFoundError) deps.log.warn("no stored key to remove", { companyId, provider });
        else throw error;
      }
      await db.delete(aggregatorAccounts).where(and(eq(aggregatorAccounts.companyId, companyId), eq(aggregatorAccounts.provider, provider)));
      return toAccount(provider, undefined);
    },
  };
}

export type AggregatorsService = ReturnType<typeof createAggregatorsService>;
