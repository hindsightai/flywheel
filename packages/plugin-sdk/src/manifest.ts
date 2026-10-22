import { z } from "zod";

/**
 * What a plugin declares about itself, and the validator that is its specification.
 *
 * A manifest is read before any of the plugin's code runs, so everything the host has to decide — which
 * schema to create, which routes to mount, which config fields are secrets, which jobs to schedule — is here
 * and nowhere in the worker. A plugin whose manifest and whose code disagree is refused by the host at the
 * first RPC that does not match, never trusted and then surprised.
 */
const Key = z.string().min(1).max(64).regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, "lower-case words joined by dashes or underscores");

/**
 * A plugin id is `<vendor>.<name>`: two dot-separated slugs. It is the directory on disk, the schema in the
 * database (hashed), the prefix on every route and the key on every row, so it is fixed for the life of the
 * plugin and an upgrade keeps it.
 */
export const PluginId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/, "a plugin id is vendor.name, each lower-case words joined by dashes");

/**
 * The config a plugin asks the operator for.
 *
 * A field marked `secret` is stored as a vault key and never returned by a listing: the worker asks for it by
 * name at the moment it needs it, and what it gets is the value from the vault. The manifest cannot declare a
 * default for a secret, because a default secret is a secret somebody else chose.
 */
export const ConfigField = z
  .object({
    key: Key,
    label: z.string().min(1).max(120),
    kind: z.enum(["text", "number", "boolean", "select", "secret"]).default("text"),
    description: z.string().max(500).default(""),
    required: z.boolean().default(false),
    options: z.array(z.string().min(1).max(120)).max(50).default([]),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
    /** Set per company rather than once for the instance. */
    perCompany: z.boolean().default(false),
  })
  .refine((field) => !(field.kind === "secret" && field.default !== undefined), { message: "a secret field cannot have a default", path: ["default"] })
  .refine((field) => field.kind !== "select" || field.options.length > 0, { message: "a select field needs options", path: ["options"] })
  // The vault is per company, so a secret has nowhere to live at instance scope.
  .refine((field) => field.kind !== "secret" || field.perCompany, { message: "a secret field is set per company", path: ["perCompany"] });
export type ConfigField = z.infer<typeof ConfigField>;

/** A job the host runs on a schedule, or on request. The schedule is the same shape routines use. */
export const JobSpec = z.object({
  key: Key,
  displayName: z.string().min(1).max(120),
  description: z.string().max(500).default(""),
  /** Interval minutes, or a five-field cron in a timezone. Absent means "only when triggered". */
  schedule: z.union([z.object({ kind: z.literal("interval"), everyMinutes: z.number().int().min(1).max(525_600) }), z.object({ kind: z.literal("cron"), expression: z.string().min(9).max(100), timeZone: z.string().min(1).max(64).default("UTC") })]).optional(),
  /** Runs against each company that has the plugin enabled, or once for the instance. */
  scope: z.enum(["company", "instance"]).default("company"),
  timeoutSeconds: z.number().int().min(5).max(3600).default(300),
});
export type JobSpec = z.infer<typeof JobSpec>;

/** An address outside systems may post to. The host records every delivery and hands the body to the worker. */
export const WebhookSpec = z.object({
  key: Key,
  displayName: z.string().min(1).max(120),
  description: z.string().max(500).default(""),
  /** Which header carries the signature the worker verifies, when one does. Named so the host logs it as present, never its value. */
  signatureHeader: z.string().max(80).optional(),
});
export type WebhookSpec = z.infer<typeof WebhookSpec>;

/**
 * A tool the plugin offers agents.
 *
 * Executed through the existing tool-access policy and never around it: declaring a tool here puts it in the
 * same catalog, under the same per-agent rules, as every connector's tools. `riskLevel` is what the policy
 * reads first.
 */
export const ToolSpec = z.object({
  key: Key,
  displayName: z.string().min(1).max(120),
  description: z.string().min(1).max(2000),
  riskLevel: z.enum(["read", "write", "destructive"]).default("write"),
  /** A JSON Schema object for the arguments, passed through to the agent's tool list. */
  inputSchema: z.record(z.string(), z.unknown()).default({ type: "object", properties: {} }),
});
export type ToolSpec = z.infer<typeof ToolSpec>;

/**
 * Where the plugin's UI shows up.
 *
 * `page` is a route under `/c/[slug]/p/<plugin>/<path>`, `tab` a tab on an entity's page, `widget` a card on
 * the overview. Every one names an HTML entry under the plugin's `ui` directory, served under
 * `/_plugins/<id>/ui/` with a policy of `default-src 'self'` — a plugin's page may not load from anywhere
 * but itself.
 */
export const UiContribution = z.object({
  kind: z.enum(["page", "tab", "widget"]),
  key: Key,
  displayName: z.string().min(1).max(120),
  /** The HTML file under the `ui` entrypoint. */
  entry: z.string().min(1).max(200).regex(/^[^/][^\0]*\.html$/, "an html file under the ui directory"),
  /** For `tab`: which entity pages. */
  entityTypes: z.array(z.enum(["task", "agent", "project", "goal", "case", "routine"])).default([]),
  /** For `page`: where the sidebar shows it. Absent is a page reachable only by its URL. */
  nav: z.enum(["company", "system"]).optional(),
  order: z.number().int().min(0).max(1000).default(100),
});
export type UiContribution = z.infer<typeof UiContribution>;

/**
 * What the plugin is allowed to do, declared up front.
 *
 * Every host service the worker can reach is gated on a capability it declared. A plugin that asks for more
 * than it declared is refused at the RPC, and the manager page shows the list before anybody installs it.
 */
export const CAPABILITIES = [
  "db:own-schema",
  "state:read-write",
  "secrets:resolve",
  "config:read",
  "stream:emit",
  "tasks:read",
  "tasks:write",
  "agents:read",
  "cases:read",
  "cases:write",
  "activity:write",
  "http:fetch",
] as const;
export const Capability = z.enum(CAPABILITIES);
export type Capability = z.infer<typeof Capability>;

/** A resource the plugin manages on behalf of a company, so the host can list and remove it on uninstall. */
export const ManagedResourceSpec = z.object({
  kind: z.enum(["agent", "routine", "skill", "folder"]),
  key: Key,
  displayName: z.string().min(1).max(120),
});
export type ManagedResourceSpec = z.infer<typeof ManagedResourceSpec>;

export const PluginManifest = z
  .object({
    id: PluginId,
    apiVersion: z.literal(1),
    version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "semver"),
    displayName: z.string().min(1).max(120),
    description: z.string().max(2000).default(""),
    author: z.string().max(120).default(""),
    categories: z.array(Key).max(10).default([]),
    capabilities: z.array(Capability).max(CAPABILITIES.length).default([]),
    entrypoints: z.object({
      /** The worker module, relative to the plugin directory. Forked as its own process. */
      worker: z.string().min(1).max(200),
      /** A directory of static files, relative to the plugin directory. Absent means no UI. */
      ui: z.string().min(1).max(200).optional(),
    }),
    config: z.array(ConfigField).max(60).default([]),
    jobs: z.array(JobSpec).max(40).default([]),
    webhooks: z.array(WebhookSpec).max(40).default([]),
    tools: z.array(ToolSpec).max(60).default([]),
    ui: z.array(UiContribution).max(40).default([]),
    managedResources: z.array(ManagedResourceSpec).max(60).default([]),
    /** The database migrations the plugin ships, applied in order in its own schema. */
    migrations: z.array(z.object({ key: Key, sql: z.string().min(1).max(200_000) })).max(200).default([]),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    for (const [name, list] of [["config", manifest.config], ["jobs", manifest.jobs], ["webhooks", manifest.webhooks], ["tools", manifest.tools], ["ui", manifest.ui], ["migrations", manifest.migrations]] as const) {
      const seen = new Set<string>();
      for (const [index, item] of list.entries()) {
        if (seen.has(item.key)) ctx.addIssue({ code: "custom", message: `duplicate key ${item.key}`, path: [name, index, "key"] });
        seen.add(item.key);
      }
    }
    if (manifest.ui.length > 0 && !manifest.entrypoints.ui) ctx.addIssue({ code: "custom", message: "ui contributions need a ui entrypoint", path: ["entrypoints", "ui"] });
    if (manifest.migrations.length > 0 && !manifest.capabilities.includes("db:own-schema")) ctx.addIssue({ code: "custom", message: "migrations need the db:own-schema capability", path: ["capabilities"] });
  });
export type PluginManifest = z.infer<typeof PluginManifest>;

export class ManifestError extends Error {
  /** Plain property rather than a parameter property: the SDK runs under Node's type stripping, which allows only erasable syntax. */
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

/** Parse a manifest, refusing by field in a sentence the author reads. */
export function parseManifest(raw: unknown): PluginManifest {
  const result = PluginManifest.safeParse(raw);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue?.path.map(String).join(".") || "manifest";
  const message = issue?.code === "unrecognized_keys" ? `unknown field ${(issue as { keys?: string[] }).keys?.join(", ")}` : (issue?.message ?? "invalid");
  throw new ManifestError(field, `\`${field}\` ${message}`);
}
