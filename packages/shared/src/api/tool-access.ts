import { z } from "zod";
import { ActKind, RuleSetting } from "../domain/guardrails";
import { Id } from "../domain/slug";
import { TOOL_DECISION_REASONS, TOOL_POLICY_DECISIONS, TOOL_POLICY_TYPES, TOOL_RATE_WINDOW_KINDS, TOOL_RISK_LEVELS } from "../domain/tool-policy";
import { PERMISSION_SOURCES, TOOL_PERMISSIONS } from "../domain/tool-permission";
import { WEB_TOOL_PERMISSIONS, WEB_TOOLS } from "../domain/web-tools";
import { ConnectAggregator } from "./connectors";
import { SecretKey } from "./secrets";

export const ToolApplicationType = z.enum(["mcp_stdio", "mcp_http", "rest_api", "plugin"]);
export const ToolApplicationStatus = z.enum(["active", "disabled", "archived"]);
/** Lower-case, because it is the first half of every tool name the harness sees (`notion__search_pages`). */
export const ApplicationKey = z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/, "Use a short lower-case key, e.g. notion");
/**
 * The zod form of the three effect levels; the `ToolRiskLevel` *type* lives in domain/tool-policy.ts, the way
 * `ClaimSchema` sits beside `Claim`. The suffix is not decoration: the barrel re-exports both modules, and two
 * exports of one name — a value here, a type there — is an ambiguous star re-export (TS2308).
 */
export const ToolRiskLevelSchema = z.enum(TOOL_RISK_LEVELS);
export const ToolTransport = z.enum(["mcp_http", "local_stdio", "rest_api", "plugin"]);
export const ToolConnectionStatus = z.enum(["draft", "active", "disabled"]);
export const ToolConnectionHealth = z.enum(["unchecked", "healthy", "degraded", "failed", "missing_secret"]);
export const ToolCatalogEntryStatus = z.enum(["active", "disabled", "quarantined", "removed"]);
export type ToolCatalogEntryStatus = z.infer<typeof ToolCatalogEntryStatus>;

const Name = z.string().trim().min(1).max(120);
const Description = z.string().trim().max(2000);

export const ToolApplication = z.object({ id: Id, companyId: Id, key: ApplicationKey, name: Name, description: Description, type: ToolApplicationType, status: ToolApplicationStatus, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "ToolApplication" });
export type ToolApplication = z.infer<typeof ToolApplication>;
export const ToolApplicationList = z.object({ items: z.array(ToolApplication) }).meta({ id: "ToolApplicationList" });
export const ToolApplicationCreate = z.object({ key: ApplicationKey, name: Name, description: Description.default(""), type: ToolApplicationType, status: ToolApplicationStatus.default("active") }).meta({ id: "ToolApplicationCreate" });
export type ToolApplicationCreate = z.infer<typeof ToolApplicationCreate>;

/**
 * `credentialKeys` names vault keys, never values: the server resolves them when it makes the call. There is no
 * field here for a secret, in this shape or any other, which is what keeps a token out of a request log.
 */
export const ToolConnection = z
  .object({
    id: Id, companyId: Id, applicationId: Id, applicationKey: ApplicationKey, name: Name, description: Description,
    transport: ToolTransport, authKind: z.enum(["none", "api_key", "oauth"]), credentialPolicy: z.enum(["shared", "per_agent"]),
    status: ToolConnectionStatus, enabled: z.boolean(), config: z.record(z.string(), z.unknown()),
    credentialKeys: z.array(SecretKey), stdioTemplateKey: z.string().nullable(),
    health: ToolConnectionHealth, healthMessage: z.string().nullable(), healthCheckedAt: z.iso.datetime().nullable(),
    catalogRefreshedAt: z.iso.datetime().nullable(), toolCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
  })
  .meta({ id: "ToolConnection" });
export type ToolConnection = z.infer<typeof ToolConnection>;
export const ToolConnectionList = z.object({ items: z.array(ToolConnection) }).meta({ id: "ToolConnectionList" });
export const ToolConnectionCreate = z
  .object({
    applicationId: Id, name: Name, description: Description.default(""), transport: ToolTransport,
    authKind: z.enum(["none", "api_key", "oauth"]).default("api_key"), credentialPolicy: z.enum(["shared", "per_agent"]).default("shared"),
    config: z.record(z.string(), z.unknown()).default({}), credentialKeys: z.array(SecretKey).max(8).default([]),
    stdioTemplateKey: z.string().max(64).nullable().default(null),
  })
  .meta({ id: "ToolConnectionCreate" });
export type ToolConnectionCreate = z.infer<typeof ToolConnectionCreate>;
export const ToolConnectionPatch = ToolConnectionCreate.partial().extend({ enabled: z.boolean().optional(), status: ToolConnectionStatus.optional() }).meta({ id: "ToolConnectionPatch" });
export type ToolConnectionPatch = z.infer<typeof ToolConnectionPatch>;

export const ToolCatalogEntry = z
  .object({
    id: Id, companyId: Id, connectionId: Id, name: z.string(), toolName: z.string(), title: z.string().nullable(),
    description: z.string(), inputSchema: z.record(z.string(), z.unknown()), riskLevel: ToolRiskLevelSchema, readOnlyHint: z.boolean().optional(),
    status: ToolCatalogEntryStatus, versionHash: z.string(), firstSeenAt: z.iso.datetime(), lastSeenAt: z.iso.datetime(),
    reviewedAt: z.iso.datetime().nullable(), quarantineReason: z.string().nullable(),
  })
  .meta({ id: "ToolCatalogEntry" });
export type ToolCatalogEntry = z.infer<typeof ToolCatalogEntry>;
export const ToolCatalogEntryList = z.object({ items: z.array(ToolCatalogEntry) }).meta({ id: "ToolCatalogEntryList" });
/** What a refresh changed, so the Apps page can say it in one sentence instead of making the operator diff a list. */
export const ToolCatalogRefresh = z.object({ added: z.number().int(), changed: z.number().int(), removed: z.number().int(), total: z.number().int() }).meta({ id: "ToolCatalogRefresh" });
export type ToolCatalogRefresh = z.infer<typeof ToolCatalogRefresh>;

export const ToolSelectorSchema = z
  .object({ applicationKey: ApplicationKey.optional(), connectionId: Id.optional(), catalogEntryId: Id.optional(), toolName: z.string().max(200).optional(), riskLevel: ToolRiskLevelSchema.optional(), agentId: Id.optional() })
  .strict()
  .meta({ id: "ToolSelector" });

export const ToolProfile = z.object({ id: Id, companyId: Id, key: z.string(), name: Name, description: Description, status: z.enum(["active", "disabled"]), defaultAction: z.enum(["allow", "deny"]), newToolsReviewedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "ToolProfile" });
export type ToolProfile = z.infer<typeof ToolProfile>;
export const ToolProfileEntry = z.object({ id: Id, profileId: Id, effect: z.enum(["include", "exclude"]), selector: ToolSelectorSchema, createdAt: z.iso.datetime() }).meta({ id: "ToolProfileEntry" });
export type ToolProfileEntry = z.infer<typeof ToolProfileEntry>;
/** Exactly one selector field, so "what does this entry match?" has one answer a person can read off the row. */
export const ToolProfileEntryCreate = z
  .object({ effect: z.enum(["include", "exclude"]).default("include"), selector: ToolSelectorSchema })
  .refine((v) => Object.values(v.selector).filter((x) => x !== undefined).length === 1, { path: ["selector"], message: "Name exactly one of application, connection, tool, or risk level" })
  .meta({ id: "ToolProfileEntryCreate" });
export type ToolProfileEntryCreate = z.infer<typeof ToolProfileEntryCreate>;
export const ToolProfileBinding = z.object({ id: Id, profileId: Id, targetType: z.enum(["company", "agent"]), targetId: Id.nullable(), priority: z.number().int(), createdAt: z.iso.datetime() }).meta({ id: "ToolProfileBinding" });
export type ToolProfileBinding = z.infer<typeof ToolProfileBinding>;
export const ToolProfileBindingCreate = z.object({ targetType: z.enum(["company", "agent"]), targetId: Id.nullable().default(null), priority: z.number().int().min(0).max(1000).default(100) }).meta({ id: "ToolProfileBindingCreate" });
export type ToolProfileBindingCreate = z.infer<typeof ToolProfileBindingCreate>;
export const ToolProfileDetail = z.object({ ...ToolProfile.shape, entries: z.array(ToolProfileEntry), bindings: z.array(ToolProfileBinding) }).meta({ id: "ToolProfileDetail" });
export type ToolProfileDetail = z.infer<typeof ToolProfileDetail>;
export const ToolProfileList = z.object({ items: z.array(ToolProfile) }).meta({ id: "ToolProfileList" });
export const ToolProfileCreate = z.object({ key: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/), name: Name, description: Description.default(""), defaultAction: z.enum(["allow", "deny"]).default("deny") }).meta({ id: "ToolProfileCreate" });
export type ToolProfileCreate = z.infer<typeof ToolProfileCreate>;
/** The tools a connection has grown since the profile was last reviewed: one list, one Accept, no diffing by hand. */
export const ToolProfileNewTools = z.object({ items: z.array(ToolCatalogEntry), since: z.iso.datetime().nullable() }).meta({ id: "ToolProfileNewTools" });
export type ToolProfileNewTools = z.infer<typeof ToolProfileNewTools>;

/** The zod forms of the policy enums; the types sit in domain/tool-policy.ts (see `ToolRiskLevelSchema` above). */
export const ToolPolicyTypeSchema = z.enum(TOOL_POLICY_TYPES);
export const ToolRateWindowKindSchema = z.enum(TOOL_RATE_WINDOW_KINDS);
/**
 * A rate limit's `config`. Exported (and not a registered component, because it lives inside `config`) so the one
 * place that validates a new rate limit and the one place that validates an edit to an existing one are the same
 * schema: a patch that emptied the config would otherwise leave a policy that is silently unlimited.
 */
export const ToolRateLimitConfig = z.object({ limit: z.number().int().min(1).max(100000), windowKind: ToolRateWindowKindSchema, scope: z.enum(["agent", "connection", "company"]).default("agent") });
export const ToolPolicy = z.object({ id: Id, companyId: Id, name: Name, description: Description, policyType: ToolPolicyTypeSchema, priority: z.number().int(), enabled: z.boolean(), selector: ToolSelectorSchema, config: z.record(z.string(), z.unknown()), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "ToolPolicy" });
export type ToolPolicy = z.infer<typeof ToolPolicy>;
export const ToolPolicyList = z.object({ items: z.array(ToolPolicy) }).meta({ id: "ToolPolicyList" });
export type ToolPolicyList = z.infer<typeof ToolPolicyList>;
export const ToolPolicyCreate = z
  .object({ name: Name, description: Description.default(""), policyType: ToolPolicyTypeSchema, priority: z.number().int().min(0).max(1000).default(100), enabled: z.boolean().default(true), selector: ToolSelectorSchema.default({}), config: z.record(z.string(), z.unknown()).default({}) })
  .refine((v) => v.policyType !== "rate_limit" || ToolRateLimitConfig.safeParse(v.config).success, { path: ["config"], message: "A rate limit needs a limit, a window, and a scope" })
  .refine((v) => v.policyType !== "trust_rule", { path: ["policyType"], message: "A remembered permission is created by approving a call, not by hand" })
  .meta({ id: "ToolPolicyCreate" });
export type ToolPolicyCreate = z.infer<typeof ToolPolicyCreate>;
export const ToolPolicyPatch = z.object({ name: Name.optional(), description: Description.optional(), enabled: z.boolean().optional(), selector: ToolSelectorSchema.optional(), config: z.record(z.string(), z.unknown()).optional() }).meta({ id: "ToolPolicyPatch" });
export type ToolPolicyPatch = z.infer<typeof ToolPolicyPatch>;
export const ToolPolicyReorder = z.object({ policyIds: z.array(Id).min(1).max(200) }).meta({ id: "ToolPolicyReorder" });
/** "What would happen if this agent called this tool?" — the policies page answers without making the call. */
/** `arguments` are read only for the tools a Composio execute call names. Left out, such a call names no tool. */
export const ToolPolicyTest = z.object({ agentId: Id, catalogEntryId: Id, arguments: z.record(z.string(), z.unknown()).optional() }).meta({ id: "ToolPolicyTest" });
export type ToolPolicyTest = z.infer<typeof ToolPolicyTest>;
/**
 * The decision of the policies, and next to it the tool's permission for the agent's team. `source` is `person` when
 * a row of the person, or an allow policy that names the agent, decided it. It is `migration` when a row that a
 * migration wrote decided it. A require_approval policy that matches
 * makes an Allow into Ask me first. `permission` is null when the server cannot read which tools the call runs.
 */
export const ToolPolicyTestResult = z
  .object({
    decision: z.enum(TOOL_POLICY_DECISIONS),
    reason: z.enum(TOOL_DECISION_REASONS),
    policyIds: z.array(Id),
    profileIds: z.array(Id),
    permission: z.object({ permission: z.enum(TOOL_PERMISSIONS), source: z.enum(PERMISSION_SOURCES) }).nullable(),
  })
  .meta({ id: "ToolPolicyTestResult" });
export type ToolPolicyTestResult = z.infer<typeof ToolPolicyTestResult>;

export const ConnectionGrant = z.object({ id: Id, companyId: Id, connectionId: Id, kind: z.enum(["organization", "agent"]), agentId: Id.nullable(), status: z.enum(["active", "revoked"]), lastUsedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime() }).meta({ id: "ConnectionGrant" });
export type ConnectionGrant = z.infer<typeof ConnectionGrant>;
export const ConnectionGrantList = z.object({ items: z.array(ConnectionGrant) }).meta({ id: "ConnectionGrantList" });
export const ConnectionGrantCreate = z
  .object({ kind: z.enum(["organization", "agent"]), agentId: Id.optional() })
  .refine((v) => (v.kind === "agent") === (v.agentId !== undefined), { path: ["agentId"], message: "An agent grant names its agent; an organization grant names none" })
  .meta({ id: "ConnectionGrantCreate" });
export type ConnectionGrantCreate = z.infer<typeof ConnectionGrantCreate>;
/** One agent may use another's grant. Delegation to a named user list needs P6's real users. */
export const ConnectionGrantDelegationCreate = z.object({ agentId: Id }).meta({ id: "ConnectionGrantDelegationCreate" });
export type ConnectionGrantDelegationCreate = z.infer<typeof ConnectionGrantDelegationCreate>;

export const ToolInvocationStatus = z.enum(["pending", "awaiting_approval", "denied", "executing", "succeeded", "failed", "rate_limited"]);
/** What an argument or a result looked like, without being it: the keys and the size, and nothing else. */
export const ToolValueSummary = z.object({ keys: z.array(z.string()).max(50), bytes: z.number().int().nonnegative() }).meta({ id: "ToolValueSummary" });
export const ToolInvocationSummary = z
  .object({
    id: Id, companyId: Id, toolName: z.string(), connectionId: Id.nullable(), connectionName: z.string().nullable(),
    agentId: Id.nullable(), runId: Id.nullable(), taskId: Id.nullable(), status: ToolInvocationStatus,
    decision: z.enum(TOOL_POLICY_DECISIONS).nullable(), reason: z.enum(TOOL_DECISION_REASONS).nullable(), policyIds: z.array(Id),
    argumentsSummary: ToolValueSummary.nullable(), resultBytes: z.number().int().nullable(), errorCode: z.string().nullable(),
    latencyMs: z.number().int().nullable(), startedAt: z.iso.datetime().nullable(), completedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime(),
  })
  .meta({ id: "ToolInvocationSummary" });
export type ToolInvocationSummary = z.infer<typeof ToolInvocationSummary>;
export const ToolInvocationList = z.object({ items: z.array(ToolInvocationSummary) }).meta({ id: "ToolInvocationList" });
/**
 * One step of one call. Deliberately *not* a registered component: it exists only inside the detail below, and a
 * second name in the schema list for a shape nobody fetches on its own is a name a reviewer has to place.
 * `data` carries shapes and sizes — which key was resolved, how many bytes came back — and never a value.
 */
const ToolCallEventItem = z.object({ id: Id, invocationId: Id, seq: z.number().int().positive(), kind: z.string(), data: z.record(z.string(), z.unknown()), createdAt: z.iso.datetime() });
/** One call read back whole: what was decided, what happened, and in what order. */
export const ToolInvocationDetail = z.object({ ...ToolInvocationSummary.shape, events: z.array(ToolCallEventItem) }).meta({ id: "ToolInvocationDetail" });
export type ToolInvocationDetail = z.infer<typeof ToolInvocationDetail>;

/**
 * Every kind of thing that reaches the audit page. The last four are the inbound public MCP server's, and they
 * are in this list rather than a list of their own because an inbound call is the same kind of event as an
 * agent's call — a thing somebody did, through something, with an outcome — and an operator reading what has
 * happened in their company should not have to know which door it came through to find it.
 */
export const ToolAuditEventType = z.enum([
  "catalog_refreshed", "policy_decision", "call_started", "call_completed", "call_failed", "call_denied",
  "approval_requested", "approval_resolved", "trust_rule_created", "allow_rule_created", "permission_set", "trust_rule_revoked", "rate_limited", "label_changed",
  "runtime_started", "runtime_stopped", "connection_changed", "grant_changed",
  "gateway_changed", "gateway_auth_failed", "gateway_session_opened",
  "public_mcp_consent", "public_mcp_auth_failed", "public_mcp_tool_called", "public_mcp_grant_revoked",
]);
export const ToolAuditEvent = z.object({ id: Id, companyId: Id, type: ToolAuditEventType, outcome: z.enum(["pending", "success", "failure", "denied"]), actor: z.string().nullable(), connectionId: Id.nullable(), toolName: z.string().nullable(), invocationId: Id.nullable(), reasonCode: z.string().nullable(), details: z.record(z.string(), z.unknown()), createdAt: z.iso.datetime() }).meta({ id: "ToolAuditEvent" });
export type ToolAuditEvent = z.infer<typeof ToolAuditEvent>;
export const ToolAuditEventList = z.object({ items: z.array(ToolAuditEvent) }).meta({ id: "ToolAuditEventList" });

export const ToolActionRequest = z.object({ id: Id, companyId: Id, invocationId: Id, requestId: Id.nullable(), taskId: Id.nullable(), status: z.enum(["pending", "approved", "rejected", "expired", "executed", "failed"]), toolName: z.string(), connectionName: z.string(), argumentsPreview: z.array(z.object({ key: z.string(), value: z.string() })), riskLevel: ToolRiskLevelSchema, expiresAt: z.iso.datetime(), decidedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime() }).meta({ id: "ToolActionRequest" });
export type ToolActionRequest = z.infer<typeof ToolActionRequest>;
export const ToolActionRequestList = z.object({ items: z.array(ToolActionRequest) }).meta({ id: "ToolActionRequestList" });
/**
 * `allowTool` sets each tool of the call to Allow for the call's team. `rememberForThisTool` writes the same Allow
 * rows. Neither writes a rule or a trust policy. `allowConnection` sets every tool of the connection to Allow for the
 * team. Only a call whose tools the server cannot read takes it.
 */
export const ToolActionApprove = z.object({ rememberForThisTool: z.boolean().default(false), allowTool: z.boolean().default(false), allowConnection: z.boolean().default(false), decisionNote: z.string().trim().max(2000).default("") }).meta({ id: "ToolActionApprove" });
export type ToolActionApprove = z.infer<typeof ToolActionApprove>;

export const ToolRuntimeSlot = z.object({ id: Id, companyId: Id, connectionId: Id, connectionName: z.string(), slotKey: z.string(), status: z.enum(["starting", "running", "idle", "stopped", "failed"]), health: ToolConnectionHealth, healthMessage: z.string().nullable(), startedAt: z.iso.datetime().nullable(), lastUsedAt: z.iso.datetime().nullable(), idleExpiresAt: z.iso.datetime().nullable(), workspaceId: Id.nullable(), createdAt: z.iso.datetime() }).meta({ id: "ToolRuntimeSlot" });
export type ToolRuntimeSlot = z.infer<typeof ToolRuntimeSlot>;
export const ToolRuntimeSlotList = z.object({ items: z.array(ToolRuntimeSlot) }).meta({ id: "ToolRuntimeSlotList" });
/** The command a local MCP server is started with. `envKeys` names vault keys; the values never reach `args`. */
export const ToolStdioTemplate = z.object({ id: Id, companyId: Id, key: z.string(), name: Name, command: z.string(), args: z.array(z.string()), envKeys: z.array(SecretKey), status: z.enum(["active", "disabled"]), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "ToolStdioTemplate" });
export type ToolStdioTemplate = z.infer<typeof ToolStdioTemplate>;
export const ToolStdioTemplateList = z.object({ items: z.array(ToolStdioTemplate) }).meta({ id: "ToolStdioTemplateList" });
export const ToolStdioTemplateCreate = z.object({ key: z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/), name: Name, command: z.string().min(1).max(200), args: z.array(z.string().max(500)).max(50).default([]), envKeys: z.array(SecretKey).max(16).default([]) }).meta({ id: "ToolStdioTemplateCreate" });
export type ToolStdioTemplateCreate = z.infer<typeof ToolStdioTemplateCreate>;
/** No `key`: a template key is the first half of how a connection finds its command, and nothing renames it. */
export const ToolStdioTemplatePatch = z.object({ name: Name.optional(), command: z.string().min(1).max(200).optional(), args: z.array(z.string().max(500)).max(50).optional(), envKeys: z.array(SecretKey).max(16).optional(), status: z.enum(["active", "disabled"]).optional() });
export type ToolStdioTemplatePatch = z.infer<typeof ToolStdioTemplatePatch>;

// ---- What an agent sees ----
export const AgentTool = z.object({ name: z.string(), title: z.string(), description: z.string(), inputSchema: z.record(z.string(), z.unknown()), riskLevel: ToolRiskLevelSchema, connectionName: z.string(), connectionId: Id.optional() }).meta({ id: "AgentTool" });
export type AgentTool = z.infer<typeof AgentTool>;
export const AgentToolList = z.object({ items: z.array(AgentTool) }).meta({ id: "AgentToolList" });
export const AgentToolCall = z.object({ expectedConnectionId: Id.optional(), clientRequestId: Id.optional(), deliveryWorkProductId: Id.optional(), arguments: z.record(z.string(), z.unknown()).default({}) }).meta({ id: "AgentToolCall" });
/**
 * What the agent gets back. `status` is the whole answer: `ok` carries the result, and every other value carries
 * one sentence the model can act on — `denied` ("ask the operator"), `awaiting_approval` ("it is in their inbox"),
 * `rate_limited` ("try after {retryAt}"), `failed` ("upstream said this"). No stack trace, no credential, no policy id.
 */
export const AgentToolResult = z.object({ status: z.enum(["ok", "waiting", "denied", "awaiting_approval", "rate_limited", "failed"]), message: z.string(), result: z.unknown().nullable(), invocationId: Id, retryAt: z.iso.datetime().nullable() }).meta({ id: "AgentToolResult" });
export type AgentToolResult = z.infer<typeof AgentToolResult>;

// ---- P5b: the outbound MCP gateway ----

/**
 * A door an outside assistant is pointed at. `agentId` is the whole of what it says about access: a gateway speaks
 * as that agent, so what it may reach is what that agent may reach. `url` is what the operator pastes into their
 * assistant, built from the instance's public URL, and is the only field here anybody has to copy.
 *
 * Nothing on this shape is a credential. There is no token field, no hash, no prefix of a hash — a gateway's tokens
 * are their own resource, and a listing of those answers `ToolMcpGatewayToken`, which has no plaintext either.
 */
export const ToolMcpGateway = z
  .object({
    id: Id,
    companyId: Id,
    publicId: z.string(),
    name: Name,
    description: Description,
    status: z.enum(["active", "disabled"]),
    agentId: Id,
    agentName: z.string(),
    url: z.string(),
    tokenCount: z.number().int().nonnegative(),
    sessionCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "ToolMcpGateway" });
export type ToolMcpGateway = z.infer<typeof ToolMcpGateway>;
export const ToolMcpGatewayList = z.object({ items: z.array(ToolMcpGateway) }).meta({ id: "ToolMcpGatewayList" });
export const ToolMcpGatewayCreate = z.object({ name: Name, description: Description.default(""), agentId: Id }).meta({ id: "ToolMcpGatewayCreate" });
export type ToolMcpGatewayCreate = z.infer<typeof ToolMcpGatewayCreate>;
/**
 * No `agentId`: re-pointing a live gateway at another agent would silently change what every token already handed
 * out can reach. Pointing it somewhere else is making another gateway and disabling this one.
 */
export const ToolMcpGatewayPatch = z.object({ name: Name.optional(), description: Description.optional(), status: z.enum(["active", "disabled"]).optional() }).meta({ id: "ToolMcpGatewayPatch" });
export type ToolMcpGatewayPatch = z.infer<typeof ToolMcpGatewayPatch>;

/** One credential, as every read of it answers: the prefix tells two apart, and the rest is what happened to it. */
export const ToolMcpGatewayToken = z
  .object({
    id: Id,
    gatewayId: Id,
    name: Name,
    keyPrefix: z.string(),
    expiresAt: z.iso.datetime().nullable(),
    lastUsedAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ToolMcpGatewayToken" });
export type ToolMcpGatewayToken = z.infer<typeof ToolMcpGatewayToken>;
export const ToolMcpGatewayTokenList = z.object({ items: z.array(ToolMcpGatewayToken) }).meta({ id: "ToolMcpGatewayTokenList" });
/** `expiresInDays` absent means a token that does not expire, which is the operator's call to make and not ours. */
export const ToolMcpGatewayTokenCreate = z.object({ name: Name, expiresInDays: z.number().int().min(1).max(3650).optional() }).meta({ id: "ToolMcpGatewayTokenCreate" });
export type ToolMcpGatewayTokenCreate = z.infer<typeof ToolMcpGatewayTokenCreate>;
/** The one and only shape with a plaintext token on it, answered by the create and by nothing else, ever. */
export const ToolMcpGatewayTokenIssued = z.object({ ...ToolMcpGatewayToken.shape, token: z.string() }).meta({ id: "ToolMcpGatewayTokenIssued" });
export type ToolMcpGatewayTokenIssued = z.infer<typeof ToolMcpGatewayTokenIssued>;

/** An MCP client that has opened this gateway. `clientName` is what it called itself: shown, never matched on. */
export const ToolMcpGatewaySession = z
  .object({
    id: Id,
    gatewayId: Id,
    tokenId: Id,
    clientName: z.string(),
    protocolVersion: z.string(),
    expiresAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ToolMcpGatewaySession" });
export type ToolMcpGatewaySession = z.infer<typeof ToolMcpGatewaySession>;
export const ToolMcpGatewaySessionList = z.object({ items: z.array(ToolMcpGatewaySession) }).meta({ id: "ToolMcpGatewaySessionList" });

/**
 * The protocol door's body. Deliberately loose about `params`: this is JSON-RPC 2.0 as MCP speaks it, the arguments
 * of a `tools/call` are whatever the upstream tool's own schema says, and a gateway that validated them here would
 * be a second opinion about a schema the catalog already carries and the connector already enforces.
 */
export const McpJsonRpcRequest = z
  .object({
    jsonrpc: z.literal("2.0").default("2.0"),
    id: z.union([z.string(), z.number(), z.null()]).default(null),
    method: z.string().min(1).max(100),
    params: z.record(z.string(), z.unknown()).default({}),
  })
  .meta({ id: "McpJsonRpcRequest" });
export type McpJsonRpcRequest = z.infer<typeof McpJsonRpcRequest>;
/** One envelope for every method's answer, because JSON-RPC's own answer shape is `result` xor `error`. */
export const McpJsonRpcResponse = z.record(z.string(), z.unknown()).meta({ id: "McpJsonRpcResponse" });

// ---- §5.3: who can use each tool of a connection, and the switch that turns one agent off ----

export const ConnectionScope = z.enum(["organization", "teams"]);
export type ConnectionScope = z.infer<typeof ConnectionScope>;

/** Who can use one tool of a connection. `teamIds` is empty unless the scope is `teams`. */
export const ToolScope = z.object({ identity: z.string(), name: z.string(), scope: ConnectionScope, teamIds: z.array(Id) }).meta({ id: "ToolScope" });
export type ToolScope = z.infer<typeof ToolScope>;
export const ToolScopeList = z.object({ items: z.array(ToolScope) }).meta({ id: "ToolScopeList" });
/**
 * One Composio toolkit, as the rules screen names it. `prefix` starts the slug of each tool of the toolkit, such as
 * `GMAIL_`. `connected` is true when the account sweep found the toolkit connected on this connection.
 */
export const ComposioToolkit = z.object({ prefix: z.string(), name: z.string(), connected: z.boolean() }).meta({ id: "ComposioToolkit" });
export type ComposioToolkit = z.infer<typeof ComposioToolkit>;
export const ComposioToolkitList = z.object({ items: z.array(ComposioToolkit) }).meta({ id: "ComposioToolkitList" });
export const ToolScopePut = z
  .object({ scope: ConnectionScope, teamIds: z.array(Id).max(50).default([]) })
  .refine((put) => put.scope === "organization" || put.teamIds.length > 0, { path: ["teamIds"], message: "Pick at least one team" })
  .meta({ id: "ToolScopePut" });
export type ToolScopePut = z.infer<typeof ToolScopePut>;

/** One tool an agent's scope reaches, and whether the person left the agent on for it. */
export const AgentToolSwitch = z.object({ connectionId: Id, connectionName: z.string(), identity: z.string(), name: z.string(), on: z.boolean() }).meta({ id: "AgentToolSwitch" });
export type AgentToolSwitch = z.infer<typeof AgentToolSwitch>;
export const AgentToolSwitchList = z.object({ items: z.array(AgentToolSwitch) }).meta({ id: "AgentToolSwitchList" });
export const AgentToolAccessAction = z.object({
  toolName: z.string(), label: z.string(), permission: z.enum(["allow", "ask", "off"]), reason: z.string(),
  governingToolName: z.string().optional(), governingFunctionId: Id.optional(),
  source: z.enum(["team", "organization", "default", "policy", "rule", "agent", "scope"]),
  businessFunctionId: Id.nullable(), businessFunctionName: z.string().nullable(), teamSlug: z.string().nullable(),
});
export const AgentToolAccessInspection = z.object({
  groups: z.array(AgentToolSwitch.extend({ switchable: z.boolean().optional(), provider: ConnectAggregator.optional(), actions: z.array(AgentToolAccessAction) })),
}).meta({ id: "AgentToolAccessInspection" });
export type AgentToolAccessInspection = z.infer<typeof AgentToolAccessInspection>;
export const AgentToolSwitchPut = z.object({ on: z.boolean() }).meta({ id: "AgentToolSwitchPut" });
export type AgentToolSwitchPut = z.infer<typeof AgentToolSwitchPut>;

/**
 * One tool on the Tools page, with its setting for one team or for every team.
 *
 * `toolName` is the catalog name, a Composio slug, or `*` for every tool of the connection that has no row of its
 * own. `source` is `person` when a row of the person decides the setting. `scope` names the level of that row:
 * `team` for the team's row and `everyTeam` for a row for every team. It is null for a default. For the `*` row with
 * no row of the person, `permission` is null. The `defaultPermission` of a `*` row is `eachTool`: each tool keeps
 * its own default. The `*` row of a Composio connection has the effect `includesRisky`, because it also holds each
 * slug that deletes, spends or publishes. Its `note` says so to the person. Every other row has no note.
 */
export const ToolPermissionSetting = z
  .object({
    toolName: z.string(),
    phrase: z.string(),
    governingToolName: z.string().optional(),
    serviceIdentity: z.string().optional(),
    serviceName: z.string().optional(),
    note: z.string().nullable(),
    effect: z.enum(["delete", "spend", "publish", "other", "includesRisky"]).nullable(),
    permission: z.enum(TOOL_PERMISSIONS).nullable(),
    source: z.enum(["person", "default"]),
    scope: z.enum(["team", "everyTeam"]).nullable(),
    defaultPermission: z.enum([...TOOL_PERMISSIONS, "eachTool"]).nullable(),
  })
  .meta({ id: "ToolPermissionSetting" });
export type ToolPermissionSetting = z.infer<typeof ToolPermissionSetting>;

/** One connection on the Tools page, and its tools. */
export const ToolPermissionConnection = z
  .object({ connectionId: Id, name: z.string(), applicationKey: z.string(), enabled: z.boolean(), tools: z.array(ToolPermissionSetting) })
  .meta({ id: "ToolPermissionConnection" });
export type ToolPermissionConnection = z.infer<typeof ToolPermissionConnection>;

/**
 * Task C2: one act inside Flywheel on a team's Tools page. The team's standard guardrail backs it, and the rules
 * routes change it.
 *
 * `permission` is `ask` while a rule that holds the act for the team is active, and `allow` when none is. `scope`
 * names where the holding rule is: `team` for a rule of the team, `everyTeam` for a rule for every team, and null
 * when no rule holds the act. A rule for every team changes on the organization's Rules page.
 *
 * Allow drops each guardrail of `holdingRuleIds`. `ownRuleIds` are the rules of the person, or of a catalog entry,
 * that also hold the act for the team. The page never drops them: while one holds the act, the row stays Ask me
 * first and links to the Rules page. Ask me first restores `restoreRuleId`, the team's removed guardrail.
 * When the team has no removed guardrail, Ask me first writes the rule again from `text` and `setting`.
 */
export const FlywheelActSetting = z
  .object({
    act: ActKind,
    phrase: z.string(),
    text: z.string(),
    setting: RuleSetting.nullable(),
    permission: z.enum(["ask", "allow"]),
    scope: z.enum(["team", "everyTeam"]).nullable(),
    holdingRuleIds: z.array(Id),
    ownRuleIds: z.array(Id).default([]),
    restoreRuleId: Id.nullable(),
  })
  .meta({ id: "FlywheelActSetting" });
export type FlywheelActSetting = z.infer<typeof FlywheelActSetting>;

/** Task C2: the group "Flywheel" on a team's Tools page: the acts inside Flywheel that a guardrail holds. */
export const FlywheelGroup = z.object({ name: z.string(), acts: z.array(FlywheelActSetting) }).meta({ id: "FlywheelGroup" });
export type FlywheelGroup = z.infer<typeof FlywheelGroup>;

/**
 * One web tool on the Tools page: web search or web fetch. Its setting is Allow or Off. `source` is `person` when a
 * row of the person decides the setting. `scope` is the level of that row: `team` for the team's row and
 * `everyTeam` for a row for every team. It is null for the default. A team's row wins over the row for every team.
 */
export const WebToolSetting = z
  .object({ toolName: z.enum(WEB_TOOLS), permission: z.enum(WEB_TOOL_PERMISSIONS), source: z.enum(["person", "default"]), scope: z.enum(["team", "everyTeam"]).nullable() })
  .meta({ id: "WebToolSetting" });
export type WebToolSetting = z.infer<typeof WebToolSetting>;

/** The body of a PUT of one web tool. A null team means every team. A web tool takes no "Ask me first". */
export const WebToolPermissionWrite = z
  .object({ businessFunctionId: Id.nullable(), toolName: z.enum(WEB_TOOLS), permission: z.enum(WEB_TOOL_PERMISSIONS) })
  .meta({ id: "WebToolPermissionWrite" });
export type WebToolPermissionWrite = z.infer<typeof WebToolPermissionWrite>;

/** The keys of a DELETE of one web tool, in the query. With no `businessFunctionId`, the setting for every team is cleared. */
export const WebToolPermissionClear = z.object({ businessFunctionId: Id.optional(), toolName: z.enum(WEB_TOOLS) });
export type WebToolPermissionClear = z.infer<typeof WebToolPermissionClear>;

/**
 * The Tools page of one team, or of every team when `businessFunctionId` is null. `webTools` is the group of the web
 * tools. `flywheel` is the group of Flywheel's own acts on a team's page, and null on the page for every team.
 */
export const ToolPermissionList = z
  .object({ businessFunctionId: Id.nullable(), webTools: z.array(WebToolSetting), items: z.array(ToolPermissionConnection), flywheel: FlywheelGroup.nullable().default(null) })
  .meta({ id: "ToolPermissionList" });
export type ToolPermissionList = z.infer<typeof ToolPermissionList>;

/**
 * The body of a PUT: the keys of one setting and the person's choice. A null team means every team. An Allow on the
 * `*` row of a Composio connection needs `confirmAllowsRisky`, because it lets each tool that deletes, spends or
 * publishes run with no request.
 */
export const ToolPermissionWrite = z
  .object({ businessFunctionId: Id.nullable(), connectionId: Id, toolName: z.string().min(1).max(200), permission: z.enum(TOOL_PERMISSIONS), confirmAllowsRisky: z.boolean().optional() })
  .meta({ id: "ToolPermissionWrite" });
export type ToolPermissionWrite = z.infer<typeof ToolPermissionWrite>;

/** The keys of a DELETE, in the query. With no `businessFunctionId`, the setting for every team is cleared. */
export const ToolPermissionClear = z.object({ businessFunctionId: Id.optional(), connectionId: Id, toolName: z.string().min(1).max(200) });
export type ToolPermissionClear = z.infer<typeof ToolPermissionClear>;

/**
 * The answer to a PUT or a DELETE. `scope` is `everyTeam` when the setting holds for every team. `permission` is
 * null after a DELETE. `previous` is the person's choice before, or null when the tool had no row. `released`
 * counts the waiting calls that went ahead. After a PUT for every team, `overriddenBy` lists each team whose own row
 * still decides the tool for that team. It is empty after any other write.
 */
export const ToolPermissionWriteResult = z
  .object({
    businessFunctionId: Id.nullable(),
    connectionId: Id,
    toolName: z.string(),
    scope: z.enum(["team", "everyTeam"]),
    permission: z.enum(TOOL_PERMISSIONS).nullable(),
    previous: z.enum(TOOL_PERMISSIONS).nullable(),
    released: z.number().int().nonnegative(),
    overriddenBy: z.array(z.object({ businessFunctionId: Id, permission: z.enum(TOOL_PERMISSIONS) })),
  })
  .meta({ id: "ToolPermissionWriteResult" });
export type ToolPermissionWriteResult = z.infer<typeof ToolPermissionWriteResult>;
