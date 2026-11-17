import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { businessFunctions, newId, type Database, type Executor } from "@hindsight-os/db";
import { ARGUMENT_PREVIEW_CHARS, heldRequestFacts, heldRequestTitle, toolDisplayName, type Actor, type ApprovePayload, type ToolActionApprove, type ToolActionRequest, type ToolSelector } from "@hindsight-os/shared";
import { createSecretBox, type SecretBox } from "../crypto/secret-box";
import { canonicalArgumentsHash } from "../crypto/tool-hashes";
import { ConflictError, DomainError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { holdScopeOfCall, scopeOfCall } from "../repos/function-of-task";
import { findRequestOfToolAction } from "../repos/interactions";
import { listAllowingRules } from "../repos/rules";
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
import type { RuleService } from "./rules";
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
  governance: Pick<GovernanceBlockers, "register" | "release" | "recompute">;
  /**
   * Task 3.16: a held call waits on an `approve` request, on a task of its own. The request records the decision
   * this service makes, so the person reads one store.
   */
  requests: Pick<InteractionService, "requestOnNewTaskWithin" | "settleHeldCallWithin">;
  /** Where a remembered permission goes, and the only place a `trust_rule` is ever written. */
  toolPolicies: Pick<ToolPoliciesService, "remember" | "decide">;
  /** Steps 4–6 of the call, the same ones an allowed call runs through. */
  toolInvocations: Pick<ToolInvocationsService, "executeApproved">;
  /** Where "approve and stop asking for this tool" writes the person's allow rule. */
  rules: Pick<RuleService, "createWithin">;
}

/** The answer to `allowTool` on a call that a tool setting asks about. An allow rule cannot pass that call. */
const TOOL_SETTING_ASKS = "A tool setting asks first. Change it in Tools.";
/** The answer to `allowTool` on a request whose payload records no tool call. */
export const NO_TOOL_CALL = "This request holds no tool call, so it cannot allow a tool.";
/** The answer to `allowTool` on a Composio call whose tools the server cannot read. No allow rule can pass it. */
export const TOOLS_NOT_READABLE = "The server cannot read which tools this call runs, so it cannot allow them.";
/** The answer to `allowConnection` on a call that names its tools. Allow each tool, so the rule is no wider than the call. */
export const TOOLS_ARE_NAMED = "This call names the tools it runs. Allow those tools, so the rule allows no other tool of the connection.";
/** The 400 for an allow on a team that has no function now. A rule for every team would reach other teams. */
export const TEAM_HAS_NO_FUNCTION = "This team has no business function, so the tool cannot be allowed for it.";

/**
 * Part E2: true when a tool name may go into an offer. A Composio execute call names its tools in the agent's
 * arguments, so the offer keeps only a slug of at most 200 characters: letters, digits, `_`, `-`, `.` and `:`.
 */
export const offerableToolName = (name: string): boolean => name.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(name);

/** The allow rules a yes with `allowTool` writes: one for each tool name the next call must match. */
interface AllowPlan {
  /** One rule for each function of the call's scope. Null alone when the server knows no function. */
  businessFunctionIds: Array<string | null>;
  /** A null tool name is a rule for every tool of the connection. */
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
  const audit = (input: { companyId: string; type: "approval_resolved" | "trust_rule_created" | "allow_rule_created"; outcome: "success" | "denied"; by: Actor; connectionId: string | null; toolName: string; invocationId: string | null; details: Record<string, unknown> }) =>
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
        const scope = input.rule ? { businessFunctionId: input.rule.businessFunctionId } : await scopeOfCall(tx, input.companyId, { agentId: input.agentId, taskId: input.taskId });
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
            scopeKey: input.rule?.scopeKey ?? null,
            ...(input.rule ? { scopeFunctionIds: input.rule.functionIds } : {}),
            ruleChangedDecision: input.rule?.changedDecision ?? false,
            ...(input.rule ? { personAllowed: input.rule.personAllowed } : {}),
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
        const made = await deps.requests.requestOnNewTaskWithin(tx, input.companyId, { title: payload.title, description: payload.detail ?? "", businessFunctionId: scope.businessFunctionId }, payload, { kind: "agent", id: input.agentId });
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
    async approve(companyId: string, id: string, by: Actor, body: ToolActionApprove & { note?: string }): Promise<ToolActionRequest> {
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
        // The allow rules are read before the call runs, so a refusal sends nothing.
        const allow = body.allowTool || body.allowConnection ? await allowPlanOf(tx, companyId, row.id, args, body.allowConnection) : null;
        await repo.updateActionRequest(tx, row.id, { status: "approved", signature, decidedAt: new Date() });
        return { row, args, signature, allow };
      });

      const v = (await repo.findActionRequest(db, companyId, id))!;
      const result = await deps.toolInvocations.executeApproved(companyId, prepared.row.invocationId, prepared.args);
      // A rule change that released the call carries a note. The request, the timeline and the audit say so.
      const released = body.note !== undefined;
      await settle(companyId, prepared.row, v, result.status === "ok" ? "executed" : "failed", by, result.status === "ok" ? null : result.message, released ? (body.note ?? null) : null, prepared.allow !== null);
      await audit({ companyId, type: "approval_resolved", outcome: "success", by, connectionId: v.connectionId, toolName: v.toolName, invocationId: prepared.row.invocationId, details: { toolActionRequestId: id, result: result.status, ...(released ? { releasedByRule: true, note: body.note } : {}) } });

      // "Approve and stop asking for this tool": the person's allow rule for the team. It is written even when the
      // call failed upstream, because the person said yes to the tool. It wins over a remembered permission.
      // All the rules go in one transaction. The call already ran, so a failure here is logged and the yes stands.
      if (prepared.allow) {
        const plan = prepared.allow;
        try {
          const written = await db.transaction(async (tx) => {
            const made: Array<{ ruleId: string; connectionId: string; toolName: string | null }> = [];
            for (const businessFunctionId of plan.businessFunctionIds) {
              for (const allowed of plan.rules) {
                // An active rule already lets the tool through on this function, so a second one adds nothing.
                // It may be wider: a rule for every connection or every tool of the application matches too.
                if ((await listAllowingRules(tx, companyId, businessFunctionId === null ? [] : [businessFunctionId], allowed.tool)).length > 0) continue;
                const rule = await deps.rules.createWithin(tx, companyId, { businessFunctionId, text: allowed.text, reason: null, effect: "allow", tool: allowed.tool, act: null, setting: null, source: "person", status: "active" }, by);
                made.push({ ruleId: rule.id, connectionId: allowed.tool.connectionId, toolName: allowed.tool.toolName });
              }
            }
            return made;
          });
          for (const made of written) {
            await audit({ companyId, type: "allow_rule_created", outcome: "success", by, connectionId: made.connectionId, toolName: made.toolName ?? v.toolName, invocationId: prepared.row.invocationId, details: { ruleId: made.ruleId, toolActionRequestId: id } });
          }
        } catch (err) {
          deps.log.error("the allow rules of an approved call were not written", { companyId, toolActionRequestId: id, error: err instanceof Error ? err.message : String(err) });
        }
        return view((await repo.findActionRequest(db, companyId, id))!);
      }

      // "Don't ask me again" is a rule, not an exception: it is this agent, this connection and this tool name,
      // pinned to the shape the tool has now. Anything wider would widen what the agent may do without asking.
      // A yes to a guardrail 3 hold writes no trust policy, even when ticked: a trust policy does not pass that hold.
      // "Approve and stop asking for this tool" above writes the allow rule that does. The yes still counts on the rule.
      // A yes to a guardrail 6 hold remembers only when the rule alone asked. When a policy also asks, the person's
      // tick decides, so the policy keeps asking.
      // A release by a rule change is no person's yes, so it remembers nothing.
      if (by.kind === "system") return view((await repo.findActionRequest(db, companyId, id))!);
      const held = await ruleOf(companyId, v);
      const remember = held.act === "delete_outside" ? false : held.act === "new_kind_of_act" && held.changedDecision ? true : body.rememberForThisTool === true;
      if (remember && v.agentId && v.connectionId && v.upstreamToolName) {
        const selector: ToolSelector = { agentId: v.agentId, connectionId: v.connectionId, toolName: v.upstreamToolName };
        const agent = await findAgent(db, companyId, v.agentId);
        const policy = await deps.toolPolicies.remember(companyId, {
          name: `${agent?.name ?? "An agent"} · ${toolDisplayName(v.toolName)}`,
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
    async reject(companyId: string, id: string, by: Actor, note: string | null = null): Promise<ToolActionRequest> {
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
      await settle(companyId, row, v, "rejected", by, note, note);
      await audit({ companyId, type: "approval_resolved", outcome: "denied", by, connectionId: v.connectionId, toolName: v.toolName, invocationId: row.invocationId, details: { toolActionRequestId: id, result: "rejected", ...(note !== null ? { releasedByRule: true, note } : {}) } });
      await updateInvocation(db, companyId, row.invocationId, { status: "denied", errorCode: "approval_rejected", completedAt: new Date() });
      return view((await repo.findActionRequest(db, companyId, id))!);
    },

    /**
     * Task 3.16: the request door. A person approved or refused the `approve` request a held call made. It
     * reaches the same two methods, so the signature check, the call and the trust rule are the same.
     */
    async decide(companyId: string, toolActionRequestId: string, next: "approved" | "rejected", by: Actor, body: ToolActionApprove & { note?: string }): Promise<void> {
      if (next === "approved") await service.approve(companyId, toolActionRequestId, by, body);
      else await service.reject(companyId, toolActionRequestId, by, body.note ?? null);
    },

    /**
     * A rule changed. Which rule holds this waiting call now, by the checks the call itself ran.
     *
     * The tool settings decide again first, with the settings as they are now. A setting that blocks the call refuses
     * it. The scope is read again by the rule the hold used. The arguments are opened, because an allow rule for a
     * Composio call matches the tools its arguments name. No rule and a setting that asks: the call keeps waiting.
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
      const { decision } = await deps.toolPolicies.decide(companyId, { agentId: call.agentId, catalogEntryId: call.catalogEntryId });
      if (decision.decision === "deny") return { kind: "blocked" };
      const args = JSON.parse(box.open(row.sealedArguments, aad(row.id))) as Record<string, unknown>;
      const hold = await holdsToolCall(tx, {
        companyId,
        scope: await holdScopeOfCall(tx, companyId, { agentId: call.agentId, taskId: row.taskId }, riskLevel),
        tool: { catalogEntryId: call.catalogEntryId, applicationKey: call.applicationKey ?? entry.applicationKey, connectionId: call.connectionId, toolName: entry.row.toolName, riskLevel },
        args,
        personAllowed: decision.reason === "policy_allow" || decision.reason === "trust_rule",
        place: placeOfRequest(payload, read?.readOnly ?? false),
        ...(read ? { ignore: read.ignoreRuleIds } : {}),
      });
      if (hold) return { kind: "rule", rule: { id: hold.ruleId, text: hold.text, act: hold.act }, samplePlace: hold.samplePlace };
      return decision.decision === "require_approval" ? { kind: "tool_setting" } : { kind: "none" };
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
   * The allow rules that make the same call pass `holdsToolCall` next time, or why a yes cannot write them. A direct
   * tool gets one rule for its own name. A Composio execute call gets one rule for each tool its arguments name. The
   * connection is the call's. `open` runs it to tell the card whether the allow works. The yes runs it again.
   */
  async function checkAllow(tx: Executor, companyId: string, payload: ApprovePayload | undefined, args: Record<string, unknown>, everyTool = false): Promise<{ ok: true; plan: AllowPlan } | { ok: false; error: DomainError }> {
    const call = payload?.call;
    // Only a call that a rule alone held can pass on an allow rule. A tool setting that asks keeps asking.
    if (!call) return { ok: false, error: new ValidationError(NO_TOOL_CALL) };
    if (call.ruleChangedDecision !== true) return { ok: false, error: new ValidationError(TOOL_SETTING_ASKS) };
    const entry = await findEntryWithApplication(tx, companyId, call.catalogEntryId);
    if (!entry) return { ok: false, error: new ConflictError("The tool of this call is gone from the catalog, so it cannot be allowed.") };
    const applicationKey = call.applicationKey ?? entry.applicationKey;
    const names = toolNamesAnAllowMustMatch(applicationKey, entry.row.toolName, args);
    // Only a rule for every tool of the connection passes a call whose tools the server cannot read.
    if (names.length === 0 && !everyTool) return { ok: false, error: new ValidationError(TOOLS_NOT_READABLE) };
    if (names.length > 0 && everyTool) return { ok: false, error: new ValidationError(TOOLS_ARE_NAMED) };
    const businessFunctionIds = await functionsOfScope(tx, companyId, call.scopeKey, call.scopeFunctionIds);
    if (businessFunctionIds === null) return { ok: false, error: new ValidationError(TEAM_HAS_NO_FUNCTION, { scopeKey: call.scopeKey }) };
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
  async function allowPlanOf(tx: Executor, companyId: string, actionRequestId: string, args: Record<string, unknown>, everyTool: boolean): Promise<AllowPlan> {
    const request = await findRequestOfToolAction(tx, companyId, actionRequestId);
    const checked = await checkAllow(tx, companyId, request?.payload as unknown as ApprovePayload | undefined, args, everyTool);
    if (!checked.ok) throw checked.error;
    return checked.plan;
  }

  /**
   * The functions an allow rule goes on. A function scope gives its function. A team scope gives each function of
   * the team, so the rule never reaches another team. An old payload with no list reads the team's functions now.
   * A team with no function now gives null, and the allow is refused. The organization scope gives `[null]`: the
   * server knows no function, so the rule is for every team.
   */
  async function functionsOfScope(tx: Executor, companyId: string, scopeKey: string | null, recorded: string[] | undefined): Promise<Array<string | null> | null> {
    if (scopeKey?.startsWith("function:")) return [scopeKey.slice("function:".length)];
    if (!scopeKey?.startsWith("team:")) return [null];
    if (recorded && recorded.length > 0) return recorded;
    const teamId = scopeKey.slice("team:".length);
    const rows = await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId))).orderBy(asc(businessFunctions.id));
    return rows.length === 0 ? null : rows.map((row) => row.id);
  }

  /** What `open` above recorded about the call, on the request it waits on. */
  async function recordOf(companyId: string, v: repo.ToolActionRequestView): Promise<Record<string, unknown> | null> {
    const request = await findRequestOfToolAction(db, companyId, v.row.id);
    return ((request?.payload as unknown as ApprovePayload | undefined)?.call as unknown as Record<string, unknown> | undefined) ?? null;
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

  return service;
}

export type ToolActionRequestService = ReturnType<typeof createToolActionRequestService>;
