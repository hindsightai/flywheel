import { and, asc, desc, eq, gt, isNull, lt, lte, notExists, sql } from "drizzle-orm";
import {
  companies,
  companyMembers,
  publicMcpClients,
  publicMcpGrants,
  publicMcpRequests,
  publicMcpTokens,
  users,
  type Executor,
} from "@hindsight-os/db";

export type PublicMcpClientRow = typeof publicMcpClients.$inferSelect;
export type NewPublicMcpClientRow = typeof publicMcpClients.$inferInsert;
export type PublicMcpRequestRow = typeof publicMcpRequests.$inferSelect;
export type NewPublicMcpRequestRow = typeof publicMcpRequests.$inferInsert;
export type PublicMcpGrantRow = typeof publicMcpGrants.$inferSelect;
export type NewPublicMcpGrantRow = typeof publicMcpGrants.$inferInsert;
export type PublicMcpTokenRow = typeof publicMcpTokens.$inferSelect;
export type NewPublicMcpTokenRow = typeof publicMcpTokens.$inferInsert;

// ---- Clients ----

export async function insertClient(db: Executor, row: NewPublicMcpClientRow): Promise<PublicMcpClientRow> {
  const [inserted] = await db.insert(publicMcpClients).values(row).returning();
  if (!inserted) throw new Error("insert into public_mcp_clients returned no row");
  return inserted;
}

export async function findClientByClientId(db: Executor, clientId: string): Promise<PublicMcpClientRow | null> {
  const [row] = await db.select().from(publicMcpClients).where(eq(publicMcpClients.clientId, clientId)).limit(1);
  return row ?? null;
}

export async function countClients(db: Executor): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(publicMcpClients);
  return row?.n ?? 0;
}

/**
 * Registration is the one endpoint here an outsider reaches with no credential at all, so the rows it writes
 * have to be reclaimable. A client that registered and then never came back — no grant, and no authorization
 * request still in flight — is an abandoned row after an hour, and the only thing lost by deleting it is the
 * client having to register again, which it can do in one request.
 */
export async function pruneAbandonedClients(db: Executor, before: Date): Promise<number> {
  // `lt` and friends rather than a timestamp interpolated into a `sql` template: the template would hand the
  // driver a bare `Date` with no codec for the column and the statement would fail at bind time.
  const rows = await db
    .delete(publicMcpClients)
    .where(
      and(
        lt(publicMcpClients.createdAt, before),
        notExists(db.select({ one: sql`1` }).from(publicMcpGrants).where(eq(publicMcpGrants.clientId, publicMcpClients.id))),
        notExists(
          db
            .select({ one: sql`1` })
            .from(publicMcpRequests)
            .where(and(eq(publicMcpRequests.clientId, publicMcpClients.id), isNull(publicMcpRequests.decidedAt))),
        ),
      ),
    )
    .returning({ id: publicMcpClients.id });
  return rows.length;
}

/** How many authorizations this client has started and nobody has answered. A cap on it caps the row growth. */
export async function countLiveRequestsOfClient(db: Executor, clientRowId: string, now: Date): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(publicMcpRequests)
    .where(and(eq(publicMcpRequests.clientId, clientRowId), isNull(publicMcpRequests.decidedAt), gt(publicMcpRequests.expiresAt, now)));
  return row?.n ?? 0;
}

// ---- Authorization requests ----

export async function insertRequest(db: Executor, row: NewPublicMcpRequestRow): Promise<PublicMcpRequestRow> {
  const [inserted] = await db.insert(publicMcpRequests).values(row).returning();
  if (!inserted) throw new Error("insert into public_mcp_requests returned no row");
  return inserted;
}

export interface PublicMcpRequestView {
  row: PublicMcpRequestRow;
  client: PublicMcpClientRow;
}

export async function findRequestByPublicId(db: Executor, publicId: string): Promise<PublicMcpRequestView | null> {
  const [found] = await db
    .select({ row: publicMcpRequests, client: publicMcpClients })
    .from(publicMcpRequests)
    .innerJoin(publicMcpClients, eq(publicMcpClients.id, publicMcpRequests.clientId))
    .where(eq(publicMcpRequests.publicId, publicId))
    .limit(1);
  return found ?? null;
}

export async function updateRequest(db: Executor, id: string, patch: Partial<NewPublicMcpRequestRow>): Promise<PublicMcpRequestRow | null> {
  const [row] = await db.update(publicMcpRequests).set(patch).where(eq(publicMcpRequests.id, id)).returning();
  return row ?? null;
}

/**
 * The code exchange, as one statement.
 *
 * Single-use is enforced by the `where` rather than by reading and then writing: `code_hash` is cleared in the
 * same update that claims the row, so two exchanges racing on one code produce exactly one winner and the loser
 * gets no row back. A read-then-write would leave a window wide enough for a stolen code to be spent twice.
 */
export async function claimRequestByCodeHash(db: Executor, codeHash: string, now: Date): Promise<PublicMcpRequestRow | null> {
  const [row] = await db
    .update(publicMcpRequests)
    .set({ codeHash: null, consumedAt: now })
    .where(and(eq(publicMcpRequests.codeHash, codeHash), isNull(publicMcpRequests.consumedAt)))
    .returning();
  return row ?? null;
}

/**
 * Housekeeping: an authorization nobody finished is not one anybody is going to finish. A request that produced
 * a grant is kept whatever its expiry says — it is the record of the consent, and the grant points at it.
 */
export async function deleteExpiredRequests(db: Executor, now: Date): Promise<number> {
  const rows = await db
    .delete(publicMcpRequests)
    .where(and(lte(publicMcpRequests.expiresAt, now), isNull(publicMcpRequests.grantId)))
    .returning({ id: publicMcpRequests.id });
  return rows.length;
}

// ---- Grants ----

export interface PublicMcpGrantView {
  row: PublicMcpGrantRow;
  client: PublicMcpClientRow;
  userName: string;
}

const grantSelect = { row: publicMcpGrants, client: publicMcpClients, userName: users.displayName };

export async function insertGrant(db: Executor, row: NewPublicMcpGrantRow): Promise<PublicMcpGrantRow> {
  const [inserted] = await db.insert(publicMcpGrants).values(row).returning();
  if (!inserted) throw new Error("insert into public_mcp_grants returned no row");
  return inserted;
}

export async function listGrants(db: Executor, companyId: string): Promise<PublicMcpGrantView[]> {
  return db
    .select(grantSelect)
    .from(publicMcpGrants)
    .innerJoin(publicMcpClients, eq(publicMcpClients.id, publicMcpGrants.clientId))
    .innerJoin(users, eq(users.id, publicMcpGrants.userId))
    .where(eq(publicMcpGrants.companyId, companyId))
    .orderBy(desc(publicMcpGrants.createdAt));
}

export async function findGrant(db: Executor, companyId: string, id: string): Promise<PublicMcpGrantView | null> {
  const [found] = await db
    .select(grantSelect)
    .from(publicMcpGrants)
    .innerJoin(publicMcpClients, eq(publicMcpClients.id, publicMcpGrants.clientId))
    .innerJoin(users, eq(users.id, publicMcpGrants.userId))
    .where(and(eq(publicMcpGrants.companyId, companyId), eq(publicMcpGrants.id, id)))
    .limit(1);
  return found ?? null;
}

export async function findGrantById(db: Executor, id: string): Promise<PublicMcpGrantView | null> {
  const [found] = await db
    .select(grantSelect)
    .from(publicMcpGrants)
    .innerJoin(publicMcpClients, eq(publicMcpClients.id, publicMcpGrants.clientId))
    .innerJoin(users, eq(users.id, publicMcpGrants.userId))
    .where(eq(publicMcpGrants.id, id))
    .limit(1);
  return found ?? null;
}

/**
 * Revocation, and the reason it returns the row rather than a boolean: the caller writes an audit event naming
 * the grant's company and user, and re-reading the row afterwards would be a second chance for it to be gone.
 */
export async function revokeGrant(db: Executor, id: string, now: Date): Promise<PublicMcpGrantRow | null> {
  const [row] = await db
    .update(publicMcpGrants)
    .set({ revokedAt: now })
    .where(and(eq(publicMcpGrants.id, id), isNull(publicMcpGrants.revokedAt)))
    .returning();
  return row ?? null;
}

export async function touchGrant(db: Executor, id: string, now: Date): Promise<void> {
  await db.update(publicMcpGrants).set({ lastUsedAt: now }).where(eq(publicMcpGrants.id, id));
}

// ---- Tokens ----

export async function insertTokens(db: Executor, rows: NewPublicMcpTokenRow[]): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(publicMcpTokens).values(rows);
}

export interface PublicMcpTokenView {
  token: PublicMcpTokenRow;
  grant: PublicMcpGrantRow;
  client: PublicMcpClientRow;
}

/**
 * A presented token, with its grant and the client it belongs to, in one statement. The client rides along
 * because every authenticated request wants its name for the audit row, and a second round trip per request to
 * fetch a string would be a second round trip per request.
 */
export async function findTokenByHash(db: Executor, tokenHash: string): Promise<PublicMcpTokenView | null> {
  const [found] = await db
    .select({ token: publicMcpTokens, grant: publicMcpGrants, client: publicMcpClients })
    .from(publicMcpTokens)
    .innerJoin(publicMcpGrants, eq(publicMcpGrants.id, publicMcpTokens.grantId))
    .innerJoin(publicMcpClients, eq(publicMcpClients.id, publicMcpGrants.clientId))
    .where(eq(publicMcpTokens.tokenHash, tokenHash))
    .limit(1);
  return found ?? null;
}

/**
 * Spend a refresh token. Like the code exchange, one statement: `used_at` is both the claim and the record, so a
 * second presentation finds nothing and the caller knows the value has been replayed.
 */
export async function claimRefreshToken(db: Executor, tokenHash: string, now: Date): Promise<PublicMcpTokenRow | null> {
  const [row] = await db
    .update(publicMcpTokens)
    .set({ usedAt: now })
    .where(and(eq(publicMcpTokens.tokenHash, tokenHash), eq(publicMcpTokens.kind, "refresh"), isNull(publicMcpTokens.usedAt), isNull(publicMcpTokens.revokedAt)))
    .returning();
  return row ?? null;
}

export async function revokeTokensOfGrant(db: Executor, grantId: string, now: Date): Promise<void> {
  await db.update(publicMcpTokens).set({ revokedAt: now }).where(and(eq(publicMcpTokens.grantId, grantId), isNull(publicMcpTokens.revokedAt)));
}

// ---- The two facts a grant is checked against on every call ----

export interface CompanyMembership {
  companyId: string;
  companyName: string;
  companySlug: string;
  role: string;
}

/**
 * Is this person a member of this company, and what is the company called.
 *
 * Read on every authenticated call, not just at consent. A membership that has been taken away has to stop a
 * connection that was authorized while it existed, and the only way for that to be true is to ask again.
 */
export async function findMembership(db: Executor, companyId: string, userId: string): Promise<CompanyMembership | null> {
  const [row] = await db
    .select({ companyId: companyMembers.companyId, companyName: companies.name, companySlug: companies.slug, role: companyMembers.role })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, userId)))
    .limit(1);
  return row ?? null;
}

/** The companies the consent screen may offer: the ones this person is actually a member of, and no others. */
export async function listMembershipsOf(db: Executor, userId: string): Promise<CompanyMembership[]> {
  return db
    .select({ companyId: companyMembers.companyId, companyName: companies.name, companySlug: companies.slug, role: companyMembers.role })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(eq(companyMembers.userId, userId))
    .orderBy(asc(companies.name));
}
