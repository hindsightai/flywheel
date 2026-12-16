import { z } from "zod";
import { Id } from "../domain/slug";

/** Environment-variable style, because that is what an adapter puts in a child's environment. */
export const SecretKey = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "Use an environment-variable style key, e.g. ANTHROPIC_API_KEY");
export type SecretKey = z.infer<typeof SecretKey>;
export const SecretValue = z.string().min(1).max(16384);

/** What a listing may say about a stored secret: that it exists, and when it changed. Never the value. */
export const CompanySecretSummary = z.object({ key: SecretKey, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "CompanySecretSummary" });
export type CompanySecretSummary = z.infer<typeof CompanySecretSummary>;
export const CompanySecretList = z.object({ items: z.array(CompanySecretSummary) }).meta({ id: "CompanySecretList" });
export type CompanySecretList = z.infer<typeof CompanySecretList>;
export const CompanySecretPut = z.object({ value: SecretValue }).meta({ id: "CompanySecretPut" });
export type CompanySecretPut = z.infer<typeof CompanySecretPut>;

export const SecretScope = z.enum(["company", "user"]);
export type SecretScope = z.infer<typeof SecretScope>;
export const SecretVersionStatus = z.enum(["current", "superseded", "revoked"]);
export type SecretVersionStatus = z.infer<typeof SecretVersionStatus>;

/** A version is a number, a state and eight hex characters. There is no shape here that can carry a value. */
export const CompanySecretVersion = z.object({ version: z.number().int().min(1), status: SecretVersionStatus, fingerprint: z.string().length(8), createdAt: z.iso.datetime(), revokedAt: z.iso.datetime().nullable() }).meta({ id: "CompanySecretVersion" });
export type CompanySecretVersion = z.infer<typeof CompanySecretVersion>;

export const CompanySecretDetail = z
  .object({ key: SecretKey, name: z.string(), description: z.string(), scope: SecretScope, provider: z.string(), latestVersion: z.number().int().min(1), fingerprint: z.string().length(8), lastRotatedAt: z.iso.datetime().nullable(), lastUsedAt: z.iso.datetime().nullable(), bindingCount: z.number().int().nonnegative(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() })
  .meta({ id: "CompanySecretDetail" });
export type CompanySecretDetail = z.infer<typeof CompanySecretDetail>;
export const CompanySecretDetailList = z.object({ items: z.array(CompanySecretDetail) }).meta({ id: "CompanySecretDetailList" });
export type CompanySecretDetailList = z.infer<typeof CompanySecretDetailList>;
export const CompanySecretVersionList = z.object({ items: z.array(CompanySecretVersion) }).meta({ id: "CompanySecretVersionList" });
export type CompanySecretVersionList = z.infer<typeof CompanySecretVersionList>;
/** A rotation is the same shape as a write; it exists as its own verb because it keeps the old version readable. */
export const CompanySecretRotate = z.object({ value: SecretValue }).meta({ id: "CompanySecretRotate" });
export type CompanySecretRotate = z.infer<typeof CompanySecretRotate>;

export const SecretBindingTargetType = z.enum(["tool_connection", "agent"]);
const identifierField = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*){0,7}$/).max(160);
export const VaultResourceRead = z.object({
  serviceRef: z.string().trim().min(1).max(120),
  resourceId: z.string().trim().min(1).max(240),
  url: z.url().max(2048).refine(raw => {
    const url = URL.parse(raw);
    return !!url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  }, "Enter a public read endpoint without a query, fragment, or credential"),
  resourceIdField: identifierField,
  accountId: z.string().trim().min(1).max(200).optional(),
  accountIdField: identifierField.optional(),
  auth: z.enum(["bearer", "header"]),
  headerName: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/).optional(),
}).refine(input => Boolean(input.accountId) === Boolean(input.accountIdField), "An expected account needs a response field")
  .refine(input => (input.auth === "header") === Boolean(input.headerName), "Name the header for a named credential");
export type VaultResourceRead = z.infer<typeof VaultResourceRead>;

/** There is no projection target: a binding resolves in the server, at the moment of a tool call, and nowhere else. */
export const CompanySecretBindingCreate = z
  .object({ key: SecretKey, scope: SecretScope.default("company"), targetType: SecretBindingTargetType, targetId: Id, resourceRead: VaultResourceRead.optional(), configPath: z.string().trim().min(1).max(200), versionSelector: z.union([z.literal("latest"), z.number().int().min(1)]).default("latest"), required: z.boolean().default(true), label: z.string().trim().max(120).nullable().default(null) })
  .meta({ id: "CompanySecretBindingCreate" });
export type CompanySecretBindingCreate = z.infer<typeof CompanySecretBindingCreate>;
export const CompanySecretBinding = z.object({ id: Id, companyId: Id, ...CompanySecretBindingCreate.shape, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "CompanySecretBinding" });
export type CompanySecretBinding = z.infer<typeof CompanySecretBinding>;
export const CompanySecretBindingList = z.object({ items: z.array(CompanySecretBinding) }).meta({ id: "CompanySecretBindingList" });
export type CompanySecretBindingList = z.infer<typeof CompanySecretBindingList>;

export const SecretAccessOutcome = z.enum(["resolved", "missing", "not_bound", "refused"]);
export type SecretAccessOutcome = z.infer<typeof SecretAccessOutcome>;
/** The usage trail: who resolved what, when, and whether it was there. Values appear nowhere in this shape either. */
export const SecretAccessEvent = z.object({ id: Id, companyId: Id, key: SecretKey, version: z.number().int().nullable(), actor: z.string(), consumer: z.string(), connectionId: Id.nullable(), runId: Id.nullable(), taskId: Id.nullable(), outcome: SecretAccessOutcome, errorCode: z.string().nullable(), createdAt: z.iso.datetime() }).meta({ id: "SecretAccessEvent" });
export type SecretAccessEvent = z.infer<typeof SecretAccessEvent>;
export const SecretAccessEventList = z.object({ items: z.array(SecretAccessEvent) }).meta({ id: "SecretAccessEventList" });
export type SecretAccessEventList = z.infer<typeof SecretAccessEventList>;

/** One built-in provider per company in P5a. The row exists so an external vault is a provider, not a migration. */
export const SecretProviderConfig = z.object({ id: Id, companyId: Id, provider: z.literal("local_encrypted"), displayName: z.string(), status: z.enum(["ready", "unavailable"]), isDefault: z.boolean(), health: z.enum(["healthy", "failed"]), healthMessage: z.string().nullable(), healthCheckedAt: z.iso.datetime().nullable() }).meta({ id: "SecretProviderConfig" });
export type SecretProviderConfig = z.infer<typeof SecretProviderConfig>;
export const SecretProviderConfigList = z.object({ items: z.array(SecretProviderConfig) }).meta({ id: "SecretProviderConfigList" });
export type SecretProviderConfigList = z.infer<typeof SecretProviderConfigList>;

/** "Everyone who works here needs one of these." The value is per member; the declaration is the company's. */
export const UserSecretDefinitionCreate = z.object({ key: SecretKey, name: z.string().trim().min(1).max(120), description: z.string().trim().max(2000).default(""), usageGuidance: z.string().trim().max(2000).default("") }).meta({ id: "UserSecretDefinitionCreate" });
export type UserSecretDefinitionCreate = z.infer<typeof UserSecretDefinitionCreate>;
export const UserSecretDefinition = z.object({ id: Id, companyId: Id, ...UserSecretDefinitionCreate.shape, status: z.enum(["active", "archived"]), filledIn: z.boolean(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "UserSecretDefinition" });
export type UserSecretDefinition = z.infer<typeof UserSecretDefinition>;
export const UserSecretDefinitionList = z.object({ items: z.array(UserSecretDefinition) }).meta({ id: "UserSecretDefinitionList" });
export type UserSecretDefinitionList = z.infer<typeof UserSecretDefinitionList>;

export const SecretProposalKind = z.enum(["secret", "binding"]);
export type SecretProposalKind = z.infer<typeof SecretProposalKind>;
export const SecretProposalStatus = z.enum(["pending", "approved", "rejected", "expired"]);
export type SecretProposalStatus = z.infer<typeof SecretProposalStatus>;
/**
 * What an agent may ask for. `.strip()` is the default and is load-bearing here: an agent that puts a `value` in
 * the body has it dropped, because the operator types the value and it goes straight into the vault.
 */
export const CompanySecretProposalCreate = z
  .object({ kind: SecretProposalKind, key: SecretKey, name: z.string().trim().max(120).default(""), description: z.string().trim().max(2000).default(""), justification: z.string().trim().min(1).max(2000), targetConnectionId: Id.optional(), taskId: Id.optional() })
  .refine((v) => v.kind !== "secret" || v.name.length > 0, { path: ["name"], message: "Say what the secret is for in a few words" })
  .refine((v) => v.kind !== "binding" || v.targetConnectionId !== undefined, { path: ["targetConnectionId"], message: "A binding proposal names the connection that needs the key" })
  .meta({ id: "CompanySecretProposalCreate" });
export const CompanySecretProposal = z.object({ id: Id, companyId: Id, kind: SecretProposalKind, status: SecretProposalStatus, key: SecretKey, name: z.string(), description: z.string(), justification: z.string(), targetConnectionId: Id.nullable(), targetConnectionName: z.string().nullable(), proposedByAgentId: Id, taskId: Id.nullable(), expiresAt: z.iso.datetime(), resolvedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime() }).meta({ id: "CompanySecretProposal" });
export type CompanySecretProposal = z.infer<typeof CompanySecretProposal>;
export const CompanySecretProposalList = z.object({ items: z.array(CompanySecretProposal) }).meta({ id: "CompanySecretProposalList" });
/** Approving a `secret` proposal carries the value the operator typed; approving a `binding` carries nothing. */
export const CompanySecretProposalApprove = z.object({ value: SecretValue.optional() }).meta({ id: "CompanySecretProposalApprove" });
export type CompanySecretProposalCreate = z.infer<typeof CompanySecretProposalCreate>;
export type CompanySecretProposalList = z.infer<typeof CompanySecretProposalList>;
export type CompanySecretProposalApprove = z.infer<typeof CompanySecretProposalApprove>;

/**
 * What an agent is told its company has: the key, what a person calls it, and what it is for. Its own shape rather
 * than `CompanySecretDetail`, because an agent must not see a fingerprint, a version number or a rotation date —
 * and there is no field here, and no sibling route, that can carry a value.
 */
export const AgentSecret = z.object({ key: SecretKey, name: z.string(), usageGuidance: z.string() }).meta({ id: "AgentSecret" });
export type AgentSecret = z.infer<typeof AgentSecret>;
export const AgentSecretList = z.object({ items: z.array(AgentSecret) }).meta({ id: "AgentSecretList" });
export type AgentSecretList = z.infer<typeof AgentSecretList>;
