import { fork, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { encode, isNotification, isRequest, isResponse, parseLine, WORKER_TO_HOST, type HostToWorkerMethod, type RpcMessage, type WorkerToHostMethod } from "@hindsightai/plugin-sdk";
import type { Capability, PluginManifest } from "@hindsightai/plugin-sdk";
import type { Logger } from "../log";

/**
 * What the host answers when a worker calls it.
 *
 * Every method is gated on a capability the manifest declared; the gate is applied here, once, before the
 * service behind it is reached, so no service has to remember to check. A call for something not declared is
 * answered with an error the worker sees and the plugin's log records — not silently ignored, which would
 * leave the plugin author guessing why their state never saved.
 */
export interface HostServices {
  log(level: "debug" | "info" | "warn" | "error", message: string, data: Record<string, unknown> | undefined, companyId: string | null): Promise<void>;
  stateGet(key: string, companyId: string | null): Promise<unknown>;
  stateSet(key: string, value: unknown, companyId: string | null): Promise<void>;
  stateDelete(key: string, companyId: string | null): Promise<void>;
  dbQuery(sql: string, params: unknown[]): Promise<unknown[]>;
  secretsResolve(key: string, companyId: string | null): Promise<string | null>;
  configGet(companyId: string | null): Promise<Record<string, unknown>>;
  streamEmit(channel: string, companyId: string | null, event: string, data: unknown): Promise<void>;
  activityRecord(companyId: string, message: string, data: Record<string, unknown>): Promise<void>;
  hostCall(method: string, params: Record<string, unknown>): Promise<unknown>;
}

/** Which capability each worker→host method needs. `log` needs none: a plugin that cannot log cannot be debugged. */
const REQUIRED: Record<WorkerToHostMethod, Capability | null> = {
  log: null,
  "state.get": "state:read-write",
  "state.set": "state:read-write",
  "state.delete": "state:read-write",
  "db.query": "db:own-schema",
  "secrets.resolve": "secrets:resolve",
  "config.get": "config:read",
  "stream.emit": "stream:emit",
  "activity.record": "activity:write",
  // `host.call` is gated per method by the service that answers it, on `tasks:read` and friends.
  "host.call": null,
};

export interface WorkerOptions {
  manifest: PluginManifest;
  pluginDir: string;
  entrypoint: string;
  host: HostServices;
  log: Logger;
  /** How long one host→worker call may take before it is failed. Jobs pass their own. */
  callTimeoutMs?: number | undefined;
  /** Called when the process exits for any reason other than `stop()`. */
  onExit?: ((code: number | null, signal: string | null) => void) | undefined;
}

export interface PluginWorker {
  readonly running: boolean;
  call<T = unknown>(method: HostToWorkerMethod, params: unknown, options?: { timeoutMs?: number | undefined }): Promise<T>;
  stop(): Promise<void>;
}

export class WorkerError extends Error {
  constructor(
    message: string,
    public readonly code: number,
    public readonly data?: unknown,
  ) {
    super(message);
  }
}

/**
 * One plugin's worker: its own process, its stdout as the wire.
 *
 * Isolation rule 3 lives here. A hook that throws comes back as an RPC error; a worker that crashes takes
 * only itself down, and `onExit` tells the service so the plugin can be marked and the error recorded. The
 * server never `await`s anything from the child without a deadline, and the child inherits a minimal
 * environment: no database URL, no vault key, nothing of the server's own.
 */
export function startWorker(options: WorkerOptions): PluginWorker {
  const { manifest, host, log } = options;
  const declared = new Set<string>(manifest.capabilities);
  const child: ChildProcess = fork(options.entrypoint, [], {
    cwd: options.pluginDir,
    stdio: ["pipe", "pipe", "pipe", "ipc"],
    env: { PATH: process.env.PATH ?? "", HOME: options.pluginDir, NODE_ENV: process.env.NODE_ENV ?? "production", FLYWHEEL_PLUGIN_ID: manifest.id, FLYWHEEL_PLUGIN_DIR: options.pluginDir, LANG: "C.UTF-8" },
    execArgv: ["--disallow-code-generation-from-strings"],
  });
  let running = true;
  let stopping = false;
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  const send = (message: RpcMessage) => {
    if (!child.stdin || child.stdin.destroyed) return;
    child.stdin.write(encode(message));
  };

  const answer = async (id: number | string, method: string, params: unknown) => {
    const name = method as WorkerToHostMethod;
    if (!WORKER_TO_HOST.includes(name)) return send({ jsonrpc: "2.0", id, error: { code: -32601, message: `The host has no method ${method}` } });
    const needs = REQUIRED[name];
    if (needs && !declared.has(needs)) return send({ jsonrpc: "2.0", id, error: { code: -32001, message: `${method} needs the ${needs} capability, which ${manifest.id} did not declare` } });
    const p = (params ?? {}) as Record<string, unknown>;
    try {
      let result: unknown;
      switch (name) {
        case "log":
          await host.log(String(p.level ?? "info") as "info", String(p.message ?? ""), p.data as Record<string, unknown> | undefined, (p.companyId as string | null) ?? null);
          result = null;
          break;
        case "state.get":
          result = await host.stateGet(String(p.key), (p.companyId as string | null) ?? null);
          break;
        case "state.set":
          await host.stateSet(String(p.key), p.value, (p.companyId as string | null) ?? null);
          result = null;
          break;
        case "state.delete":
          await host.stateDelete(String(p.key), (p.companyId as string | null) ?? null);
          result = null;
          break;
        case "db.query":
          result = await host.dbQuery(String(p.sql), Array.isArray(p.params) ? p.params : []);
          break;
        case "secrets.resolve":
          result = await host.secretsResolve(String(p.key), (p.companyId as string | null) ?? null);
          break;
        case "config.get":
          result = await host.configGet((p.companyId as string | null) ?? null);
          break;
        case "stream.emit":
          await host.streamEmit(String(p.channel), (p.companyId as string | null) ?? null, String(p.event), p.data);
          result = null;
          break;
        case "activity.record":
          await host.activityRecord(String(p.companyId), String(p.message), (p.data as Record<string, unknown>) ?? {});
          result = null;
          break;
        case "host.call":
          result = await host.hostCall(String(p.method), (p.params as Record<string, unknown>) ?? {});
          break;
      }
      send({ jsonrpc: "2.0", id, result: result ?? null });
    } catch (err) {
      send({ jsonrpc: "2.0", id, error: { code: -32000, message: err instanceof Error ? err.message : String(err) } });
    }
  };

  const reader = createInterface({ input: child.stdout!, crlfDelay: Infinity });
  reader.on("line", (line) => {
    const message = parseLine(line);
    if (!message) {
      // Not a message: a plugin that wrote to stdout outside the SDK. Kept as a log line rather than lost.
      if (line.trim()) void host.log("warn", `stdout: ${line.slice(0, 500)}`, undefined, null);
      return;
    }
    if (isResponse(message)) {
      const waiting = pending.get(message.id as number);
      if (!waiting) return;
      clearTimeout(waiting.timer);
      pending.delete(message.id as number);
      if (message.error) waiting.reject(new WorkerError(message.error.message, message.error.code, message.error.data));
      else waiting.resolve(message.result);
      return;
    }
    if (isRequest(message)) void answer(message.id, message.method, message.params);
    else if (isNotification(message)) {
      if (message.method === "log") void answer("-", "log", message.params);
    }
  });
  const errReader = createInterface({ input: child.stderr!, crlfDelay: Infinity });
  errReader.on("line", (line) => {
    if (line.trim()) void host.log("error", `stderr: ${line.slice(0, 2000)}`, undefined, null);
  });
  child.on("exit", (code, signal) => {
    running = false;
    for (const waiting of pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new WorkerError(`The worker exited (${signal ?? code})`, -32099));
    }
    pending.clear();
    if (!stopping) {
      log.warn("plugin worker exited", { plugin: manifest.id, code, signal });
      options.onExit?.(code, signal);
    }
  });

  return {
    get running() {
      return running;
    },
    call<T>(method: HostToWorkerMethod, params: unknown, callOptions: { timeoutMs?: number | undefined } = {}): Promise<T> {
      if (!running) return Promise.reject(new WorkerError("The worker is not running", -32099));
      const timeoutMs = callOptions.timeoutMs ?? options.callTimeoutMs ?? 30_000;
      return new Promise<T>((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new WorkerError(`${method} did not answer within ${Math.round(timeoutMs / 1000)}s`, -32098));
        }, timeoutMs);
        pending.set(id, { resolve: (value) => resolve(value as T), reject, timer });
        send({ jsonrpc: "2.0", id, method, params });
      });
    },
    async stop() {
      if (!running) return;
      stopping = true;
      try {
        await Promise.race([this.call("shutdown", {}, { timeoutMs: 2000 }), new Promise((resolve) => setTimeout(resolve, 2000))]);
      } catch {
        // A worker that will not answer shutdown is killed below.
      }
      if (running) child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const force = setTimeout(() => {
          if (running) child.kill("SIGKILL");
          resolve();
        }, 3000);
        child.once("exit", () => {
          clearTimeout(force);
          resolve();
        });
      });
    },
  };
}
