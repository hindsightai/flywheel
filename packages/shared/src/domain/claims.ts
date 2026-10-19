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
  "governance:approvals:comment",
  "governance:approvals:decide",
  "governance:approvals:read",
  "governance:approvals:request",
  "portability:export",
  "routines:read",
  "routines:write",
  "secrets:metadata:read",
  "secrets:values:read",
  "workspace:control",
  "workspace:read",
] as const;
export type Claim = (typeof CLAIMS)[number];
const CLAIM_SET: ReadonlySet<string> = new Set(CLAIMS);
export const isClaim = (value: string): value is Claim => CLAIM_SET.has(value);

export const TRUST_PRESETS = ["standard", "low_trust_review"] as const;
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
    "governance:approvals:request",
    "governance:approvals:read",
    "governance:approvals:comment",
    "workspace:read",
    "api:call",
  ],
  low_trust_review: [],
});

/** Tool classes a low-trust agent may use; P5 enforces them against its tool catalog. */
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
