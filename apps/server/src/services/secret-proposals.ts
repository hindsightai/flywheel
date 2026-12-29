import { authorizeMutation } from "../auth/run-authority";
import { and, eq } from "drizzle-orm";
import { newId, toolConnections, type Database, type Executor } from "@hindsightai/db";
import type { Actor, CompanySecretProposal, CompanySecretProposalApprove, CompanySecretProposalCreate, SecretProposalStatus } from "@hindsightai/shared";
import type { Principal } from "../auth/current-actor";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import * as repo from "../repos/company-secret-proposals";
import { insertActivity } from "../repos/task-activity";
import { findTask } from "../repos/tasks";
import type { GovernanceBlockers } from "./governance-blockers";
import type { SecretsService } from "./secrets";
import type { TrustService } from "./trust";
import type { WakeService } from "./wakes";

export interface SecretProposalDeps {
  db: Database;
  log: Logger;
  wakes: Pick<WakeService, "enqueue">;
  /** `register` for the provider, `release` and `recompute` for the one sentence a task shows. */
  governance: Pick<GovernanceBlockers, "register" | "release" | "recompute">;
  /** `keys` answers "has the company got this already"; `put` and `bind` are what an approval does. */
  secrets: Pick<SecretsService, "put" | "bind" | "keys">;
  trust: Pick<TrustService, "requireClaims">;
}

/** A proposal is a question with a deadline. Seven days, because longer is a question nobody is really asking. */
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Where an approved binding puts the value, derived from how the connection talks rather than asked for: a header
 * for anything over HTTP, an environment variable for a local child. Standing rule 2 — never a field to fill in.
 */
export const configPathFor = (transport: string, key: string): string => (transport === "local_stdio" ? `env.${key}` : "headers.Authorization");

export function createSecretProposalService(deps: SecretProposalDeps) {
  const { db } = deps;

  /** The oldest pending proposal on this task, as one sentence the operator owes an answer to. */
  const provider = async (tx: Executor, companyId: string, taskId: string) => {
    const row = await repo.findPendingForTask(tx, companyId, taskId);
    if (!row) return null;
    const agent = await findAgent(tx, companyId, row.proposedByAgentId);
    return { code: "secret_proposal_pending" as const, params: { agent: agent?.name ?? "The agent", key: row.key }, since: row.createdAt };
  };
  deps.governance.register(provider);

  const view = (v: repo.ProposalView): CompanySecretProposal => repo.toCompanySecretProposal(v);

  async function requireConnection(tx: Executor, companyId: string, connectionId: string) {
    const [connection] = await tx
      .select({ id: toolConnections.id, name: toolConnections.name, transport: toolConnections.transport })
      .from(toolConnections)
      .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId)))
      .limit(1);
    if (!connection) throw new NotFoundError("Connection not found", { connectionId });
    return connection;
  }

  /** Mark the row, stop asking, and tell the agent — the three things every decision does, whichever way it went. */
  async function resolve(
    companyId: string,
    id: string,
    status: Extract<SecretProposalStatus, "approved" | "rejected">,
    by: Actor,
    act?: (tx: Executor, row: repo.ProposalRow) => Promise<void>,
  ): Promise<CompanySecretProposal> {
    return db.transaction(async (tx) => {
      const row = await repo.lockProposal(tx, companyId, id);
      if (!row) throw new NotFoundError("Proposal not found", { proposalId: id });
      if (row.status !== "pending") throw new ConflictError(`This was already ${row.status}`, { status: row.status });
      if (act) await act(tx, row);
      await repo.updateProposal(tx, id, { status, resolvedAt: new Date(), resolvedByKind: by.kind, resolvedBy: by.id });
      if (row.taskId) {
        await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "secret_proposal", data: { proposalId: id, status, key: row.key } });
        await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: ["secret_proposal_pending"], resolvedBy: "operator" });
      }
      // The asker is told either way: an approval is something it can now use, a rejection is something to stop
      // waiting for and say so on the task. There is no `*_rejected` wake reason, so a refusal is an answer.
      await deps.wakes.enqueue(tx, {
        companyId,
        agentId: row.proposedByAgentId,
        taskId: row.taskId,
        reason: status === "approved" ? "approval_approved" : "question_answered",
        detail: `secret-proposal:${id}`,
        requestedBy: by,
        payload: { secretProposalId: id, status, key: row.key },
      });
      const updated = await repo.findProposal(tx, companyId, id);
      return view(updated!);
    });
  }

  return {
    provider,

    /**
     * The agent door. A `secret` proposal asks for a key the company has not got; a `binding` proposal asks to be
     * allowed to use one it has. Either way the agent says what it is for and never names a value, and the key it
     * learns about is one it could already see in `GET /api/v1/agents/me/secrets`: asking is not a way to probe.
     */
    async raise(p: Extract<Principal, { kind: "agent" }>, input: CompanySecretProposalCreate): Promise<CompanySecretProposal> {
      await deps.trust.requireClaims(p, ["tools:request"]);
      const companyId = p.companyId;
      const held = await deps.secrets.keys(companyId);
      if (input.kind === "secret" && held.includes(input.key)) throw new ConflictError("This organization already has that secret; ask to be allowed to use it instead", { key: input.key });
      if (input.kind === "binding" && !held.includes(input.key)) throw new NotFoundError("Secret not found", { key: input.key });
      if (input.taskId && !(await findTask(db, companyId, input.taskId))) throw new NotFoundError("Task not found", { taskId: input.taskId });
      // The partial unique index is the backstop; this is the sentence, so a second ask reads as the same question.
      if (await repo.findPendingByKey(db, companyId, p.agentId, input.key)) throw new ConflictError("You have already asked for that key and the boss has not answered yet", { key: input.key });
      const connection = input.kind === "binding" && input.targetConnectionId ? await requireConnection(db, companyId, input.targetConnectionId) : null;
      return db.transaction(async (tx) => {
        await authorizeMutation(tx, p, { companyId, taskIds: [input.taskId], standing: true });
        const row = await repo.insertProposal(tx, {
          id: newId(),
          companyId,
          kind: input.kind,
          status: "pending",
          key: input.key,
          name: input.name === "" ? input.key : input.name,
          description: input.description,
          justification: input.justification,
          targetConnectionId: connection?.id ?? null,
          proposedByAgentId: p.agentId,
          taskId: input.taskId ?? null,
          runId: p.runId ?? null,
          expiresAt: new Date(Date.now() + TTL_MS),
        });
        if (row.taskId) {
          await insertActivity(tx, {
            id: newId(),
            companyId,
            taskId: row.taskId,
            actorKind: "agent",
            actorId: p.agentId,
            kind: "secret_proposal",
            data: { proposalId: row.id, kind: row.kind, key: row.key, ...(p.runId ? { runId: p.runId } : {}) },
          });
          await deps.governance.recompute(tx, companyId, row.taskId);
        }
        return view({ row, targetConnectionName: connection?.name ?? null });
      });
    },

    async list(companyId: string, status: SecretProposalStatus | "all"): Promise<CompanySecretProposal[]> {
      return (await repo.listProposals(db, companyId, status)).map(view);
    },

    /** What the inbox and the governance provider both read. */
    async pending(companyId: string): Promise<CompanySecretProposal[]> {
      return (await repo.listProposals(db, companyId, "pending")).map(view);
    },

    /** The agent's own, so it can see where each stands without asking the operator again. */
    async mine(companyId: string, agentId: string): Promise<CompanySecretProposal[]> {
      return (await repo.listProposalsByAgent(db, companyId, agentId)).map(view);
    },

    /**
     * A `secret` proposal needs the value the operator typed; a `binding` proposal needs nothing but the decision,
     * and the path the value lands at is derived from the connection's transport so nobody has to invent one.
     */
    async approve(companyId: string, id: string, by: Actor, body: CompanySecretProposalApprove): Promise<CompanySecretProposal> {
      return resolve(companyId, id, "approved", by, async (tx, row) => {
        if (row.kind === "secret") {
          if (!body.value) throw new ValidationError("A secret needs a value to store", { field: "value" });
          await deps.secrets.put(companyId, row.key, body.value, tx);
          return;
        }
        const connection = await requireConnection(tx, companyId, row.targetConnectionId!);
        await deps.secrets.bind(
          companyId,
          { key: row.key, scope: "company", targetType: "tool_connection", targetId: connection.id, configPath: configPathFor(connection.transport, row.key), versionSelector: "latest", required: true, label: null },
          by,
        );
      });
    },

    reject: (companyId: string, id: string, by: Actor) => resolve(companyId, id, "rejected", by),

    /**
     * The `tool-request-expiry` phase. An expired proposal is not a question anyone still owes an answer to, so the
     * sentence goes with it. `superseded` rather than `operator`: nobody decided, the deadline did.
     */
    async expireDue(now: Date): Promise<number> {
      const due = await repo.listDueProposals(db, now);
      for (const row of due) {
        await db.transaction(async (tx) => {
          const locked = await repo.lockProposal(tx, row.companyId, row.id);
          if (!locked || locked.status !== "pending") return;
          await repo.updateProposal(tx, row.id, { status: "expired", resolvedAt: now });
          if (locked.taskId) await deps.governance.release(tx, { companyId: row.companyId, taskId: locked.taskId, codes: ["secret_proposal_pending"], resolvedBy: "superseded" });
        });
      }
      if (due.length > 0) deps.log.info("expired credential questions", { expired: due.length });
      return due.length;
    },
  };
}

export type SecretProposalService = ReturnType<typeof createSecretProposalService>;
