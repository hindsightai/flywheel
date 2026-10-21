import { and, asc, eq } from "drizzle-orm";
import { aggregatorAccounts, newId, type Database } from "@hindsight-os/db";
import { AGGREGATOR_PROVIDERS, type AggregatorAccount, type AggregatorMessageCode, type AggregatorProvider, type AggregatorStatus } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { AGGREGATOR_DESCRIPTORS, PROBE_TIMEOUT_MS, type AggregatorProbe } from "./aggregator-providers";

export interface AggregatorsServiceDeps {
  db: Database;
  /** Only the two methods this needs, so nothing here can reach the rest of the vault. */
  secrets: { put(companyId: string, key: string, value: string): Promise<void>; readValue(companyId: string, key: string): Promise<string | null>; remove(companyId: string, key: string): Promise<void> };
  log: { info(message: string, fields?: Record<string, unknown>): void; warn(message: string, fields?: Record<string, unknown>): void };
  /** Injected so a test can answer for Composio without a network, and so the timeout is ours rather than Node's. */
  fetchImpl?: typeof fetch;
}

type Row = typeof aggregatorAccounts.$inferSelect;

/** A probe's outcome, turned into the two columns the page reads: a status and a message code. */
function outcome(probe: AggregatorProbe): { status: AggregatorStatus; messageCode: AggregatorMessageCode; messageParams: Record<string, string | number> } {
  if (probe.ok) return { status: "connected", messageCode: "connected", messageParams: { services: probe.catalogCount ?? 0 } };
  // A refused key is the operator's problem; everything else is the provider's, and the two must not read alike.
  if (probe.code === "key_rejected") return { status: "rejected", messageCode: "key_rejected", messageParams: {} };
  return { status: "unreachable", messageCode: probe.code, messageParams: probe.params };
}

export function createAggregatorsService(deps: AggregatorsServiceDeps) {
  const { db } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  const toAccount = (provider: AggregatorProvider, row: Row | undefined): AggregatorAccount => ({
    provider,
    status: (row?.status ?? "not_connected") as AggregatorStatus,
    secretKey: AGGREGATOR_DESCRIPTORS[provider].secretKey,
    accountLabel: row?.accountLabel ?? null,
    catalogCount: row?.catalogCount ?? null,
    messageCode: (row?.messageCode ?? "not_connected") as AggregatorMessageCode,
    messageParams: row?.messageParams ?? {},
    checkedAt: row?.checkedAt?.toISOString() ?? null,
    updatedAt: row?.updatedAt?.toISOString() ?? null,
  });

  const rows = async (companyId: string): Promise<Row[]> => db.select().from(aggregatorAccounts).where(eq(aggregatorAccounts.companyId, companyId)).orderBy(asc(aggregatorAccounts.provider));

  async function check(companyId: string, provider: AggregatorProvider, apiKey: string): Promise<AggregatorProbe> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      return await AGGREGATOR_DESCRIPTORS[provider].check(apiKey, fetchImpl, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Every write lands in one upsert so a provider is never half-connected: the key, the state and the check move together. */
  async function save(companyId: string, provider: AggregatorProvider, probe: AggregatorProbe): Promise<AggregatorAccount> {
    const { status, messageCode, messageParams } = outcome(probe);
    const values = {
      status,
      messageCode,
      messageParams,
      accountLabel: probe.ok ? probe.accountLabel : undefined,
      catalogCount: probe.ok ? probe.catalogCount : undefined,
      checkedAt: new Date(),
      updatedAt: new Date(),
    };
    const [row] = await db
      .insert(aggregatorAccounts)
      .values({ id: newId(), companyId, provider, secretKey: AGGREGATOR_DESCRIPTORS[provider].secretKey, ...values, accountLabel: values.accountLabel ?? null, catalogCount: values.catalogCount ?? null })
      .onConflictDoUpdate({
        target: [aggregatorAccounts.companyId, aggregatorAccounts.provider],
        // A failed check leaves the last good label and count alone: they were true when they were written, and
        // blanking them turns "we could not reach Composio" into "you have nothing", which is a different claim.
        set: values.accountLabel === undefined ? { status, messageCode, messageParams, checkedAt: values.checkedAt, updatedAt: values.updatedAt } : values,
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
     * and the state records what the check actually found.
     */
    async connect(companyId: string, provider: AggregatorProvider, apiKey: string): Promise<AggregatorAccount> {
      await requireCompany(companyId);
      await deps.secrets.put(companyId, AGGREGATOR_DESCRIPTORS[provider].secretKey, apiKey);
      const probe = await check(companyId, provider, apiKey);
      const account = await save(companyId, provider, probe);
      // The key is not a field here and never will be; `ok` is the only thing about it worth recording.
      deps.log.info("aggregator account connected", { companyId, provider, ok: probe.ok, status: account.status });
      return account;
    },

    /** Re-run the check against the key already in the vault. Nothing is written if there is no key to check. */
    async recheck(companyId: string, provider: AggregatorProvider): Promise<AggregatorAccount> {
      await requireCompany(companyId);
      const apiKey = await deps.secrets.readValue(companyId, AGGREGATOR_DESCRIPTORS[provider].secretKey);
      if (!apiKey) throw new NotFoundError("No account is connected for this provider", { provider });
      return save(companyId, provider, await check(companyId, provider, apiKey));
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
