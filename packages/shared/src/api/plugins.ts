import { z } from "zod";
import { Id } from "../domain/slug";

export const PLUGIN_STATUSES = ["installed", "enabled", "disabled", "error"] as const;
export const PluginStatus = z.enum(PLUGIN_STATUSES);
export type PluginStatus = z.infer<typeof PluginStatus>;

export const PLUGIN_JOB_RUN_STATUSES = ["queued", "running", "succeeded", "failed", "timed_out", "cancelled"] as const;
export const PluginJobRunStatus = z.enum(PLUGIN_JOB_RUN_STATUSES);
export type PluginJobRunStatus = z.infer<typeof PluginJobRunStatus>;

export const PluginLogLevel = z.enum(["debug", "info", "warn", "error"]);
export const PluginDeliveryStatus = z.enum(["received", "handled", "rejected", "failed"]);
export const PluginLifecycleEvent = z.enum(["install", "enable", "disable", "upgrade", "uninstall"]);
export type PluginLifecycleEvent = z.infer<typeof PluginLifecycleEvent>;

/** A config field as the manifest declares it, for the form. A secret field never carries a value here. */
export const PluginConfigField = z
  .object({
    key: z.string(),
    label: z.string(),
    kind: z.enum(["text", "number", "boolean", "select", "secret"]),
    description: z.string(),
    required: z.boolean(),
    options: z.array(z.string()),
    default: z.union([z.string(), z.number(), z.boolean()]).nullable(),
    perCompany: z.boolean(),
  })
  .meta({ id: "PluginConfigField" });
export type PluginConfigField = z.infer<typeof PluginConfigField>;

export const PluginUiContribution = z
  .object({ kind: z.enum(["page", "tab", "widget"]), key: z.string(), displayName: z.string(), entry: z.string(), entityTypes: z.array(z.string()), nav: z.enum(["company", "system"]).nullable(), order: z.number().int(), url: z.string() })
  .meta({ id: "PluginUiContribution" });
export type PluginUiContribution = z.infer<typeof PluginUiContribution>;

/**
 * A plugin as the manager shows it.
 *
 * The capabilities are listed because they are what the operator agrees to: every host service the worker
 * can reach is gated on one, and the page shows the list before anybody enables it.
 */
export const Plugin = z
  .object({
    id: Id,
    pluginKey: z.string(),
    version: z.string(),
    displayName: z.string(),
    description: z.string(),
    author: z.string(),
    categories: z.array(z.string()),
    capabilities: z.array(z.string()),
    status: PluginStatus,
    lastError: z.string().nullable(),
    hasUi: z.boolean(),
    config: z.array(PluginConfigField),
    jobs: z.array(z.object({ key: z.string(), displayName: z.string(), description: z.string(), scope: z.enum(["company", "instance"]), scheduled: z.boolean(), describes: z.string().nullable(), nextDueAt: z.iso.datetime().nullable(), lastRunAt: z.iso.datetime().nullable() })),
    webhooks: z.array(z.object({ key: z.string(), displayName: z.string(), description: z.string(), url: z.string() })),
    tools: z.array(z.object({ key: z.string(), displayName: z.string(), description: z.string(), riskLevel: z.enum(["read", "write", "destructive"]) })),
    ui: z.array(PluginUiContribution),
    /** Per company: whether it is on there. Only present when asked with a company. */
    enabledForCompany: z.boolean().nullable(),
    /** The companies it is on for, by id. */
    enabledCompanyIds: z.array(Id),
    /** Whether the worker is up right now. */
    workerRunning: z.boolean(),
    installedAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Plugin" });
export type Plugin = z.infer<typeof Plugin>;

export const PluginList = z.object({ items: z.array(Plugin) }).meta({ id: "PluginList" });
export type PluginList = z.infer<typeof PluginList>;

/** Where to install from: a directory on this machine with a manifest in it, or one of the shipped examples. */
export const PluginInstall = z
  .object({ path: z.string().min(1).max(1000).optional(), example: z.string().min(1).max(100).optional() })
  .refine((input) => Boolean(input.path) !== Boolean(input.example), { message: "give a path or an example, not both" })
  .meta({ id: "PluginInstall" });
export type PluginInstall = z.infer<typeof PluginInstall>;

export const PluginExample = z.object({ key: z.string(), displayName: z.string(), description: z.string(), path: z.string() }).meta({ id: "PluginExample" });
export type PluginExample = z.infer<typeof PluginExample>;
export const PluginExampleList = z.object({ items: z.array(PluginExample) }).meta({ id: "PluginExampleList" });

/**
 * Config as it is read back.
 *
 * A secret field comes back as `{ set: true }` or `{ set: false }` and never as the value, and a plain field
 * comes back as the value: the manager form can show what is configured without ever having had the secret.
 */
export const PluginConfigValues = z.object({ values: z.record(z.string(), z.unknown()), secrets: z.record(z.string(), z.object({ set: z.boolean(), vaultKey: z.string().nullable() })) }).meta({ id: "PluginConfigValues" });
export type PluginConfigValues = z.infer<typeof PluginConfigValues>;

/**
 * Writing config.
 *
 * A secret field is written as a value and lands in the vault under a key the host chooses; the row keeps the
 * key. The value is in this request and then nowhere a listing can reach.
 */
export const PluginConfigWrite = z.object({ values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])) }).meta({ id: "PluginConfigWrite" });
export type PluginConfigWrite = z.infer<typeof PluginConfigWrite>;

export const PluginConfigTestResult = z.object({ ok: z.boolean(), message: z.string().nullable() }).meta({ id: "PluginConfigTestResult" });

export const PluginHealth = z
  .object({ status: z.enum(["ok", "degraded", "error", "stopped"]), message: z.string().nullable(), details: z.record(z.string(), z.unknown()), workerRunning: z.boolean(), checkedAt: z.iso.datetime() })
  .meta({ id: "PluginHealth" });
export type PluginHealth = z.infer<typeof PluginHealth>;

export const PluginLogLine = z
  .object({ id: Id, level: PluginLogLevel, message: z.string(), data: z.record(z.string(), z.unknown()).nullable(), companyId: Id.nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "PluginLogLine" });
export type PluginLogLine = z.infer<typeof PluginLogLine>;
export const PluginLogList = z.object({ items: z.array(PluginLogLine) }).meta({ id: "PluginLogList" });

export const PluginJobRun = z
  .object({ id: Id, jobKey: z.string(), companyId: Id.nullable(), status: PluginJobRunStatus, triggeredBy: z.string(), result: z.unknown().nullable(), error: z.string().nullable(), startedAt: z.iso.datetime().nullable(), finishedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "PluginJobRun" });
export type PluginJobRun = z.infer<typeof PluginJobRun>;
export const PluginJobRunList = z.object({ items: z.array(PluginJobRun) }).meta({ id: "PluginJobRunList" });

export const PluginWebhookDelivery = z
  .object({ id: Id, endpointKey: z.string(), companyId: Id.nullable(), status: PluginDeliveryStatus, signatureHeaderPresent: z.boolean(), bodyBytes: z.number().int(), responseStatus: z.number().int().nullable(), error: z.string().nullable(), createdAt: z.iso.datetime(), finishedAt: z.iso.datetime().nullable() })
  .meta({ id: "PluginWebhookDelivery" });
export type PluginWebhookDelivery = z.infer<typeof PluginWebhookDelivery>;
export const PluginWebhookDeliveryList = z.object({ items: z.array(PluginWebhookDelivery) }).meta({ id: "PluginWebhookDeliveryList" });

export const PluginLifecycleAck = z
  .object({ id: Id, event: PluginLifecycleEvent, companyId: Id.nullable(), ok: z.boolean(), error: z.string().nullable(), durationMs: z.number().int(), createdAt: z.iso.datetime() })
  .meta({ id: "PluginLifecycleAck" });
export type PluginLifecycleAck = z.infer<typeof PluginLifecycleAck>;
export const PluginLifecycleAckList = z.object({ items: z.array(PluginLifecycleAck) }).meta({ id: "PluginLifecycleAckList" });

export const PluginManagedResource = z
  .object({ id: Id, companyId: Id, kind: z.string(), resourceKey: z.string(), resourceId: Id, createdAt: z.iso.datetime() })
  .meta({ id: "PluginManagedResource" });
export type PluginManagedResource = z.infer<typeof PluginManagedResource>;
export const PluginManagedResourceList = z.object({ items: z.array(PluginManagedResource) }).meta({ id: "PluginManagedResourceList" });

/** The bridge: the UI asks the worker for data or an action, scoped to the company the page is on. */
export const PluginBridgeRequest = z.object({ key: z.string().min(1).max(64), params: z.record(z.string(), z.unknown()).default({}) }).meta({ id: "PluginBridgeRequest" });
export type PluginBridgeRequest = z.infer<typeof PluginBridgeRequest>;
export const PluginBridgeResult = z.object({ result: z.unknown() }).meta({ id: "PluginBridgeResult" });

export const PluginDashboard = z
  .object({ plugin: Plugin, health: PluginHealth, recentRuns: z.array(PluginJobRun), recentDeliveries: z.array(PluginWebhookDelivery), recentLogs: z.array(PluginLogLine), acknowledgments: z.array(PluginLifecycleAck) })
  .meta({ id: "PluginDashboard" });
export type PluginDashboard = z.infer<typeof PluginDashboard>;
