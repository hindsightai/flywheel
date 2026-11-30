import { newId, type Database } from "@hindsight-os/db";
import {
  decideToolAccess,
  matchesSelector,
  rateLimitCounter,
  TOOL_RATE_WINDOW_KINDS,
  ToolRateLimitConfig,
  type Actor,
  type ToolAccessDecision,
  type ToolAccessSnapshot,
  type ToolCallTarget,
  type ToolPolicy,
  type ToolPolicyCreate,
  type ToolPolicyTest,
  type ToolPolicyTestResult,
  type ToolPolicyType,
  type ToolRateWindowKind,
  type ToolRiskLevel,
  type ToolSelector,
} from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById } from "../repos/companies";
import { findEntryWithApplication } from "../repos/tool-catalog-entries";
import { findConnection } from "../repos/tool-connections";
import { insertAuditEvent } from "../repos/tool-audit-events";
import * as policies from "../repos/tool-policies";
import { consumeCounter, rateWindow, readCounts } from "../repos/tool-rate-limits";
import { scopeOfCall } from "../repos/function-of-task";
import { refusalOfCall, type ReachRefusal } from "./connection-reach";
import { isOneToolPermission, permissionOfCall, permissionPolicies } from "./tool-permissions";
import type { ToolProfilesService } from "./tool-profiles";
import type { TrustService } from "./trust";

export interface ToolPoliciesDeps {
  db: Database;
  log: Logger;
  /** The one question the policy layer asks of the profile layer: which profiles reach this agent. */
  toolProfiles: Pick<ToolProfilesService, "effectiveProfiles">;
  trust: Pick<TrustService, "get">;
}

export interface ToolPolicyPatchInput {
  name?: string | undefined;
  description?: string | undefined;
  enabled?: boolean | undefined;
  selector?: ToolSelector | undefined;
  config?: Record<string, unknown> | undefined;
}

/** What `consume` answers: the count after the increment, whether that spent the window, and when it reopens. */
export interface RateLimitVerdict {
  count: number;
  limited: boolean;
  resetAt: Date;
}

/**
 * One rate-limit rule as it applies to one call: the counter it reads, the window it reads it in, and the key the
 * decision's `counters` map holds it under. The invocation path reads these, decides, and only then spends them.
 */
export interface RateLimitTarget {
  policyId: string;
  counterKey: string;
  windowKind: ToolRateWindowKind;
  windowStartAt: Date;
  resetAt: Date;
  snapshotKey: string;
}

/** What a decision was made about, so the caller that asked for it does not load the row a second time. */
export interface ToolDecisionContext {
  decision: ToolAccessDecision;
  snapshot: ToolAccessSnapshot;
  connectionId: string;
  connectionName: string;
  applicationKey: string;
  /** The harness-facing name (`notion__search_pages`); the snapshot carries the upstream one. */
  name: string;
  /**
   * §5.3: false when the tool is out of the agent's reach. A Composio meta-tool that reads its arguments is true
   * here. The call checks it again with its arguments.
   */
  reachable: boolean;
  /** Why the tool is out of reach, or null. */
  refusal: ReachRefusal | null;
}

/**
 * Task A5: the 400 for a policy that allows, blocks or asks about one tool or one connection, and nothing else. That
 * is the tool's permission, and the Tools page sets it.
 */
export const ONE_TOOL_IS_A_PERMISSION = "A policy cannot allow, block or ask about one tool or one connection. Set the tool's permission on the Tools page.";

/**
 * The 400 for an allow that names no agent. `permissionPolicies` reads an allow only when it names an agent, so such
 * a policy changes no permission. A person who writes "allow deletes" would think that deletes run, and they would
 * still ask. A stored row keeps working as it did.
 */
export const ALLOW_NEEDS_AN_AGENT = "An allow must name an agent. To let every agent use a tool, set the tool to Allow on the Tools page.";

/** True when this policy is an allow that names no agent. */
function allowWithNoAgent(policyType: string, selector: ToolSelector): boolean {
  return policyType === "allow" && selector.agentId === undefined;
}

/** `isOneToolPermission` lives beside the permission, because the call path reads it too. */
export { isOneToolPermission };

/** `ToolPolicy.name` is 120 characters, and a duplicate appends at most `" (copy 9)"`. */
const NAME_MAX = 120;

export function createToolPoliciesService(deps: ToolPoliciesDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  async function requirePolicy(companyId: string, id: string): Promise<policies.ToolPolicyRow> {
    const row = await policies.findPolicy(db, companyId, id);
    if (!row) throw new NotFoundError("No such policy", { policyId: id });
    return row;
  }

  const view = (row: policies.ToolPolicyRow): ToolPolicy => ({
    id: row.id,
    companyId: row.companyId,
    name: row.name,
    description: row.description,
    policyType: row.policyType as ToolPolicyType,
    priority: row.priority,
    enabled: row.enabled,
    selector: row.selector as ToolSelector,
    config: row.config,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

  /**
   * A rate limit whose config does not parse is a rule that denies nothing, so the edit is refused with the same
   * schema the create is refused with. Nothing else has a required config: a block, an allow and an approval are
   * their type, and a trust rule's `versionHash` is written by the approval that made it, never by a patch.
   */
  function assertConfig(policyType: string, config: Record<string, unknown>): void {
    if (policyType !== "rate_limit") return;
    const parsed = ToolRateLimitConfig.safeParse(config);
    if (!parsed.success) {
      throw new ValidationError("Request validation failed", { fields: [{ path: "config", message: "A rate limit needs a limit, a window, and a scope" }] });
    }
  }

  /**
   * Where a new policy goes. `priority` is the operator's "roughly here"; this makes it a rank of its own, because
   * two rules at the same rank are two rules in no order at all and the decision would then depend on which row
   * Postgres happened to return first. After a reorder the ranks are 0…n-1, so the default 100 lands last.
   */
  function freeRank(requested: number, taken: readonly number[]): number {
    const used = new Set(taken);
    let rank = requested;
    while (used.has(rank)) rank += 1;
    return rank;
  }

  /**
   * The snapshot one call is decided on, loaded in the one shape `decideToolAccess` takes. Both the operator's
   * "what would happen" and the real invocation path come through here, so the answer the page gives and the answer
   * the call gets cannot drift: there is one loader and one decision.
   */
  async function snapshotFor(
    companyId: string,
    input: { agentId: string; catalogEntryId: string; counters?: Readonly<Record<string, number>> | undefined; now?: Date | undefined },
  ): Promise<Omit<ToolDecisionContext, "decision">> {
    const found = await findEntryWithApplication(db, companyId, input.catalogEntryId);
    if (!found) throw new NotFoundError("No such tool in this organization", { catalogEntryId: input.catalogEntryId });
    // `trust.get` 404s an agent that is not in this company, which is the answer the test endpoint should give too.
    const trust = await deps.trust.get(companyId, input.agentId);
    const [profiles, enabled] = await Promise.all([deps.toolProfiles.effectiveProfiles(companyId, input.agentId), policies.listEnabledPolicyInputs(db, companyId)]);
    const refusal = await refusalOfCall(db, companyId, input.agentId, { applicationKey: found.applicationKey, connectionId: found.row.connectionId, toolName: found.row.toolName });
    return {
      snapshot: {
        entry: {
          id: found.row.id,
          connectionId: found.row.connectionId,
          applicationKey: found.applicationKey,
          toolName: found.row.toolName,
          riskLevel: found.row.riskLevel as ToolAccessSnapshot["entry"]["riskLevel"],
          versionHash: found.row.versionHash,
          // A tool on a connection the operator turned off is not a tool anyone can call, and the decision reads
          // one field for "this is not available" — so a disabled connection reads as a disabled entry rather than
          // as a second fence somewhere else. `callableCatalog` drops the same rows for the same reason.
          status: found.connectionEnabled ? (found.row.status as ToolAccessSnapshot["entry"]["status"]) : "disabled",
        },
        agent: { id: input.agentId, preset: trust.preset, boundary: trust.boundary },
        policies: enabled,
        profiles,
        counters: input.counters ?? {},
        now: input.now ?? new Date(),
      },
      connectionId: found.row.connectionId,
      connectionName: found.connectionName,
      applicationKey: found.applicationKey,
      name: found.row.name,
      reachable: refusal === null,
      refusal,
    };
  }

  const service = {
    // ---- The rulebook ----

    async list(companyId: string): Promise<ToolPolicy[]> {
      await requireCompany(companyId);
      return (await policies.listPolicies(db, companyId)).map(view);
    },

    /** The remembered permissions on their own, so the operator can read what has been agreed to without the rest. */
    async trustRules(companyId: string): Promise<ToolPolicy[]> {
      await requireCompany(companyId);
      return (await policies.listPolicies(db, companyId, { policyType: "trust_rule" })).map(view);
    },

    async create(companyId: string, input: ToolPolicyCreate): Promise<ToolPolicy> {
      await requireCompany(companyId);
      assertConfig(input.policyType, input.config);
      if (isOneToolPermission(input.policyType, input.selector)) throw new ValidationError(ONE_TOOL_IS_A_PERMISSION, { field: "selector" });
      if (allowWithNoAgent(input.policyType, input.selector)) throw new ValidationError(ALLOW_NEEDS_AN_AGENT, { field: "selector" });
      const { names, priorities } = await policies.takenNamesAndPriorities(db, companyId);
      if (names.includes(input.name)) throw new ConflictError("This organization already has a rule with that name", { name: input.name });
      const row = await policies.insertPolicy(db, {
        id: newId(),
        companyId,
        name: input.name,
        description: input.description,
        policyType: input.policyType,
        priority: freeRank(input.priority, priorities),
        enabled: input.enabled,
        selector: input.selector,
        config: input.config,
      });
      deps.log.info("tool policy created", { companyId, policyId: row.id, policyType: row.policyType, priority: row.priority });
      return view(row);
    },

    async patch(companyId: string, id: string, patch: ToolPolicyPatchInput): Promise<ToolPolicy> {
      const current = await requirePolicy(companyId, id);
      if (patch.config !== undefined) assertConfig(current.policyType, patch.config);
      // A new selector, or a policy turned on again, may make the policy the permission of one tool.
      const changesWhatItDoes = patch.selector !== undefined || patch.enabled === true;
      if (changesWhatItDoes && isOneToolPermission(current.policyType, patch.selector ?? (current.selector as ToolSelector))) throw new ValidationError(ONE_TOOL_IS_A_PERMISSION, { field: "selector" });
      // A new selector only: a stored allow with no agent keeps working when the person turns it on again.
      if (patch.selector !== undefined && allowWithNoAgent(current.policyType, patch.selector)) throw new ValidationError(ALLOW_NEEDS_AN_AGENT, { field: "selector" });
      if (patch.name !== undefined && patch.name !== current.name) {
        if (await policies.findPolicyByName(db, companyId, patch.name)) throw new ConflictError("This organization already has a rule with that name", { name: patch.name });
      }
      const next: Partial<policies.NewToolPolicyRow> = {};
      if (patch.name !== undefined) next.name = patch.name;
      if (patch.description !== undefined) next.description = patch.description;
      if (patch.enabled !== undefined) next.enabled = patch.enabled;
      // Spread, not the value: `ToolSelector` is an interface, and an interface has no implicit index
      // signature to satisfy the jsonb column's `Record<string, unknown>`.
      if (patch.selector !== undefined) next.selector = { ...patch.selector };
      if (patch.config !== undefined) next.config = patch.config;
      const row = await policies.updatePolicy(db, companyId, id, next);
      if (!row) throw new NotFoundError("No such policy", { policyId: id });
      return view(row);
    },

    /**
     * A policy goes and its counters go with it (`tool_rate_limit_counters.policy_id` cascades). The invocation
     * history does not: `tool_invocations` records the decision it was given and the ids it was given it by, and a
     * rule that has since been deleted is still what happened.
     */
    async remove(companyId: string, id: string): Promise<void> {
      await requirePolicy(companyId, id);
      await policies.deletePolicy(db, companyId, id);
      deps.log.info("tool policy deleted", { companyId, policyId: id });
    },

    /**
     * A copy lands immediately after its source — or at the next free rank after that, so it never shares one —
     * and is as live as what it was copied from. There is no "now enable it" step to forget, and nothing decides
     * differently for having been copied: a duplicate matches exactly what its neighbour already matched, and the
     * reason to make one is to then edit it.
     */
    async duplicate(companyId: string, id: string): Promise<ToolPolicy> {
      const source = await requirePolicy(companyId, id);
      if (isOneToolPermission(source.policyType, source.selector as ToolSelector)) throw new ValidationError(ONE_TOOL_IS_A_PERMISSION, { field: "selector" });
      const { names, priorities } = await policies.takenNamesAndPriorities(db, companyId);
      const taken = new Set(names);
      const stem = source.name.slice(0, NAME_MAX - " (copy 9)".length);
      let name = `${stem} (copy)`;
      for (let n = 2; taken.has(name); n += 1) name = `${stem} (copy ${n})`;
      const row = await policies.insertPolicy(db, {
        id: newId(),
        companyId,
        name,
        description: source.description,
        policyType: source.policyType,
        priority: freeRank(source.priority + 1, priorities),
        enabled: source.enabled,
        selector: source.selector,
        config: source.config,
      });
      deps.log.info("tool policy duplicated", { companyId, from: id, to: row.id });
      return view(row);
    },

    /**
     * The whole order at once, or none of it. The list has to name every policy in the company exactly once: a
     * partial list would leave the rules it omitted at ranks that no longer mean anything, and "the order the
     * operator dragged" would be half of one order and half of another.
     */
    async reorder(companyId: string, policyIds: readonly string[]): Promise<ToolPolicy[]> {
      await requireCompany(companyId);
      const existing = await policies.listPolicies(db, companyId);
      const named = new Set(policyIds);
      if (named.size !== policyIds.length) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "policyIds", message: "Name each rule once" }] });
      }
      if (named.size !== existing.length || existing.some((row) => !named.has(row.id))) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "policyIds", message: "Name every rule in the order it should run" }] });
      }
      await db.transaction(async (tx) => {
        await policies.setPriorities(tx, companyId, policyIds);
      });
      deps.log.info("tool policies reordered", { companyId, count: policyIds.length });
      return (await policies.listPolicies(db, companyId)).map(view);
    },

    /** Taking back a remembered permission: the next call asks again. Only a trust rule can be revoked. */
    async revoke(companyId: string, id: string, by: Actor | null): Promise<void> {
      const row = await requirePolicy(companyId, id);
      if (row.policyType !== "trust_rule") {
        throw new ValidationError("Request validation failed", { fields: [{ path: "id", message: "Only a remembered permission is revoked; a rule is edited or removed" }] });
      }
      // A policy's selector is jsonb with no foreign key, so the connection it names may already be gone. The
      // audit row's `connection_id` does have one: resolve it first, or revoking a rule whose connection was
      // deleted would answer a 500 instead of taking the rule back.
      const named = typeof row.selector.connectionId === "string" ? row.selector.connectionId : null;
      const connectionId = named && (await findConnection(db, companyId, named)) ? named : null;
      await policies.deletePolicy(db, companyId, id);
      await insertAuditEvent(db, {
        id: newId(),
        companyId,
        type: "trust_rule_revoked",
        outcome: "success",
        ...(connectionId ? { connectionId } : {}),
        ...(typeof row.selector.toolName === "string" ? { toolName: row.selector.toolName } : {}),
        ...(by ? { actorKind: by.kind, actorId: by.id } : {}),
        details: { policyId: id, name: row.name, ...(named && !connectionId ? { connectionId: named } : {}) },
      });
      deps.log.info("tool trust rule revoked", { companyId, policyId: id });
    },

    // ---- The decision, and the question that does not make the call ----

    /**
     * The decision itself. Task 9's invocation path calls this with the counters it has already read, and the test
     * endpoint calls it with none — so the two cannot answer differently about the same tool, which is the whole
     * point of a "what would happen" button.
     */
    async decide(
      companyId: string,
      input: { agentId: string; catalogEntryId: string; counters?: Readonly<Record<string, number>> | undefined; now?: Date | undefined },
    ): Promise<ToolDecisionContext> {
      const context = await snapshotFor(companyId, input);
      // §5.3: a tool out of the agent's scope is refused before any profile or policy is read.
      if (!context.reachable) return { ...context, decision: { decision: "deny", reason: "connection_out_of_scope", policyIds: [], profileIds: [] } };
      return { ...context, decision: decideToolAccess(context.snapshot) };
    },

    /**
     * What would happen, asked without it happening. No counter is consumed, no invocation is written and no audit
     * event is recorded: a question is not a call. A rate limit therefore reads as "there is room", which is what
     * an empty `counters` map means to the decision.
     */
    async test(companyId: string, input: ToolPolicyTest): Promise<ToolPolicyTestResult> {
      const context = await service.decide(companyId, input);
      const found = await findEntryWithApplication(db, companyId, input.catalogEntryId);
      // Task A5: the tool's permission for the agent's team, read as the call reads it. No task, so the agent's team decides.
      const scope = await scopeOfCall(db, companyId, { agentId: input.agentId, taskId: null });
      const { entry } = context.snapshot;
      const target = { entry: { id: entry.id, connectionId: entry.connectionId, applicationKey: entry.applicationKey, toolName: entry.toolName, riskLevel: entry.riskLevel }, agent: { id: input.agentId } };
      const gate = await permissionOfCall(db, {
        companyId,
        functionIds: scope.functionIds,
        tool: { connectionId: entry.connectionId, applicationKey: entry.applicationKey, toolName: entry.toolName, storedRisk: entry.riskLevel as ToolRiskLevel, annotations: found?.row.annotations ?? null },
        args: input.arguments ?? {},
        policies: permissionPolicies(context.snapshot.policies, target),
      });
      return { ...context.decision, permission: gate.unreadable ? null : { permission: gate.permission, source: gate.effective.source } };
    },

    // ---- The counters ----

    /**
     * What every rate-limit rule that matches this call has already spent in its current window, in the shape
     * `decideToolAccess` reads, plus the targets to spend if the decision comes back `allow`. The invocation path
     * asks this *before* `decide` and spends nothing: a refusal must not cost the agent part of its allowance,
     * which is only possible because reading and consuming are two steps.
     *
     * Which rules match is decided by `matchesSelector` and which counter each reads by `rateLimitCounter`, both
     * imported from the same module the decision itself uses — so the counter this reads and the counter the
     * decision looks up can never be two different strings.
     */
    async counters(companyId: string, call: ToolCallTarget, now: Date = new Date()): Promise<{ counters: Record<string, number>; targets: RateLimitTarget[] }> {
      const enabled = await policies.listEnabledPolicyInputs(db, companyId);
      const targets: RateLimitTarget[] = enabled
        .filter((policy) => policy.type === "rate_limit" && policy.enabled && matchesSelector(policy.selector, call))
        .map((policy) => {
          const { counterKey, snapshotKey } = rateLimitCounter(policy, call);
          const windowKind = (TOOL_RATE_WINDOW_KINDS as readonly string[]).includes(String(policy.config.windowKind)) ? (policy.config.windowKind as ToolRateWindowKind) : "day";
          const { start, reset } = rateWindow(windowKind, now);
          return { policyId: policy.id, counterKey, windowKind, windowStartAt: start, resetAt: reset, snapshotKey };
        });
      const counts = await readCounts(db, companyId, targets);
      const counters: Record<string, number> = {};
      for (const target of targets) counters[target.snapshotKey] = counts[`${target.policyId}:${target.counterKey}`] ?? 0;
      return { counters, targets };
    },

    /**
     * Spend one unit of this policy's window. The increment and the read are one statement (see `consumeCounter`),
     * so two calls arriving together get 1 and 2 and never both get 1 — the limit is real under concurrency, not
     * approximately real.
     */
    async consume(companyId: string, policyId: string, counterKey: string, windowKind: ToolRateWindowKind, now: Date = new Date()): Promise<RateLimitVerdict> {
      const policy = await requirePolicy(companyId, policyId);
      const limit = Number(policy.config.limit ?? 0);
      const { start, reset } = rateWindow(windowKind, now);
      const count = await consumeCounter(db, { companyId, policyId, counterKey, windowKind, windowStartAt: start, resetAt: reset });
      return { count, limited: limit > 0 && count > limit, resetAt: reset };
    },
  };

  return service;
}

export type ToolPoliciesService = ReturnType<typeof createToolPoliciesService>;
