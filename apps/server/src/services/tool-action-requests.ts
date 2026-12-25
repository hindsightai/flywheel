import { assertRequestAttemptOpenForSource, closeRequestAttemptForSource } from "../repos/request-threads";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { businessFunctions, newId, type Database, type Executor } from "@hindsightai/db";
import { ARGUMENT_PREVIEW_CHARS, SYSTEM_ACTOR, heldRequestFacts, heldRequestTitle, toolDisplayName, type Actor, type ApprovePayload, type ToolActionApprove, type ToolActionRequest, type ToolRiskLevel } from "@hindsightai/shared";
import { createSecretBox, type SecretBox } from "../crypto/secret-box";
import { canonicalArgumentsHash } from "../crypto/tool-hashes";
import { ConflictError, DomainError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { scopeOfCall } from "../repos/function-of-task";
import { findRequestOfToolAction, lockInteraction } from "../repos/interactions";
import { insertActivity } from "../repos/task-activity";
import { findTask } from "../repos/tasks";
import * as repo from "../repos/tool-action-requests";
import { insertAuditEvent } from "../repos/tool-audit-events";
import { findEntryWithApplication } from "../repos/tool-catalog-entries";
import { findInvocation, updateInvocation } from "../repos/tool-invocations";
import { composioToolLabel, toolNamesAnAllowMustMatch } from "./connection-reach";
import type { GovernanceBlockers } from "./governance-blockers";
import type { InteractionService } from "./interactions";
import { holdsToolCall, placeOfRequest } from "./rule-holds";
import type { HoldNow, HoldRead } from "./rule-release";
import { sentences } from "./sentences";
import { authorizeMutation } from "../auth/run-authority";
import type { OpenApprovalInput, ToolInvocationsService } from "./tool-invocations";
import { effectivePermission, permissionOfCall, permissionPolicies, type setPermission } from "./tool-permissions";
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
  governance: Pick<GovernanceBlockers, "register" | "release" | "recompute">;
  /**
   * Task 3.16: a held call waits on an `approve` request, on a task of its own. The request records the decision
   * this service makes, so the person reads one store.
   */
  requests: Pick<InteractionService, "governWithin" | "settleHeldCallWithin">;
  /** The decision a waiting call is read again with. */
  toolPolicies: Pick<ToolPoliciesService, "decide" | "counters">;
  /** Steps 4–6 of the call, the same ones an allowed call runs through. */
  toolInvocations: Pick<ToolInvocationsService, "executeApproved">;
  /** Where "Approve and allow this tool" and "Don't ask me again" write the person's Allow. */
  permissions: { setPermission: typeof setPermission };
}

/** The answer to `allowTool` on a call that a policy asks about. An Allow row does not pass that call. */
const TOOL_SETTING_ASKS = "A tool setting asks first. Change it in Tools.";
/** The answer to `allowTool` on a request whose payload records no tool call. */
export const NO_TOOL_CALL = "This request holds no tool call, so it cannot allow a tool.";
/** The answer to `allowTool` on a Composio call whose tools the server cannot read. No row of one tool can pass it. */
export const TOOLS_NOT_READABLE = "The server cannot read which tools this call runs, so it cannot allow them.";
/** The answer to `allowConnection` on a call that names its tools. Allow each tool, so the rule is no wider than the call. */
export const TOOLS_ARE_NAMED = "This call names the tools it runs. Allow those tools, so the rule allows no other tool of the connection.";
/** The 400 for an allow on a team that has no function now. A rule for every team would reach other teams. */
export const TEAM_HAS_NO_FUNCTION = "This team has no business function, so the tool cannot be allowed for it.";
/** The 400 for an allow on a call whose tool is Off now. An Off row wins over an Allow row, so the Allow would do nothing. */
export const TOOL_IS_OFF = "This tool is Off, so it cannot be allowed here. Change it in Tools.";
/** The 400 for an allow on a call whose function the server does not know. A row for every team would reach every team. */
export const NO_FUNCTION_KNOWN = "The server does not know which team this call works for, so the tool cannot be allowed. Set it in Tools.";

/**
 * Part E2: true when a tool name may go into an offer. A Composio execute call names its tools in the agent's
 * arguments, so the offer keeps only a slug of at most 200 characters: letters, digits, `_`, `-`, `.` and `:`.
 */
export const offerableToolName = (name: string): boolean => name.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(name);

/** The Allow rows a yes with `allowTool` writes: one for each tool name the next call must match. */
interface AllowPlan {
  /** One row for each function of the call's scope. A call whose function the server does not know gets no plan. */
  businessFunctionIds: string[];
  /**
   * A null tool name is a row for every tool of the connection. `text` says what the row allows. Part E2 keeps it
   * on the rule that held the call, for the rule's offer.
   */
  rules: Array<{ text: string; tool: { applicationKey: string; connectionId: string; toolName: string | null } }>;
}

/** A question with a deadline. A day, because a call the agent wanted yesterday is not worth making tomorrow. */
const TTL_MS = 24 * 60 * 60 * 1000;

/**
 * At most this many keys and this many characters per value on the card. The whole argument still goes out.
 *
 * A person reads code in full before a yes, so a value keeps 4,000 characters. Before 2026-11-06 it kept 500.
 */
const PREVIEW_KEYS = 20;
const PREVIEW_CHARS = ARGUMENT_PREVIEW_CHARS;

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

  async function lockDecisionSource(tx: Executor, companyId: string, id: string, shownAttemptId?: string | null) {
    const linked = await findRequestOfToolAction(tx, companyId, id);
    if (!linked) return null;
    const row = await lockInteraction(tx, companyId, linked.id);
    if (!row) return null;
    const source = { kind: "interaction", id: row.id };
    await assertRequestAttemptOpenForSource(tx, companyId, source, shownAttemptId);
    return source;
  }

  /**
   * The oldest call still waiting on this task, as one sentence the operator owes an answer to.
   *
   * The sentence names what the call does, from its approval: "Google Search Console: list sites", and not
   * `composio__COMPOSIO_MANAGE_CONNECTIONS`. A closed task waits on nobody, so it carries no sentence.
   */
  const provider = async (tx: Executor, companyId: string, taskId: string) => {
    const view = await repo.findPendingForTask(tx, companyId, taskId);
    if (!view) return null;
    const task = await findTask(tx, companyId, taskId);
    if (task?.status === "done" || task?.status === "cancelled") return null;
    const agent = view.agentId ? await findAgent(tx, companyId, view.agentId) : null;
    const request = await findRequestOfToolAction(tx, companyId, view.row.id);
    const label = (request?.payload as ApprovePayload | undefined)?.subject;
    const tool = label && label.kind === "tool_call" && label.label ? label.label : toolDisplayName(view.toolName);
    return { code: "tool_approval_pending" as const, params: { agent: agent?.name ?? "The agent", tool }, since: view.row.createdAt };
  };
  deps.governance.register(provider);

  const view = (v: repo.ToolActionRequestView): ToolActionRequest => repo.toToolActionRequest(v);

  /** One audit row for a decision about a call, with the operator as the actor. */
  const audit = (input: { companyId: string; type: "approval_resolved" | "permission_set"; outcome: "success" | "denied"; by: Actor; connectionId: string | null; toolName: string; invocationId: string | null; details: Record<string, unknown> }) =>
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
   * Mark the row, settle the request, stop asking, and tell the agent — the four things every decision does,
   * whichever way it went and whichever door it came through.
   */
  async function settle(
    companyId: string,
    row: repo.ToolActionRequestRow,
    v: repo.ToolActionRequestView,
    status: "executed" | "failed" | "rejected" | "expired",
    by: Actor | null,
    failure: string | null = null,
    note: string | null = null,
    allowsTool = false,
    result: string | null = null,
  ): Promise<void> {
    await db.transaction(async (tx) => {
      // Task 3.16: the request that holds the call records the same decision, and its task closes.
      await deps.requests.settleHeldCallWithin(tx, companyId, row.id, status, by, failure, note, allowsTool);
      // The sealed arguments go the moment the request stops being open: an approved call's arguments do not
      // outlive the call, and a rejected one's were never going anywhere.
      await repo.updateActionRequest(tx, row.id, { status, sealedArguments: null, decidedAt: new Date(), ...(status === "executed" || status === "failed" ? { executedAt: new Date() } : {}) });
      if (row.taskId) {
        await insertActivity(tx, {
          id: newId(),
          companyId,
          taskId: row.taskId,
          actorKind: by?.kind ?? null,
          actorId: by?.id ?? null,
          kind: "approval_decided",
          data: { ...(v.requestId ? { interactionId: v.requestId } : {}), toolName: v.toolName, status, ...(note !== null ? { note, releasedByRule: true } : {}) },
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
          requestedBy: by ?? SYSTEM_ACTOR,
          payload: { toolActionRequestId: row.id, invocationId: row.invocationId, status, toolName: v.toolName, ...(result !== null ? { result } : {}), ...(status === "rejected" && failure !== null ? { note: failure } : {}), ...(by?.kind === "system" ? { byRule: true } : {}) },
        });
      }
    });
  }

  const service = {
    provider,

    /**
     * Called by the invocation path when the decision is `require_approval`. In one transaction: the invocation
     * stops at `awaiting_approval`, the request records the hash the operator's yes will be worth and the preview
     * they will read, the arguments are sealed, and an `approve` request carries the call itself to Waiting on you.
     */
    async open(input: OpenApprovalInput): Promise<{ ok: true; task: { id: string; identifier: string } | null } | { ok: false; message: string }> {
      if (!box) {
        return { ok: false, message: "Approvals for tool calls are not configured on this instance: it has no secrets key, so an approval could not be signed." };
      }
      const id = newId();
      const preview = argumentsPreview(input.arguments);
      // The task the request waits on. The agent explains its call there.
      let heldTask: { id: string; identifier: string } | null = null;
      await db.transaction(async (tx) => {
        await authorizeMutation(tx, { kind: "agent", id: input.agentId, runId: input.runId ?? undefined },
          { companyId: input.companyId, taskIds: [input.taskId], standing: true });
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
        // The agent's own task says it waits on the call. The provider above writes that sentence.
        if (input.taskId) await deps.governance.recompute(tx, input.companyId, input.taskId);
        /*
         * Task 3.16: the call waits on an `approve` request, on a task of its own. The title says who wants what:
         * "Editor wants to run code in Composio".
         *
         * The task works for the call's function when the server knows it. The request is made after the action
         * request, so the agent's task already shows the tool sentence, which names the tool. A guardrail 6 request
         * that a person approves is the record that the team has done this act. `holdsToolCall` reads it.
         */
        const callScope = input.scope ?? (await scopeOfCall(tx, input.companyId, { agentId: input.agentId, taskId: input.taskId }));
        const scope = input.rule ? { businessFunctionId: input.rule.businessFunctionId } : callScope;
        const agentName = (await findAgent(tx, input.companyId, input.agentId))?.name ?? null;
        // The person reads what the call does. The tool's own name is the fallback.
        const what = input.label ?? toolDisplayName(input.name);
        const payload: ApprovePayload = {
          title: what,
          detail: input.rule ? `The rule says: ${input.rule.text}` : `${what} needs your approval before it runs.`,
          effect: { kind: "run_tool_call", toolActionRequestId: id },
          ...(input.rule ? { ruleId: input.rule.ruleId } : {}),
          ...(input.rule && input.rule.samplePlace !== null ? { samplePlace: input.rule.samplePlace } : {}),
          subject: { kind: "tool_call", toolName: input.name, ...(input.label ? { label: input.label } : {}), connectionName: input.connectionName, argumentsPreview: preview, riskLevel: input.riskLevel },
          call: {
            catalogEntryId: input.catalogEntryId,
            versionHash: input.versionHash,
            connectionId: input.connectionId,
            applicationKey: input.applicationKey,
            invocationId: input.invocationId,
            agentId: input.agentId,
            ruleAct: input.rule?.act ?? null,
            // Every hold records its scope, so a yes that allows the tool writes a row for the call's team only.
            scopeKey: input.rule?.scopeKey ?? callScope.key,
            scopeFunctionIds: input.rule?.functionIds ?? callScope.functionIds,
            ruleChangedDecision: input.rule?.changedDecision ?? false,
            ...(input.rule ? { personAllowed: input.rule.personAllowed } : {}),
            ...(input.permission ? { permission: { permission: input.permission.permission, source: input.permission.source, ...(input.permission.effect ? { effect: input.permission.effect } : {}) } } : {}),
          },
        };
        const facts = heldRequestFacts(payload);
        if (facts) payload.title = heldRequestTitle(facts, agentName);
        // The card offers "Approve and stop asking for this tool" only when the yes can write the rules.
        const allow = await checkAllow(tx, input.companyId, payload, input.arguments);
        payload.call = { ...payload.call!, canAllow: allow.ok, allowRuleCount: allow.ok ? allow.plan.rules.length * allow.plan.businessFunctionIds.length : 0, allowToolCount: allow.ok ? allow.plan.rules.length : 0 };
        // A call whose tools the server cannot read can pass only on a rule for every tool of the connection. The card offers it.
        const everyTool = allow.ok ? null : await checkAllow(tx, input.companyId, payload, input.arguments, true);
        payload.call = { ...payload.call, canAllowConnection: everyTool?.ok === true, allowConnectionRuleCount: everyTool?.ok ? everyTool.plan.businessFunctionIds.length : 0 };
        // Part E2: a call that runs one tool names the allow rule a yes can write. The rule offers it after clean yeses.
        const only = allow.ok && allow.plan.rules.length === 1 ? allow.plan.rules[0]! : null;
        if (only?.tool.toolName && offerableToolName(only.tool.toolName)) payload.call.allowTool = { tool: only.tool, text: only.text };
        // No run on the request: the decision on a held call wakes the agent from the call's own row, on the task the call was made from.
        const { interaction: made } = await deps.requests.governWithin(tx, input.companyId, {
          kind: "tool", open: null, businessFunctionId: scope.businessFunctionId, payload,
          actor: { kind: "agent", id: input.agentId }, runId: null,
        });
        const own = await findTask(tx, input.companyId, made.taskId);
        heldTask = own ? { id: own.id, identifier: own.identifier } : null;
        // Again, now that the request exists: the sentence names the call by the request's label.
        if (input.taskId) await deps.governance.recompute(tx, input.companyId, input.taskId);
      });
      deps.log.info("tool call waiting on the operator", { companyId: input.companyId, invocationId: input.invocationId, toolName: input.name });
      return { ok: true, task: heldTask };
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
    async approve(companyId: string, id: string, by: Actor, body: ToolActionApprove & { note?: string; shownAttemptId?: string | null }): Promise<ToolActionRequest> {
      if (!box || !deps.instanceKey) throw new DomainError("secrets_unavailable", 503, "This instance has no secrets key, so an approval cannot be signed");
      const instanceKey = deps.instanceKey;
      const prepared = await db.transaction(async (tx) => {
        const source = await lockDecisionSource(tx, companyId, id, body.shownAttemptId);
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
        // The Allow rows are planned before the call runs, so a refusal sends nothing.
        const allow = body.allowTool || body.allowConnection ? await allowPlanOf(tx, companyId, row.id, args, body.allowConnection) : null;
        await repo.updateActionRequest(tx, row.id, { status: "approved", signature, decidedAt: new Date() });
        if (source) await closeRequestAttemptForSource(tx, companyId, source, "accepted", "approved");
        return { row, args, signature, allow };
      });

      const v = (await repo.findActionRequest(db, companyId, id))!;
      const result = await deps.toolInvocations.executeApproved(companyId, prepared.row.invocationId, prepared.args);
      // A rule change that released the call carries a note. The request, the timeline and the audit say so.
      const released = body.note !== undefined;
      // The wake of the agent carries the answer of the call, cut at 4,000 characters.
      const answered = result.status === "ok" ? (typeof result.result === "string" ? result.result : JSON.stringify(result.result ?? "")) : result.message;
      await settle(companyId, prepared.row, v, result.status === "ok" ? "executed" : "failed", by, result.status === "ok" ? null : result.message, released ? (body.note ?? null) : null, prepared.allow !== null, answered.slice(0, 4000));
      await audit({ companyId, type: "approval_resolved", outcome: "success", by, connectionId: v.connectionId, toolName: v.toolName, invocationId: prepared.row.invocationId, details: { toolActionRequestId: id, result: result.status, ...(released ? { releasedByRule: true, note: body.note } : {}) } });

      // "Approve and allow this tool": the person's Allow for the call's team. It is written even when the call
      // failed upstream, because the person said yes to the tool. It writes no rule and no trust policy.
      // All the rows go in one transaction. The call already ran, so a failure here is logged and the yes stands.
      if (prepared.allow) {
        await writeAllow(companyId, id, prepared.row.invocationId, prepared.allow, by, v.toolName);
        return view((await repo.findActionRequest(db, companyId, id))!);
      }

      // "Don't ask me again" writes the same Allow row as "Approve and allow this tool", and no trust policy. Only
      // the person's tick writes it. A plain yes writes no row, so a later Ask me first of the person still asks.
      // An Allow row does not pass a policy that asks, so the policy keeps asking.
      // A release by a rule change is no person's yes, so it allows nothing.
      if (by.kind === "system") return view((await repo.findActionRequest(db, companyId, id))!);
      if (body.rememberForThisTool === true) {
        // A call whose tools the server cannot read, or whose function the server does not know, gives no plan.
        // Then nothing is written.
        const plan = await db.transaction((tx) => allowPlanOf(tx, companyId, prepared.row.id, prepared.args, false, true)).catch(() => null);
        if (plan) await writeAllow(companyId, id, prepared.row.invocationId, plan, by, v.toolName);
      }
      return view((await repo.findActionRequest(db, companyId, id))!);
    },

    /**
     * No, and the agent is told so it stops waiting. Nothing is ever sent, and the sealed arguments go with it.
     * `note` is the note of a rule change that refused the call. `reason` is what the person wrote with the no.
     * The wake of the agent carries the one that is given.
     */
    async reject(companyId: string, id: string, by: Actor, note: string | null = null, reason: string | null = null, shownAttemptId?: string | null): Promise<ToolActionRequest> {
      const row = await db.transaction(async (tx) => {
        const source = await lockDecisionSource(tx, companyId, id, shownAttemptId);
        const locked = await repo.lockActionRequest(tx, companyId, id);
        if (!locked) throw new NotFoundError("No such request", { toolActionRequestId: id });
        if (locked.status !== "pending") throw new ConflictError(`This was already ${locked.status}`, { status: locked.status });
        // Claimed inside the lock: the row stops being pending before the lock is let go, so a reject arriving
        // from the inbox and one from the Approvals page cannot both decide it.
        await repo.updateActionRequest(tx, locked.id, { status: "rejected", decidedAt: new Date() });
        if (source) await closeRequestAttemptForSource(tx, companyId, source, "refused", "rejected");
        return locked;
      });
      const v = (await repo.findActionRequest(db, companyId, id))!;
      await settle(companyId, row, v, "rejected", by, note ?? reason, note);
      await audit({ companyId, type: "approval_resolved", outcome: "denied", by, connectionId: v.connectionId, toolName: v.toolName, invocationId: row.invocationId, details: { toolActionRequestId: id, result: "rejected", ...(note !== null ? { releasedByRule: true, note } : {}) } });
      await updateInvocation(db, companyId, row.invocationId, { status: "denied", errorCode: "approval_rejected", completedAt: new Date() });
      return view((await repo.findActionRequest(db, companyId, id))!);
    },

    /**
     * Task 3.16: the request door. A person approved or refused the `approve` request a held call made. It
     * reaches the same two methods, so the signature check, the call and the Allow row are the same.
     */
    async decide(companyId: string, toolActionRequestId: string, next: "approved" | "rejected", by: Actor, body: ToolActionApprove & { note?: string; reason?: string; shownAttemptId?: string | null }): Promise<void> {
      if (next === "approved") await service.approve(companyId, toolActionRequestId, by, body);
      else await service.reject(companyId, toolActionRequestId, by, body.note ?? null, body.reason ?? null, body.shownAttemptId);
    },

    /**
     * A rule or a setting changed. What holds this waiting call now, by the checks the call itself ran, in the same
     * order. A policy that blocks the call, or a permission of Off, refuses it. A rate limit that is used up, a
     * permission of Ask me first, or a policy that asks, keeps it waiting. With Allow, a rule can still hold it. Else the call goes ahead. The
     * arguments are opened, because the permission of a Composio call is read for the tools its arguments name.
     */
    async holdNowWithin(tx: Executor, companyId: string, toolActionRequestId: string, read?: HoldRead): Promise<HoldNow> {
      // A read-only check takes no lock. It opens the sealed arguments in memory only.
      const row = read?.readOnly ? ((await repo.findActionRequest(tx, companyId, toolActionRequestId))?.row ?? null) : await repo.lockActionRequest(tx, companyId, toolActionRequestId);
      if (!row || row.status !== "pending" || !row.sealedArguments || !box) return { kind: "unknown" };
      const request = await findRequestOfToolAction(tx, companyId, row.id);
      const payload = request?.payload as unknown as ApprovePayload | undefined;
      const call = payload?.call;
      const riskLevel = payload?.subject?.kind === "tool_call" ? payload.subject.riskLevel : undefined;
      if (!call || !riskLevel) return { kind: "unknown" };
      const entry = await findEntryWithApplication(tx, companyId, call.catalogEntryId);
      if (!entry) return { kind: "unknown" };
      const applicationKey = call.applicationKey ?? entry.applicationKey;
      const target = { entry: { id: call.catalogEntryId, connectionId: call.connectionId, applicationKey, toolName: entry.row.toolName, riskLevel }, agent: { id: call.agentId } };
      // The counters as the call itself reads them, so a rate limit that is used up keeps the call waiting.
      const { counters } = await deps.toolPolicies.counters(companyId, target);
      const context = await deps.toolPolicies.decide(companyId, { agentId: call.agentId, catalogEntryId: call.catalogEntryId, counters });
      if (context.decision.decision === "deny") return { kind: "blocked" };
      if (context.decision.decision === "rate_limited") return { kind: "tool_setting" };
      const args = JSON.parse(box.open(row.sealedArguments, aad(row.id))) as Record<string, unknown>;
      const scope = await scopeOfCall(tx, companyId, { agentId: call.agentId, taskId: row.taskId });
      const gate = await permissionOfCall(tx, {
        companyId,
        functionIds: scope.functionIds,
        tool: { connectionId: call.connectionId, applicationKey, toolName: entry.row.toolName, storedRisk: entry.row.riskLevel as ToolRiskLevel, annotations: entry.row.annotations ?? null },
        args,
        policies: permissionPolicies(context.snapshot.policies, target),
      });
      if (gate.permission === "off") return { kind: "blocked" };
      if (gate.permission === "ask") return { kind: "tool_setting" };
      const hold = await holdsToolCall(tx, {
        companyId,
        scope,
        tool: { catalogEntryId: call.catalogEntryId, riskLevel },
        personAllowed: gate.effective.source !== "default",
        place: placeOfRequest(payload, read?.readOnly ?? false),
        ...(read ? { ignore: read.ignoreRuleIds } : {}),
      });
      if (hold) return { kind: "rule", rule: { id: hold.ruleId, text: hold.text, act: hold.act }, samplePlace: hold.samplePlace };
      return { kind: "none" };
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
        await settle(row.companyId, locked, v, "expired", null);
        await updateInvocation(db, row.companyId, locked.invocationId, { status: "denied", errorCode: "approval_expired", completedAt: now });
      }
      if (due.length > 0) deps.log.info("expired tool approval questions", { expired: due.length });
      return due.length;
    },
  };

  /**
   * The Allow rows that make the same call run next time, or why a yes cannot write them. A direct tool gets one row
   * for its own name. A Composio execute call gets one row for each tool its arguments name. The connection is the
   * call's. `open` runs it to tell the card whether the allow works. The yes runs it again.
   */
  async function checkAllow(tx: Executor, companyId: string, payload: ApprovePayload | undefined, args: Record<string, unknown>, everyTool = false, anyHold = false): Promise<{ ok: true; plan: AllowPlan } | { ok: false; error: DomainError }> {
    const call = payload?.call;
    // Only a call that its permission held, or that a rule alone held, runs on an Allow row. A policy that asks first
    // keeps asking, so the yes cannot stop it. "Don't ask me again" writes the row for any hold (`anyHold`).
    if (!call) return { ok: false, error: new ValidationError(NO_TOOL_CALL) };
    if (!anyHold && call.permission === undefined && call.ruleChangedDecision !== true) return { ok: false, error: new ValidationError(TOOL_SETTING_ASKS) };
    const entry = await findEntryWithApplication(tx, companyId, call.catalogEntryId);
    if (!entry) return { ok: false, error: new ConflictError("The tool of this call is gone from the catalog, so it cannot be allowed.") };
    const applicationKey = call.applicationKey ?? entry.applicationKey;
    const names = toolNamesAnAllowMustMatch(applicationKey, entry.row.toolName, args);
    // Only a rule for every tool of the connection passes a call whose tools the server cannot read.
    if (names.length === 0 && !everyTool) return { ok: false, error: new ValidationError(TOOLS_NOT_READABLE) };
    if (names.length > 0 && everyTool) return { ok: false, error: new ValidationError(TOOLS_ARE_NAMED) };
    const businessFunctionIds = await functionsOfScope(tx, companyId, call.scopeKey, call.scopeFunctionIds);
    if (businessFunctionIds === null) return { ok: false, error: new ValidationError(TEAM_HAS_NO_FUNCTION, { scopeKey: call.scopeKey }) };
    if (businessFunctionIds === "unknown") return { ok: false, error: new ValidationError(NO_FUNCTION_KNOWN, { scopeKey: call.scopeKey }) };
    const now = await effectivePermission(tx, { companyId, functionIds: businessFunctionIds, tool: { connectionId: call.connectionId, applicationKey, toolName: entry.row.toolName, storedRisk: entry.row.riskLevel as ToolRiskLevel, annotations: entry.row.annotations ?? null }, args });
    if (now.permission === "off") return { ok: false, error: new ValidationError(TOOL_IS_OFF) };
    // A person who presses "Approve and allow" wants the tool allowed, whatever the setting became after the card opened.
    const facts = heldRequestFacts(payload);
    const connectionName = facts?.kind === "tool_call" ? facts.connectionName : (payload?.subject?.kind === "tool_call" ? payload.subject.connectionName : "this connection");
    const runsCode = facts?.kind === "tool_call" && facts.runsCode;
    const labelOf = (name: string) => (name === entry.row.toolName ? toolDisplayName(name) : (composioToolLabel(name) ?? toolDisplayName(name)));
    if (everyTool) return { ok: true, plan: { businessFunctionIds, rules: [{ text: `The team may use every tool of ${connectionName} without asking.`, tool: { applicationKey, connectionId: call.connectionId, toolName: null } }] } };
    return {
      ok: true,
      plan: {
        businessFunctionIds,
        rules: names.map((toolName) => ({
          text: runsCode ? `The team may run code in ${connectionName} without asking.` : `The team may use ${labelOf(toolName)} in ${connectionName} without asking.`,
          tool: { applicationKey, connectionId: call.connectionId, toolName },
        })),
      },
    };
  }

  /** The plan of a yes with `allowTool`. A call the check refuses gets its sentence as the answer, and nothing runs. */
  async function allowPlanOf(tx: Executor, companyId: string, actionRequestId: string, args: Record<string, unknown>, everyTool: boolean, anyHold = false): Promise<AllowPlan> {
    const request = await findRequestOfToolAction(tx, companyId, actionRequestId);
    const checked = await checkAllow(tx, companyId, request?.payload as unknown as ApprovePayload | undefined, args, everyTool, anyHold);
    if (!checked.ok) throw checked.error;
    return checked.plan;
  }

  /**
   * Writes the person's Allow for each tool of the plan, in each function of the call's scope, in one transaction.
   * The call already ran, so a failure here is logged and the yes stands. Each row gets one audit row.
   */
  async function writeAllow(companyId: string, actionRequestId: string, invocationId: string, plan: AllowPlan, by: Actor, toolName: string): Promise<void> {
    try {
      const written = await db.transaction(async (tx) => {
        const made: Array<{ businessFunctionId: string; connectionId: string; toolName: string }> = [];
        for (const businessFunctionId of plan.businessFunctionIds) {
          for (const allowed of plan.rules) {
            const scope = { companyId, businessFunctionId, connectionId: allowed.tool.connectionId, toolName: allowed.tool.toolName ?? "*" };
            await deps.permissions.setPermission(tx, { ...scope, permission: "allow", setBy: { kind: "person", id: by.kind === "system" ? null : by.id } });
            made.push(scope);
          }
        }
        return made;
      });
      for (const made of written) {
        await audit({ companyId, type: "permission_set", outcome: "success", by, connectionId: made.connectionId, toolName: made.toolName === "*" ? toolName : made.toolName, invocationId, details: { permission: "allow", businessFunctionId: made.businessFunctionId, toolName: made.toolName, toolActionRequestId: actionRequestId } });
      }
    } catch (err) {
      deps.log.error("the Allow rows of an approved call were not written", { companyId, toolActionRequestId: actionRequestId, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * The functions an Allow row goes on. A function scope gives its function. A team scope gives each function of
   * the team, so the row never reaches another team. An old payload with no list reads the team's functions now.
   * A team with no function now gives null, and the allow is refused. The organization scope, or an old payload
   * with no scope, gives `"unknown"`: the server knows no function. A row for every team would widen one yes to the
   * whole organization, so the allow is refused there too.
   */
  async function functionsOfScope(tx: Executor, companyId: string, scopeKey: string | null, recorded: string[] | undefined): Promise<string[] | null | "unknown"> {
    if (scopeKey?.startsWith("function:")) return [scopeKey.slice("function:".length)];
    if (!scopeKey?.startsWith("team:")) return "unknown";
    if (recorded && recorded.length > 0) return recorded;
    const teamId = scopeKey.slice("team:".length);
    const rows = await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId))).orderBy(asc(businessFunctions.id));
    return rows.length === 0 ? null : rows.map((row) => row.id);
  }

  return service;
}

export type ToolActionRequestService = ReturnType<typeof createToolActionRequestService>;
