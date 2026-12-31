import type { ToolClassName, TrustPresetName } from "./claims";

export const TOOL_RISK_LEVELS = ["read", "write", "destructive"] as const;
export type ToolRiskLevel = (typeof TOOL_RISK_LEVELS)[number];

export const TOOL_POLICY_TYPES = ["allow", "block", "require_approval", "rate_limit", "trust_rule"] as const;
export type ToolPolicyType = (typeof TOOL_POLICY_TYPES)[number];

/** What a decision can be. */
export const TOOL_POLICY_DECISIONS = ["allow", "deny", "require_approval", "rate_limited"] as const;
export type ToolPolicyDecision = (typeof TOOL_POLICY_DECISIONS)[number];

export const TOOL_DECISION_REASONS = [
  "profile", "policy_allow", "trust_rule", "policy_block", "policy_approval", "tool_changed",
  "rate_limited", "no_profile", "tool_quarantined", "tool_class_not_allowed",
  // A rule of the team holds the call. Only the invocation path gives it, never `decideToolAccess`.
  "rule_hold",
  // The agent is not in the tool's scope, or the person turned the agent off for it. `decide` gives it for a direct
  // or Arcade tool, before `decideToolAccess`. The invocation path gives it for a Composio call.
  "connection_out_of_scope",
  // The tool's permission decides. Off refuses the call. Ask me first holds it. Only the invocation path gives them.
  "permission_off", "permission_ask",
  // The server cannot read which tools a Composio execute call runs, so no permission can be read for it.
  "unreadable_call",
] as const;
export type ToolDecisionReason = (typeof TOOL_DECISION_REASONS)[number];

export const TOOL_RATE_WINDOW_KINDS = ["minute", "hour", "day"] as const;
export type ToolRateWindowKind = (typeof TOOL_RATE_WINDOW_KINDS)[number];

/** Every selector field is optional and all present fields must match; `{}` matches everything. */
export interface ToolSelector {
  applicationKey?: string | undefined;
  connectionId?: string | undefined;
  catalogEntryId?: string | undefined;
  toolName?: string | undefined;
  riskLevel?: ToolRiskLevel | undefined;
  agentId?: string | undefined;
}

export interface ToolPolicyInput {
  id: string;
  type: ToolPolicyType;
  priority: number;
  enabled: boolean;
  selector: ToolSelector;
  /** `rate_limit`: `{ limit, windowKind, scope }`. `trust_rule`: `{ versionHash }`. Others: `{}`. */
  config: Record<string, unknown>;
}

export interface ToolProfileInput {
  id: string;
  defaultAction: "allow" | "deny";
  entries: ReadonlyArray<{ effect: "include" | "exclude"; selector: ToolSelector }>;
}

export interface ToolAccessSnapshot {
  entry: { id: string; connectionId: string; applicationKey: string; toolName: string; riskLevel: ToolRiskLevel; versionHash: string; status: "active" | "disabled" | "quarantined" | "removed" };
  agent: { id: string; preset: TrustPresetName; boundary: { allowedToolClasses: readonly ToolClassName[]; taskIds: readonly string[]; allowedSecretBindings: readonly string[] } | null };
  policies: readonly ToolPolicyInput[];
  /** Only the profiles bound to this agent (or the company), already resolved by the caller. */
  profiles: readonly ToolProfileInput[];
  /** `${policyId}:${scope}:${scopeId}` → the count already consumed in the current window. */
  counters: Readonly<Record<string, number>>;
  now: Date;
}

export interface ToolAccessDecision {
  decision: ToolPolicyDecision;
  reason: ToolDecisionReason;
  policyIds: string[];
  profileIds: string[];
}

/**
 * The three classes a reviewed agent's boundary can name, derived from the application and the effect so nobody has
 * to enter one (standing rule 2). An entry that maps to nothing is reachable by no reviewed agent, which is the
 * right answer while no sandbox exists: P4 adds `git` and `tests`, P5b adds `github`, and this function is why
 * neither needs a migration.
 */
export function toolClassOf(entry: { applicationKey: string; riskLevel: ToolRiskLevel }): ToolClassName | null {
  if (entry.applicationKey === "git" && entry.riskLevel === "read") return "git.read";
  if (entry.applicationKey === "github" && entry.riskLevel === "read") return "github.pr.read";
  if (entry.applicationKey === "tests") return "tests.local";
  return null;
}

/**
 * What effect a tool has. The server's own annotation wins; failing that, the verb in the name decides. This uses
 * one scale, and it is a guess the operator
 * can correct on the catalog row rather than a field they must fill in first.
 */
export const DELETE_VERBS = ["delete", "remove", "destroy", "drop", "purge", "revoke", "cancel", "uninstall"] as const;
export const WRITE_VERBS = ["create", "update", "insert", "add", "set", "post", "put", "patch", "send", "write", "upload", "publish", "move", "rename", "archive", "assign", "merge", "close", "start", "stop", "run", "execute", "invite"] as const;
/** Verbs of a tool that spends money. `toolEffect` reads them. */
export const SPEND_VERBS = ["buy", "purchase", "pay", "charge", "subscribe", "order", "checkout", "upgrade"] as const;
/** Verbs of a tool that publishes to people outside the organization. `toolEffect` reads them. */
export const PUBLISH_VERBS = ["publish", "post", "tweet", "share", "broadcast", "upload", "release"] as const;
/** Verbs of a tool that only reads. The risk of a Composio call and the title of a held call read them. */
export const READ_VERBS = ["list", "get", "fetch", "search", "read", "query", "retrieve", "find", "describe", "count", "lookup", "view", "explore"] as const;

/** A pattern that matches a tool name whose first word is one of the verbs. */
export const leadingVerb = (verbs: readonly string[]): RegExp => new RegExp(`^(${verbs.join("|")})([_-]|$)`, "i");

const DESTRUCTIVE = leadingVerb(DELETE_VERBS);
const WRITE = leadingVerb(WRITE_VERBS);

export function classifyRisk(tool: { name: string; billable?: boolean; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined }): ToolRiskLevel {
  if (tool.annotations?.destructiveHint === true) return "destructive";
  if (tool.billable) return "write";
  if (tool.annotations?.readOnlyHint === true) return "read";
  if (DESTRUCTIVE.test(tool.name)) return "destructive";
  if (WRITE.test(tool.name)) return "write";
  return "read";
}

/**
 * The part of a snapshot a selector and a counter key are computed from. `ToolAccessSnapshot` satisfies it
 * structurally; the narrower type exists so the invocation path can ask "which rules match this call?" without
 * having to invent a trust preset it does not need.
 */
export interface ToolCallTarget {
  entry: Pick<ToolAccessSnapshot["entry"], "id" | "connectionId" | "applicationKey" | "toolName" | "riskLevel">;
  agent: { id: string };
}

/**
 * Whether one selector matches the call a snapshot describes. Exported because the invocation path has to know
 * *which* rate-limit rules apply before it spends any of their windows, and a second implementation of "does this
 * rule match?" would be a second answer to the question the decision below asks.
 */
export const matchesSelector = (selector: ToolSelector, s: ToolCallTarget): boolean =>
  (selector.applicationKey === undefined || selector.applicationKey === s.entry.applicationKey)
  && (selector.connectionId === undefined || selector.connectionId === s.entry.connectionId)
  && (selector.catalogEntryId === undefined || selector.catalogEntryId === s.entry.id)
  && (selector.toolName === undefined || selector.toolName === s.entry.toolName)
  && (selector.riskLevel === undefined || selector.riskLevel === s.entry.riskLevel)
  && (selector.agentId === undefined || selector.agentId === s.agent.id);

/**
 * Which counter one rate-limit rule reads for this call. `counterKey` is what the stored row is keyed by and
 * `snapshotKey` is what `ToolAccessSnapshot.counters` is keyed by — one function so the value the invocation path
 * increments and the value the decision reads can never be two different strings.
 */
export function rateLimitCounter(policy: ToolPolicyInput, s: ToolCallTarget): { scope: string; scopeId: string; counterKey: string; snapshotKey: string } {
  const scope = String(policy.config.scope ?? "agent");
  const scopeId = scope === "agent" ? s.agent.id : scope === "connection" ? s.entry.connectionId : "company";
  return { scope, scopeId, counterKey: `${scope}:${scopeId}`, snapshotKey: `${policy.id}:${scope}:${scopeId}` };
}

const rateKey = (policy: ToolPolicyInput, s: ToolAccessSnapshot): string => rateLimitCounter(policy, s).snapshotKey;

const at = (decision: ToolPolicyDecision, reason: ToolDecisionReason, policyIds: string[], profileIds: string[]): ToolAccessDecision => ({ decision, reason, policyIds, profileIds });

/**
 * The single decision. Pure, so the service loads rows and this answers without a database, exactly as
 * `decideAdmission` does for the scheduler. The last line is `deny`: nothing is permitted that was not permitted
 * by something named.
 */
export function decideToolAccess(s: ToolAccessSnapshot): ToolAccessDecision {
  if (s.entry.status !== "active") return at("deny", "tool_quarantined", [], []);

  // The reviewed-agent fence comes before every allow, so no profile, policy or remembered rule can open it.
  if (s.agent.preset === "low_trust_review") {
    const cls = toolClassOf(s.entry);
    const allowed = s.agent.boundary?.allowedToolClasses ?? [];
    if (cls === null || !allowed.includes(cls)) return at("deny", "tool_class_not_allowed", [], []);
  }

  const profileIds = s.profiles.map((p) => p.id);
  const ordered = [...s.policies].filter((p) => p.enabled && matchesSelector(p.selector, s)).sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1));
  const explicitBlock = ordered.find((p) => p.type === "block") ?? null;

  for (const policy of ordered) {
    if (policy.type === "block") return at("deny", "policy_block", [policy.id], profileIds);
    if (policy.type === "rate_limit") {
      const limit = Number(policy.config.limit ?? 0);
      if (limit > 0 && (s.counters[rateKey(policy, s)] ?? 0) >= limit) return at("rate_limited", "rate_limited", [policy.id], profileIds);
      continue; // room left in the window: this policy has nothing further to say
    }
    if (policy.type === "trust_rule") {
      // A remembered permission never overrides an explicit block, and never survives the tool changing shape.
      if (explicitBlock) return at("deny", "policy_block", [explicitBlock.id], profileIds);
      if (policy.config.versionHash !== s.entry.versionHash) return at("require_approval", "tool_changed", [policy.id], profileIds);
      return at("allow", "trust_rule", [policy.id], profileIds);
    }
    if (policy.type === "require_approval") return at("require_approval", "policy_approval", [policy.id], profileIds);
    if (policy.type === "allow") return at("allow", "policy_allow", [policy.id], profileIds);
  }

  // An exclude always beats an include, and it does so across every profile bound to the agent — otherwise a
  // profile whose default is allow would quietly undo the one the operator wrote the exclusion into, and "deny this
  // tool to this agent" would depend on which profile happened to be consulted first.
  const excluded = s.profiles.some((p) => p.entries.some((e) => e.effect === "exclude" && matchesSelector(e.selector, s)));
  if (!excluded) {
    for (const profile of s.profiles) {
      if (profile.defaultAction === "allow" || profile.entries.some((e) => e.effect === "include" && matchesSelector(e.selector, s))) return at("allow", "profile", [], [profile.id]);
    }
  }

  return at("deny", "no_profile", [], profileIds);
}

/**
 * The one canonicalisation in P5a: object keys sorted at every depth, so a re-ordered body stringifies the same.
 * Exported, because the two sha256 hashes that matter (`canonicalArgumentsHash` over a call's arguments,
 * `toolVersionHash` over a catalog entry) are computed in `apps/server/src/crypto/tool-hashes.ts` and must
 * canonicalise with exactly this function. Pure JS: no node builtin, so this file stays importable by the web.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}
