/**
 * The wire between the host and a plugin's worker: JSON-RPC 2.0, one message per line, over the worker's
 * stdin and stdout.
 *
 * The worker's stdout is the channel and nothing else: a plugin that `console.log`s would corrupt its own
 * RPC stream, so the SDK rewires `console` to the `log` notification before the plugin's code runs. stderr
 * is read by the host into the plugin's log as `error` lines.
 *
 * Every method the host calls on the worker and every method the worker calls on the host is named here,
 * so a message naming anything else is refused by whichever side receives it.
 */
export const HOST_TO_WORKER = ["setup", "lifecycle", "job.run", "webhook.handle", "data.get", "action.run", "tool.execute", "config.test", "health", "shutdown"] as const;
export type HostToWorkerMethod = (typeof HOST_TO_WORKER)[number];

export const WORKER_TO_HOST = ["log", "state.get", "state.set", "state.delete", "db.query", "secrets.resolve", "config.get", "stream.emit", "activity.record", "host.call"] as const;
export type WorkerToHostMethod = (typeof WORKER_TO_HOST)[number];

export interface RpcRequest {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params?: unknown;
}
export interface RpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}
export interface RpcResponse {
  jsonrpc: "2.0";
  id: number | string;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}
export type RpcMessage = RpcRequest | RpcNotification | RpcResponse;

export const isRequest = (m: RpcMessage): m is RpcRequest => "id" in m && "method" in m;
export const isNotification = (m: RpcMessage): m is RpcNotification => !("id" in m) && "method" in m;
export const isResponse = (m: RpcMessage): m is RpcResponse => "id" in m && !("method" in m);

export type LifecycleEvent = "install" | "enable" | "disable" | "upgrade" | "uninstall";

/** What `setup` hands the worker: its manifest and where it is running. */
export interface SetupParams {
  manifest: unknown;
  pluginDir: string;
  hostVersion: string;
}

export interface LifecycleParams {
  event: LifecycleEvent;
  /** The company the event is for; null for the instance-wide install/uninstall. */
  companyId: string | null;
  fromVersion?: string | undefined;
}

export interface JobRunParams {
  jobKey: string;
  runId: string;
  companyId: string | null;
  triggeredBy: "schedule" | "manual";
}

export interface WebhookParams {
  endpointKey: string;
  deliveryId: string;
  companyId: string | null;
  headers: Record<string, string>;
  body: string;
}

export interface DataParams {
  key: string;
  companyId: string | null;
  userId: string | null;
  params: Record<string, unknown>;
}

export interface ActionParams {
  key: string;
  companyId: string | null;
  userId: string | null;
  input: Record<string, unknown>;
}

export interface ToolExecuteParams {
  toolKey: string;
  companyId: string;
  agentId: string;
  runId: string | null;
  args: Record<string, unknown>;
}

export interface HealthResult {
  status: "ok" | "degraded" | "error";
  message?: string;
  details?: Record<string, unknown>;
}

/** A line read from the pipe, or null when it is not a message at all. */
export function parseLine(line: string): RpcMessage | null {
  const text = line.trim();
  if (!text.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(text) as Partial<RpcMessage>;
    if (parsed && typeof parsed === "object" && parsed.jsonrpc === "2.0") return parsed as RpcMessage;
  } catch {
    return null;
  }
  return null;
}

export function encode(message: RpcMessage): string {
  return `${JSON.stringify(message)}\n`;
}
