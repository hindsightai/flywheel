/**
 * The inventory's claim namespace (C4). A claim names one class of agent action. The server route is the
 * single enforcement point: `effectiveClaims(agent.permissions)` capped by the key's `claims` (`["*"]` = no cap).
 */
export const CLAIMS = [
  "api:call",
  "api:discover",
  "cases:read",
  "cases:write",
  "company:admin",
  "delegation:agents:create",
  "delegation:tasks:assign",
  "delegation:tasks:create",
  "dependencies:write",
  "discovery:agents:read",
  "discovery:projects:read",
  "discovery:tasks:read",
  "governance:approvals:comment",
  "governance:approvals:decide",
  "governance:approvals:read",
  "governance:approvals:request",
  "portability:export",
  "routines:read",
  "routines:write",
  "secrets:metadata:read",
  "secrets:values:read",
  /** P7: see the whole company's work (every task's stall, thread tail, runs, transcripts, plan tree) and act on it within the operator's limits. */
  "supervision:act",
  "supervision:read",
  "tools:read",
  "tools:request",
  "tools:use",
  "workspace:control",
  "workspace:read",
] as const;
export type Claim = (typeof CLAIMS)[number];
const CLAIM_SET: ReadonlySet<string> = new Set(CLAIMS);
export const isClaim = (value: string): value is Claim => CLAIM_SET.has(value);

export const TRUST_PRESETS = ["standard", "low_trust_review", "supervisor"] as const;
export type TrustPresetName = (typeof TRUST_PRESETS)[number];

/** Default claims per preset. `governance:approvals:decide` is granted to nobody: the operator decides. */
export const PRESET_CLAIMS: Readonly<Record<TrustPresetName, readonly Claim[]>> = Object.freeze({
  standard: [
    "discovery:agents:read",
    "discovery:projects:read",
    "discovery:tasks:read",
    "delegation:tasks:create",
    "delegation:tasks:assign",
    "delegation:agents:create",
    "dependencies:write",
    "governance:approvals:request",
    "governance:approvals:read",
    "governance:approvals:comment",
    "workspace:read",
    "api:call",
    /**
     * P5a. `tools:read` is the agent's own tool list; `tools:use` is calling one — both are harmless on their own
     * because the policy decision runs on every call anyway, and a standard agent with no profile is denied by
     * default. `tools:request` (raising a secret or binding proposal) is granted per agent, because an agent that
     * can raise a proposal can put a question in the operator's inbox.
     */
    "tools:read",
    "tools:use",
  ],
  low_trust_review: [],
  /** P7: everything a standard agent has, plus the two supervision claims. The default trust of a `supervisor` hire; grantable to any agent. */
  supervisor: [
    "discovery:agents:read",
    "discovery:projects:read",
    "discovery:tasks:read",
    "delegation:tasks:create",
    "delegation:tasks:assign",
    "delegation:agents:create",
    "dependencies:write",
    "governance:approvals:request",
    "governance:approvals:read",
    "governance:approvals:comment",
    "workspace:read",
    "api:call",
    "tools:read",
    "tools:use",
    "supervision:read",
    "supervision:act",
  ],
});

/**
 * Tool classes a low-trust agent may use. The reader is `toolClassOf` in `domain/tool-policy.ts`, which derives an
 * entry's class from its application and its effect, and `decideToolAccess`, which refuses a reviewed agent any
 * entry whose class is not listed on its boundary.
 */
export const LOW_TRUST_TOOL_CLASSES = ["git.read", "github.pr.read", "tests.local"] as const;
export type ToolClassName = (typeof LOW_TRUST_TOOL_CLASSES)[number];

export interface ClaimsInput {
  preset: TrustPresetName;
  extraClaims: readonly string[];
  revokedClaims: readonly string[];
}

/** Preset defaults ∪ extras − revocations, unknown strings dropped, order of CLAIMS, no duplicates. */
export function effectiveClaims(input: ClaimsInput): Claim[] {
  const granted = new Set<Claim>(PRESET_CLAIMS[input.preset]);
  for (const claim of input.extraClaims) if (isClaim(claim)) granted.add(claim);
  for (const claim of input.revokedClaims) if (isClaim(claim)) granted.delete(claim);
  return CLAIMS.filter((claim) => granted.has(claim));
}

/** The key's claims cap the agent's: `["*"]` (issued at hire) caps nothing. */
export function capClaims(effective: readonly Claim[], keyClaims: readonly string[]): Claim[] {
  if (keyClaims.includes("*")) return [...effective];
  return effective.filter((claim) => keyClaims.includes(claim));
}

/** The three claims that hand out work: create_task, reassign_task and hire_agent. "Can assign tasks" turns all three. */
export const DELEGATION_CLAIMS: readonly Claim[] = Object.freeze(["delegation:tasks:create", "delegation:tasks:assign", "delegation:agents:create"]);

/** Whether the effective claims let the agent hand out work. The create claim decides: create_task is how it delegates. */
export const canAssignTasks = (effective: readonly Claim[]): boolean => effective.includes("delegation:tasks:create");

/**
 * The extra and revoked claims with "Can assign tasks" set. On removes the three from the revoked list and adds
 * to the extra list any the preset does not grant. Off does the reverse.
 */
export function withDelegation(input: ClaimsInput, on: boolean): { extraClaims: string[]; revokedClaims: string[] } {
  const preset = new Set<Claim>(PRESET_CLAIMS[input.preset]);
  const delegation = new Set<string>(DELEGATION_CLAIMS);
  const extraClaims = input.extraClaims.filter((claim) => !delegation.has(claim));
  const revokedClaims = input.revokedClaims.filter((claim) => !delegation.has(claim));
  for (const claim of DELEGATION_CLAIMS) {
    if (on && !preset.has(claim)) extraClaims.push(claim);
    if (!on && preset.has(claim)) revokedClaims.push(claim);
  }
  return { extraClaims, revokedClaims };
}
