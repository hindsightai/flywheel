import { and, desc, eq, isNull } from "drizzle-orm";
import { agentApiKeys, agents, type Executor } from "@hindsight-os/db";
import type { AgentApiKey } from "@hindsight-os/shared";
import type { AgentRow } from "./agents";

export type AgentApiKeyRow = typeof agentApiKeys.$inferSelect;

export function toAgentApiKey(row: AgentApiKeyRow): AgentApiKey {
  return {
    id: row.id,
    agentId: row.agentId,
    name: row.name,
    purpose: row.purpose as AgentApiKey["purpose"],
    keyPrefix: row.keyPrefix,
    claims: row.claims,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

export async function insertAgentApiKey(db: Executor, row: typeof agentApiKeys.$inferInsert): Promise<AgentApiKeyRow> {
  const [inserted] = await db.insert(agentApiKeys).values(row).returning();
  if (!inserted) throw new Error("insert into agent_api_keys returned no row");
  return inserted;
}

export async function listAgentApiKeys(db: Executor, companyId: string, agentId: string): Promise<AgentApiKeyRow[]> {
  return db.select().from(agentApiKeys).where(and(eq(agentApiKeys.companyId, companyId), eq(agentApiKeys.agentId, agentId))).orderBy(desc(agentApiKeys.createdAt));
}

/** The live key with its agent, by hash; revoked keys are not found. */
export async function findLiveKeyByHash(db: Executor, hash: string): Promise<{ key: AgentApiKeyRow; agent: AgentRow } | null> {
  const [row] = await db
    .select({ key: agentApiKeys, agent: agents })
    .from(agentApiKeys)
    .innerJoin(agents, eq(agents.id, agentApiKeys.agentId))
    .where(and(eq(agentApiKeys.keyHash, hash), isNull(agentApiKeys.revokedAt)))
    .limit(1);
  return row ?? null;
}

export async function touchAgentApiKey(db: Executor, id: string): Promise<void> {
  await db.update(agentApiKeys).set({ lastUsedAt: new Date() }).where(eq(agentApiKeys.id, id));
}

export async function revokeAgentApiKey(db: Executor, companyId: string, agentId: string, id: string): Promise<boolean> {
  const rows = await db
    .update(agentApiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(agentApiKeys.companyId, companyId), eq(agentApiKeys.agentId, agentId), eq(agentApiKeys.id, id), isNull(agentApiKeys.revokedAt)))
    .returning({ id: agentApiKeys.id });
  return rows.length > 0;
}

/** Boot: a per-run key the dead process minted and never revoked is revoked now, across every company. Returns how many. */
export async function revokeStaleRunKeys(db: Executor): Promise<number> {
  const rows = await db
    .update(agentApiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(agentApiKeys.purpose, "run"), isNull(agentApiKeys.revokedAt)))
    .returning({ id: agentApiKeys.id });
  return rows.length;
}

export async function revokeAllAgentApiKeys(db: Executor, companyId: string, agentId: string): Promise<void> {
  await db.update(agentApiKeys).set({ revokedAt: new Date() }).where(and(eq(agentApiKeys.companyId, companyId), eq(agentApiKeys.agentId, agentId), isNull(agentApiKeys.revokedAt)));
}
