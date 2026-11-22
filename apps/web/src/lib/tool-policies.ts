import { toolDisplayName, type ToolPolicyType, type ToolRateWindowKind, type ToolRiskLevel, type ToolSelector } from "@hindsight-os/shared";

/**
 * The placeholders a rule's sentence needs. `risk` and `window` are returned as the stored value, not as English:
 * the component reads them back out of `tools.riskVerb.*` and `tools.window.*`, so the words stay in `en.json`
 * and this function stays pure and translatable. Everything else is already a name a person typed.
 */
export interface PolicySentenceParams {
  limit?: number;
  tool?: string;
  connection?: string;
  agent?: string;
  risk?: ToolRiskLevel;
  window?: ToolRateWindowKind;
}

/** A key under the `tools` namespace in `en.json`, with the params it needs. The twin of `renderBlockedSentence`. */
export interface PolicySentence {
  key: string;
  params: PolicySentenceParams;
}

/** The names the page already has to hand, so a selector's ids can read as the thing the operator named. */
export interface PolicyNames {
  connections?: Record<string, string> | undefined;
  agents?: Record<string, string> | undefined;
}

export interface DescribablePolicy {
  policyType: ToolPolicyType;
  selector: ToolSelector | Record<string, unknown>;
  config: Record<string, unknown>;
}

const str = (value: unknown): string | undefined => (typeof value === "string" && value.length > 0 ? value : undefined);

/**
 * One rule as one line of English, chosen the way a reader would: the most specific thing the rule names is the
 * thing the sentence is about. Tool beats connection beats agent beats effect, and a rule that names nothing says
 * so. A `rate_limit` reads from its config instead of its selector shape, and a remembered permission is a single
 * sentence whatever it matches — the operator gave a yes, not a selector.
 */
export function describePolicy(policy: DescribablePolicy, names: PolicyNames = {}): PolicySentence {
  const selector = policy.selector as Record<string, unknown>;
  const toolName = str(selector.toolName);
  const connectionId = str(selector.connectionId);
  const agentId = str(selector.agentId);
  const riskLevel = str(selector.riskLevel) as ToolRiskLevel | undefined;
  const connection = connectionId ? (names.connections?.[connectionId] ?? connectionId) : undefined;
  const agent = agentId ? (names.agents?.[agentId] ?? agentId) : undefined;

  if (policy.policyType === "trust_rule") return { key: "rule.trust_rule", params: {} };

  if (policy.policyType === "rate_limit") {
    const limit = Number(policy.config.limit ?? 0);
    const window = (str(policy.config.windowKind) ?? "minute") as ToolRateWindowKind;
    const shape = connection === undefined ? "any" : "connection";
    // No ICU plural (Conventions): "1 call" is its own key, and it does not repeat the limit it already states.
    const one = limit === 1;
    return { key: `rule.rate_limit.${shape}${one ? "One" : ""}`, params: { ...(one ? {} : { limit }), window, ...(connection === undefined ? {} : { connection }) } };
  }

  const prefix = `rule.${policy.policyType}`;
  if (toolName !== undefined) return { key: `${prefix}.tool`, params: { tool: toolDisplayName(toolName) } };
  if (connection !== undefined) return { key: `${prefix}.connection`, params: { connection } };
  // An allow must name an agent, so most allows name an agent and an effect. The sentence says both.
  if (agent !== undefined && riskLevel !== undefined) return { key: `${prefix}.agentRisk`, params: { agent, risk: riskLevel } };
  if (agent !== undefined) return { key: `${prefix}.agent`, params: { agent } };
  if (riskLevel !== undefined) return { key: `${prefix}.risk`, params: { risk: riskLevel } };
  return { key: `${prefix}.any`, params: {} };
}

/** The policy types that a tool's permission replaces when the policy names one tool or one connection. */
const PERMISSION_TYPES: readonly ToolPolicyType[] = ["allow", "block", "require_approval"];

/**
 * True when a policy is a limit: a rate limit, or a policy that does not name only one tool or one connection. The
 * server's `isOneToolPermission` reads the same shapes. A policy of one tool or one connection is that tool's
 * permission now. A trust rule is a yes that Task A6 turned into a permission. Both stay in the database, because
 * they give reach. The organization's Tools page does not list them.
 */
export function isLimit(policy: DescribablePolicy): boolean {
  if (policy.policyType === "trust_rule") return false;
  if (!PERMISSION_TYPES.includes(policy.policyType)) return true;
  const selector = policy.selector as Record<string, unknown>;
  if (str(selector.agentId) !== undefined || str(selector.riskLevel) !== undefined) return true;
  return str(selector.catalogEntryId) === undefined && str(selector.connectionId) === undefined;
}
