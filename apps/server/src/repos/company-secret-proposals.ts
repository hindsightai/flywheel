import { and, asc, eq, lt, sql } from "drizzle-orm";
import { companySecretProposals, toolConnections, type Executor } from "@hindsight-os/db";
import type { CompanySecretProposal, SecretProposalStatus } from "@hindsight-os/shared";

export type ProposalRow = typeof companySecretProposals.$inferSelect;
export type NewProposalRow = typeof companySecretProposals.$inferInsert;

/** The row plus the one joined field the contract carries: the connection's name, so the card names the thing, not an id. */
export interface ProposalView {
  row: ProposalRow;
  targetConnectionName: string | null;
}

export function toCompanySecretProposal(view: ProposalView): CompanySecretProposal {
  const { row } = view;
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind as CompanySecretProposal["kind"],
    status: row.status,
    key: row.key,
    name: row.name,
    description: row.description,
    justification: row.justification,
    targetConnectionId: row.targetConnectionId,
    targetConnectionName: view.targetConnectionName,
    proposedByAgentId: row.proposedByAgentId,
    taskId: row.taskId,
    expiresAt: row.expiresAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

const withConnection = (db: Executor) =>
  db
    .select({ row: companySecretProposals, targetConnectionName: toolConnections.name })
    .from(companySecretProposals)
    .leftJoin(toolConnections, eq(toolConnections.id, companySecretProposals.targetConnectionId));

export async function insertProposal(db: Executor, row: NewProposalRow): Promise<ProposalRow> {
  const [inserted] = await db.insert(companySecretProposals).values(row).returning();
  return inserted!;
}

/** Oldest first, because the inbox answers the thing that has waited longest. */
export async function listProposals(db: Executor, companyId: string, status: SecretProposalStatus | "all"): Promise<ProposalView[]> {
  const where = status === "all" ? eq(companySecretProposals.companyId, companyId) : and(eq(companySecretProposals.companyId, companyId), eq(companySecretProposals.status, status));
  return withConnection(db).where(where).orderBy(asc(companySecretProposals.createdAt), asc(companySecretProposals.id));
}

export async function listProposalsByAgent(db: Executor, companyId: string, agentId: string): Promise<ProposalView[]> {
  return withConnection(db)
    .where(and(eq(companySecretProposals.companyId, companyId), eq(companySecretProposals.proposedByAgentId, agentId)))
    .orderBy(asc(companySecretProposals.createdAt), asc(companySecretProposals.id));
}

export async function findProposal(db: Executor, companyId: string, id: string): Promise<ProposalView | null> {
  const [view] = await withConnection(db).where(and(eq(companySecretProposals.companyId, companyId), eq(companySecretProposals.id, id))).limit(1);
  return view ?? null;
}

/** `for update`, because an approve and a reject arriving together must not both store a value. */
export async function lockProposal(db: Executor, companyId: string, id: string): Promise<ProposalRow | null> {
  const [row] = await db
    .select()
    .from(companySecretProposals)
    .where(and(eq(companySecretProposals.companyId, companyId), eq(companySecretProposals.id, id)))
    .limit(1)
    .for("update");
  return row ?? null;
}

export async function findPendingByKey(db: Executor, companyId: string, agentId: string, key: string): Promise<ProposalRow | null> {
  const [row] = await db
    .select()
    .from(companySecretProposals)
    .where(
      and(
        eq(companySecretProposals.companyId, companyId),
        eq(companySecretProposals.proposedByAgentId, agentId),
        eq(companySecretProposals.key, key),
        eq(companySecretProposals.status, "pending"),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The governance provider's read: the oldest pending proposal still open on this task. */
export async function findPendingForTask(db: Executor, companyId: string, taskId: string): Promise<ProposalRow | null> {
  const [row] = await db
    .select()
    .from(companySecretProposals)
    .where(and(eq(companySecretProposals.companyId, companyId), eq(companySecretProposals.taskId, taskId), eq(companySecretProposals.status, "pending")))
    .orderBy(asc(companySecretProposals.createdAt), asc(companySecretProposals.id))
    .limit(1);
  return row ?? null;
}

/** Every pending proposal past its deadline, across companies: the expiry phase sweeps the instance, not one company. */
export async function listDueProposals(db: Executor, now: Date): Promise<ProposalRow[]> {
  return db
    .select()
    .from(companySecretProposals)
    .where(and(eq(companySecretProposals.status, "pending"), lt(companySecretProposals.expiresAt, now)))
    .orderBy(asc(companySecretProposals.expiresAt));
}

export async function updateProposal(db: Executor, id: string, changes: Partial<NewProposalRow>): Promise<ProposalRow | null> {
  const [row] = await db
    .update(companySecretProposals)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(eq(companySecretProposals.id, id))
    .returning();
  return row ?? null;
}
