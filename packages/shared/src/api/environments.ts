import { z } from "zod";
import { ENVIRONMENT_DRIVERS, SANDBOX_PROVIDER_KEYS } from "../domain/environments";

/**
 * Four schemas here carry a `Schema` suffix — `EnvironmentDriverSchema`, `SandboxProviderKeySchema`,
 * `SandboxProviderDeclarationSchema`, `EnvironmentCapabilitiesSchema` — because `domain/environments.ts` exports a
 * *type* of the unsuffixed name and the barrel star-exports both modules. Two star exports of one name are TS2308
 * even when one is a type and the other a value; `ToolRiskLevelSchema` beside `ToolRiskLevel` is the same move.
 * The OpenAPI component ids are unsuffixed, so the wire contract reads the way the model does.
 */
export const EnvironmentDriverSchema = z.enum(ENVIRONMENT_DRIVERS);
export const SandboxProviderKeySchema = z.enum(SANDBOX_PROVIDER_KEYS);
export const EnvironmentStatus = z.enum(["active", "disabled"]);
export type EnvironmentStatus = z.infer<typeof EnvironmentStatus>;

/**
 * A credential in an environment's config, at rest. It is a vault key and only a vault key: no endpoint returns a
 * value, so there is nothing here for one to be returned in. The create form may still take a pasted value — it
 * stores it in the vault first and sends the key.
 */
export const SecretRef = z.object({ secretKey: z.string().min(1).max(200) }).strict().meta({ id: "SecretRef" });
export type SecretRef = z.infer<typeof SecretRef>;

export const EnvironmentConfigValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), SecretRef]);
export type EnvironmentConfigValue = z.infer<typeof EnvironmentConfigValue>;
export const EnvironmentConfig = z.record(z.string(), EnvironmentConfigValue);
export type EnvironmentConfig = z.infer<typeof EnvironmentConfig>;

const EnvironmentName = z.string().min(2).max(120);
const EnvironmentDescription = z.string().max(2000);
const EnvironmentVars = z.record(z.string(), z.string());

const base = {
  name: EnvironmentName,
  description: EnvironmentDescription.default(""),
  driver: EnvironmentDriverSchema,
  provider: SandboxProviderKeySchema.nullable().default(null),
  config: EnvironmentConfig.default({}),
  /** Extra environment variables every command in this environment gets. Never a credential; those are config. */
  envVars: EnvironmentVars.default({}),
};

/** A sandbox needs a provider and nothing else may carry one — the same rule the database's check constraint states. */
const providerMatchesDriver = (v: { driver: string; provider: string | null }, ctx: z.RefinementCtx): void => {
  if (v.driver === "sandbox" && v.provider === null) ctx.addIssue({ code: "custom", path: ["provider"], message: "A sandbox environment needs a provider." });
  if (v.driver !== "sandbox" && v.provider !== null) ctx.addIssue({ code: "custom", path: ["provider"], message: "Only a sandbox environment has a provider." });
};

export const EnvironmentCreate = z.object(base).superRefine(providerMatchesDriver).meta({ id: "EnvironmentCreate" });
export type EnvironmentCreate = z.infer<typeof EnvironmentCreate>;

/**
 * A patch carries only what was sent, so every member is written without a default: `.partial()` makes a key
 * optional but a `ZodDefault` underneath still fills it in, which would turn `{ name }` into a patch that also
 * resets the description.
 */
export const EnvironmentPatch = z
  .object({ name: EnvironmentName, description: EnvironmentDescription, status: EnvironmentStatus, config: EnvironmentConfig, envVars: EnvironmentVars, isDefault: z.boolean() })
  .partial()
  .meta({ id: "EnvironmentPatch" });
export type EnvironmentPatch = z.infer<typeof EnvironmentPatch>;

export const EnvironmentProbeResult = z
  .object({
    ok: z.boolean(),
    /** A `{code, params}` pair the web renders from en.json. The server composes no operator sentence. */
    code: z.string(),
    params: z.record(z.string(), z.union([z.string(), z.number()])),
    /** What the provider actually said, verbatim, for the "What the provider said" disclosure. Never a credential. */
    providerMessage: z.string().nullable(),
    durationMs: z.number().int().nonnegative(),
    at: z.iso.datetime(),
  })
  .meta({ id: "EnvironmentProbeResult" });
export type EnvironmentProbeResult = z.infer<typeof EnvironmentProbeResult>;

export const Environment = z
  .object({
    id: z.uuid(),
    companyId: z.uuid(),
    name: z.string(),
    description: z.string(),
    driver: EnvironmentDriverSchema,
    provider: SandboxProviderKeySchema.nullable(),
    status: EnvironmentStatus,
    isDefault: z.boolean(),
    config: EnvironmentConfig,
    envVars: EnvironmentVars,
    lastProbe: EnvironmentProbeResult.nullable(),
    activeLeases: z.number().int().nonnegative(),
    agentCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Environment" });
export type Environment = z.infer<typeof Environment>;

export const EnvironmentList = z.object({ items: z.array(Environment) }).meta({ id: "EnvironmentList" });
export type EnvironmentList = z.infer<typeof EnvironmentList>;

/** What deleting an environment would take with it, so the confirm says a number rather than a warning. */
export const EnvironmentDeleteImpact = z
  .object({ agents: z.array(z.object({ id: z.uuid(), name: z.string() })), activeLeases: z.number().int().nonnegative(), isDefault: z.boolean() })
  .meta({ id: "EnvironmentDeleteImpact" });
export type EnvironmentDeleteImpact = z.infer<typeof EnvironmentDeleteImpact>;

export const EnvironmentProbeConfig = z
  .object({ name: z.string().max(120).optional(), driver: EnvironmentDriverSchema, provider: SandboxProviderKeySchema.nullable().default(null), config: EnvironmentConfig.default({}) })
  .superRefine(providerMatchesDriver)
  .meta({ id: "EnvironmentProbeConfig" });
export type EnvironmentProbeConfig = z.infer<typeof EnvironmentProbeConfig>;

export const EnvironmentLeaseStatus = z.enum(["pending", "active", "released", "failed", "pending_cleanup"]);
export type EnvironmentLeaseStatus = z.infer<typeof EnvironmentLeaseStatus>;

export const EnvironmentLease = z
  .object({
    id: z.uuid(),
    environmentId: z.uuid().nullable(),
    environmentName: z.string().nullable(),
    agentId: z.uuid().nullable(),
    taskId: z.uuid().nullable(),
    runId: z.uuid().nullable(),
    /** The browser session this lease runs a browser for (P4b D3); null for a run's lease and for a throwaway probe's. */
    browserSessionId: z.uuid().nullable(),
    status: EnvironmentLeaseStatus,
    leasePolicy: z.enum(["ephemeral", "reusable"]),
    provider: SandboxProviderKeySchema.nullable(),
    /** The provider's own id for the thing it made: a Modal sandbox id, a Kubernetes Job name. Not a secret. */
    providerLeaseId: z.string().nullable(),
    failureReason: z.string().nullable(),
    acquiredAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
    releasedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "EnvironmentLease" });
export type EnvironmentLease = z.infer<typeof EnvironmentLease>;

export const EnvironmentLeaseList = z.object({ items: z.array(EnvironmentLease) }).meta({ id: "EnvironmentLeaseList" });
export type EnvironmentLeaseList = z.infer<typeof EnvironmentLeaseList>;

const ProviderCapabilities = z
  .object({
    savedProbe: z.boolean(), unsavedProbe: z.boolean(), runExecution: z.boolean(), reusableLeases: z.boolean(),
    interactiveSetup: z.boolean(), templateCapture: z.boolean(), templateDelete: z.boolean(), loginTerminal: z.boolean(),
    // The provider can run a browser pod for a session; see P4b.
    browser: z.boolean(),
  })
  .meta({ id: "SandboxProviderCapabilities" });

const ConfigField = z
  .object({
    key: z.string(), label: z.string(),
    kind: z.enum(["text", "number", "boolean", "stringList", "secret"]),
    required: z.boolean(),
    hint: z.string().optional(), placeholder: z.string().optional(),
    derivedSecretKey: z.string().optional(),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })
  .meta({ id: "EnvironmentConfigField" });

export const SandboxProviderDeclarationSchema = z
  .object({ key: SandboxProviderKeySchema, displayName: z.string(), description: z.string(), capabilities: ProviderCapabilities, configFields: z.array(ConfigField) })
  .meta({ id: "SandboxProviderDeclaration" });

export const EnvironmentCapabilitiesSchema = z
  .object({
    drivers: z.array(EnvironmentDriverSchema),
    harnesses: z.array(z.object({ kind: z.string(), drivers: z.record(EnvironmentDriverSchema, z.enum(["supported", "unsupported"])) })),
    providers: z.array(SandboxProviderDeclarationSchema),
  })
  .meta({ id: "EnvironmentCapabilities" });
