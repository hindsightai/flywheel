import { and, eq } from "drizzle-orm";
import { newId, toolConnections, type Database, type Executor } from "@hindsight-os/db";
import type { AccessRequest, AccessRequestCreate, AccessRequestDecide, AccessRequestView, Actor } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { ConflictError, NotFoundError } from "../errors";
import * as repo from "../repos/access-requests";
import { findCompanyById } from "../repos/companies";
import { providerOf } from "./browsers";
import type { OrientationService } from "./orientation";
import type { TaskService } from "./tasks";

export interface AccessRequestDeps {
  db: Database;
  /** The Chief's conversation task, which is where a decision is said back to her. Null for a company with no Chief. */
  orientation: Pick<OrientationService, "find">;
  /** `addCommentInTx`, so the decision and the sentence about it land together or not at all. */
  tasks: Pick<TaskService, "addCommentInTx">;
}

/**
 * P10b D7: "connect this account for me" — an agent naming an account the work needs, and why.
 *
 * The sibling of `secret-proposals`, and deliberately not a mode of it. That one is about a *value*: the operator
 * types a key and it goes to the vault. This one is about an *account* — a YouTube Studio, a Stripe, an Ahrefs —
 * which the product already has two doors for: a connector, or a saved login on the company's browser connection.
 * So nothing here takes, stores or returns a credential, and the only thing an operator does with a row is say
 * which connection answered it.
 *
 * A decision is said back on the Chief's conversation as an operator comment, which wakes her `commented` like
 * anything else the Boss says. She asked in words; she is answered in words, and the thread stays the record.
 */
export function createAccessRequestService(deps: AccessRequestDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /** The company's browser connection, by the same predicate the browser service uses — never a second copy of the two URLs. */
  async function browserConnectionId(companyId: string): Promise<string | null> {
    const rows = await db.select({ id: toolConnections.id, config: toolConnections.config }).from(toolConnections).where(eq(toolConnections.companyId, companyId));
    return rows.find((row) => providerOf(row) !== null)?.id ?? null;
  }

  async function requireConnection(executor: Executor, companyId: string, connectionId: string): Promise<{ id: string; name: string }> {
    const [row] = await executor
      .select({ id: toolConnections.id, name: toolConnections.name })
      .from(toolConnections)
      .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId)))
      .limit(1);
    if (!row) throw new NotFoundError("Connection not found", { connectionId });
    return row;
  }

  /** The decision in the words the Chief reads. A note is appended, never substituted: the decision itself is the first sentence. */
  function sentenceFor(input: AccessRequestDecide, account: string, connectionName: string | null): string {
    const head = input.status === "connected" ? `Connected ${account} as ${connectionName ?? "a connection"}.` : `Not connecting ${account}.`;
    return input.note ? `${head} ${input.note}` : head;
  }

  return {
    /**
     * The agent door. One open ask per account: a second pending ask for the same account is the same question
     * twice, and the sentence names the account so the model reads a refusal rather than a constraint violation.
     */
    async raise(companyId: string, input: AccessRequestCreate, by: Actor | null): Promise<AccessRequest> {
      await requireCompany(companyId);
      const existing = await repo.findPendingByAccount(db, companyId, input.account);
      if (existing) throw new ConflictError(`You have already asked for ${input.account} and nobody has answered yet`, { account: input.account, accessRequestId: existing.id });
      const requester = actorPair(by);
      const row = await repo.insertAccessRequest(db, {
        id: newId(),
        companyId,
        account: input.account,
        purpose: input.purpose,
        origins: input.origins,
        requestedByKind: requester.kind,
        requestedById: requester.id,
        status: "pending",
      });
      return repo.toAccessRequest(row);
    },

    /** Everything this company has asked for and where each stands, oldest first. */
    async list(companyId: string): Promise<AccessRequest[]> {
      await requireCompany(companyId);
      return (await repo.listAccessRequests(db, companyId)).map(repo.toAccessRequest);
    },

    /** What the inbox and the Chief's desk read: the asks nobody has answered. */
    async pending(companyId: string): Promise<AccessRequest[]> {
      return (await repo.listPendingAccessRequests(db, companyId)).map(repo.toAccessRequest);
    },

    /** The operator's read: the asks, plus the browser door — the one of the two doors the web cannot derive itself. */
    async view(companyId: string): Promise<AccessRequestView> {
      await requireCompany(companyId);
      const [items, browser] = await Promise.all([repo.listAccessRequests(db, companyId), browserConnectionId(companyId)]);
      return { items: items.map(repo.toAccessRequest), browserConnectionId: browser };
    },

    /**
     * The operator's answer, and the sentence that goes with it.
     *
     * `connected` records which connection answered the ask, so a `platform` measurement that was waiting on the
     * account has something to read from. Both ways end on the Chief's conversation: an unanswered ask she cannot
     * see the answer to is the state this whole table exists to leave.
     */
    async decide(companyId: string, id: string, input: AccessRequestDecide, by: Actor): Promise<AccessRequest> {
      await requireCompany(companyId);
      const orientation = await deps.orientation.find(companyId);
      return db.transaction(async (tx) => {
        const row = await repo.lockAccessRequest(tx, companyId, id);
        if (!row) throw new NotFoundError("Access request not found", { companyId, accessRequestId: id });
        if (row.status !== "pending") throw new ConflictError(`This ask was already ${row.status}`, { status: row.status });
        const connection = input.status === "connected" && input.connectionId ? await requireConnection(tx, companyId, input.connectionId) : null;
        const decider = actorPair(by);
        const updated = await repo.updateAccessRequest(tx, id, {
          status: input.status,
          connectionId: connection?.id ?? null,
          decidedByKind: decider.kind,
          decidedById: decider.id,
          decidedAt: new Date(),
        });
        // A company with no Chief has no conversation to say it on; the row is still decided, and the asker reads it
        // back through `GET /api/v1/agents/me/access-requests`.
        if (orientation) await deps.tasks.addCommentInTx(tx, companyId, orientation.conversationTaskId, { body: sentenceFor(input, row.account, connection?.name ?? null) }, by);
        return repo.toAccessRequest(updated!);
      });
    },
  };
}

export type AccessRequestService = ReturnType<typeof createAccessRequestService>;
