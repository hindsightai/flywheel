import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { agents, newId, teams, type Database, type Executor } from "@hindsight-os/db";
import type { Actor, ApprovePayload, ToolActionApprove, ToolActionRequest, ToolSelector } from "@hindsight-os/shared";
import { createSecretBox, type SecretBox } from "../crypto/secret-box";
import { canonicalArgumentsHash } from "../crypto/tool-hashes";
import { ConflictError, DomainError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findApproval, updateApproval } from "../repos/approvals";
import { findCompanyById } from "../repos/companies";
import { scopeOfCall } from "../repos/function-of-task";
import { findRequestOfToolAction } from "../repos/interactions";
import { insertActivity } from "../repos/task-activity";
import * as repo from "../repos/tool-action-requests";
import { insertAuditEvent } from "../repos/tool-audit-events";
import { findInvocation, updateInvocation } from "../repos/tool-invocations";
import type { GovernanceBlockers } from "./governance-blockers";
import type { InteractionService } from "./interactions";
import { sentences } from "./sentences";
import type { OpenApprovalInput, ToolInvocationsService } from "./tool-invocations";
import type { ToolPoliciesService } from "./tool-policies";
import type { WakeService } from "./wakes";

export interface ToolActionRequestDeps {
  db: Database;
  log: Logger;
  /**
   * The instance key the vault already loads. There is no second key to manage: the same secret seals the
   * arguments and signs the approval, and an instance with neither cannot do either.
   */
  instanceKey: string | null;
  wakes: Pick<WakeService, "enqueue">;
  /** `register` for the provider, `release` for the sentence once the question is answered. */
  governance: Pick<GovernanceBlockers, "register" | "release">;
  /**
   * Task 3.16: a held call waits on an `approve` request, on a task of its own. The request records the decision
   * this service makes, so the person reads one store.
   */
  requests: Pick<InteractionService, "requestOnNewTaskWithin" | "settleHeldCallWithin">;
  /** Where a remembered permission goes, and the only place a `trust_rule` is ever written. */
  toolPolicies: Pick<ToolPoliciesService, "remember">;
  /** Steps 4–6 of the call, the same ones an allowed call runs through. */
  toolInvocations: Pick<ToolInvocationsService, "executeApproved">;
}

/** A question with a deadline. A day, because a call the agent wanted yesterday is not worth making tomorrow. */
const TTL_MS = 24 * 60 * 60 * 1000;

/** At most this many keys and this many characters per value on the card. The whole argument still goes out. */
const PREVIEW_KEYS = 20;
const PREVIEW_CHARS = 500;

/** What the operator's approval is worth: a promise about one exact set of arguments. */
const sign = (instanceKey: string, canonicalHash: string): string => createHmac("sha256", Buffer.from(instanceKey, "hex")).update(canonicalHash).digest("hex");

/**
 * Compared in constant time, and against the hash recomputed from the arguments about to be sent — not against the
 * hash stored beside the signature, which would make the check circular.
 */
function verify(instanceKey: string, canonicalHash: string, signature: string | null): boolean {
  if (!signature) return false;
  const expected = Buffer.from(sign(instanceKey, canonicalHash), "hex");
  const given = Buffer.from(signature, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * What the operator reads instead of the arguments themselves. A string stays a string (a quoted `"Q4 plan"` reads
 * worse than `Q4 plan` and says nothing more); everything else is its JSON. Truncated per value and capped in
 * count, because a card is a sentence and a half, not a payload — and the call still sends the whole thing.
 */
export function argumentsPreview(args: Record<string, unknown>): Array<{ key: string; value: string }> {
  return Object.entries(args)
    .slice(0, PREVIEW_KEYS)
    .map(([key, value]) => ({ key: key.slice(0, 64), value: (typeof value === "string" ? value : (JSON.stringify(value) ?? "null")).slice(0, PREVIEW_CHARS) }));
}

/** The associated data the sealed arguments are bound to, so a seal cannot be moved between requests. */
const aad = (id: string) => `action_request:${id}`;

export function createToolActionRequestService(deps: ToolActionRequestDeps) {
  const { db } = deps;
  const box: SecretBox | null = deps.instanceKey ? createSecretBox(deps.instanceKey) : null;

  /** The oldest call still waiting on this task, as one sentence the operator owes an answer to. */
  const provider = async (tx: Executor, companyId: string, taskId: string) => {
    const view = await repo.findPendingForTask(tx, companyId, taskId);
    if (!view) return null;
    const agent = view.agentId ? await findAgent(tx, companyId, view.agentId) : null;
    return { code: "tool_approval_pending" as const, params: { agent: agent?.name ?? "The agent", tool: view.toolName }, since: view.row.createdAt };
  };
  deps.governance.register(provider);

  const view = (v: repo.ToolActionRequestView): ToolActionRequest => repo.toToolActionRequest(v);

  /** One audit row for a decision about a call, with the operator as the actor. */
  const audit = (input: { companyId: string; type: "approval_resolved" | "trust_rule_created"; outcome: "success" | "denied"; by: Actor; connectionId: string | null; toolName: string; invocationId: string | null; details: Record<string, unknown> }) =>
    insertAuditEvent(db, {
      id: newId(),
      companyId: input.companyId,
      type: input.type,
      outcome: input.outcome,
      actorKind: input.by.kind,
      actorId: input.by.id,
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      toolName: input.toolName,
      ...(input.invocationId ? { invocationId: input.invocationId } : {}),
      details: input.details,
    });

  /**
   * Mark the row, close the approval, stop asking, and tell the agent — the four things every decision does,
   * whichever way it went and whichever door it came through.
   */
  async function settle(
    companyId: string,
    row: repo.ToolActionRequestRow,
    v: repo.ToolActionRequestView,
    status: "executed" | "failed" | "rejected" | "expired",
    by: Actor | null,
    approvalStatus: "approved" | "rejected" | "cancelled",
    failure: string | null = null,
  ): Promise<void> {
    await db.transaction(async (tx) => {
      // Task 3.16: the request that holds the call records the same decision, and its task closes.
      await deps.requests.settleHeldCallWithin(tx, companyId, row.id, status, by, failure);
      // The sealed arguments go the moment the request stops being open: an approved call's arguments do not
      // outlive the call, and a rejected one's were never going anywhere.
      await repo.updateActionRequest(tx, row.id, { status, sealedArguments: null, decidedAt: new Date(), ...(status === "executed" || status === "failed" ? { executedAt: new Date() } : {}) });
      // A request opened before Task 3.16 has an approval. Task 3.18 drops this branch with the table.
      if (row.approvalId && (await findApproval(tx, companyId, row.approvalId))) {
        await updateApproval(tx, row.approvalId, { status: approvalStatus, decisionNote: null, decidedByKind: by?.kind ?? null, decidedById: by?.id ?? null, decidedAt: new Date() });
      }
      if (row.taskId) {
        await insertActivity(tx, {
          id: newId(),
          companyId,
          taskId: row.taskId,
          actorKind: by?.kind ?? null,
          actorId: by?.id ?? null,
          kind: "approval_decided",
          data: { ...(row.approvalId ? { approvalId: row.approvalId } : {}), toolName: v.toolName, status },
        });
        // `superseded` rather than `operator` when the deadline decided: nobody answered, the clock did.
        await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: ["tool_approval_pending"], resolvedBy: status === "expired" ? "superseded" : "operator" });
      }
      if (v.agentId && status !== "expired") {
        // The asker is told either way: an approval is a result waiting for it, a refusal is something to stop
        // waiting for and say so on the task.
        await deps.wakes.enqueue(tx, {
          companyId,
          agentId: v.agentId,
          taskId: row.taskId,
          reason: status === "rejected" ? "question_answered" : "approval_approved",
          detail: `tool-action-request:${row.id}`,
          requestedBy: by ?? { kind: "agent", id: v.agentId },
          payload: { toolActionRequestId: row.id, invocationId: row.invocationId, status },
        });
      }
    });
  }

  const service = {
    provider,

    /**
     * Called by the invocation path when the decision is `require_approval`. In one transaction: the invocation
     * stops at `awaiting_approval`, the request records the hash the operator's yes will be worth and the preview
     * they will read, the arguments are sealed, and an approval of kind `tool_action` carries the call itself into
     * the inbox. The task's sentence follows from the provider above through the recompute `createWithin` does.
     */
    async open(input: OpenApprovalInput): Promise<{ ok: true } | { ok: false; message: string }> {
      if (!box) {
        return { ok: false, message: "Approvals for tool calls are not configured on this instance: it has no secrets key, so an approval could not be signed." };
      }
      const id = newId();
      const preview = argumentsPreview(input.arguments);
      await db.transaction(async (tx) => {
        await updateInvocation(tx, input.companyId, input.invocationId, { status: "awaiting_approval" });
        await repo.insertActionRequest(tx, {
          id,
          companyId: input.companyId,
          invocationId: input.invocationId,
          taskId: input.taskId,
          status: "pending",
          canonicalArgumentsHash: canonicalArgumentsHash(input.arguments),
          argumentsPreview: preview,
          sealedArguments: box.seal(JSON.stringify(input.arguments), aad(id)),
          expiresAt: new Date(Date.now() + TTL_MS),
        });
        /*
         * Task 3.16: the call waits on an `approve` request, on a task of its own: "Approve <tool> for <team>".
         *
         * The task works for the call's function when the server knows it. The request is made after the action
         * request, so the agent's task already shows the tool sentence, which names the tool. A guardrail 6 request
         * that a person approves is the record that the team has done this act. `holdsToolCall` reads it.
         */
        const scope = input.rule ? { businessFunctionId: input.rule.businessFunctionId } : await scopeOfCall(tx, input.companyId, { agentId: input.agentId, taskId: input.taskId });
        const team = await teamNameOf(tx, input.companyId, input.agentId);
        const payload: ApprovePayload = {
          title: `Approve ${input.name} for ${team}`.slice(0, 200),
          detail: input.rule ? `The rule says: ${input.rule.text}` : `${input.name} needs your approval before it runs.`,
          effect: { kind: "run_tool_call", toolActionRequestId: id },
          ...(input.rule ? { ruleId: input.rule.ruleId } : {}),
          subject: { kind: "tool_call", toolName: input.name, connectionName: input.connectionName, argumentsPreview: preview, riskLevel: input.riskLevel },
          call: {
            catalogEntryId: input.catalogEntryId,
            versionHash: input.versionHash,
            connectionId: input.connectionId,
            invocationId: input.invocationId,
            agentId: input.agentId,
            ruleAct: input.rule?.act ?? null,
            scopeKey: input.rule?.scopeKey ?? null,
            ruleChangedDecision: input.rule?.changedDecision ?? false,
          },
        };
        await deps.requests.requestOnNewTaskWithin(tx, input.companyId, { title: payload.title, description: payload.detail ?? "", businessFunctionId: scope.businessFunctionId }, payload, { kind: "agent", id: input.agentId });
      });
      deps.log.info("tool call waiting on the operator", { companyId: input.companyId, invocationId: input.invocationId, toolName: input.name });
      return { ok: true };
    },

    async list(companyId: string, status: "pending" | "all"): Promise<ToolActionRequest[]> {
      return (await repo.listActionRequests(db, companyId, status)).map(view);
    },

    /**
     * The operator says yes, and what they read is what goes out. The sealed arguments are opened, hashed again,
     * and the hash is compared with **both** records of what was asked about: the request's own
     * `canonicalArgumentsHash` and the invocation's `arguments_hash`, which is the row the audit trail and the
     * operator's call log point at. Either one differing means the call that would be made is not the call that
     * was approved, so nothing is sent and the answer is `409 arguments_changed`.
     *
     * The signature is then written and verified against the recomputed hash — not against the hash stored beside
     * it, which would make the check circular.
     */
    async approve(companyId: string, id: string, by: Actor, body: ToolActionApprove): Promise<ToolActionRequest> {
      if (!box || !deps.instanceKey) throw new DomainError("secrets_unavailable", 503, "This instance has no secrets key, so an approval cannot be signed");
      const instanceKey = deps.instanceKey;
      const prepared = await db.transaction(async (tx) => {
        const row = await repo.lockActionRequest(tx, companyId, id);
        if (!row) throw new NotFoundError("No such request", { toolActionRequestId: id });
        if (row.status !== "pending") throw new ConflictError(`This was already ${row.status}`, { status: row.status });
        if (row.expiresAt.getTime() <= Date.now()) throw new ConflictError("This call is too old to make now", { status: "expired" });
        if (!row.sealedArguments) throw new ConflictError("The arguments of this call are gone, so it cannot be made", { status: row.status });
        const invocation = await findInvocation(tx, companyId, row.invocationId);
        if (!invocation) throw new NotFoundError("The call this request was for is gone", { toolActionRequestId: id });
        const args = JSON.parse(box.open(row.sealedArguments, aad(row.id))) as Record<string, unknown>;
        // Recomputed from the arguments that are about to be sent, against both records of what was approved.
        const hash = canonicalArgumentsHash(args);
        const signature = sign(instanceKey, hash);
        if (hash !== row.canonicalArgumentsHash || hash !== invocation.row.argumentsHash || !verify(instanceKey, hash, signature)) {
          throw new DomainError("arguments_changed", 409, sentences.argumentsChanged(), { toolActionRequestId: id });
        }
        await repo.updateActionRequest(tx, row.id, { status: "approved", signature, decidedAt: new Date() });
        return { row, args, signature };
      });

      const v = (await repo.findActionRequest(db, companyId, id))!;
      const result = await deps.toolInvocations.executeApproved(companyId, prepared.row.invocationId, prepared.args);
      await settle(companyId, prepared.row, v, result.status === "ok" ? "executed" : "failed", by, "approved", result.status === "ok" ? null : result.message);
      await audit({ companyId, type: "approval_resolved", outcome: "success", by, connectionId: v.connectionId, toolName: v.toolName, invocationId: prepared.row.invocationId, details: { toolActionRequestId: id, result: result.status } });

      // "Don't ask me again" is a rule, not an exception: it is this agent, this connection and this tool name,
      // pinned to the shape the tool has now. Anything wider would widen what the agent may do without asking.
      // A yes to a guardrail 3 hold never remembers, even when ticked. A yes to a guardrail 6 hold remembers only
      // when the rule alone asked. When a policy also asks, the person's tick decides, so the policy keeps asking.
      const held = await ruleOf(companyId, v);
      const remember = held.act === "delete_outside" ? false : held.act === "new_kind_of_act" && held.changedDecision ? true : body.rememberForThisTool === true;
      if (remember && v.agentId && v.connectionId && v.upstreamToolName) {
        const selector: ToolSelector = { agentId: v.agentId, connectionId: v.connectionId, toolName: v.upstreamToolName };
        const agent = await findAgent(db, companyId, v.agentId);
        const policy = await deps.toolPolicies.remember(companyId, {
          name: `${agent?.name ?? "An agent"} · ${v.toolName}`,
          selector,
          // The shape the operator actually said yes to, as the approval recorded it. When the tool changes, the
          // rule stops applying and the next call asks again.
          versionHash: await pinnedVersionHash(companyId, v),
          sourceActionRequestId: id,
          by,
        });
        await audit({ companyId, type: "trust_rule_created", outcome: "success", by, connectionId: v.connectionId, toolName: v.upstreamToolName, invocationId: prepared.row.invocationId, details: { policyId: policy.id, toolActionRequestId: id } });
      }
      return view((await repo.findActionRequest(db, companyId, id))!);
    },

    /** No, and the agent is told so it stops waiting. Nothing is ever sent, and the sealed arguments go with it. */
    async reject(companyId: string, id: string, by: Actor): Promise<ToolActionRequest> {
      const row = await db.transaction(async (tx) => {
        const locked = await repo.lockActionRequest(tx, companyId, id);
        if (!locked) throw new NotFoundError("No such request", { toolActionRequestId: id });
        if (locked.status !== "pending") throw new ConflictError(`This was already ${locked.status}`, { status: locked.status });
        // Claimed inside the lock: the row stops being pending before the lock is let go, so a reject arriving
        // from the inbox and one from the Approvals page cannot both decide it.
        await repo.updateActionRequest(tx, locked.id, { status: "rejected", decidedAt: new Date() });
        return locked;
      });
      const v = (await repo.findActionRequest(db, companyId, id))!;
      await settle(companyId, row, v, "rejected", by, "rejected");
      await audit({ companyId, type: "approval_resolved", outcome: "denied", by, connectionId: v.connectionId, toolName: v.toolName, invocationId: row.invocationId, details: { toolActionRequestId: id, result: "rejected" } });
      await updateInvocation(db, companyId, row.invocationId, { status: "denied", errorCode: "approval_rejected", completedAt: new Date() });
      return view((await repo.findActionRequest(db, companyId, id))!);
    },

    /**
     * The other door: the operator decided from the Approvals page rather than the inbox row. It has to reach
     * exactly the same place, so it finds the request behind the approval and goes through the same two methods.
     */
    async decideFromApproval(companyId: string, approvalId: string, next: "approved" | "rejected", by: Actor, body: ToolActionApprove): Promise<void> {
      const v = await repo.findActionRequestByApproval(db, companyId, approvalId);
      if (!v) throw new NotFoundError("No call is waiting on this approval", { approvalId });
      if (next === "approved") await service.approve(companyId, v.row.id, by, body);
      else await service.reject(companyId, v.row.id, by);
    },

    /**
     * Task 3.16: the request door. A person approved or refused the `approve` request a held call made. It
     * reaches the same two methods, so the signature check, the call and the trust rule are the same.
     */
    async decide(companyId: string, toolActionRequestId: string, next: "approved" | "rejected", by: Actor, body: ToolActionApprove): Promise<void> {
      if (next === "approved") await service.approve(companyId, toolActionRequestId, by, body);
      else await service.reject(companyId, toolActionRequestId, by);
    },

    /**
     * The `tool-request-expiry` phase. A call nobody approved within a day is not a question anyone still owes an
     * answer to, so the sentence goes with it and the sealed arguments are destroyed unopened.
     */
    async expireDue(now: Date): Promise<number> {
      const due = await repo.listDueActionRequests(db, now);
      for (const row of due) {
        const locked = await db.transaction(async (tx) => {
          const current = await repo.lockActionRequest(tx, row.companyId, row.id);
          if (!current || current.status !== "pending") return null;
          // Claimed inside the lock, so a sweep and a late approval cannot both decide the same row.
          await repo.updateActionRequest(tx, current.id, { status: "expired", decidedAt: now });
          return current;
        });
        if (!locked) continue;
        const v = (await repo.findActionRequest(db, row.companyId, row.id))!;
        await settle(row.companyId, locked, v, "expired", null, "cancelled");
        await updateInvocation(db, row.companyId, locked.invocationId, { status: "denied", errorCode: "approval_expired", completedAt: now });
      }
      if (due.length > 0) deps.log.info("expired tool approval questions", { expired: due.length });
      return due.length;
    },
  };

  /**
   * What `open` above recorded about the call: on the request since Task 3.16, on the approval before it.
   * Task 3.18 drops the approval branch with the table.
   */
  async function recordOf(companyId: string, v: repo.ToolActionRequestView): Promise<Record<string, unknown> | null> {
    const request = await findRequestOfToolAction(db, companyId, v.row.id);
    if (request) return ((request.payload as unknown as ApprovePayload).call as unknown as Record<string, unknown> | undefined) ?? null;
    const approval = v.row.approvalId ? await findApproval(db, companyId, v.row.approvalId) : null;
    return approval?.payload ?? null;
  }

  /** The rule that held the call, as `open` above recorded it. `act` is null when no rule held it. */
  async function ruleOf(companyId: string, v: repo.ToolActionRequestView): Promise<{ act: string | null; changedDecision: boolean }> {
    const record = await recordOf(companyId, v);
    const act = record?.ruleAct;
    return { act: typeof act === "string" ? act : null, changedDecision: record?.ruleChangedDecision === true };
  }

  /** The tool's shape as it was when the operator was asked, recorded by `open` above. */
  async function pinnedVersionHash(companyId: string, v: repo.ToolActionRequestView): Promise<string> {
    const pinned = (await recordOf(companyId, v))?.versionHash;
    return typeof pinned === "string" ? pinned : "";
  }

  /** The team the calling agent works in, by name. An agent on no team works for the organization. */
  async function teamNameOf(tx: Executor, companyId: string, agentId: string): Promise<string> {
    const [row] = await tx
      .select({ name: teams.name })
      .from(agents)
      .innerJoin(teams, eq(teams.id, agents.teamId))
      .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)))
      .limit(1);
    if (row) return row.name;
    return (await findCompanyById(tx, companyId))?.name ?? "the organization";
  }

  return service;
}

export type ToolActionRequestService = ReturnType<typeof createToolActionRequestService>;
