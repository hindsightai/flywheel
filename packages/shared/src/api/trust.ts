import { z } from "zod";
import { CLAIMS, LOW_TRUST_TOOL_CLASSES, TRUST_PRESETS } from "../domain/claims";
import { Id } from "../domain/slug";
import { Actor } from "./actors";
import { SecretKey } from "./secrets";

export const TrustPreset = z.enum(TRUST_PRESETS);
export type TrustPreset = z.infer<typeof TrustPreset>;
/** The zod form of the claim namespace; the `Claim` type itself lives in domain/claims.ts. */
export const ClaimSchema = z.enum(CLAIMS);
export const ToolClass = z.enum(LOW_TRUST_TOOL_CLASSES);

/** Where a low-trust agent may act. Required when the preset is low_trust_review; null otherwise. */
export const LowTrustBoundary = z
  .object({
    allowedToolClasses: z.array(ToolClass).default([]),
    projectIds: z.array(Id).default([]),
    taskIds: z.array(Id).default([]),
    /**
     * P5a: the vault keys a reviewed agent's tool calls may resolve.
     * Empty means none, which is the default and the right one: a reviewed agent gets a credential only when
     * the operator names it.
     */
    allowedSecretBindings: z.array(SecretKey).default([]),
  })
  .meta({ id: "LowTrustBoundary" });
export type LowTrustBoundary = z.infer<typeof LowTrustBoundary>;

export const AssignmentPolicy = z.object({ mode: z.enum(["company_default", "protected"]).default("company_default"), blockAssignment: z.boolean().default(false) }).meta({ id: "AssignmentPolicy" });
export type AssignmentPolicy = z.infer<typeof AssignmentPolicy>;

/** The stored column on `agents.permissions`. */
export interface AgentPermissions {
  preset: TrustPreset;
  extraClaims: string[];
  revokedClaims: string[];
  boundary: LowTrustBoundary | null;
  assignment: AssignmentPolicy;
}
// The type argument is load-bearing: without it `Object.freeze` widens the nested `mode` literal to `string`.
export const DEFAULT_AGENT_PERMISSIONS: Readonly<AgentPermissions> = Object.freeze<AgentPermissions>({ preset: "standard", extraClaims: [], revokedClaims: [], boundary: null, assignment: { mode: "company_default", blockAssignment: false } });

/** What the agent page's Trust section shows: the stored choice and the computed result. */
export const AgentTrust = z
  .object({
    agentId: Id,
    preset: TrustPreset,
    extraClaims: z.array(ClaimSchema),
    revokedClaims: z.array(ClaimSchema),
    boundary: LowTrustBoundary.nullable(),
    assignment: AssignmentPolicy,
    effectiveClaims: z.array(ClaimSchema),
    /** Whether the agent's next run may call create_task, reassign_task and hire_agent. */
    canAssignTasks: z.boolean(),
  })
  .meta({ id: "AgentTrust" });
export type AgentTrust = z.infer<typeof AgentTrust>;

export const AgentTrustPatch = z
  .object({ preset: TrustPreset.optional(), extraClaims: z.array(ClaimSchema).optional(), revokedClaims: z.array(ClaimSchema).optional(), boundary: LowTrustBoundary.nullable().optional(), assignment: AssignmentPolicy.optional(), canAssignTasks: z.boolean().optional() })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "AgentTrustPatch" });
export type AgentTrustPatch = z.infer<typeof AgentTrustPatch>;

/**
 * Stamped on comments and documents written by a low-trust agent. `keptHidden` remembers a Keep-hidden decision so the
 * inbox asks once. The field is `state`, never `disposition`: standing rule 3 forbids that word, and this component is
 * reachable in `/openapi.json` on `TaskComment` and `Document`, so it is not an internal name.
 *
 * `external` is text from outside the product. The reader sees it, with a sentence that says it is data. Nothing writes
 * it since 2026-11-26, when the server's GitHub code went. A comment from before that day can hold it.
 */
export const SourceTrust = z
  .object({ state: z.enum(["quarantined", "promoted", "external"]), sourceAgentId: Id, sourceRunId: Id.nullable(), promotedBy: Actor.nullable(), promotedAt: z.iso.datetime().nullable(), keptHidden: z.boolean().optional(), hiddenAt:z.iso.datetime().optional() })
  .meta({ id: "SourceTrust" });
export type SourceTrust = z.infer<typeof SourceTrust>;

export const PromotionArtifactKind = z.enum(["comment", "document"]);
export const Promotion = z.object({ kind: PromotionArtifactKind, id: Id, title: z.string(), taskId: Id.nullable(), sourceAgentId: Id, since: z.iso.datetime() }).meta({ id: "Promotion" });
export type Promotion = z.infer<typeof Promotion>;
export const PromotionList = z.object({ items: z.array(Promotion) }).meta({ id: "PromotionList" });
