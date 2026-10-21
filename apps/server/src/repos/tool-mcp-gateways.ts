import { and, asc, count, desc, eq, isNull, sql } from "drizzle-orm";
import { agents, toolMcpGateways, toolMcpGatewaySessions, toolMcpGatewayTokens, type Executor } from "@hindsight-os/db";

export type ToolMcpGatewayRow = typeof toolMcpGateways.$inferSelect;
export type NewToolMcpGatewayRow = typeof toolMcpGateways.$inferInsert;
export type ToolMcpGatewayTokenRow = typeof toolMcpGatewayTokens.$inferSelect;
export type ToolMcpGatewaySessionRow = typeof toolMcpGatewaySessions.$inferSelect;

/** A gateway plus the two things every read of one shows beside it: whose agent it is, and how busy it is. */
export interface ToolMcpGatewayView {
  row: ToolMcpGatewayRow;
  agentName: string;
  tokenCount: number;
  sessionCount: number;
}

/**
 * `tokenCount` and `sessionCount` are live counts, not totals: a revoked token and an expired session are not
 * things anybody can still use, and a list that counted them would say a disabled door has five keys.
 *
 * "Now" is the *database's* clock, not this process's — the expiry each is compared against was written by
 * Postgres' own `now()` arithmetic, and a container a second ahead of the host would otherwise count a token as
 * live for a second after it was not. It also keeps the parameter out of a correlated subquery, which postgres.js
 * cannot bind a bare `Date` into anyway.
 */
const liveTokens = sql<number>`(select count(*) from ${toolMcpGatewayTokens} where ${toolMcpGatewayTokens.gatewayId} = ${toolMcpGateways.id} and ${toolMcpGatewayTokens.revokedAt} is null and (${toolMcpGatewayTokens.expiresAt} is null or ${toolMcpGatewayTokens.expiresAt} > now()))`;

const liveSessions = sql<number>`(select count(*) from ${toolMcpGatewaySessions} where ${toolMcpGatewaySessions.gatewayId} = ${toolMcpGateways.id} and ${toolMcpGatewaySessions.revokedAt} is null and ${toolMcpGatewaySessions.expiresAt} > now())`;

const selection = () => ({
  row: toolMcpGateways,
  agentName: agents.name,
  tokenCount: liveTokens,
  sessionCount: liveSessions,
});

const view = (r: { row: ToolMcpGatewayRow; agentName: string; tokenCount: number | string; sessionCount: number | string }): ToolMcpGatewayView => ({
  row: r.row,
  agentName: r.agentName,
  tokenCount: Number(r.tokenCount),
  sessionCount: Number(r.sessionCount),
});

export async function insertGateway(db: Executor, row: NewToolMcpGatewayRow): Promise<ToolMcpGatewayRow> {
  const [inserted] = await db.insert(toolMcpGateways).values(row).returning();
  if (!inserted) throw new Error("insert into tool_mcp_gateways returned no row");
  return inserted;
}

export async function listGateways(db: Executor, companyId: string): Promise<ToolMcpGatewayView[]> {
  const rows = await db
    .select(selection())
    .from(toolMcpGateways)
    .innerJoin(agents, eq(agents.id, toolMcpGateways.agentId))
    .where(eq(toolMcpGateways.companyId, companyId))
    .orderBy(asc(toolMcpGateways.name));
  return rows.map(view);
}

export async function findGateway(db: Executor, companyId: string, id: string): Promise<ToolMcpGatewayView | null> {
  const [row] = await db
    .select(selection())
    .from(toolMcpGateways)
    .innerJoin(agents, eq(agents.id, toolMcpGateways.agentId))
    .where(and(eq(toolMcpGateways.companyId, companyId), eq(toolMcpGateways.id, id)))
    .limit(1);
  return row ? view(row) : null;
}

export async function findGatewayByName(db: Executor, companyId: string, name: string): Promise<ToolMcpGatewayRow | null> {
  const [row] = await db
    .select()
    .from(toolMcpGateways)
    .where(and(eq(toolMcpGateways.companyId, companyId), eq(toolMcpGateways.name, name)))
    .limit(1);
  return row ?? null;
}

/**
 * The gateway behind a public id, with no company narrowing — the protocol door has no company in its URL, and
 * the public id is globally unique by index. Deliberately returns a disabled gateway too: who refuses a disabled
 * one, and what is written down when it is refused, is the service's decision and not the query's.
 */
export async function findGatewayByPublicId(db: Executor, publicId: string): Promise<ToolMcpGatewayRow | null> {
  const [row] = await db.select().from(toolMcpGateways).where(eq(toolMcpGateways.publicId, publicId)).limit(1);
  return row ?? null;
}

export async function updateGateway(db: Executor, companyId: string, id: string, patch: Partial<NewToolMcpGatewayRow>): Promise<ToolMcpGatewayRow | null> {
  const [row] = await db
    .update(toolMcpGateways)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(toolMcpGateways.companyId, companyId), eq(toolMcpGateways.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteGateway(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(toolMcpGateways)
    .where(and(eq(toolMcpGateways.companyId, companyId), eq(toolMcpGateways.id, id)))
    .returning({ id: toolMcpGateways.id });
  return rows.length > 0;
}

// ---- Tokens ----

export async function insertToken(db: Executor, row: typeof toolMcpGatewayTokens.$inferInsert): Promise<ToolMcpGatewayTokenRow> {
  const [inserted] = await db.insert(toolMcpGatewayTokens).values(row).returning();
  if (!inserted) throw new Error("insert into tool_mcp_gateway_tokens returned no row");
  return inserted;
}

export async function listTokens(db: Executor, companyId: string, gatewayId: string): Promise<ToolMcpGatewayTokenRow[]> {
  return db
    .select()
    .from(toolMcpGatewayTokens)
    .where(and(eq(toolMcpGatewayTokens.companyId, companyId), eq(toolMcpGatewayTokens.gatewayId, gatewayId)))
    .orderBy(desc(toolMcpGatewayTokens.createdAt));
}

/**
 * The token and its gateway, by hash. Revoked and expired tokens are found on purpose: the door has to be able to
 * say *which* refusal this is, and a query that filtered them out would make every one of them look like a typo.
 */
export async function findTokenByHash(db: Executor, keyHash: string): Promise<{ token: ToolMcpGatewayTokenRow; gateway: ToolMcpGatewayRow } | null> {
  const [row] = await db
    .select({ token: toolMcpGatewayTokens, gateway: toolMcpGateways })
    .from(toolMcpGatewayTokens)
    .innerJoin(toolMcpGateways, eq(toolMcpGateways.id, toolMcpGatewayTokens.gatewayId))
    .where(eq(toolMcpGatewayTokens.keyHash, keyHash))
    .limit(1);
  return row ?? null;
}

export async function touchToken(db: Executor, id: string, now: Date = new Date()): Promise<void> {
  await db.update(toolMcpGatewayTokens).set({ lastUsedAt: now }).where(eq(toolMcpGatewayTokens.id, id));
}

export async function revokeToken(db: Executor, companyId: string, gatewayId: string, id: string): Promise<boolean> {
  const rows = await db
    .update(toolMcpGatewayTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(toolMcpGatewayTokens.companyId, companyId), eq(toolMcpGatewayTokens.gatewayId, gatewayId), eq(toolMcpGatewayTokens.id, id), isNull(toolMcpGatewayTokens.revokedAt)))
    .returning({ id: toolMcpGatewayTokens.id });
  return rows.length > 0;
}

// ---- Sessions ----

export async function insertSession(db: Executor, row: typeof toolMcpGatewaySessions.$inferInsert): Promise<ToolMcpGatewaySessionRow> {
  const [inserted] = await db.insert(toolMcpGatewaySessions).values(row).returning();
  if (!inserted) throw new Error("insert into tool_mcp_gateway_sessions returned no row");
  return inserted;
}

export async function listSessions(db: Executor, companyId: string, gatewayId: string): Promise<ToolMcpGatewaySessionRow[]> {
  return db
    .select()
    .from(toolMcpGatewaySessions)
    .where(and(eq(toolMcpGatewaySessions.companyId, companyId), eq(toolMcpGatewaySessions.gatewayId, gatewayId)))
    .orderBy(desc(toolMcpGatewaySessions.createdAt));
}

export async function findSessionByHash(db: Executor, gatewayId: string, sessionHash: string): Promise<ToolMcpGatewaySessionRow | null> {
  const [row] = await db
    .select()
    .from(toolMcpGatewaySessions)
    .where(and(eq(toolMcpGatewaySessions.gatewayId, gatewayId), eq(toolMcpGatewaySessions.sessionHash, sessionHash)))
    .limit(1);
  return row ?? null;
}

export async function touchSession(db: Executor, id: string, now: Date = new Date()): Promise<void> {
  await db.update(toolMcpGatewaySessions).set({ lastUsedAt: now }).where(eq(toolMcpGatewaySessions.id, id));
}

/** How many gateways point at one agent, so retiring the agent can say what else stops working. */
export async function countGatewaysForAgent(db: Executor, companyId: string, agentId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(toolMcpGateways)
    .where(and(eq(toolMcpGateways.companyId, companyId), eq(toolMcpGateways.agentId, agentId)));
  return Number(row?.n ?? 0);
}
