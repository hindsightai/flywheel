import { newId, type Database, type Executor } from "@hindsight-os/db";
import { CHARTER_DOCUMENT, SYSTEM_ACTOR, type Actor, type DocumentOwnerKind } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findAgent, updateAgent } from "../repos/agents";
import { lockCompany } from "../repos/companies";
import * as repo from "../repos/documents";

/**
 * Task 2.8: the charter is a document, owner kind agent, key charter.
 *
 * `agents.charter` keeps the current text. Every reader reads the column. Every write goes through the document,
 * and the column follows it in the same transaction.
 */

/** The 403 an agent gets on another agent's charter. */
export const CHARTER_NOT_YOURS = "An agent changes only its own charter.";

/** The 400 an agent key gets when it sends a charter to the agent PATCH route. */
export const CHARTER_BY_DOCUMENT = "Change your charter with upsert_document and give the reason.";

/** The 400 an agent gets when it changes its charter with no reason. */
export const CHARTER_NEEDS_REASON = "Say why the charter changed.";

/** The 400 an agent gets on a charter over the limit. */
export const CHARTER_TOO_LONG = "The charter is too long. Keep it under 20,000 characters.";

/** The reason on revision 1 of a charter that existed before its document. */
export const CHARTER_HISTORY_STARTS = "The charter when its history started.";

/** True for an agent's charter document. */
export const isCharter = (doc: { ownerKind: DocumentOwnerKind; key: string }): boolean => doc.ownerKind === "agent" && doc.key === CHARTER_DOCUMENT.key;

/** The column follows the charter document. Call it on the transaction that wrote the revision. */
export async function keepCharterInStep(tx: Executor, doc: repo.DocumentRow, body: string): Promise<void> {
  if (isCharter(doc)) await updateAgent(tx, doc.companyId, doc.ownerId, { charter: body });
}

async function findCharter(executor: Executor, companyId: string, agentId: string): Promise<repo.DocumentRow | null> {
  return (await repo.listDocumentsByOwner(executor, companyId, "agent", agentId)).find(isCharter) ?? null;
}

/**
 * The agent's charter document, created with revision 1 when the agent has none.
 *
 * The caller holds the company lock, so two writers cannot both create it.
 */
export async function charterDocumentWithin(tx: Executor, companyId: string, agentId: string, body: string, actor: Actor & { runId?: string | undefined }, summary: string | null): Promise<repo.DocumentRow> {
  const existing = await findCharter(tx, companyId, agentId);
  if (existing) return existing;
  const id = newId();
  await repo.insertDocument(tx, { id, companyId, ownerKind: "agent", ownerId: agentId, key: CHARTER_DOCUMENT.key, title: CHARTER_DOCUMENT.title });
  const revision = await repo.insertRevision(tx, { id: newId(), companyId, documentId: id, revisionNumber: 1, body, authorKind: actor.kind, authorId: actor.id, summary, runId: actor.runId ?? null });
  const current = await repo.setCurrentRevision(tx, id, revision.id);
  if (!current) throw new Error("charter document vanished inside its own transaction");
  return current;
}

/**
 * An agent hired before Task 2.8 has the column and no document.
 *
 * This writes revision 1 from the column, so the history starts at the current text. The system is its author.
 */
export async function ensureCharterWithin(tx: Executor, companyId: string, agentId: string): Promise<repo.DocumentRow> {
  const agent = await findAgent(tx, companyId, agentId);
  if (!agent) throw new NotFoundError("Agent not found", { companyId, agentId });
  return charterDocumentWithin(tx, companyId, agentId, agent.charter, SYSTEM_ACTOR, CHARTER_HISTORY_STARTS);
}

/** The same, in its own transaction. The company row is locked first, as every document write does. */
export async function ensureCharter(db: Database, companyId: string, agentId: string): Promise<repo.DocumentRow> {
  return db.transaction(async (tx) => {
    if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
    return ensureCharterWithin(tx, companyId, agentId);
  });
}

/**
 * A new revision of the charter, and the column with it. The caller holds the company lock.
 *
 * Nothing is written when the text is the current text, and the answer is null. Otherwise the answer is the new
 * revision, so the caller can retain the change after its commit.
 */
export async function reviseCharterWithin(tx: Executor, companyId: string, agentId: string, body: string, actor: Actor & { runId?: string | undefined }, summary: string | null): Promise<{ doc: repo.DocumentRow; revision: repo.RevisionRow } | null> {
  const found = await ensureCharterWithin(tx, companyId, agentId);
  const doc = await repo.lockDocument(tx, companyId, found.id);
  if (!doc) throw new Error("charter document vanished under its own lock");
  const current = doc.currentRevisionId ? await repo.findRevisionById(tx, companyId, doc.currentRevisionId) : null;
  if (current && current.body === body) return null;
  const revision = await repo.insertRevision(tx, {
    id: newId(),
    companyId,
    documentId: doc.id,
    revisionNumber: (await repo.maxRevisionNumber(tx, doc.id)) + 1,
    body,
    authorKind: actor.kind,
    authorId: actor.id,
    summary,
    runId: actor.runId ?? null,
  });
  const after = await repo.setCurrentRevision(tx, doc.id, revision.id);
  if (!after) throw new Error("charter document vanished under its own lock");
  await keepCharterInStep(tx, after, body);
  return { doc: after, revision };
}
