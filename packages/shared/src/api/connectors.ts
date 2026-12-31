import { z } from "zod";
import { ConnectorKindKey } from "../connectors/kinds";
import { Id } from "../domain/slug";
import { SecretKey } from "./secrets";
import { AggregatorProvider } from "./aggregators";

/**
 * The connector catalogue: every service a company could reach, whatever it would reach it through.
 *
 * There are 1,576 of them, and they do not arrive from one place or carry the same metadata, which is the fact
 * that shapes everything here:
 *
 * - **`builtin`** — definitions we write, the only tier with a full `methods[]` and a local brand asset.
 * - **`composio`** — the toolkits a Composio account offers. Over fifteen hundred of them, and each is a name
 *   and a slug and *nothing else*: no logo, no description, no category. The catalogue is mostly this tier, so
 *   a card design that needs a logo is a card design that fails for most of the catalogue.
 * - **`arcade`** — the apps an Arcade account offers. A couple of hundred, each with a logo URL of its own.
 * - **`mcp`** — remote MCP servers a company can connect without a deal, each carrying the server URL and how
 *   it authenticates.
 *
 * A service offered by two aggregators is one entry with two sources, merged on `identity` below.
 */
export const CONNECTOR_SOURCES = ["builtin", "composio", "arcade", "mcp"] as const;
export const ConnectorSource = z.enum(CONNECTOR_SOURCES);
export type ConnectorSource = z.infer<typeof ConnectorSource>;

export const CONNECTOR_CATEGORIES = ["ai", "analytics", "commerce", "communication", "content", "data", "developer", "productivity", "other"] as const;
export const ConnectorCategory = z.enum(CONNECTOR_CATEGORIES);
export type ConnectorCategory = z.infer<typeof ConnectorCategory>;

/**
 * How much a connector's tools can do, in four steps rather than a sentence, because it is sorted and filtered
 * on. S1 reads. S2 writes inside the service. S3 reaches people or money. S4 is destructive or administrative.
 */
export const CONNECTOR_RISK_TIERS = ["S1", "S2", "S3", "S4"] as const;
export const ConnectorRiskTier = z.enum(CONNECTOR_RISK_TIERS);
export type ConnectorRiskTier = z.infer<typeof ConnectorRiskTier>;

export const CONNECTOR_AUTH_KINDS = ["oauth", "api_key", "none"] as const;
export const ConnectorAuthKind = z.enum(CONNECTOR_AUTH_KINDS);
export type ConnectorAuthKind = z.infer<typeof ConnectorAuthKind>;

/** One input a connect form asks for. `secret` fields go to the vault and are never read back. */
export const ConnectorField = z
  .object({
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(120),
    type: z.enum(["text", "password", "url", "select"]).default("text"),
    required: z.boolean().default(true),
    secret: z.boolean().default(false),
    placeholder: z.string().max(200).optional(),
    help: z.string().max(400).optional(),
    options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  })
  .meta({ id: "ConnectorField" });
export type ConnectorField = z.infer<typeof ConnectorField>;

/**
 * One way to connect a service. A connector can have several — Slack by OAuth or by a bot token — and the method
 * the operator picks is what decides the dialog: `oauth` is a sign-in, `api_key` renders these fields.
 */
export const ConnectorOAuthClientPut = z.object({ clientId: z.string().trim().min(1).max(2048), clientSecret: z.string().trim().min(1).max(4096) });
export const ConnectorOAuthClientStatus = z.object({ configured: z.boolean(), redirectUri: z.url() });

export const ConnectorMethod = z
  .object({
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(120),
    auth: ConnectorAuthKind,
    oauthClient: z.literal("google").optional(),
    oauthScopes: z.array(z.string()).optional(),
    transport: z.enum(["mcp_http", "local_stdio", "rest_api", "plugin"]),
    riskTier: ConnectorRiskTier.default("S2"),
    /** Where the service lives, when it is the same address for everybody. Null where the operator supplies it. */
    serverUrl: z.string().max(2048).nullable().default(null),
    /** Shown in the address field where there is no default to prefill. */
    serverUrlPlaceholder: z.string().max(200).optional(),
    /** Header or query parameter a key is presented in, for `api_key` methods. */
    keyPlacement: z.object({ location: z.enum(["header", "query"]), name: z.string().max(120), prefix: z.string().max(32).nullable().default(null) }).optional(),
    fields: z.array(ConnectorField).max(12).default([]),
    /** One or two sentences on when to pick this method over the connector's others. */
    whenToUse: z.string().max(400).optional(),
    docsUrl: z.string().max(2048).optional(),
  })
  .meta({ id: "ConnectorMethod" });
export type ConnectorMethod = z.infer<typeof ConnectorMethod>;

/**
 * What a mark needs behind it to survive the page it is painted on.
 *
 * A brand mark is artwork somebody else drew for their own background, and roughly a tenth of the catalogue is
 * drawn for one ground only: black line art that disappears on our dark page, and white-on-transparent marks
 * that disappear on our light one. Recolouring somebody's logo is not an option, so the page puts a plate
 * behind it instead. Which one is not a judgement call — `scripts/fetch-connector-logos.mjs` samples the
 * asset's own ink and writes the answer here.
 */
export const CONNECTOR_LOGO_TREATMENTS = ["none", "plate", "inverse"] as const;
export const ConnectorLogoTreatment = z.enum(CONNECTOR_LOGO_TREATMENTS);
export type ConnectorLogoTreatment = z.infer<typeof ConnectorLogoTreatment>;

/**
 * How a connector is drawn. `logo` and `darkLogo` are paths we serve, never a provider's own host: a catalogue
 * that fetches fifteen hundred images from fifteen hundred origins at render time is a catalogue that leaks a
 * browsing history and loads at the speed of the slowest of them. `remoteLogo` records where an aggregator said
 * its art lives, so an ingestion can fetch it once; nothing renders from it.
 */
export const ConnectorBranding = z
  .object({
    logo: z.string().max(512).nullable().default(null),
    darkLogo: z.string().max(512).nullable().default(null),
    remoteLogo: z.string().max(2048).nullable().default(null),
    /** Absent for a connector with no asset, which has no mark to treat. */
    treatment: ConnectorLogoTreatment.optional(),
  })
  .meta({ id: "ConnectorBranding" });
export type ConnectorBranding = z.infer<typeof ConnectorBranding>;

export const ConnectorDefinition = z
  .object({
    /** The merge key: lower-case, a trailing " mcp"/" api" removed, and every non-alphanumeric dropped. */
    identity: z.string().min(1).max(120),
    slug: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    description: z.string().max(600).default(""),
    categories: z.array(ConnectorCategory).default([]),
    /** Every tier this service came from. Two aggregators offering the same service is one entry, not two. */
    sources: z.array(ConnectorSource).min(1),
    /** What each aggregator calls it, so a connect knows which toolkit to ask for. */
    toolkits: z.record(z.string(), z.string()).default({}),
    branding: ConnectorBranding,
    methods: z.array(ConnectorMethod).default([]),
    docsUrl: z.string().max(2048).nullable().default(null),
    /**
     * The page where a person signs in to this tool in a browser. It can be an account page: YouTube signs in at
     * accounts.google.com. Null when the tool has no browser sign-in that the product knows.
     */
    signInUrl: z.url().max(2048).nullable().default(null),
    featured: z.boolean().default(false),
  })
  .meta({ id: "ConnectorDefinition" });
export type ConnectorDefinition = z.infer<typeof ConnectorDefinition>;

/** What the browse page reads. `connected` is folded in per company so a connected service can be marked. */
export const ConnectorListItem = ConnectorDefinition.extend({ connected: z.boolean().default(false) }).meta({ id: "ConnectorListItem" });
export type ConnectorListItem = z.infer<typeof ConnectorListItem>;

/**
 * A page of the catalogue. Fifteen hundred entries is too many to send at once and too many to scroll, so the
 * page asks for what it is showing: a query, a source, a category, and a cursor.
 */
export const ConnectorPage = z
  .object({
    items: z.array(ConnectorListItem),
    /** The whole catalogue's size under the current filters, so the page can say how many it is choosing from. */
    total: z.number().int().nonnegative(),
    nextCursor: z.number().int().nonnegative().nullable(),
    /** How many there are per source and per category, for the filter chips to carry counts. */
    sourceCounts: z.record(z.string(), z.number().int().nonnegative()),
    categoryCounts: z.record(z.string(), z.number().int().nonnegative()),
  })
  .meta({ id: "ConnectorPage" });
export type ConnectorPage = z.infer<typeof ConnectorPage>;

/**
 * The merge key, and the one piece of logic that has to agree between ingestion and lookup: the same service
 * spelled two ways by two aggregators must land on one entry, or the catalogue shows it twice.
 */
const IDENTITY_ALIASES: Record<string, string> = {
  closeio: "close",
  microsoftexcel: "excel",
  microsoftonedrive: "onedrive",
  microsoftsharepoint: "sharepoint",
  microsoftteams: "teams",
  squareup: "square",
  x: "twitter",
  googledrive: "googledrive",
};

export function connectorIdentity(value: string): string {
  const stripped = value
    .toLowerCase()
    .replace(/\s+(mcp|api)$/u, "")
    .replace(/[^a-z0-9]/gu, "");
  return IDENTITY_ALIASES[stripped] ?? stripped;
}

/**
 * What authorizing one catalogue entry *inside* an aggregator came back with.
 *
 * Most of the catalogue is reached through Composio or Arcade rather than directly, so connecting Slack is not a
 * new tool connection — the company already has one, the aggregator account itself. It is authorizing the Slack
 * toolkit inside that account, and the three answers below are the whole of what an aggregator can say about it.
 */
export const CONNECTOR_SETUP_STATUSES = ["connected", "authorization_required", "not_connected", "configured_unverified", "confirmation_required"] as const;
export const ConnectorSetupStatus = z.enum(CONNECTOR_SETUP_STATUSES);
export type ConnectorSetupStatus = z.infer<typeof ConnectorSetupStatus>;

/**
 * What the operator reads about the attempt, as a code the web renders from `en.json` — the server composes no
 * copy here, for the same reason `AggregatorMessageCode` exists: Composio's refusals quote a masked fragment of
 * the API key back at you, and an MCP transport error carries the whole response body. Nothing a provider says
 * reaches the page.
 */
export const CONNECTOR_CONNECT_MESSAGE_CODES = [
  /** The aggregator holds a live account for this toolkit. */
  "connected",
  /** The aggregator handed back a link; the operator finishes in their browser. Params: `service`. */
  "authorization_required",
  /** The aggregator answered, and holds nothing for this toolkit. */
  "not_connected",
  /** The aggregator's own connection offers no tool that could authorize a toolkit. Refresh its catalogue. */
  "no_management_tool",
  /** The aggregator answered and refused our credential. */
  "key_rejected",
  "confirm_restricted",
  "account_read_unavailable",
  "quota",
  "check_unavailable",
  /** The aggregator answered with something we could not use, and it was not about the credential. */
  "provider_error",
  /** No answer at all: DNS, connection refused, or our own timeout. */
  "unreachable",
] as const;
export const ConnectorConnectMessageCode = z.enum(CONNECTOR_CONNECT_MESSAGE_CODES);
export type ConnectorConnectMessageCode = z.infer<typeof ConnectorConnectMessageCode>;

/**
 * One account an aggregator holds for a toolkit. Identity and state only: an aggregator's account record also
 * carries the access token it is holding on the company's behalf, and that must not travel to a page.
 */
export const ConnectorAppAccount = z
  .object({
    id: z.string().max(200),
    /** What the operator named it in the aggregator's own console, where they named it anything. */
    alias: z.string().max(100).nullable(),
    /** The aggregator's own word, upper-cased: ACTIVE, INITIATED, EXPIRED, and whatever else it invents. */
    status: z.string().max(40),
    isDefault: z.boolean(),
  })
  .meta({ id: "ConnectorAppAccount" });
export type ConnectorAppAccount = z.infer<typeof ConnectorAppAccount>;

export const InstalledServiceAccount = z.object({
  connectionId: Id, identity: z.string(), name: z.string(), provider: z.union([AggregatorProvider, z.literal("direct")]),
  account: ConnectorAppAccount.nullable(), checkedAt: z.iso.datetime(),
});
export type InstalledServiceAccount = z.infer<typeof InstalledServiceAccount>;
export const InstalledServiceAccounts = z.object({ items: z.array(InstalledServiceAccount) });

/**
 * How to connect: through an aggregator the company holds, or directly by one of the definition's own methods.
 *
 * The direct shape carries the method's field values. A `secret` field's value lands in the vault under a key
 * the server derives and is never read back; it is in this request and then nowhere a listing can reach.
 */
export const AccessConnectBinding = z.object({ requestId: Id, expectedAttemptId: Id });
export type AccessConnectBinding = z.infer<typeof AccessConnectBinding>;

export const ConnectorConnectViaAggregator = z
  .object({
    provider: AggregatorProvider,
    /**
     * True to add one more account for the tool, though an account is already active. The answer then carries
     * the sign-in link of the new account. Composio only: Arcade holds one sign-in for each tool.
     */
    another: z.boolean().optional(),
    accessRequest: AccessConnectBinding.optional(),
    /** The name of the new account in the aggregator. A team's connect task sends the team's name. */
    alias: z.string().trim().min(1).max(100).optional(),
  })
  .meta({ id: "ConnectorConnectViaAggregator" });
export const ConnectorConnectDirect = z
  .object({
    method: z.string().min(1).max(64),
    /** Where the method has no fixed address: the operator's own server URL. */
    serverUrl: z.url().max(2048).optional(),
    /** Confirm that the operator accepts a key whose account-read permission is restricted. */
    confirmRestricted: z.literal(true).optional(),
    savedSecretKey: z.literal("ELEVENLABS_API_KEY").optional(),
    accessRequest: AccessConnectBinding.optional(),
    values: z.record(z.string().max(64), z.string().max(16384)).default({}),
  })
  .meta({ id: "ConnectorConnectDirect" });
export const ConnectorConnectRequest = z.union([ConnectorConnectViaAggregator, ConnectorConnectDirect]).meta({ id: "ConnectorConnectRequest" });
export type ConnectorConnectRequest = z.infer<typeof ConnectorConnectRequest>;
export type ConnectorConnectDirect = z.infer<typeof ConnectorConnectDirect>;

/** Which route a status question is about: one of the aggregators, or the company's own connection to the service. */
export const ConnectorRoute = z.enum([...AggregatorProvider.options, "direct"]);
export type ConnectorRoute = z.infer<typeof ConnectorRoute>;

export const ConnectorConnectResult = z
  .object({
    identity: z.string().min(1).max(120),
    provider: ConnectorRoute,
    /** What this aggregator calls the service, or the connection's own name on a direct route. */
    toolkit: z.string().min(1).max(200),
    status: ConnectorSetupStatus,
    /** Where to send the browser, and null in every other case. Never a link the aggregator did not vouch for. */
    authorizationUrl: z.url().max(2048).nullable(),
    /** What the aggregator already holds for this toolkit, so a card can say which account is authorized. */
    accounts: z.array(ConnectorAppAccount),
    accessHandoffMatched: z.boolean().optional(),
    messageCode: ConnectorConnectMessageCode,
    messageParams: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
  })
  .meta({ id: "ConnectorConnectResult" });
export type ConnectorConnectResult = z.infer<typeof ConnectorConnectResult>;

/** The aggregators a catalogue tool can be reached through. */
export const ConnectAggregator = z.enum(["composio", "arcade"]).meta({ id: "ConnectAggregator" });
export type ConnectAggregator = z.infer<typeof ConnectAggregator>;

/** One way to connect one tool. `waysToConnect` lists them best first. */
export const ConnectWay = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("connected"), through: z.enum(["composio", "arcade", "direct", "browser"]), connectionId: Id.nullable() }),
    z.object({ kind: z.literal("aggregator"), provider: ConnectAggregator, held: z.boolean() }),
    z.object({ kind: z.literal("direct"), methodKey: z.string().min(1).max(64), label: z.string().min(1).max(200), auth: ConnectorAuthKind }),
    z.object({ kind: z.literal("browser"), signInUrl: z.url() }),
  ])
  .meta({ id: "ConnectWay" });
export type ConnectWay = z.infer<typeof ConnectWay>;

/** One tool and its ways. `connected` is true when the first way is `connected`. */
export const ToolWays = z
  .object({ identity: z.string().min(1).max(120), name: z.string().min(1).max(120), logo: z.string().nullable(), connected: z.boolean(), ways: z.array(ConnectWay) })
  .meta({ id: "ToolWays" });
export type ToolWays = z.infer<typeof ToolWays>;

/**
 * The tools of one kind: connected first, then the suggested one, then the rest by name. `recommended` is the tool
 * the kind suggests among the paid ones. `onThisMachine` is a way the media install put on this machine, which costs
 * nothing and is no connection.
 */
export const KindTools = z
  .object({
    kind: ConnectorKindKey,
    label: z.string(),
    tools: z.array(ToolWays),
    recommended: z.string().optional(),
    onThisMachine: z.object({ name: z.string(), command: z.string(), job: z.string() }).optional(),
  })
  .meta({ id: "KindTools" });
export type KindTools = z.infer<typeof KindTools>;

/**
 * The connection the team of a connect task uses for its tool: one aggregator account, or the saved login in the
 * organization's browser. `account` is the alias or the ID of the aggregator account, and null for the browser.
 */
export const ConnectTaskConnection = z
  .object({
    identity: z.string().min(1).max(120),
    through: z.enum(["composio", "arcade", "browser"]),
    account: z.string().trim().min(1).max(200).nullable().default(null),
  })
  .meta({ id: "ConnectTaskConnection" });
export type ConnectTaskConnection = z.infer<typeof ConnectTaskConnection>;

/** A connect task, as its page reads it: the slot, the tool the person picked, and the tools of the kind. */
export const ConnectTaskView = z
  .object({
    taskId: Id,
    slotKey: z.string(),
    label: z.string(),
    purpose: z.string(),
    picked: z.string().nullable(),
    suggested: z.string().nullable(),
    tools: KindTools,
    /** Part 1: true when the task holds nothing. The person may say "Not now". */
    optional: z.boolean(),
    /** The name of the team the task belongs to. A second aggregator account takes it as its name. */
    teamName: z.string().nullable().default(null),
    /** The connection the person said the team uses. Null until the person says it. */
    connection: ConnectTaskConnection.nullable().default(null),
  })
  .meta({ id: "ConnectTaskView" });
export type ConnectTaskView = z.infer<typeof ConnectTaskView>;

/** The tool the person picks for a connect task, by catalogue identity. */
export const ConnectTaskPick = z.object({ identity: z.string().min(1).max(120) }).meta({ id: "ConnectTaskPick" });
export type ConnectTaskPick = z.infer<typeof ConnectTaskPick>;

/** A connect through an aggregator, saved while the organization sets the aggregator up. */
export const PendingConnectCreate = z
  .object({
    accessRequest: AccessConnectBinding.optional(),
    provider: ConnectAggregator,
    identity: z.string().min(1).max(120),
    /**
     * A path in this app, such as `/c/acme/tasks/ACME-3`. A full URL is refused. A browser reads a backslash as a
     * slash and drops tabs and newlines, so the path has no backslash, no space and no control character, and no
     * slash after the first one.
     */
    // eslint-disable-next-line no-control-regex -- the control characters are what this refuses.
    returnPath: z.string().max(500).regex(/^\/(?![/\\])[^\\\x00-\x20]*$/, "A path in this app"),
  })
  .meta({ id: "PendingConnectCreate" });
export type PendingConnectCreate = z.infer<typeof PendingConnectCreate>;

export const PendingConnect = PendingConnectCreate.extend({
  id: Id,
  /** The tool's status in the aggregator, read now. `connected` means the row is gone and the page may return. */
  status: ConnectorSetupStatus,
}).meta({ id: "PendingConnect" });
export type PendingConnect = z.infer<typeof PendingConnect>;

/**
 * Why a sweep of the aggregator's accounts can or cannot run.
 *
 * `available` is the only one that sweeps. The rest each have their own sentence, because "you have not
 * connected Composio" and "Arcade cannot do this yet" are different problems with different next steps, and a
 * single "unavailable" would send an operator to fix the wrong one.
 */
export const CONNECTOR_APPS_AVAILABILITIES = ["available", "not_configured", "disabled", "unsupported", "setup_required"] as const;
export const ConnectorAppsAvailability = z.enum(CONNECTOR_APPS_AVAILABILITIES);
export type ConnectorAppsAvailability = z.infer<typeof ConnectorAppsAvailability>;

/** The reason, as a code. The sentence is the web's, from `en.json`, as everywhere else the server reports a refusal. */
export const CONNECTOR_APPS_MESSAGE_CODES = [
  /** No aggregator account is connected, so there is nothing to ask. */
  "no_account",
  /** The account exists but is disabled or draft. */
  "account_disabled",
  /** The gateway does not expose the tool that lists accounts. Refresh its actions. */
  "no_management_tool",
  /**
   * Arcade lists accounts on its REST admin API, not on its MCP endpoint, and that needs a project API key an
   * OAuth sign-in never issues. Sweeping by calling each toolkit's authorization tool would *start* a hundred
   * real sign-ins to find out whether any had already happened, so this says so instead.
   */
  "arcade_needs_project_key",
] as const;
export const ConnectorAppsMessageCode = z.enum(CONNECTOR_APPS_MESSAGE_CODES);
export type ConnectorAppsMessageCode = z.infer<typeof ConnectorAppsMessageCode>;

/** `never` is a company that has not swept yet, which is not an error and should not read like one. */
export const CONNECTOR_APP_SYNC_STATUSES = ["never", "syncing", "ready", "error", "unsupported"] as const;
export const ConnectorAppSyncStatus = z.enum(CONNECTOR_APP_SYNC_STATUSES);
export type ConnectorAppSyncStatus = z.infer<typeof ConnectorAppSyncStatus>;

/** What the connectors page watches while a sweep runs, and reads once when it opens. */
export const ConnectorAppSyncState = z
  .object({
    provider: AggregatorProvider,
    availability: ConnectorAppsAvailability,
    messageCode: ConnectorAppsMessageCode.nullable(),
    status: ConnectorAppSyncStatus,
    /** Services asked about so far, and how many there are: the progress line reads these two. */
    checked: z.number().int().min(0),
    total: z.number().int().min(0),
    /** Services the aggregator did not answer about. A count, because naming 1,400 of them helps nobody. */
    failed: z.number().int().min(0),
    lastCompletedAt: z.string().nullable(),
    /** Whether what we know is old enough that the page should offer to check again. */
    stale: z.boolean(),
    /** How many services this account has authorized, which is the one number worth showing when nothing is running. */
    connectedCount: z.number().int().min(0),
  })
  .meta({ id: "ConnectorAppSyncState" });
export type ConnectorAppSyncState = z.infer<typeof ConnectorAppSyncState>;

export const CustomMcpDraftCreate = z.object({
  url: z.string().url().max(4096),
  bank: z.object({ id: z.string().trim().min(1).max(180).regex(/^[a-zA-Z0-9_:.-]+$/).refine(id => id !== "." && id !== ".."), protocol: z.enum(["mcp", "rest"]) }).optional(),
  accessRequest: AccessConnectBinding.optional(),
});
export const CustomMcpDraftResult = z.object({ draftId: Id, origin: z.string(), callbackUrl: z.string() });
export const CustomMcpCredential = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("saved_bearer"), key: SecretKey }),
  z.object({ kind: z.literal("bearer"), value: z.string().min(1).max(8192).regex(/^[^\r\n]+$/) }),
  z.object({ kind: z.literal("header"), headerName: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/), value: z.string().min(1).max(8192).regex(/^[^\r\n]+$/) }),
]);
export const CustomMcpProbe = z.object({ credential: CustomMcpCredential.optional() });
export const CustomMcpProbeResult = z.object({
  status: z.enum(["discovered", "oauth_offered", "credentials_required", "unsupported", "failed"]),
  tools: z.array(z.object({ name: z.string(), description: z.string() })),
  accountLabel: z.string().optional(),
  issuerOrigin: z.url().optional(),
  requiresPublicResourceConfirmation: z.boolean().optional(),
  scopes: z.array(z.string()).optional(),
});
export const CustomMcpOAuth = z.object({ confirmPublicResource: z.boolean().optional(), clientId: z.string().min(1).max(1024).optional(), clientSecret: z.string().min(1).max(4096).optional() });
export const CustomMcpOAuthResult = z.object({ authorizationUrl: z.string() });
export const CustomMcpSave = z.object({ researchQuestion: z.string().trim().min(1).max(1500).optional(), requestingTeamId: Id.optional(), name: z.string().trim().min(1).max(120), operations: z.array(z.string().min(1).max(128)).min(1).max(1024), confirmShared: z.literal(true) });
export const CustomMcpSaveResult = z.object({ connectionId: Id });
export type CustomMcpDraftResult = z.infer<typeof CustomMcpDraftResult>;
export type CustomMcpProbeResult = z.infer<typeof CustomMcpProbeResult>;
export type CustomMcpOAuthResult = z.infer<typeof CustomMcpOAuthResult>;
export type CustomMcpSaveResult = z.infer<typeof CustomMcpSaveResult>;
