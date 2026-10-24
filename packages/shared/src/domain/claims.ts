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
  "discovery:goals:read",
  "discovery:projects:read",
  "discovery:tasks:read",
  /** P10b: record a finding or an assumption. Evidence is company knowledge, so any agent that does the work may write what it learned (plan D4). */
  "evidence:write",
  "governance:approvals:comment",
  "governance:approvals:decide",
  "governance:approvals:read",
  "governance:approvals:request",
  /** P10a: the Chief of Staff's desk. `objectives:write` drafts and edits goals and key results; `org:propose` raises an `org_proposal` approval. */
  "objectives:write",
  "org:propose",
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

export const TRUST_PRESETS = ["standard", "low_trust_review", "supervisor", "chief_of_staff"] as const;
export type TrustPresetName = (typeof TRUST_PRESETS)[number];

/** Default claims per preset. `governance:approvals:decide` is granted to nobody: the operator decides. */
export const PRESET_CLAIMS: Readonly<Record<TrustPresetName, readonly Claim[]>> = Object.freeze({
  standard: [
    "discovery:agents:read",
    "discovery:goals:read",
    "discovery:projects:read",
    "discovery:tasks:read",
    "delegation:tasks:create",
    "delegation:tasks:assign",
    "delegation:agents:create",
    "dependencies:write",
    "evidence:write",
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
    "discovery:goals:read",
    "discovery:projects:read",
    "discovery:tasks:read",
    "delegation:tasks:create",
    "delegation:tasks:assign",
    "delegation:agents:create",
    "dependencies:write",
    "evidence:write",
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
  /** P10a: everything a supervisor has, plus the two desk claims. The default trust of a `chief_of_staff` hire. */
  chief_of_staff: [
    "discovery:agents:read",
    "discovery:goals:read",
    "discovery:projects:read",
    "discovery:tasks:read",
    "delegation:tasks:create",
    "delegation:tasks:assign",
    "delegation:agents:create",
    "dependencies:write",
    "evidence:write",
    "governance:approvals:request",
    "governance:approvals:read",
    "governance:approvals:comment",
    "workspace:read",
    "api:call",
    "tools:read",
    "tools:use",
    "supervision:read",
    "supervision:act",
    "objectives:write",
    "org:propose",
    // P10b: asking the Boss to connect an account is her job, not a privilege an operator grants her one agent at a
    // time. Every number she writes names how it will be measured, and a platform number is unmeasured until the
    // account behind it is connected; `request_access` is how she says so. A value still goes the other way, through
    // `request_credential` and the vault, and that is the same claim.
    "tools:request",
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
