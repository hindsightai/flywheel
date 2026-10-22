import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { parseManifest, type PluginManifest } from "./manifest.ts";
import {
  encode,
  isNotification,
  isRequest,
  isResponse,
  parseLine,
  HOST_TO_WORKER,
  type ActionParams,
  type DataParams,
  type HealthResult,
  type JobRunParams,
  type LifecycleEvent,
  type LifecycleParams,
  type RpcMessage,
  type RpcRequest,
  type SetupParams,
  type ToolExecuteParams,
  type WebhookParams,
  type WorkerToHostMethod,
} from "./protocol.ts";

/**
 * What the plugin's code is handed.
 *
 * Every method here is a call to the host over the wire, and every one is gated on a capability the manifest
 * declared — the host refuses the RPC otherwise. There is deliberately no `fs`, no `process`, and no direct
 * database client: a plugin that wants a table asks for its own schema and talks to it through `db.query`,
 * which the host checks and pins to that schema before it runs.
 */
export interface PluginContext {
  manifest: PluginManifest;
  pluginDir: string;
  logger: { debug(message: string, data?: Record<string, unknown>): void; info(message: string, data?: Record<string, unknown>): void; warn(message: string, data?: Record<string, unknown>): void; error(message: string, data?: Record<string, unknown>): void };
  /** Per-company config as the operator set it; secret fields come back as `null` here and are read through `secrets`. */
  config: { get(companyId: string | null): Promise<Record<string, unknown>> };
  /** The value behind a secret config field, read at the moment it is needed and never cached by the SDK. */
  secrets: { resolve(key: string, companyId: string | null): Promise<string | null> };
  /** Small durable key-value state, scoped to the plugin and a company (or the instance). */
  state: { get<T = unknown>(key: string, companyId: string | null): Promise<T | null>; set(key: string, value: unknown, companyId: string | null): Promise<void>; delete(key: string, companyId: string | null): Promise<void> };
  /** SQL against the plugin's own schema, and nothing else. `$1`-style parameters. */
  db: { query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> };
  /** Push a frame to anybody watching this plugin's stream channel in the UI. */
  stream: { emit(channel: string, companyId: string | null, event: string, data: unknown): Promise<void> };
  /** A line on the company's activity feed, attributed to the plugin. */
  activity: { record(companyId: string, message: string, data?: Record<string, unknown>): Promise<void> };
  /** The host's own API, as the plugin: a typed subset, gated per capability. */
  host: { call<T = unknown>(method: string, params: Record<string, unknown>): Promise<T> };
  /** Register handlers. All optional; a job or webhook with no handler is answered with a named error. */
  jobs: { register(key: string, handler: (job: JobRunParams) => Promise<unknown>): void };
  webhooks: { register(key: string, handler: (delivery: WebhookParams) => Promise<{ status?: number; body?: unknown }>): void };
  data: { register(key: string, handler: (request: DataParams) => Promise<unknown>): void };
  actions: { register(key: string, handler: (request: ActionParams) => Promise<unknown>): void };
  tools: { register(key: string, handler: (call: ToolExecuteParams) => Promise<unknown>): void };
  lifecycle: { on(event: LifecycleEvent, handler: (params: LifecycleParams) => Promise<void>): void };
  health: { set(check: () => Promise<HealthResult>): void };
  configTest: { set(check: (config: Record<string, unknown>, companyId: string | null) => Promise<{ ok: boolean; message?: string }>): void };
}

export interface PluginDefinition {
  setup(ctx: PluginContext): Promise<void> | void;
}

/** The top of every worker entrypoint: `export default definePlugin({ async setup(ctx) { … } })`. */
export function definePlugin(definition: PluginDefinition): PluginDefinition {
  return definition;
}

type Handler = (params: unknown) => Promise<unknown>;

/**
 * Serve a plugin over stdio.
 *
 * `console` is rewired to the `log` notification before `setup` runs, because the worker's stdout *is* the
 * wire and a stray `console.log` would corrupt it. A handler that throws answers its request with an RPC
 * error and the process stays up: the host decides what a failure means, and a worker that died on every
 * error would turn one bad webhook into an outage.
 */
export function runWorker(definition: PluginDefinition, io: { input: Readable; output: Writable } = { input: process.stdin, output: process.stdout }): { stop(): void } {
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const send = (message: RpcMessage) => io.output.write(encode(message));
  const callHost = <T,>(method: WorkerToHostMethod, params: unknown): Promise<T> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve: (value) => resolve(value as T), reject });
      send({ jsonrpc: "2.0", id, method, params });
    });
  const notifyHost = (method: WorkerToHostMethod, params: unknown) => send({ jsonrpc: "2.0", method, params });

  const log = (level: "debug" | "info" | "warn" | "error") => (message: string, data?: Record<string, unknown>) => notifyHost("log", { level, message, ...(data ? { data } : {}) });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const target = level === "log" ? "info" : level;
    console[level] = (...args: unknown[]) => log(target)(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  }

  const jobs = new Map<string, Handler>();
  const webhooks = new Map<string, Handler>();
  const data = new Map<string, Handler>();
  const actions = new Map<string, Handler>();
  const tools = new Map<string, Handler>();
  const lifecycle = new Map<LifecycleEvent, Handler>();
  let healthCheck: (() => Promise<HealthResult>) | null = null;
  let configCheck: ((config: Record<string, unknown>, companyId: string | null) => Promise<{ ok: boolean; message?: string }>) | null = null;
  let ready: Promise<void> | null = null;

  const named = (map: Map<string, Handler>, what: string): Handler => async (raw) => {
    const params = (raw ?? {}) as { key?: string; jobKey?: string; endpointKey?: string; toolKey?: string };
    const key = params.key ?? params.jobKey ?? params.endpointKey ?? params.toolKey ?? "";
    const handler = map.get(key);
    if (!handler) throw Object.assign(new Error(`This plugin has no ${what} called ${key}`), { code: -32601 });
    return handler(params);
  };

  const methods: Record<(typeof HOST_TO_WORKER)[number], Handler> = {
    setup: async (raw) => {
      const params = raw as SetupParams;
      const manifest = parseManifest(params.manifest);
      const ctx: PluginContext = {
        manifest,
        pluginDir: params.pluginDir,
        logger: { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") },
        config: { get: (companyId) => callHost("config.get", { companyId }) },
        secrets: { resolve: (key, companyId) => callHost("secrets.resolve", { key, companyId }) },
        state: {
          get: (key, companyId) => callHost("state.get", { key, companyId }),
          set: (key, value, companyId) => callHost("state.set", { key, value, companyId }),
          delete: (key, companyId) => callHost("state.delete", { key, companyId }),
        },
        db: { query: (sql, queryParams) => callHost("db.query", { sql, params: queryParams ?? [] }) },
        stream: { emit: (channel, companyId, event, payload) => callHost("stream.emit", { channel, companyId, event, data: payload }) },
        activity: { record: (companyId, message, payload) => callHost("activity.record", { companyId, message, data: payload ?? {} }) },
        host: { call: (method, callParams) => callHost("host.call", { method, params: callParams }) },
        jobs: { register: (key, handler) => jobs.set(key, handler as Handler) },
        webhooks: { register: (key, handler) => webhooks.set(key, handler as Handler) },
        data: { register: (key, handler) => data.set(key, handler as Handler) },
        actions: { register: (key, handler) => actions.set(key, handler as Handler) },
        tools: { register: (key, handler) => tools.set(key, handler as Handler) },
        lifecycle: { on: (event, handler) => lifecycle.set(event, handler as Handler) },
        health: { set: (check) => (healthCheck = check) },
        configTest: { set: (check) => (configCheck = check) },
      };
      ready = Promise.resolve(definition.setup(ctx));
      await ready;
      return { ok: true, jobs: [...jobs.keys()], webhooks: [...webhooks.keys()], data: [...data.keys()], actions: [...actions.keys()], tools: [...tools.keys()] };
    },
    lifecycle: async (raw) => {
      const params = raw as LifecycleParams;
      const handler = lifecycle.get(params.event);
      if (handler) await handler(params);
      return { ok: true };
    },
    "job.run": named(jobs, "job"),
    "webhook.handle": named(webhooks, "webhook"),
    "data.get": named(data, "data source"),
    "action.run": named(actions, "action"),
    "tool.execute": named(tools, "tool"),
    "config.test": async (raw) => {
      const params = raw as { config: Record<string, unknown>; companyId: string | null };
      return configCheck ? configCheck(params.config, params.companyId) : { ok: true };
    },
    health: async () => (healthCheck ? healthCheck() : { status: "ok" as const }),
    shutdown: async () => {
      setTimeout(() => stop(), 10);
      return { ok: true };
    },
  };

  const handle = async (request: RpcRequest) => {
    const method = methods[request.method as (typeof HOST_TO_WORKER)[number]];
    if (!method || !HOST_TO_WORKER.includes(request.method as never)) {
      send({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Unknown method ${request.method}` } });
      return;
    }
    try {
      if (request.method !== "setup" && ready) await ready;
      const result = await method(request.params);
      send({ jsonrpc: "2.0", id: request.id, result });
    } catch (err) {
      const error = err as Error & { code?: number; data?: unknown };
      send({ jsonrpc: "2.0", id: request.id, error: { code: typeof error.code === "number" ? error.code : -32000, message: error.message || String(err), ...(error.data !== undefined ? { data: error.data } : {}) } });
    }
  };

  const reader = createInterface({ input: io.input, crlfDelay: Infinity });
  reader.on("line", (line) => {
    const message = parseLine(line);
    if (!message) return;
    if (isResponse(message)) {
      const waiting = pending.get(message.id as number);
      if (!waiting) return;
      pending.delete(message.id as number);
      if (message.error) waiting.reject(Object.assign(new Error(message.error.message), { code: message.error.code, data: message.error.data }));
      else waiting.resolve(message.result);
      return;
    }
    if (isRequest(message)) void handle(message);
    else if (isNotification(message) && message.method === "shutdown") stop();
  });

  const stop = () => {
    reader.close();
    for (const waiting of pending.values()) waiting.reject(new Error("The worker is stopping"));
    pending.clear();
    if (io.output === process.stdout) process.exit(0);
  };
  return { stop };
}
