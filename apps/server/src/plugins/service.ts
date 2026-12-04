import { readFile, realpath, stat } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { resolve, sep } from "node:path";
import { and, asc, desc, eq, isNull, lte, sql as dsql } from "drizzle-orm";
import {
  companies,
  newId,
  pluginCompanySettings,
  pluginConfig,
  pluginJobRuns,
  pluginJobSchedules,
  pluginLifecycleAcknowledgments,
  pluginLogs,
  pluginManagedResources,
  pluginMigrations,
  pluginState,
  pluginWebhookDeliveries,
  plugins,
  type Database,
} from "@hindsight-os/db";
import type postgres from "postgres";
import { ManifestError, parseManifest, type PluginManifest } from "@hindsight-os/plugin-sdk";
import type { HealthResult, LifecycleEvent } from "@hindsight-os/plugin-sdk";
import type { Plugin, PluginConfigValues, PluginDashboard, PluginHealth, PluginJobRun, PluginLifecycleAck, PluginLogLine, PluginManagedResource, PluginWebhookDelivery } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { McpSession, McpToolDescriptor } from "../mcp/client";
import { describeSchedule, nextDueAt, validateSchedule, type RoutineSchedule } from "../services/routine-schedule";
import type { SlotCaller } from "../services/tool-runtime";
import { createPluginDatabase, schemaNameFor, type PluginDatabase } from "./database";
import { startWorker, WorkerError, type HostServices, type PluginWorker } from "./worker";

/**
 * The plugin host: a product inside the product, kept at arm's length.
 *
 * Everything a plugin can do runs through here, and the five isolation rules the plugin host exists for each
 * have a home: the database handle is `./database.ts` (rule 1), the static UI is `./ui.ts` (rule 2), a
 * failing hook or a crashed worker marks the plugin `error` and touches nothing else (rule 3, `runLifecycle`
 * and `onExit` below), a secret config value lands in the vault and only its key is ever stored or listed
 * (rule 4, `writeConfig` and `readConfig`), and a webhook delivery is recorded once with how it went and
 * never retried by the host (rule 5, `deliver`).
 */
export interface PluginServiceDeps {
  executionDisabled?: boolean;
  db: Database;
  /** The raw client, for the plugin's own schema: the ORM has no business knowing those tables. */
  sql: postgres.Sql;
  log: Logger;
  secrets: {
    put(companyId: string, key: string, value: string): Promise<void>;
    readValue(companyId: string, key: string): Promise<string | null>;
    remove(companyId: string, key: string): Promise<void>;
  };
  /** What `install` with `example` offers. */
  examples: () => readonly { key: string; displayName: string; description: string; path: string }[];
  hostVersion: string;
  /** The host's own API, as a plugin reaches it through `host.call`; each method is gated on a capability here. */
  hostApi?: PluginHostApi | undefined;
  /** How long one job may run before it is timed out; the job's own `timeoutSeconds` wins when set. */
  defaultJobTimeoutMs?: number | undefined;
  /** How many log lines each plugin keeps. */
  logRetention?: number | undefined;
}

/** The host's API as a worker reaches it. Every method names the capability it needs. */
export interface PluginHostApi {
  /** Part 3: a plugin reads deliverables through this, filtered by function or type. */
  tasksList(companyId: string, filter: { businessFunctionId?: string; deliverableTypeId?: string }): Promise<unknown>;
  tasksCreate(companyId: string, input: Record<string, unknown>, pluginKey: string, installedByUserId: string | null): Promise<unknown>;
  agentsList(companyId: string): Promise<unknown>;
}

const HOST_CALLS: Record<string, { capability: string; run: (api: PluginHostApi, params: Record<string, unknown>, row: { pluginKey: string; installedByUserId: string | null }) => Promise<unknown> }> = {
  "tasks.list": { capability: "tasks:read", run: (api, p) => api.tasksList(String(p.companyId), listFilterOf(p)) },
  "tasks.create": { capability: "tasks:write", run: (api, p, row) => api.tasksCreate(String(p.companyId), (p.input as Record<string, unknown>) ?? {}, row.pluginKey, row.installedByUserId) },
  "agents.list": { capability: "agents:read", run: (api, p) => api.agentsList(String(p.companyId)) },
};

/** The optional filters of `tasks.list`. A value that is not a string is left out. */
function listFilterOf(params: Record<string, unknown>): { businessFunctionId?: string; deliverableTypeId?: string } {
  return {
    ...(typeof params.businessFunctionId === "string" ? { businessFunctionId: params.businessFunctionId } : {}),
    ...(typeof params.deliverableTypeId === "string" ? { deliverableTypeId: params.deliverableTypeId } : {}),
  };
}

type PluginRow = typeof plugins.$inferSelect;

/** A frame a worker pushed for the UI: the plugin's channel, scoped to a company (or the instance). */
export interface PluginStreamFrame {
  event: string;
  data: unknown;
  at: string;
}

/**
 * `PLUGIN_<VENDOR>_<NAME>_<FIELD>` — the vault key a secret config field's value lives under, in the company's
 * vault. Env-var style, because that is what every vault key is, so it sits beside the company's other keys
 * on the secrets page and the same rules (rotation, access events, revocation) apply to it.
 */
export const vaultKeyFor = (pluginKey: string, fieldKey: string) => `PLUGIN_${pluginKey}_${fieldKey}`.toUpperCase().replace(/[^A-Z0-9_]+/g, "_").slice(0, 64);

const NIL_COMPANY = "00000000-0000-0000-0000-000000000000";

function scopeIs(column: typeof pluginConfig.companyId | typeof pluginState.companyId, companyId: string | null) {
  return companyId ? eq(column, companyId) : isNull(column);
}

/** A path under the plugin directory, refused when it resolves outside — the manifest is data, not an authority. */
function insideDir(dir: string, relative: string, what: string): string {
  const target = resolve(dir, relative);
  if (target !== dir && !target.startsWith(dir + sep)) throw new ValidationError(`The manifest's ${what} points outside the plugin directory`);
  return target;
}

function scheduleOf(job: PluginManifest["jobs"][number]): RoutineSchedule | null {
  if (!job.schedule) return null;
  return job.schedule.kind === "interval" ? { kind: "interval", everyMinutes: job.schedule.everyMinutes } : { kind: "cron", expression: job.schedule.expression, timeZone: job.schedule.timeZone };
}

export function createPluginService(deps: PluginServiceDeps) {
  const { db, log } = deps;
  const workers = new Map<string, PluginWorker>();
  const stream = new EventEmitter({ captureRejections: false });
  stream.setMaxListeners(10_000);
  const logRetention = deps.logRetention ?? 2000;
  const streamChannel = (pluginId: string, channel: string, companyId: string | null) => `${pluginId}:${channel}:${companyId ?? "instance"}`;

  // ---- rows and views ----

  async function requirePlugin(id: string): Promise<PluginRow> {
    const [row] = await db.select().from(plugins).where(eq(plugins.id, id)).limit(1);
    if (!row) throw new NotFoundError("Plugin not found", { pluginId: id });
    return row;
  }
  async function requireByKey(pluginKey: string): Promise<PluginRow> {
    const [row] = await db.select().from(plugins).where(eq(plugins.pluginKey, pluginKey)).limit(1);
    if (!row) throw new NotFoundError("Plugin not found", { pluginKey });
    return row;
  }
  async function requireCompany(companyId: string): Promise<void> {
    const [row] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).limit(1);
    if (!row) throw new NotFoundError("Organization not found", { companyId });
  }
  const manifestOf = (row: PluginRow): PluginManifest => row.manifest as unknown as PluginManifest;

  async function enabledCompanyIds(pluginId: string): Promise<string[]> {
    const rows = await db.select({ companyId: pluginCompanySettings.companyId }).from(pluginCompanySettings).where(and(eq(pluginCompanySettings.pluginId, pluginId), eq(pluginCompanySettings.enabled, true)));
    return rows.map((r) => r.companyId);
  }
  async function isEnabledFor(row: PluginRow, companyId: string): Promise<boolean> {
    if (row.status !== "enabled") return false;
    const [setting] = await db.select({ enabled: pluginCompanySettings.enabled }).from(pluginCompanySettings).where(and(eq(pluginCompanySettings.pluginId, row.id), eq(pluginCompanySettings.companyId, companyId))).limit(1);
    return setting?.enabled ?? false;
  }

  async function view(row: PluginRow, companyId: string | null = null): Promise<Plugin> {
    const manifest = manifestOf(row);
    const [schedules, enabledIds] = await Promise.all([db.select().from(pluginJobSchedules).where(eq(pluginJobSchedules.pluginId, row.id)), enabledCompanyIds(row.id)]);
    const byJob = new Map(schedules.map((s) => [s.jobKey, s]));
    return {
      id: row.id,
      pluginKey: row.pluginKey,
      version: row.version,
      displayName: manifest.displayName,
      description: manifest.description,
      author: manifest.author,
      categories: manifest.categories,
      capabilities: manifest.capabilities,
      status: row.status,
      lastError: row.lastError,
      hasUi: Boolean(manifest.entrypoints.ui),
      config: manifest.config.map((f) => ({ key: f.key, label: f.label, kind: f.kind, description: f.description, required: f.required, options: f.options, default: f.default ?? null, perCompany: f.perCompany })),
      jobs: manifest.jobs.map((job) => {
        const schedule = scheduleOf(job);
        const s = byJob.get(job.key);
        return { key: job.key, displayName: job.displayName, description: job.description, scope: job.scope, scheduled: Boolean(schedule), describes: schedule ? describeSchedule(schedule) : null, nextDueAt: s?.nextDueAt?.toISOString() ?? null, lastRunAt: s?.lastRunAt?.toISOString() ?? null };
      }),
      webhooks: manifest.webhooks.map((w) => ({ key: w.key, displayName: w.displayName, description: w.description, url: `/api/v1/plugin-webhooks/${row.pluginKey}/${w.key}` })),
      tools: manifest.tools.map((t) => ({ key: t.key, displayName: t.displayName, description: t.description, riskLevel: t.riskLevel })),
      ui: manifest.ui.map((u) => ({ kind: u.kind, key: u.key, displayName: u.displayName, entry: u.entry, entityTypes: u.entityTypes, nav: u.nav ?? null, order: u.order, url: `/_plugins/${row.pluginKey}/ui/${u.entry}` })),
      enabledForCompany: companyId ? enabledIds.includes(companyId) && row.status === "enabled" : null,
      enabledCompanyIds: enabledIds,
      workerRunning: workers.get(row.id)?.running ?? false,
      installedAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  const runView = (r: typeof pluginJobRuns.$inferSelect): PluginJobRun => ({ id: r.id, jobKey: r.jobKey, companyId: r.companyId, status: r.status, triggeredBy: r.triggeredBy, result: r.result ?? null, error: r.error, startedAt: r.startedAt?.toISOString() ?? null, finishedAt: r.finishedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString() });
  const logView = (r: typeof pluginLogs.$inferSelect): PluginLogLine => ({ id: r.id, level: r.level, message: r.message, data: r.data ?? null, companyId: r.companyId, createdAt: r.createdAt.toISOString() });
  const deliveryView = (r: typeof pluginWebhookDeliveries.$inferSelect): PluginWebhookDelivery => ({ id: r.id, endpointKey: r.endpointKey, companyId: r.companyId, status: r.status, signatureHeaderPresent: r.signatureHeaderPresent, bodyBytes: r.bodyBytes, responseStatus: r.responseStatus, error: r.error, createdAt: r.createdAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null });
  const ackView = (r: typeof pluginLifecycleAcknowledgments.$inferSelect): PluginLifecycleAck => ({ id: r.id, event: r.event, companyId: r.companyId, ok: r.ok, error: r.error, durationMs: r.durationMs, createdAt: r.createdAt.toISOString() });
  const resourceView = (r: typeof pluginManagedResources.$inferSelect): PluginManagedResource => ({ id: r.id, companyId: r.companyId, kind: r.kind, resourceKey: r.resourceKey, resourceId: r.resourceId, createdAt: r.createdAt.toISOString() });

  /** One row per scope and key; the unique index is on an expression, which the ORM's upsert cannot name. */
  async function upsertConfig(pluginId: string, companyId: string | null, key: string, value: unknown, secretKey: string | null) {
    await db.execute(dsql`insert into ${pluginConfig} (plugin_id, company_id, key, value, secret_key) values (${pluginId}, ${companyId}, ${key}, ${value === null ? null : JSON.stringify(value)}::jsonb, ${secretKey})
      on conflict (plugin_id, coalesce(company_id, ${NIL_COMPANY}::uuid), key) do update set value = excluded.value, secret_key = excluded.secret_key, updated_at = now()`);
  }

  // ---- the worker's view of the host ----

  async function writeLog(pluginId: string, level: "debug" | "info" | "warn" | "error", message: string, data: Record<string, unknown> | undefined, companyId: string | null) {
    await db.insert(pluginLogs).values({ id: newId(), pluginId, companyId, level, message: message.slice(0, 4000), data: data ?? null });
  }

  /** Config as the worker reads it: defaults, then the instance's values, then the company's; secrets come back null. */
  async function configFor(row: PluginRow, companyId: string | null): Promise<Record<string, unknown>> {
    const manifest = manifestOf(row);
    const out: Record<string, unknown> = {};
    for (const field of manifest.config) out[field.key] = field.kind === "secret" ? null : (field.default ?? null);
    const rows = await db.select().from(pluginConfig).where(and(eq(pluginConfig.pluginId, row.id), companyId ? dsql`(${pluginConfig.companyId} is null or ${pluginConfig.companyId} = ${companyId})` : isNull(pluginConfig.companyId)));
    // Instance values first, then the company's on top.
    for (const r of rows.sort((a, b) => Number(Boolean(a.companyId)) - Number(Boolean(b.companyId)))) {
      if (r.secretKey) continue;
      out[r.key] = r.value;
    }
    return out;
  }

  function hostFor(row: PluginRow, pluginDb: PluginDatabase): HostServices {
    const manifest = manifestOf(row);
    return {
      log: (level, message, data, companyId) => writeLog(row.id, level, message, data, companyId),
      async stateGet(key, companyId) {
        const [r] = await db.select({ value: pluginState.value }).from(pluginState).where(and(eq(pluginState.pluginId, row.id), scopeIs(pluginState.companyId, companyId), eq(pluginState.key, key))).limit(1);
        return r ? r.value : null;
      },
      async stateSet(key, value, companyId) {
        // The unique index is on an expression (`coalesce(company_id, nil)`), which the ORM's upsert cannot name.
        await db.execute(dsql`insert into ${pluginState} (plugin_id, company_id, key, value) values (${row.id}, ${companyId}, ${key}, ${JSON.stringify(value ?? null)}::jsonb)
          on conflict (plugin_id, coalesce(company_id, ${NIL_COMPANY}::uuid), key) do update set value = excluded.value, updated_at = now()`);
      },
      async stateDelete(key, companyId) {
        await db.delete(pluginState).where(and(eq(pluginState.pluginId, row.id), scopeIs(pluginState.companyId, companyId), eq(pluginState.key, key)));
      },
      dbQuery: (text, params) => pluginDb.query(text, params),
      async secretsResolve(key, companyId) {
        const field = manifest.config.find((f) => f.key === key && f.kind === "secret");
        if (!field || !companyId) return null;
        const [r] = await db.select({ secretKey: pluginConfig.secretKey }).from(pluginConfig).where(and(eq(pluginConfig.pluginId, row.id), eq(pluginConfig.companyId, companyId), eq(pluginConfig.key, key))).limit(1);
        if (!r?.secretKey) return null;
        return deps.secrets.readValue(companyId, r.secretKey);
      },
      configGet: (companyId) => configFor(row, companyId),
      async streamEmit(channel, companyId, event, data) {
        const frame: PluginStreamFrame = { event, data, at: new Date().toISOString() };
        stream.emit(streamChannel(row.id, channel, companyId), frame);
      },
      async activityRecord(companyId, message, data) {
        // The company's feed is task-shaped; a plugin's line goes to its own log, marked, and the dashboard shows it.
        await writeLog(row.id, "info", message, { ...data, activity: true }, companyId);
      },
      async hostCall(method, params) {
        const entry = HOST_CALLS[method];
        if (!entry) throw new Error(`The host has no method ${method}`);
        if (!manifest.capabilities.includes(entry.capability as PluginManifest["capabilities"][number])) throw new Error(`${method} needs the ${entry.capability} capability, which ${manifest.id} did not declare`);
        if (!deps.hostApi) throw new Error("The host API is not available to plugins on this instance");
        const companyId = String(params.companyId ?? "");
        // The worker starts before the plugin reads enabled, so the row it started with is stale. Read it again.
        if (!(await isEnabledFor(await requirePlugin(row.id), companyId))) throw new Error(`${manifest.id} is not enabled for that organization`);
        return entry.run(deps.hostApi, params, row);
      },
    };
  }

  // ---- workers ----

  async function markError(pluginId: string, message: string) {
    await db.update(plugins).set({ status: "error", lastError: message.slice(0, 2000), updatedAt: dsql`now()` }).where(eq(plugins.id, pluginId));
  }

  /** Start the worker if it is not running and hand it its manifest. Idempotent. */
  async function ensureWorker(row: PluginRow): Promise<PluginWorker> {
    if (deps.executionDisabled) throw new ConflictError("Plugin execution requires an all-in-one deployment");
    const existing = workers.get(row.id);
    if (existing?.running) return existing;
    const manifest = manifestOf(row);
    const entrypoint = insideDir(row.pluginDir, manifest.entrypoints.worker, "worker entrypoint");
    const pluginDb = createPluginDatabase(deps.sql, row.schemaName);
    const worker = startWorker({
      manifest,
      pluginDir: row.pluginDir,
      entrypoint,
      host: hostFor(row, pluginDb),
      log,
      onExit: (code, signal) => {
        // Rule 3: the plugin is marked and nothing else moves. Nothing restarts it; the operator presses Restart.
        workers.delete(row.id);
        void markError(row.id, `The worker exited unexpectedly (${signal ?? `code ${code}`})`).catch((err) => log.error("could not mark plugin after worker exit", { plugin: row.pluginKey, error: String(err) }));
        void writeLog(row.id, "error", `The worker exited unexpectedly (${signal ?? `code ${code}`})`, undefined, null).catch(() => undefined);
      },
    });
    workers.set(row.id, worker);
    try {
      await worker.call("setup", { manifest, pluginDir: row.pluginDir, hostVersion: deps.hostVersion }, { timeoutMs: 20_000 });
    } catch (err) {
      await worker.stop();
      workers.delete(row.id);
      throw new ConflictError(`${manifest.displayName} could not start: ${err instanceof Error ? err.message : String(err)}`, { pluginId: row.id });
    }
    return worker;
  }

  async function stopWorker(pluginId: string) {
    const worker = workers.get(pluginId);
    workers.delete(pluginId);
    if (worker) await worker.stop();
  }

  /**
   * One lifecycle hook, acknowledged either way.
   *
   * Rule 3: a hook that throws puts the plugin in `error` with the hook's own sentence as the reason, and the
   * caller's operation stops there. Nothing else in the instance notices.
   */
  async function runLifecycle(row: PluginRow, event: LifecycleEvent, companyId: string | null, fromVersion?: string): Promise<void> {
    const started = Date.now();
    try {
      const worker = await ensureWorker(row);
      await worker.call("lifecycle", { event, companyId, fromVersion }, { timeoutMs: 60_000 });
      await db.insert(pluginLifecycleAcknowledgments).values({ id: newId(), pluginId: row.id, event, companyId, ok: true, error: null, durationMs: Date.now() - started });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db.insert(pluginLifecycleAcknowledgments).values({ id: newId(), pluginId: row.id, event, companyId, ok: false, error: message.slice(0, 2000), durationMs: Date.now() - started });
      await markError(row.id, `The ${event} hook failed: ${message}`);
      throw new ConflictError(`${manifestOf(row).displayName}'s ${event} hook failed: ${message}`, { pluginId: row.id, event });
    }
  }

  // ---- migrations and schedules ----

  async function applyMigrations(row: PluginRow): Promise<void> {
    const manifest = manifestOf(row);
    if (manifest.migrations.length === 0) return;
    const pluginDb = createPluginDatabase(deps.sql, row.schemaName);
    await pluginDb.ensureSchema();
    const applied = new Set((await db.select({ key: pluginMigrations.key }).from(pluginMigrations).where(eq(pluginMigrations.pluginId, row.id))).map((r) => r.key));
    for (const migration of manifest.migrations) {
      if (applied.has(migration.key)) continue;
      try {
        await pluginDb.migrate(migration.sql);
      } catch (err) {
        throw new ConflictError(`Migration ${migration.key} was refused: ${err instanceof Error ? err.message : String(err)}`, { pluginId: row.id, migration: migration.key });
      }
      await db.insert(pluginMigrations).values({ pluginId: row.id, key: migration.key });
    }
  }

  /** Every scheduled job gets a next-due row, counted from now; a job that lost its schedule loses its row. */
  async function writeSchedules(row: PluginRow, now: Date): Promise<void> {
    const manifest = manifestOf(row);
    const keep = new Set<string>();
    for (const job of manifest.jobs) {
      const schedule = scheduleOf(job);
      if (!schedule) continue;
      validateSchedule(schedule);
      keep.add(job.key);
      await db
        .insert(pluginJobSchedules)
        .values({ pluginId: row.id, jobKey: job.key, nextDueAt: nextDueAt(schedule, now), lastRunAt: null })
        .onConflictDoNothing();
    }
    const stale = (await db.select({ jobKey: pluginJobSchedules.jobKey }).from(pluginJobSchedules).where(eq(pluginJobSchedules.pluginId, row.id))).filter((r) => !keep.has(r.jobKey));
    for (const r of stale) await db.delete(pluginJobSchedules).where(and(eq(pluginJobSchedules.pluginId, row.id), eq(pluginJobSchedules.jobKey, r.jobKey)));
  }

  // ---- install ----

  async function readManifest(dir: string): Promise<PluginManifest> {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(resolve(dir, "manifest.json"), "utf8"));
    } catch (err) {
      throw new ValidationError(`No manifest.json could be read there: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      return parseManifest(raw);
    } catch (err) {
      if (err instanceof ManifestError) throw new ValidationError(`The manifest was refused: ${err.message}`, { field: err.field });
      throw err;
    }
  }

  async function resolvePluginDir(input: { path?: string | undefined; example?: string | undefined }): Promise<string> {
    let dir: string;
    if (input.example) {
      const example = deps.examples().find((e) => e.key === input.example);
      if (!example) throw new NotFoundError("No such example", { example: input.example });
      dir = example.path;
    } else if (input.path) dir = input.path;
    else throw new ValidationError("Give a path or an example");
    let real: string;
    try {
      real = await realpath(dir);
      if (!(await stat(real)).isDirectory()) throw new Error("not a directory");
    } catch {
      throw new ValidationError(`${dir} is not a directory on this machine`);
    }
    return real;
  }

  async function runJobNow(row: PluginRow, jobKey: string, companyId: string | null, triggeredBy: "schedule" | "manual"): Promise<PluginJobRun> {
    const manifest = manifestOf(row);
    const job = manifest.jobs.find((j) => j.key === jobKey);
    if (!job) throw new NotFoundError("No such job", { pluginId: row.id, jobKey });
    if (job.scope === "company" && !companyId) throw new ValidationError(`${job.displayName} runs per organization; say which`);
    if (job.scope === "instance" && companyId) throw new ValidationError(`${job.displayName} runs once for the instance, not per organization`);
    if (companyId && !(await isEnabledFor(row, companyId))) throw new ConflictError(`${manifest.displayName} is not enabled for that organization`, { pluginId: row.id, companyId });
    const runId = newId();
    await db.insert(pluginJobRuns).values({ id: runId, pluginId: row.id, jobKey, companyId, status: "running", triggeredBy, startedAt: dsql`now()` });
    const timeoutMs = job.timeoutSeconds * 1000;
    let status: PluginJobRun["status"] = "succeeded";
    let result: unknown = null;
    let error: string | null = null;
    try {
      const worker = await ensureWorker(row);
      result = await worker.call("job.run", { jobKey, runId, companyId, triggeredBy }, { timeoutMs });
    } catch (err) {
      status = err instanceof WorkerError && err.code === -32098 ? "timed_out" : "failed";
      error = (err instanceof Error ? err.message : String(err)).slice(0, 2000);
    }
    const [updated] = await db
      .update(pluginJobRuns)
      .set({ status, result: result ?? null, error, finishedAt: dsql`now()` })
      .where(eq(pluginJobRuns.id, runId))
      .returning();
    await db.update(pluginJobSchedules).set({ lastRunAt: dsql`now()` }).where(and(eq(pluginJobSchedules.pluginId, row.id), eq(pluginJobSchedules.jobKey, jobKey)));
    return runView(updated!);
  }

  const service = {
    // ---- registry ----

    examples: () => deps.examples().map((e) => ({ key: e.key, displayName: e.displayName, description: e.description, path: e.path })),

    async list(companyId: string | null = null): Promise<Plugin[]> {
      const rows = await db.select().from(plugins).orderBy(asc(plugins.pluginKey));
      return Promise.all(rows.map((row) => view(row, companyId)));
    },

    async get(id: string, companyId: string | null = null): Promise<Plugin> {
      return view(await requirePlugin(id), companyId);
    },

    async getByKey(pluginKey: string, companyId: string | null = null): Promise<Plugin> {
      return view(await requireByKey(pluginKey), companyId);
    },

    /** For a company's navigation: the plugins on for it, with their pages. */
    async forCompany(companyId: string): Promise<Plugin[]> {
      await requireCompany(companyId);
      const rows = await db
        .select({ plugin: plugins })
        .from(plugins)
        .innerJoin(pluginCompanySettings, and(eq(pluginCompanySettings.pluginId, plugins.id), eq(pluginCompanySettings.companyId, companyId), eq(pluginCompanySettings.enabled, true)))
        .where(eq(plugins.status, "enabled"))
        .orderBy(asc(plugins.pluginKey));
      return Promise.all(rows.map((r) => view(r.plugin, companyId)));
    },

    /**
     * Install from a directory. The files stay where they are: the plugin runs in place, so a plugin author
     * edits and presses Reload rather than copying. The manifest is read once here and stored, and the stored
     * copy is what every later decision reads.
     */
    async install(input: { path?: string | undefined; example?: string | undefined }, installedByUserId: string | null): Promise<Plugin> {
      const dir = await resolvePluginDir(input);
      const manifest = await readManifest(dir);
      insideDir(dir, manifest.entrypoints.worker, "worker entrypoint");
      if (manifest.entrypoints.ui) insideDir(dir, manifest.entrypoints.ui, "ui entrypoint");
      for (const job of manifest.jobs) {
        const schedule = scheduleOf(job);
        if (schedule) validateSchedule(schedule);
      }
      const [existing] = await db.select({ id: plugins.id }).from(plugins).where(eq(plugins.pluginKey, manifest.id)).limit(1);
      if (existing) throw new ConflictError(`${manifest.id} is already installed; upgrade it instead`, { pluginId: existing.id });
      const id = newId();
      const [row] = await db
        .insert(plugins)
        .values({ id, pluginKey: manifest.id, version: manifest.version, manifest: manifest as unknown as Record<string, unknown>, status: "installed", pluginDir: dir, schemaName: schemaNameFor(manifest.id), installedByUserId })
        .returning();
      if (manifest.capabilities.includes("db:own-schema")) await createPluginDatabase(deps.sql, row!.schemaName).ensureSchema();
      await applyMigrations(row!);
      await runLifecycle(row!, "install", null);
      await stopWorker(id);
      return view(await requirePlugin(id));
    },

    /** Turn it on for the instance: start the worker, write the schedules. Companies are turned on separately. */
    async enable(id: string): Promise<Plugin> {
      const row = await requirePlugin(id);
      await db.update(plugins).set({ lastError: null, updatedAt: dsql`now()` }).where(eq(plugins.id, id));
      await ensureWorker({ ...row, lastError: null });
      await writeSchedules(row, new Date());
      await db.update(plugins).set({ status: "enabled", updatedAt: dsql`now()` }).where(eq(plugins.id, id));
      // Companies that were on before a disable come back on, each told so.
      for (const companyId of await enabledCompanyIds(id)) await runLifecycle(await requirePlugin(id), "enable", companyId);
      return view(await requirePlugin(id));
    },

    async disable(id: string): Promise<Plugin> {
      const row = await requirePlugin(id);
      if (workers.get(id)?.running) {
        for (const companyId of await enabledCompanyIds(id)) {
          try {
            await runLifecycle(row, "disable", companyId);
          } catch (err) {
            log.warn("disable hook failed; disabling anyway", { plugin: row.pluginKey, error: String(err) });
          }
        }
      }
      await stopWorker(id);
      await db.update(plugins).set({ status: "disabled", updatedAt: dsql`now()` }).where(eq(plugins.id, id));
      return view(await requirePlugin(id));
    },

    /** Stop and start the worker; clears an `error` if the worker comes up. */
    async restart(id: string): Promise<Plugin> {
      const row = await requirePlugin(id);
      await stopWorker(id);
      if (row.status === "disabled" || row.status === "installed") return view(row);
      await db.update(plugins).set({ lastError: null, status: "enabled", updatedAt: dsql`now()` }).where(eq(plugins.id, id));
      try {
        await ensureWorker(await requirePlugin(id));
      } catch (err) {
        await markError(id, err instanceof Error ? err.message : String(err));
        throw err;
      }
      return view(await requirePlugin(id));
    },

    /**
     * Re-read the manifest from disk. A new version runs the new migrations and the `upgrade` hook; the same
     * version is a reload, which a plugin author presses after an edit.
     */
    async upgrade(id: string): Promise<Plugin> {
      const row = await requirePlugin(id);
      const manifest = await readManifest(row.pluginDir);
      if (manifest.id !== row.pluginKey) throw new ValidationError(`The manifest now says ${manifest.id}; an upgrade keeps the id`);
      insideDir(row.pluginDir, manifest.entrypoints.worker, "worker entrypoint");
      const wasRunning = workers.get(id)?.running ?? false;
      await stopWorker(id);
      const fromVersion = row.version;
      const [updated] = await db
        .update(plugins)
        .set({ version: manifest.version, manifest: manifest as unknown as Record<string, unknown>, lastError: null, status: row.status === "error" ? "disabled" : row.status, updatedAt: dsql`now()` })
        .where(eq(plugins.id, id))
        .returning();
      if (manifest.capabilities.includes("db:own-schema")) await createPluginDatabase(deps.sql, updated!.schemaName).ensureSchema();
      await applyMigrations(updated!);
      if (fromVersion !== manifest.version) await runLifecycle(updated!, "upgrade", null, fromVersion);
      if (updated!.status === "enabled") {
        await writeSchedules(updated!, new Date());
        await ensureWorker(updated!);
      } else if (!wasRunning) await stopWorker(id);
      return view(await requirePlugin(id));
    },

    /**
     * Uninstall: the hook is told, the schema is dropped, the vault entries go, the rows go. Managed
     * resources (an agent the plugin hired, say) are left where they are: they belong to the company now, and
     * the listing shows the operator which they were.
     */
    async uninstall(id: string): Promise<void> {
      const row = await requirePlugin(id);
      if (row.status === "enabled") {
        for (const companyId of await enabledCompanyIds(id)) {
          try {
            await runLifecycle(row, "uninstall", companyId);
          } catch (err) {
            log.warn("uninstall hook failed; uninstalling anyway", { plugin: row.pluginKey, error: String(err) });
          }
        }
        try {
          await runLifecycle(row, "uninstall", null);
        } catch (err) {
          log.warn("uninstall hook failed; uninstalling anyway", { plugin: row.pluginKey, error: String(err) });
        }
      }
      await stopWorker(id);
      const secretRows = await db.select({ companyId: pluginConfig.companyId, secretKey: pluginConfig.secretKey }).from(pluginConfig).where(eq(pluginConfig.pluginId, id));
      for (const r of secretRows) if (r.secretKey && r.companyId) await deps.secrets.remove(r.companyId, r.secretKey).catch(() => undefined);
      await createPluginDatabase(deps.sql, row.schemaName).dropSchema();
      await db.delete(plugins).where(eq(plugins.id, id));
    },

    // ---- per company ----

    async enableForCompany(pluginKey: string, companyId: string): Promise<Plugin> {
      await requireCompany(companyId);
      const row = await requireByKey(pluginKey);
      if (row.status !== "enabled") throw new ConflictError(`${manifestOf(row).displayName} is not enabled on this instance`, { pluginId: row.id });
      await db
        .insert(pluginCompanySettings)
        .values({ pluginId: row.id, companyId, enabled: true })
        .onConflictDoUpdate({ target: [pluginCompanySettings.pluginId, pluginCompanySettings.companyId], set: { enabled: true, updatedAt: dsql`now()` } });
      await runLifecycle(row, "enable", companyId);
      return view(await requirePlugin(row.id), companyId);
    },

    async disableForCompany(pluginKey: string, companyId: string): Promise<Plugin> {
      await requireCompany(companyId);
      const row = await requireByKey(pluginKey);
      const wasOn = await isEnabledFor(row, companyId);
      await db
        .insert(pluginCompanySettings)
        .values({ pluginId: row.id, companyId, enabled: false })
        .onConflictDoUpdate({ target: [pluginCompanySettings.pluginId, pluginCompanySettings.companyId], set: { enabled: false, updatedAt: dsql`now()` } });
      if (wasOn) {
        try {
          await runLifecycle(row, "disable", companyId);
        } catch (err) {
          log.warn("disable hook failed; disabled anyway", { plugin: row.pluginKey, error: String(err) });
        }
      }
      return view(await requirePlugin(row.id), companyId);
    },

    // ---- config (rule 4) ----

    async readConfig(id: string, companyId: string | null): Promise<PluginConfigValues> {
      const row = await requirePlugin(id);
      if (companyId) await requireCompany(companyId);
      const manifest = manifestOf(row);
      const rows = await db.select().from(pluginConfig).where(and(eq(pluginConfig.pluginId, row.id), scopeIs(pluginConfig.companyId, companyId)));
      const values: Record<string, unknown> = {};
      const secrets: Record<string, { set: boolean; vaultKey: string | null }> = {};
      for (const field of manifest.config) {
        if (companyId ? !field.perCompany : field.perCompany) continue;
        const r = rows.find((x) => x.key === field.key);
        if (field.kind === "secret") secrets[field.key] = { set: Boolean(r?.secretKey), vaultKey: r?.secretKey ?? null };
        else values[field.key] = r ? r.value : (field.default ?? null);
      }
      return { values, secrets };
    },

    /**
     * Write config. A secret field's value goes to the company's vault under `plugin:<key>:<field>` and the row
     * keeps that key; null clears both. The value is in the request and then nowhere a listing can reach.
     */
    async writeConfig(id: string, companyId: string | null, values: Record<string, string | number | boolean | null>): Promise<PluginConfigValues> {
      const row = await requirePlugin(id);
      if (companyId) await requireCompany(companyId);
      const manifest = manifestOf(row);
      for (const [key, value] of Object.entries(values)) {
        const field = manifest.config.find((f) => f.key === key);
        if (!field) throw new ValidationError(`${manifest.displayName} has no config field ${key}`);
        if (companyId ? !field.perCompany : field.perCompany) throw new ValidationError(`${field.label} is set ${field.perCompany ? "per organization" : "for the instance"}, not here`);
        if (field.kind === "secret") {
          if (!companyId) throw new ValidationError(`${field.label} is a secret and is set per organization`);
          const vaultKey = vaultKeyFor(row.pluginKey, field.key);
          if (value === null || value === "") {
            await deps.secrets.remove(companyId, vaultKey).catch(() => undefined);
            await db.delete(pluginConfig).where(and(eq(pluginConfig.pluginId, row.id), eq(pluginConfig.companyId, companyId), eq(pluginConfig.key, key)));
          } else {
            if (typeof value !== "string") throw new ValidationError(`${field.label} must be text`);
            await deps.secrets.put(companyId, vaultKey, value);
            await upsertConfig(row.id, companyId, key, null, vaultKey);
          }
          continue;
        }
        if (value === null) {
          await db.delete(pluginConfig).where(and(eq(pluginConfig.pluginId, row.id), scopeIs(pluginConfig.companyId, companyId), eq(pluginConfig.key, key)));
          continue;
        }
        if (field.kind === "number" && typeof value !== "number") throw new ValidationError(`${field.label} must be a number`);
        if (field.kind === "boolean" && typeof value !== "boolean") throw new ValidationError(`${field.label} must be true or false`);
        if ((field.kind === "text" || field.kind === "select") && typeof value !== "string") throw new ValidationError(`${field.label} must be text`);
        if (field.kind === "select" && !field.options.includes(String(value))) throw new ValidationError(`${field.label} must be one of ${field.options.join(", ")}`);
        await upsertConfig(row.id, companyId, key, value, null);
      }
      for (const field of manifest.config) {
        if (field.required && field.kind !== "secret" && (companyId ? field.perCompany : !field.perCompany)) {
          const current = (await service.readConfig(id, companyId)).values[field.key];
          if (current === null || current === undefined || current === "") log.warn("required plugin config field is empty", { plugin: row.pluginKey, field: field.key });
        }
      }
      return service.readConfig(id, companyId);
    },

    /** Ask the worker whether the config as set works; a plugin with no `configTest` answers ok. */
    async testConfig(id: string, companyId: string | null): Promise<{ ok: boolean; message: string | null }> {
      const row = await requirePlugin(id);
      try {
        const worker = await ensureWorker(row);
        const result = await worker.call<{ ok: boolean; message?: string }>("config.test", { companyId, config: await configFor(row, companyId) }, { timeoutMs: 20_000 });
        return { ok: Boolean(result?.ok), message: result?.message ?? null };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
    },

    // ---- health, logs, acks ----

    async health(id: string): Promise<PluginHealth> {
      const row = await requirePlugin(id);
      const worker = workers.get(id);
      const checkedAt = new Date().toISOString();
      if (!worker?.running) return { status: row.status === "error" ? "error" : "stopped", message: row.lastError, details: {}, workerRunning: false, checkedAt };
      try {
        const result = await worker.call<HealthResult>("health", {}, { timeoutMs: 10_000 });
        return { status: result?.status ?? "ok", message: result?.message ?? null, details: result?.details ?? {}, workerRunning: true, checkedAt };
      } catch (err) {
        return { status: "error", message: err instanceof Error ? err.message : String(err), details: {}, workerRunning: worker.running, checkedAt };
      }
    },

    async logs(id: string, filter: { companyId?: string | undefined; level?: PluginLogLine["level"] | undefined; limit?: number | undefined } = {}): Promise<PluginLogLine[]> {
      await requirePlugin(id);
      const conditions = [eq(pluginLogs.pluginId, id)];
      if (filter.companyId) conditions.push(eq(pluginLogs.companyId, filter.companyId));
      if (filter.level) conditions.push(eq(pluginLogs.level, filter.level));
      const rows = await db
        .select()
        .from(pluginLogs)
        .where(and(...conditions))
        .orderBy(desc(pluginLogs.createdAt), desc(pluginLogs.id))
        .limit(Math.min(filter.limit ?? 200, 1000));
      return rows.map(logView);
    },

    async clearLogs(id: string): Promise<void> {
      await requirePlugin(id);
      await db.delete(pluginLogs).where(eq(pluginLogs.pluginId, id));
    },

    /** Keep the newest `logRetention` lines per plugin. Rides the runtime tick. */
    async pruneLogs(): Promise<number> {
      const rows = await db.select({ id: plugins.id }).from(plugins);
      let removed = 0;
      for (const { id } of rows) {
        const [edge] = await db.select({ createdAt: pluginLogs.createdAt, id: pluginLogs.id }).from(pluginLogs).where(eq(pluginLogs.pluginId, id)).orderBy(desc(pluginLogs.createdAt), desc(pluginLogs.id)).offset(logRetention).limit(1);
        if (!edge) continue;
        // Row comparison, spelled out: the driver will not bind a Date inside a tuple.
        const gone = await db
          .delete(pluginLogs)
          .where(and(eq(pluginLogs.pluginId, id), dsql`(${pluginLogs.createdAt} < ${edge.createdAt.toISOString()}::timestamptz or (${pluginLogs.createdAt} = ${edge.createdAt.toISOString()}::timestamptz and ${pluginLogs.id} <= ${edge.id}))`))
          .returning({ id: pluginLogs.id });
        removed += gone.length;
      }
      return removed;
    },

    async acknowledgments(id: string, limit = 50): Promise<PluginLifecycleAck[]> {
      await requirePlugin(id);
      return (await db.select().from(pluginLifecycleAcknowledgments).where(eq(pluginLifecycleAcknowledgments.pluginId, id)).orderBy(desc(pluginLifecycleAcknowledgments.createdAt)).limit(limit)).map(ackView);
    },

    // ---- jobs ----

    async runJob(id: string, jobKey: string, companyId: string | null): Promise<PluginJobRun> {
      const row = await requirePlugin(id);
      if (row.status !== "enabled") throw new ConflictError(`${manifestOf(row).displayName} is not enabled`, { pluginId: id });
      if (companyId) await requireCompany(companyId);
      return runJobNow(row, jobKey, companyId, "manual");
    },

    async jobRuns(id: string, jobKey: string, filter: { companyId?: string | undefined; limit?: number | undefined } = {}): Promise<PluginJobRun[]> {
      const row = await requirePlugin(id);
      if (!manifestOf(row).jobs.some((j) => j.key === jobKey)) throw new NotFoundError("No such job", { pluginId: id, jobKey });
      const conditions = [eq(pluginJobRuns.pluginId, id), eq(pluginJobRuns.jobKey, jobKey)];
      if (filter.companyId) conditions.push(eq(pluginJobRuns.companyId, filter.companyId));
      return (await db.select().from(pluginJobRuns).where(and(...conditions)).orderBy(desc(pluginJobRuns.createdAt)).limit(Math.min(filter.limit ?? 50, 500))).map(runView);
    },

    /**
     * The job clock. Every due schedule on an enabled plugin runs — once for an instance job, once per
     * enabled company for a company job — and is advanced from the time it was due, the way routines are, so a
     * missed tick does not drift the schedule.
     */
    async sweep(now: Date): Promise<number> {
      const due = await db
        .select({ schedule: pluginJobSchedules, plugin: plugins })
        .from(pluginJobSchedules)
        .innerJoin(plugins, eq(plugins.id, pluginJobSchedules.pluginId))
        .where(and(eq(plugins.status, "enabled"), lte(pluginJobSchedules.nextDueAt, now)));
      let ran = 0;
      for (const { schedule, plugin } of due) {
        const job = manifestOf(plugin).jobs.find((j) => j.key === schedule.jobKey);
        const spec = job ? scheduleOf(job) : null;
        if (!job || !spec) {
          await db.delete(pluginJobSchedules).where(and(eq(pluginJobSchedules.pluginId, plugin.id), eq(pluginJobSchedules.jobKey, schedule.jobKey)));
          continue;
        }
        // Advance first, from when it was due, so a slow job cannot be picked up twice by overlapping sweeps.
        // The claim does not compare the due time for equality: Postgres stores microseconds and a Date keeps
        // milliseconds, so an equal test matched no row.
        let next = nextDueAt(spec, schedule.nextDueAt ?? now);
        while (next && next <= now) next = nextDueAt(spec, next);
        const claimed = await db
          .update(pluginJobSchedules)
          .set({ nextDueAt: next })
          .where(and(eq(pluginJobSchedules.pluginId, plugin.id), eq(pluginJobSchedules.jobKey, schedule.jobKey), lte(pluginJobSchedules.nextDueAt, now)))
          .returning({ jobKey: pluginJobSchedules.jobKey });
        if (claimed.length === 0) continue;
        const targets = job.scope === "instance" ? [null] : await enabledCompanyIds(plugin.id);
        for (const companyId of targets) {
          try {
            await runJobNow(plugin, job.key, companyId, "schedule");
            ran += 1;
          } catch (err) {
            log.warn("plugin job could not run", { plugin: plugin.pluginKey, job: job.key, error: String(err) });
          }
        }
      }
      return ran;
    },

    // ---- webhooks (rule 5) ----

    /**
     * One delivery, recorded before the worker sees it and finished in place with how it went. The sender's
     * answer is the worker's answer; there is no queue and no retry. A plugin that is not enabled answers 404,
     * the same as one that does not exist: a public door does not say which.
     */
    async deliver(pluginKey: string, endpointKey: string, companyId: string | null, headers: Record<string, string>, body: string): Promise<{ status: number; body: unknown }> {
      const [row] = await db.select().from(plugins).where(eq(plugins.pluginKey, pluginKey)).limit(1);
      const manifest = row ? manifestOf(row) : null;
      const endpoint = manifest?.webhooks.find((w) => w.key === endpointKey);
      if (!row || !manifest || !endpoint || row.status !== "enabled") throw new NotFoundError("No such webhook", { pluginKey, endpointKey });
      if (companyId && !(await isEnabledFor(row, companyId))) throw new NotFoundError("No such webhook", { pluginKey, endpointKey });
      const signatureHeader = endpoint.signatureHeader?.toLowerCase();
      const deliveryId = newId();
      await db.insert(pluginWebhookDeliveries).values({ id: deliveryId, pluginId: row.id, endpointKey, companyId, status: "received", signatureHeaderPresent: Boolean(signatureHeader && headers[signatureHeader] !== undefined), bodyBytes: Buffer.byteLength(body) });
      try {
        const worker = await ensureWorker(row);
        const answer = await worker.call<{ status?: number; body?: unknown }>("webhook.handle", { endpointKey, deliveryId, companyId, headers, body }, { timeoutMs: 30_000 });
        const status = answer?.status ?? 202;
        await db.update(pluginWebhookDeliveries).set({ status: status < 300 ? "handled" : "rejected", responseStatus: status, finishedAt: dsql`now()` }).where(eq(pluginWebhookDeliveries.id, deliveryId));
        return { status, body: answer?.body ?? { ok: status < 300 } };
      } catch (err) {
        const message = (err instanceof Error ? err.message : String(err)).slice(0, 2000);
        await db.update(pluginWebhookDeliveries).set({ status: "failed", responseStatus: 500, error: message, finishedAt: dsql`now()` }).where(eq(pluginWebhookDeliveries.id, deliveryId));
        return { status: 500, body: { ok: false } };
      }
    },

    async deliveries(id: string, filter: { companyId?: string | undefined; limit?: number | undefined } = {}): Promise<PluginWebhookDelivery[]> {
      await requirePlugin(id);
      const conditions = [eq(pluginWebhookDeliveries.pluginId, id)];
      if (filter.companyId) conditions.push(eq(pluginWebhookDeliveries.companyId, filter.companyId));
      return (await db.select().from(pluginWebhookDeliveries).where(and(...conditions)).orderBy(desc(pluginWebhookDeliveries.createdAt)).limit(Math.min(filter.limit ?? 50, 500))).map(deliveryView);
    },

    // ---- the bridge ----

    async data(pluginKey: string, companyId: string, userId: string | null, key: string, params: Record<string, unknown>): Promise<unknown> {
      const row = await requireByKey(pluginKey);
      if (!(await isEnabledFor(row, companyId))) throw new NotFoundError("Plugin not found", { pluginKey, companyId });
      const worker = await ensureWorker(row);
      return worker.call("data.get", { key, companyId, userId, params }, { timeoutMs: 30_000 });
    },

    async action(pluginKey: string, companyId: string, userId: string | null, key: string, input: Record<string, unknown>): Promise<unknown> {
      const row = await requireByKey(pluginKey);
      if (!(await isEnabledFor(row, companyId))) throw new NotFoundError("Plugin not found", { pluginKey, companyId });
      const worker = await ensureWorker(row);
      return worker.call("action.run", { key, companyId, userId, input }, { timeoutMs: 60_000 });
    },

    /** Subscribe to a plugin's stream channel for a company; the unsubscribe is returned. */
    async subscribe(pluginKey: string, companyId: string, channel: string, listener: (frame: PluginStreamFrame) => void): Promise<() => void> {
      const row = await requireByKey(pluginKey);
      if (!(await isEnabledFor(row, companyId))) throw new NotFoundError("Plugin not found", { pluginKey, companyId });
      const name = streamChannel(row.id, channel, companyId);
      stream.on(name, listener);
      return () => stream.off(name, listener);
    },

    async managedResources(pluginKey: string, companyId: string): Promise<PluginManagedResource[]> {
      const row = await requireByKey(pluginKey);
      return (await db.select().from(pluginManagedResources).where(and(eq(pluginManagedResources.pluginId, row.id), eq(pluginManagedResources.companyId, companyId))).orderBy(asc(pluginManagedResources.createdAt))).map(resourceView);
    },

    /** Record a thing the plugin made for a company, so uninstall can show it. Called by the host API on its behalf. */
    async recordManagedResource(pluginKey: string, companyId: string, kind: string, resourceKey: string, resourceId: string): Promise<void> {
      const row = await requireByKey(pluginKey);
      await db.insert(pluginManagedResources).values({ id: newId(), pluginId: row.id, companyId, kind, resourceKey, resourceId }).onConflictDoNothing();
    },

    async dashboard(id: string, companyId: string | null): Promise<PluginDashboard> {
      const row = await requirePlugin(id);
      const [plugin, health, recentRuns, recentDeliveries, recentLogs, acknowledgments] = await Promise.all([
        view(row, companyId),
        service.health(id),
        db.select().from(pluginJobRuns).where(companyId ? and(eq(pluginJobRuns.pluginId, id), eq(pluginJobRuns.companyId, companyId)) : eq(pluginJobRuns.pluginId, id)).orderBy(desc(pluginJobRuns.createdAt)).limit(10),
        db.select().from(pluginWebhookDeliveries).where(companyId ? and(eq(pluginWebhookDeliveries.pluginId, id), eq(pluginWebhookDeliveries.companyId, companyId)) : eq(pluginWebhookDeliveries.pluginId, id)).orderBy(desc(pluginWebhookDeliveries.createdAt)).limit(10),
        service.logs(id, { ...(companyId ? { companyId } : {}), limit: 30 }),
        service.acknowledgments(id, 10),
      ]);
      return { plugin, health, recentRuns: recentRuns.map(runView), recentDeliveries: recentDeliveries.map(deliveryView), recentLogs, acknowledgments };
    },

    // ---- tools, through the existing policy ----

    /**
     * A session for a `transport: "plugin"` tool connection: the manifest's tools are the catalog, and a call
     * is `tool.execute` on the worker with the agent that is calling. Nothing here decides whether the agent
     * may: that is the tool-access policy's, which opened this session.
     */
    async openSession(companyId: string, pluginKey: string, caller: SlotCaller): Promise<McpSession> {
      const row = await requireByKey(pluginKey);
      if (!(await isEnabledFor(row, companyId))) throw new ConflictError(`${manifestOf(row).displayName} is not enabled for this organization`, { pluginKey, companyId });
      const manifest = manifestOf(row);
      return {
        async listTools(): Promise<McpToolDescriptor[]> {
          return manifest.tools.map((t) => ({ name: t.key, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: t.riskLevel === "read", destructiveHint: t.riskLevel === "destructive" } }));
        },
        async callTool(name, args) {
          if (!manifest.tools.some((t) => t.key === name)) throw new Error(`${manifest.displayName} has no tool ${name}`);
          const worker = await ensureWorker(row);
          return worker.call("tool.execute", { toolKey: name, companyId, agentId: caller.agentId ?? "", runId: caller.runId, args }, { timeoutMs: 60_000 });
        },
        async close() {
          // The worker outlives the session; there is nothing to close.
        },
      };
    },

    /** Bring every enabled plugin's worker up. Boot, not `createServices`: the test harness decides when. */
    async startEnabled(): Promise<void> {
      const rows = await db.select().from(plugins).where(eq(plugins.status, "enabled"));
      for (const row of rows) {
        try {
          await ensureWorker(row);
        } catch (err) {
          log.warn("plugin could not start at boot", { plugin: row.pluginKey, error: String(err) });
        }
      }
    },

    /** Stop every worker. Drain, and tests. */
    async stopAll(): Promise<void> {
      for (const id of [...workers.keys()]) await stopWorker(id);
    },

    /** Where a plugin's `ui` directory is, for the static route; null when it has none or is not enabled. */
    async uiDirFor(pluginKey: string): Promise<string | null> {
      const [row] = await db.select().from(plugins).where(eq(plugins.pluginKey, pluginKey)).limit(1);
      if (!row || row.status !== "enabled") return null;
      const manifest = manifestOf(row);
      if (!manifest.entrypoints.ui) return null;
      return insideDir(row.pluginDir, manifest.entrypoints.ui, "ui entrypoint");
    },

    /** How many workers are up, for the lifecycle page and tests. */
    runningCount: () => [...workers.values()].filter((w) => w.running).length,
  };
  return service;
}
export type PluginService = ReturnType<typeof createPluginService>;
