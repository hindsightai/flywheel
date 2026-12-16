import { randomBytes } from "node:crypto";
import { posix } from "node:path";
import type { EnvironmentConfigField, SandboxProviderCapabilities } from "@hindsightai/shared";
import { createRelayLauncher, type BrowserEndpoint, type BrowserLaunchOptions } from "../../services/browser-launcher";
import type { LeasePolicy, ProviderContext, ProviderExecRequest, ProviderExecResult, ProviderLease, ProviderLeaseRef, ProviderProbe, SandboxProviderModule } from "../contract";
import { buildRemoteScript } from "../shell";
// The cluster's sentences and each pod log pass through `sanitize`, which removes exact values only. A refused
// Secret create is the exception: its message is dropped, because that request carries the script. A cluster that
// echoed a header, or an operator who put a credential in a URL, would otherwise put one in a lease row.
import { sanitize } from "./redact";

/**
 * The shape of the one transport this provider uses. **Not `typeof fetch`**: `fetch`'s first parameter is
 * `RequestInfo | URL`, so under `strictFunctionTypes` a `(url: string, init?: RequestInit) => …` is not
 * assignable to it (parameters are contravariant) and `{ fetchImpl: k.fetchImpl }` is TS2322. Narrowing the dep
 * instead of widening the test is the right direction: the provider only ever calls it with a string it built.
 */
export type KubeFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The vault key a pasted token is stored under. Derived from the provider and the field, never typed. */
export const KUBERNETES_TOKEN_KEY = "K8S_API_TOKEN";

/** Where every command lands. A Job gets a fresh container, so the provider makes this directory itself. */
export const KUBERNETES_REMOTE_CWD = "/workspace";

const DEFAULT_IMAGE = "node:24";
/** The browser image `scripts/build-browser-image.sh` builds: Chromium and the relay (D1), nothing else. */
const DEFAULT_BROWSER_IMAGE = "flywheel-browser:dev";
/** Where the relay listens inside its pod. The image fixes it; the manifest, the probe and the launch all say it once. */
export const KUBERNETES_BROWSER_PORT = 9222;
const DEFAULT_CPU = "500m";
const DEFAULT_MEMORY = "1Gi";
const DEFAULT_JOB_TTL_SECONDS = 900;
/** The cluster can remove a finished Job after this time. The provider needs the pod and its log before that happens. */
const MIN_JOB_TTL_SECONDS = 60;
/** The kubelet stops the pod this long after SIGTERM. A command has no use for a long shutdown. */
const TERMINATION_GRACE_SECONDS = 5;
/**
 * Added to the command's own ceiling to make `activeDeadlineSeconds`. That clock starts when the **Job** starts,
 * not when the container does, so it covers admission, scheduling, a cluster autoscaler bringing a node up and
 * the image pull. A deadline of exactly the command's timeout reports a 60 s command behind a 90 s pull as a
 * timeout for a command that never ran.
 */
const DEFAULT_STARTUP_BUDGET_SECONDS = 120;
/** How long between polls of the Job. Tests pass 0. */
const DEFAULT_POLL_MS = 1000;
/** What a command with no ceiling of its own gets, so a Job can never outlive the cluster's willingness to hold it. */
const DEFAULT_COMMAND_TIMEOUT_MS = 900_000;
/** The provider stops watching this long after the cluster's own deadline, rather than polling a Job forever. */
const WATCH_GRACE_SECONDS = 30;

/** The most of one pod log the server holds in memory. It matches the default run log cap of 8 MiB. */
const POD_LOG_LIMIT_BYTES = 8 * 1024 * 1024;
const POD_LOG_MARK = `[flywheel: the pod log stopped at ${POD_LOG_LIMIT_BYTES} bytes]`;

/** The container's name inside the Job. One container, and its name is never shown to an operator. */
const CONTAINER_NAME = "flywheel";
const BROWSER_CONTAINER_NAME = "browser";

/** Where the Secret of one command is mounted in the agent's container. */
const SCRIPT_DIR = "/run/flywheel";
/** The key in that Secret. The kubelet writes it as a file with this name. */
const SCRIPT_KEY = "script";
/** Owner and group can read the file. The pod's `fsGroup` sets the group. */
const SCRIPT_FILE_MODE = 0o440;
/** Random per command. The Job name repeats on one lease, and a pod must not mount the Secret of an earlier command. */
const SECRET_MAX_BYTES = 1024 * 1024;
/** A `reason` in a Kubernetes Status is one CamelCase word. An admission webhook can put any text in this field. */
const API_REASON = /^[A-Z][A-Za-z]*$/;
const scriptSecretName = (jobName: string): string => `${jobName}-script-${randomBytes(6).toString("hex")}`;

/** The pod label `deploy/kubernetes/agent-networkpolicy.yaml` selects. */
const ROLE_LABEL = "flywheel/role";
/** Every agent's pod runs as this uid and gid. The root filesystem is read-only, so these are the writable paths. */
const AGENT_UID = 1000;
const AGENT_HOME = "/home/flywheel";
const AGENT_TMP = "/tmp";
const WORK_SIZE_LIMIT = "10Gi";
const HOME_SIZE_LIMIT = "2Gi";
const TMP_SIZE_LIMIT = "4Gi";

/** A `state.waiting.reason` that means the work will never begin, whatever the Job's status still says. */
const BLOCKED_WAITING_REASONS = new Set(["ImagePullBackOff", "ErrImagePull", "InvalidImageName", "CreateContainerConfigError", "CreateContainerError"]);
/** The kubelet and the scheduler retry these. A new node or a registry that recovers can clear them, so a command waits out the startup budget. */
const RETRIED_WAITING_REASONS = new Set(["ImagePullBackOff", "ErrImagePull"]);
const canStillStart = (pod: PodView | null): boolean => pod !== null && (pod.unschedulable !== null || (pod.waiting !== null && RETRIED_WAITING_REASONS.has(pod.waiting.reason)));

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
const DNS_SUBDOMAIN_MAX = 253;

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const secretKeyOf = (value: unknown): string | null =>
  typeof value === "object" && value !== null && typeof (value as { secretKey?: unknown }).secretKey === "string" ? (value as { secretKey: string }).secretKey : null;
const positiveInt = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback);

/**
 * What a Kubernetes environment is configured with. These labels and hints are this provider's **own field
 * vocabulary**, which is the one declared exemption from "every operator-facing sentence lives in en.json":
 * they are about the configuration and nothing else, and `providers.test.ts` is what keeps them that way.
 */
export const KUBERNETES_CONFIG_FIELDS: EnvironmentConfigField[] = [
  {
    key: "apiServerUrl",
    label: "API server URL",
    kind: "text",
    required: true,
    placeholder: "https://10.0.0.1:6443",
    hint: "Must be https. A Service Account token over plain http is readable by anything on the path.",
  },
  { key: "namespace", label: "Namespace", kind: "text", required: true, placeholder: "hindsight", hint: "Must already exist. Nothing here creates one." },
  {
    key: "token",
    label: "Service Account token",
    kind: "secret",
    required: true,
    derivedSecretKey: KUBERNETES_TOKEN_KEY,
    hint: "From kubectl create token, for a Service Account allowed to create Jobs and Secrets in that namespace.",
  },
  { key: "image", label: "Image", kind: "text", required: true, default: DEFAULT_IMAGE, hint: "Must work as uid 1000 with a read-only root. Needs sh and mkdir on its PATH, plus whatever the command itself needs." },
  { key: "imagePullSecrets", label: "Image pull secrets", kind: "stringList", required: false, hint: "Names of secrets that already exist in the namespace." },
  { key: "cpu", label: "CPU", kind: "text", required: false, default: DEFAULT_CPU, hint: "A Kubernetes quantity, asked for and capped at the same value." },
  { key: "memory", label: "Memory", kind: "text", required: false, default: DEFAULT_MEMORY, hint: "A Kubernetes quantity, asked for and capped at the same value." },
  { key: "jobTtlSeconds", label: "Keep a finished Job for (seconds)", kind: "number", required: false, default: DEFAULT_JOB_TTL_SECONDS, hint: "The backstop for a delete that did not happen. 60 or more." },
  {
    key: "startupBudgetSeconds",
    label: "Startup budget (seconds)",
    kind: "number",
    required: false,
    default: DEFAULT_STARTUP_BUDGET_SECONDS,
    hint: "Added to each command's own ceiling, because the cluster's deadline starts before the image is pulled.",
  },
  { key: "serviceAccountName", label: "Service account name", kind: "text", required: false, hint: "The pod's identity, if the namespace wants one." },
  { key: "runtimeClassName", label: "Runtime class name", kind: "text", required: false, hint: "The RuntimeClass for command pods, for example gvisor. It must already exist in the cluster." },
  {
    key: "browserImage",
    label: "Browser image",
    kind: "text",
    required: false,
    default: DEFAULT_BROWSER_IMAGE,
    hint: "The image a browser session is started from, built by scripts/build-browser-image.sh and pushed where this cluster pulls from.",
  },
  {
    key: "browserPoolSize",
    label: "Browser pool size",
    kind: "number",
    required: false,
    default: 0,
    hint: "Warm browser pods kept ready so a start takes a second; 0 starts a pod per session.",
  },
];

/** The most warm pods one environment may ask for: a pool is a standing bill, and twenty idle Chromiums is already a lot of one. */
const MAX_BROWSER_POOL_SIZE = 20;
/**
 * Pool labels (D5). `free` is a warm pod nobody holds; `claimed` is one a session took, or one `launchBrowser`
 * made for itself. A claimed pod is never returned: a browser somebody used is not clean, and the next sweep
 * makes a fresh one in its place.
 */
const POOL_LABEL = "flywheel/browser-pool";
const SESSION_LABEL = "flywheel/browser-session";
const ENVIRONMENT_LABEL = "flywheel/environment";
const COMPANY_LABEL = "flywheel/company";
/** The key the pool Secret keeps its relay token under. */
const POOL_SECRET_KEY = "token";

const KUBERNETES_CAPABILITIES: SandboxProviderCapabilities = {
  savedProbe: true,
  unsavedProbe: true,
  runExecution: true,
  // A lease is a logical handle: a Job per command means there is nothing held open between commands, so there
  // is nothing a `resume` could restore and the module deliberately has none.
  reusableLeases: false,
  interactiveSetup: false,
  templateCapture: false,
  templateDelete: false,
  loginTerminal: false,
  // A browser is one pod from the browser image, reached through its relay at the pod's own address (D2).
  browser: true,
};

interface Settings {
  baseUrl: string;
  namespace: string;
  image: string;
  browserImage: string;
  cpu: string;
  memory: string;
  ttlSeconds: number;
  startupBudgetSeconds: number;
  imagePullSecrets: string[];
  serviceAccountName: string | null;
  runtimeClassName: string | null;
  browserPoolSize: number;
}

function readSettings(config: Record<string, unknown>): Settings {
  const pullSecrets = Array.isArray(config.imagePullSecrets) ? config.imagePullSecrets.filter((entry): entry is string => typeof entry === "string" && entry !== "") : [];
  return {
    baseUrl: (text(config.apiServerUrl) ?? "").replace(/\/+$/, ""),
    namespace: text(config.namespace) ?? "default",
    image: text(config.image) ?? DEFAULT_IMAGE,
    browserImage: text(config.browserImage) ?? DEFAULT_BROWSER_IMAGE,
    cpu: text(config.cpu) ?? DEFAULT_CPU,
    memory: text(config.memory) ?? DEFAULT_MEMORY,
    ttlSeconds: positiveInt(config.jobTtlSeconds, DEFAULT_JOB_TTL_SECONDS),
    startupBudgetSeconds: positiveInt(config.startupBudgetSeconds, DEFAULT_STARTUP_BUDGET_SECONDS),
    imagePullSecrets: pullSecrets,
    serviceAccountName: text(config.serviceAccountName),
    runtimeClassName: text(config.runtimeClassName),
    browserPoolSize: Math.min(positiveInt(config.browserPoolSize, 0), MAX_BROWSER_POOL_SIZE),
  };
}

interface KubeError {
  status: number;
  message: string;
}

/** What the API server said about a failure, in its own words, with the credentials taken back out. */
function readApiMessage(status: number, body: unknown, credentials: Record<string, string>): KubeError {
  const said = typeof body === "object" && body !== null && typeof (body as { message?: unknown }).message === "string" ? (body as { message: string }).message : "";
  return { status, message: sanitize(said === "" ? `HTTP ${status}` : said, credentials) };
}

const phrase = (e: KubeError): string => `Kubernetes answered ${e.status}: ${e.message}`;

interface PodView {
  name: string | null;
  waiting: { reason: string; message: string } | null;
  unschedulable: { reason: string; message: string } | null;
  exitCode: number | null;
  /** `Pending`, `Running`, `Succeeded`, `Failed` or `Unknown`; a browser pod is waited on until `Running`. */
  phase: string | null;
  /** Set once the pod is scheduled and its network is up; what the relay is reached at. */
  podIP: string | null;
  /** The kubelet's `Ready` condition, which for a browser pod is the relay's own `/healthz` answering. */
  ready: boolean;
  /** `metadata.creationTimestamp`, as a time; what the pool measures a pod that never became Ready against. */
  createdAt: number | null;
}

/** One pod object, as the API returns it alone or inside a list's `items`. */
function readPodObject(value: unknown): PodView {
  const pod = value as {
    metadata?: { name?: unknown; creationTimestamp?: unknown };
    status?: {
      phase?: unknown;
      podIP?: unknown;
      containerStatuses?: Array<{ state?: { waiting?: { reason?: unknown; message?: unknown }; terminated?: { exitCode?: unknown } } }>;
      conditions?: Array<{ type?: unknown; status?: unknown; reason?: unknown; message?: unknown }>;
    };
  };
  const first = pod.status?.containerStatuses?.[0];
  const waiting = first?.state?.waiting;
  const scheduled = pod.status?.conditions?.find((c) => c.type === "PodScheduled" && c.status === "False");
  const terminated = first?.state?.terminated?.exitCode;
  const ready = pod.status?.conditions?.some((c) => c.type === "Ready" && c.status === "True") ?? false;
  const created = typeof pod.metadata?.creationTimestamp === "string" ? Date.parse(pod.metadata.creationTimestamp) : Number.NaN;
  return {
    name: typeof pod.metadata?.name === "string" ? pod.metadata.name : null,
    createdAt: Number.isFinite(created) ? created : null,
    waiting: typeof waiting?.reason === "string" ? { reason: waiting.reason, message: typeof waiting.message === "string" ? waiting.message : "" } : null,
    unschedulable: scheduled ? { reason: typeof scheduled.reason === "string" ? scheduled.reason : "Unschedulable", message: typeof scheduled.message === "string" ? scheduled.message : "" } : null,
    exitCode: typeof terminated === "number" ? terminated : null,
    phase: text(pod.status?.phase),
    podIP: text(pod.status?.podIP),
    ready,
  };
}

function readPods(body: unknown): PodView[] {
  const items = (body as { items?: unknown })?.items;
  return Array.isArray(items) ? items.map(readPodObject) : [];
}

function readPod(body: unknown): PodView | null {
  return readPods(body)[0] ?? null;
}

/**
 * The only honest way to report an image that will not pull. With `backoffLimit: 0` a pod stuck in
 * `ImagePullBackOff` never terminates and never fails the Job, so the single other exit is `DeadlineExceeded`
 * minutes later — by which point the pods are collected, the log is gone, and the provider has nothing to say
 * but "it timed out" about a command that never started.
 */
function startFailureOf(pod: PodView | null, credentials: Record<string, string>): string | null {
  if (!pod) return null;
  if (pod.waiting && BLOCKED_WAITING_REASONS.has(pod.waiting.reason)) return sanitize(`${pod.waiting.reason}: ${pod.waiting.message}`.trim(), credentials);
  if (pod.unschedulable) return sanitize(`${pod.unschedulable.reason}: ${pod.unschedulable.message}`.trim(), credentials);
  return null;
}

interface JobView {
  finished: boolean;
  deadlineExceeded: boolean;
  succeeded: boolean;
}

function readJob(body: unknown): JobView {
  const status = (body as { status?: { succeeded?: unknown; failed?: unknown; conditions?: Array<{ type?: unknown; status?: unknown; reason?: unknown }> } })?.status ?? {};
  const conditions = Array.isArray(status.conditions) ? status.conditions : [];
  const complete = conditions.some((c) => c.type === "Complete" && c.status === "True");
  const failed = conditions.some((c) => (c.type === "Failed" || c.type === "FailureTarget") && c.status === "True");
  const deadlineExceeded = conditions.some((c) => c.status === "True" && c.reason === "DeadlineExceeded");
  const succeeded = complete || (typeof status.succeeded === "number" && status.succeeded > 0);
  const didFail = failed || (typeof status.failed === "number" && status.failed > 0);
  return { finished: succeeded || didFail, deadlineExceeded, succeeded };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** At most `limit` bytes of a body. It stops reading there, so a server that ignores `limitBytes` cannot fill this process's memory. */
async function readAtMost(res: Response, limit: number): Promise<{ text: string; reachedLimit: boolean }> {
  const reader = res.body?.getReader();
  if (reader === undefined) return { text: "", reachedLimit: false };
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  while (bytes < limit) {
    const { done, value } = await reader.read();
    if (done) return { text: text + decoder.decode(), reachedLimit: false };
    const part = value.subarray(0, limit - bytes);
    text += decoder.decode(part, { stream: true });
    bytes += part.length;
  }
  await reader.cancel();
  return { text: text + decoder.decode(), reachedLimit: true };
}

/** The cluster answered 404 for an object a command is waiting on, so more reads cannot help. */
class GoneError extends Error {}

/**
 * Kubernetes, over the REST API, with one `batch/v1` Job per command.
 *
 * The `kubernetes-sigs/agent-sandbox` CRD gives a long-lived pod and multi-command exec over the pod-exec
 * websocket. That needs an alpha CRD installed in the operator's cluster and a SPDY/`v4.channel.k8s.io`
 * implementation here. This provider uses plain REST instead. An operator installs nothing and can verify it
 * against the cluster they
 * already have. The cost is declared rather than hidden — `reusableLeases: false`, and a lease is a logical
 * handle, not a running pod.
 *
 * No Kubernetes client library is used. The five calls below are the whole surface, and a library would buy us
 * only the websocket exec this backend does not do.
 *
 * **The two streams come back merged.** A pod's log is one stream and nothing can separate it afterwards, so
 * everything the command printed is on `stdout` and `stderr` is always `""`. That is declared here, repeated in
 * `docs/environments/kubernetes.md`, and is one of the reasons the two adapters that need incremental output
 * stay `local`-only in P4a.
 */
export function createKubernetesProvider(deps: { fetchImpl?: KubeFetch | undefined; pollMs?: number | undefined } = {}): SandboxProviderModule {
  const fetchImpl: KubeFetch = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS;

  const tokenOf = (ctx: ProviderContext): string | null => {
    const key = secretKeyOf(ctx.config.token);
    return key === null ? null : (ctx.credentials[key] ?? null);
  };

  /** One request. The token is a header and never a query parameter, a manifest field or an argument. */
  async function call(ctx: ProviderContext, settings: Settings, method: string, path: string, body?: unknown, accept = "application/json", contentType = "application/json"): Promise<Response> {
    const token = tokenOf(ctx);
    const headers: Record<string, string> = { accept };
    if (token !== null) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = contentType;
    return fetchImpl(`${settings.baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }

  /**
   * The body as the API server meant it: JSON when it is, an empty object when there is none, and a `message`
   * carrying the raw text when it is neither — so a 503 from a proxy in front of the cluster still reaches the
   * operator as a sentence rather than as a JSON parse error.
   */
  async function readBody(res: Response): Promise<unknown> {
    const raw = await res.text();
    try {
      return raw === "" ? {} : (JSON.parse(raw) as unknown);
    } catch {
      return { message: raw };
    }
  }

  /** A read whose failure is the cluster's own sentence rather than a stack trace about JSON. */
  async function readJson(ctx: ProviderContext, settings: Settings, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; body: unknown }> {
    const res = await call(ctx, settings, method, path, body);
    return { ok: res.ok, status: res.status, body: await readBody(res) };
  }

  const jobPath = (ns: string, name: string): string => `/apis/batch/v1/namespaces/${encodeURIComponent(ns)}/jobs/${encodeURIComponent(name)}`;
  const podPath = (ns: string, name: string): string => `/api/v1/namespaces/${encodeURIComponent(ns)}/pods/${encodeURIComponent(name)}`;

  /**
   * One DELETE, with the cluster's own words on anything but success or 404. Already gone is done, and saying so
   * is what `destroyOnMissing: "resolves"` declares: the reaper marks the row released on the first attempt
   * instead of spending five on a Job the TTL collected or a pod somebody deleted by hand.
   */
  async function deleteOrThrow(ctx: ProviderContext, settings: Settings, path: string): Promise<void> {
    const res = await call(ctx, settings, "DELETE", path);
    if (res.ok || res.status === 404) return;
    throw new Error(phrase(readApiMessage(res.status, await readBody(res), ctx.credentials)));
  }

  /** Never throws. It writes a warning on any answer but success or 404, with the values in `redact` taken out. */
  async function deleteQuietly(ctx: ProviderContext, settings: Settings, path: string, kind: "Job" | "Secret", name: string, redact: Record<string, string>): Promise<void> {
    const warn = (message: string) => ctx.log.warn(`a kubernetes ${kind} could not be deleted`, { namespace: settings.namespace, name, message: sanitize(message, redact) });
    try {
      const res = await call(ctx, settings, "DELETE", path);
      if (!res.ok && res.status !== 404) warn(phrase(readApiMessage(res.status, await readBody(res), redact)));
    } catch (err) {
      warn(err instanceof Error ? err.message : String(err));
    }
  }

  /** Background removes the Job's pods as well. The `ttlSecondsAfterFinished` is the backstop for a delete that fails. */
  const deleteJobQuietly = (ctx: ProviderContext, settings: Settings, name: string, redact: Record<string, string>): Promise<void> =>
    deleteQuietly(ctx, settings, `${jobPath(settings.namespace, name)}?propagationPolicy=Background`, "Job", name, redact);

  /** The owner reference is the backstop: the cluster collects the Secret when the Job goes. */
  const deleteScriptSecretQuietly = (ctx: ProviderContext, settings: Settings, name: string, redact: Record<string, string>): Promise<void> =>
    deleteQuietly(ctx, settings, secretPath(settings.namespace, name), "Secret", name, redact);

  const labelsOf = (ctx: ProviderContext, lease: ProviderLeaseRef): Record<string, string> => {
    const labels: Record<string, string> = { "flywheel/company": ctx.companyId, "flywheel/lease": lease.providerLeaseId };
    if (ctx.environmentId !== null) labels["flywheel/environment"] = ctx.environmentId;
    return labels;
  };

  /**
   * The Job holds the path to the script and no script text. The script is in a Secret that exists for one command.
   * Job reads and pod reads therefore show no env value and no prompt.
   */
  function manifest(ctx: ProviderContext, settings: Settings, lease: ProviderLeaseRef, name: string, secretName: string, cwd: string, deadlineSeconds: number): Record<string, unknown> {
    const labels = labelsOf(ctx, lease);
    // Kubernetes refuses two mounts at one path, so a working directory at the home directory or /tmp takes that volume's place.
    const writable = [
      { name: "work", path: cwd, sizeLimit: WORK_SIZE_LIMIT },
      { name: "home", path: AGENT_HOME, sizeLimit: HOME_SIZE_LIMIT },
      { name: "tmp", path: AGENT_TMP, sizeLimit: TMP_SIZE_LIMIT },
    ].filter((volume, i) => i === 0 || volume.path !== cwd);
    return {
      apiVersion: "batch/v1",
      kind: "Job",
      metadata: { name, labels },
      spec: {
        // One attempt. A command is not idempotent, and a cluster that silently ran an agent's work twice would
        // be worse than one that reported it failed once.
        backoffLimit: 0,
        ttlSecondsAfterFinished: settings.ttlSeconds,
        activeDeadlineSeconds: deadlineSeconds,
        template: {
          metadata: { labels: { ...labels, [ROLE_LABEL]: "agent" } },
          spec: {
            restartPolicy: "Never",
            terminationGracePeriodSeconds: TERMINATION_GRACE_SECONDS,
            ...(settings.serviceAccountName === null ? {} : { serviceAccountName: settings.serviceAccountName }),
            ...(settings.imagePullSecrets.length === 0 ? {} : { imagePullSecrets: settings.imagePullSecrets.map((n) => ({ name: n })) }),
            ...(settings.runtimeClassName === null ? {} : { runtimeClassName: settings.runtimeClassName }),
            // These settings satisfy the `restricted` Pod Security Standard. No config field changes them.
            automountServiceAccountToken: false,
            enableServiceLinks: false,
            securityContext: { runAsNonRoot: true, runAsUser: AGENT_UID, runAsGroup: AGENT_UID, fsGroup: AGENT_UID, seccompProfile: { type: "RuntimeDefault" } },
            // The Secret does not exist until the Job has a uid. The kubelet retries the mount until it exists.
            volumes: [
              { name: "script", secret: { secretName, defaultMode: SCRIPT_FILE_MODE } },
              ...writable.map((volume) => ({ name: volume.name, emptyDir: { sizeLimit: volume.sizeLimit } })),
            ],
            containers: [
              {
                name: CONTAINER_NAME,
                image: settings.image,
                command: ["sh", `${SCRIPT_DIR}/${SCRIPT_KEY}`],
                securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ["ALL"] } },
                volumeMounts: [{ name: "script", mountPath: SCRIPT_DIR, readOnly: true }, ...writable.map((volume) => ({ name: volume.name, mountPath: volume.path }))],
                // The `work` volume is mounted at this path, so the directory exists before the script's `mkdir -p`.
                workingDir: cwd,
                // No secret value goes here: `kubectl describe pod` prints a container's env. The script in the
                // Secret carries the command's environment, as `exec env K=V`.
                env: [
                  { name: "HOME", value: AGENT_HOME },
                  { name: "TMPDIR", value: AGENT_TMP },
                ],
                resources: { requests: { cpu: settings.cpu, memory: settings.memory }, limits: { cpu: settings.cpu, memory: settings.memory } },
              },
            ],
          },
        },
      },
    };
  }

  function validateConfig(config: Record<string, unknown>): { ok: true } | { ok: false; errors: string[] } {
    const errors: string[] = [];
    const url = text(config.apiServerUrl);
    if (url === null) errors.push("API server URL is required.");
    else if (!/^https:\/\//i.test(url)) errors.push("API server URL must begin with https://.");
    else {
      try {
        new URL(url);
      } catch {
        errors.push("API server URL is not a valid address.");
      }
    }
    const namespace = text(config.namespace);
    if (namespace === null) errors.push("Namespace is required.");
    else if (!DNS_LABEL.test(namespace) || namespace.length > 63) errors.push("Namespace must be lowercase letters, digits and dashes.");
    if (secretKeyOf(config.token) === null) errors.push("Service Account token is required.");
    if (text(config.image) === null) errors.push("Image is required.");
    const ttl = config.jobTtlSeconds;
    if (ttl !== undefined && (typeof ttl !== "number" || !Number.isFinite(ttl) || ttl < MIN_JOB_TTL_SECONDS)) {
      errors.push(`Keep a finished Job for must be a whole number of seconds, ${MIN_JOB_TTL_SECONDS} or more.`);
    }
    const budget = config.startupBudgetSeconds;
    if (budget !== undefined && (typeof budget !== "number" || !Number.isFinite(budget) || budget < 0)) {
      errors.push("Startup budget must be a whole number of seconds, zero or more.");
    }
    if (config.imagePullSecrets !== undefined && (!Array.isArray(config.imagePullSecrets) || config.imagePullSecrets.some((entry) => typeof entry !== "string"))) {
      errors.push("Image pull secrets must be a list of names.");
    }
    const runtimeClass = config.runtimeClassName;
    if (runtimeClass !== undefined && runtimeClass !== "" && (typeof runtimeClass !== "string" || runtimeClass.length > DNS_SUBDOMAIN_MAX || !DNS_SUBDOMAIN.test(runtimeClass))) {
      errors.push(`Runtime class name must be lowercase letters, digits, dashes and dots, ${DNS_SUBDOMAIN_MAX} characters at most.`);
    }
    const pool = config.browserPoolSize;
    if (pool !== undefined && (typeof pool !== "number" || !Number.isInteger(pool) || pool < 0 || pool > MAX_BROWSER_POOL_SIZE)) {
      errors.push(`Browser pool size must be a whole number from 0 to ${MAX_BROWSER_POOL_SIZE}.`);
    }
    return errors.length > 0 ? { ok: false, errors } : { ok: true };
  }

  /**
   * Makes the Secret for a Job that exists. It answers null on success, and the start failure otherwise. The caller
   * deletes the Job on a failure: a pod with no Secret cannot start, and the Job has no other use.
   */
  async function createScriptSecret(ctx: ProviderContext, settings: Settings, lease: ProviderLeaseRef, job: { name: string; uid: string | null }, secretName: string, script: string, redact: Record<string, string>): Promise<string | null> {
    if (job.uid === null) return `Kubernetes answered the create of Job ${job.name} with no uid, so its Secret cannot have an owner.`;
    const owner = { apiVersion: "batch/v1", kind: "Job", name: job.name, uid: job.uid };
    const made = await readJson(ctx, settings, "POST", `/api/v1/namespaces/${encodeURIComponent(settings.namespace)}/secrets`, {
      apiVersion: "v1",
      kind: "Secret",
      metadata: { name: secretName, labels: labelsOf(ctx, lease), ownerReferences: [owner] },
      type: "Opaque",
      data: { [SCRIPT_KEY]: Buffer.from(script, "utf8").toString("base64") },
    });
    if (made.ok) return null;
    // This one request carries the script, so a webhook's or a proxy's message can quote it in a form no redaction
    // value matches. The sentence is ours. It uses only the status and a reason in the form Kubernetes gives one.
    const reason = text((made.body as { reason?: unknown })?.reason);
    const answered = `Kubernetes answered ${made.status}${reason !== null && API_REASON.test(reason) ? ` (${reason})` : ""}.`;
    if (made.status === 403) return `The Service Account cannot create the Secret for a command in namespace ${settings.namespace}. Add secrets: create, delete to its Role. ${answered}`;
    const bytes = Buffer.byteLength(script, "utf8");
    if (made.status === 413 || bytes > SECRET_MAX_BYTES) return `The script for this command is ${bytes} bytes. A Kubernetes Secret holds at most ${SECRET_MAX_BYTES} bytes. ${answered}`;
    return `Kubernetes refused the Secret for this command. ${answered}`;
  }

  async function acquire(ctx: ProviderContext, _input: { runId: string | null; leasePolicy: LeasePolicy }): Promise<ProviderLease> {
    // Nothing is called. A Job backend holds nothing open between commands, so a lease is a name and a namespace
    // — and an acquire that made a pod here would be a pod billed for the whole of a lease nobody is using yet.
    const id = `flywheel-${randomBytes(8).toString("hex")}`;
    return { providerLeaseId: id, metadata: { namespace: readSettings(ctx.config).namespace, jobName: id }, expiresAt: null, remoteCwd: KUBERNETES_REMOTE_CWD };
  }

  /** The command's env values and the provider's credentials. Output and every sentence from the cluster lose these. */
  const outputRedactionOf = (ctx: ProviderContext, request: ProviderExecRequest): Record<string, string> => ({ ...Object.fromEntries(Object.entries(request.env).map(([key, value]) => [`env:${key}`, value])), ...ctx.credentials });

  async function exec(ctx: ProviderContext, lease: ProviderLeaseRef, request: ProviderExecRequest): Promise<ProviderExecResult> {
    // The sentences below use their own redaction. This one covers an error that nothing below expected, such as a thrown fetch.
    const redactThrown = { ...Object.fromEntries(request.args.map((value, i) => [`arg:${i}`, value])), ...outputRedactionOf(ctx, request) };
    try {
      return await execCommand(ctx, lease, request);
    } catch (err) {
      throw new Error(sanitize(err instanceof Error ? err.message : String(err), redactThrown));
    }
  }

  async function execCommand(ctx: ProviderContext, lease: ProviderLeaseRef, request: ProviderExecRequest): Promise<ProviderExecResult> {
    const settings = readSettings(ctx.config);
    const nothing = (startFailure: string | null): ProviderExecResult => ({ exitCode: null, stdout: "", stderr: "", timedOut: false, startFailure });
    if (settings.baseUrl === "") return nothing("No API server URL is configured for this cluster.");
    if (tokenOf(ctx) === null) return nothing("No Service Account token is available for this cluster.");

    const asked = request.cwd === "" ? KUBERNETES_REMOTE_CWD : request.cwd;
    const cwd = asked === "/" ? asked : posix.normalize(asked).replace(/\/$/, "");
    // The working directory is a mount. Kubernetes cannot mount at the root, and a mount at the script's directory hides the script.
    if (!cwd.startsWith("/") || cwd === "/" || cwd === SCRIPT_DIR || cwd.startsWith(`${SCRIPT_DIR}/`)) {
      return nothing(`The working directory ${asked} cannot be used. It must be an absolute path below the root and outside ${SCRIPT_DIR}.`);
    }
    const script = buildRemoteScript({
      command: request.command,
      args: request.args,
      cwd,
      env: request.env,
      // The default image has no /workspace, and `remoteCwd` is a promise this provider made to the backend.
      ensureCwd: true,
      ...(request.stdin === null ? {} : { stdin: request.stdin }),
    });
    const commandSeconds = Math.ceil((request.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS) / 1000);
    const deadlineSeconds = commandSeconds + settings.startupBudgetSeconds;
    const requested = text(lease.metadata.jobName) ?? lease.providerLeaseId;
    const secretName = scriptSecretName(requested);

    // Every sentence from the cluster passes through this. The script comes first, because it contains the others.
    const redact: Record<string, string> = {
      "script:text": script,
      "script:encoded": Buffer.from(script, "utf8").toString("base64"),
      ...(request.stdin === null ? {} : { "script:stdin": request.stdin }),
      ...Object.fromEntries(request.args.map((value, i) => [`arg:${i}`, value])),
      ...outputRedactionOf(ctx, request),
    };

    const created = await readJson(ctx, settings, "POST", `/apis/batch/v1/namespaces/${encodeURIComponent(settings.namespace)}/jobs`, manifest(ctx, settings, lease, requested, secretName, cwd, deadlineSeconds));
    if (!created.ok) return nothing(phrase(readApiMessage(created.status, created.body, redact)));
    const createdMeta = (created.body as { metadata?: { name?: unknown; uid?: unknown } })?.metadata;
    const name = text(createdMeta?.name) ?? requested;
    const uid = text(createdMeta?.uid);

    let refused: string | null;
    try {
      refused = await createScriptSecret(ctx, settings, lease, { name, uid }, secretName, script, redact);
    } catch (err) {
      // The request may have reached the cluster, so the Secret may exist.
      refused = sanitize(err instanceof Error ? err.message : String(err), redact);
      await deleteScriptSecretQuietly(ctx, settings, secretName, redact);
    }
    if (refused !== null) {
      await deleteJobQuietly(ctx, settings, name, redact);
      return nothing(refused);
    }

    let secretDeleted = false;
    const deleteSecretOnce = async (): Promise<void> => {
      if (secretDeleted) return;
      secretDeleted = true;
      await deleteScriptSecretQuietly(ctx, settings, secretName, redact);
    };
    const outputRedact = outputRedactionOf(ctx, request);
    const startedAt = Date.now();
    const budgetEndsAt = startedAt + settings.startupBudgetSeconds * 1000;
    const watchUntil = startedAt + (deadlineSeconds + WATCH_GRACE_SECONDS) * 1000;
    const podsQuery = `/api/v1/namespaces/${encodeURIComponent(settings.namespace)}/pods?labelSelector=${encodeURIComponent(`batch.kubernetes.io/controller-uid=${uid}`)}`;
    try {
      let pod: PodView | null = null;
      let timedOut = false;
      for (;;) {
        // One failed read does not end a command that runs in the cluster. Only a 404 says that the object is gone.
        let readFailure: string | null = null;
        const readOne = async (path: string): Promise<unknown> => {
          const got = await readJson(ctx, settings, "GET", path);
          if (got.ok) return got.body;
          const said = phrase(readApiMessage(got.status, got.body, redact));
          if (got.status === 404) throw new GoneError(said);
          readFailure = said;
          return null;
        };
        let jobBody: unknown = null;
        let podsBody: unknown = null;
        try {
          jobBody = await readOne(jobPath(settings.namespace, name));
          if (jobBody !== null) podsBody = await readOne(podsQuery);
        } catch (err) {
          if (err instanceof GoneError) throw err;
          readFailure = sanitize(err instanceof Error ? err.message : String(err), redact);
        }

        if (jobBody !== null && podsBody !== null) {
          const view = readJob(jobBody);
          pod = readPod(podsBody);
          if (view.finished) {
            timedOut = view.deadlineExceeded;
            break;
          }
          // Read before waiting: with `backoffLimit: 0` the Job never notices a pod that cannot start, so this is
          // the only place the cluster's real reason is ever available.
          const blocked = startFailureOf(pod, redact);
          if (blocked !== null && (!canStillStart(pod) || Date.now() >= budgetEndsAt)) return nothing(blocked);
        }
        if (request.signal.aborted) return { exitCode: null, stdout: "", stderr: "", timedOut: false, startFailure: null };
        if (Date.now() >= watchUntil) {
          if (readFailure !== null) throw new Error(readFailure);
          timedOut = true;
          break;
        }
        await sleep(pollMs);
      }

      // The command is over, so nothing needs the script. A log read can be slow, and the Secret does not wait for it.
      await deleteSecretOnce();

      let stdout = "";
      if (pod?.name) {
        const warnLog = (message: string) => ctx.log.warn("a kubernetes pod log could not be read", { namespace: settings.namespace, pod: pod?.name, message });
        try {
          // `*/*` because the API server answers 406 to `text/plain` on this path.
          const res = await call(ctx, settings, "GET", `/api/v1/namespaces/${encodeURIComponent(settings.namespace)}/pods/${encodeURIComponent(pod.name)}/log?limitBytes=${POD_LOG_LIMIT_BYTES}`, undefined, "*/*");
          // A log that cannot be read does not fail the command, because the exit code is already known. A pod the
          // TTL collected first answers 404. Any other refusal means output is lost, so it gets a warning.
          if (res.ok) {
            const log = await readAtMost(res, POD_LOG_LIMIT_BYTES);
            // Exact values only. A command can print its own script, and a run log keeps what it receives.
            stdout = sanitize(log.text, outputRedact) + (log.reachedLimit ? `\n${POD_LOG_MARK}\n` : "");
          } else if (res.status !== 404) {
            warnLog(phrase(readApiMessage(res.status, await readBody(res), redact)));
          }
        } catch (err) {
          warnLog(sanitize(err instanceof Error ? err.message : String(err), redact));
        }
      }
      // One stream. A pod log merges stdout and stderr and nothing can separate them afterwards.
      return { exitCode: timedOut ? null : (pod?.exitCode ?? null), stdout, stderr: "", timedOut, startFailure: null };
    } finally {
      await deleteSecretOnce();
      await deleteJobQuietly(ctx, settings, name, redact);
    }
  }

  async function destroy(ctx: ProviderContext, lease: ProviderLeaseRef): Promise<void> {
    // The lease and nothing else: a reaper's context has `environmentId: null` and a config snapshotted at
    // acquire time, so a teardown that needed the row it came from would be unrunnable for exactly the leases
    // the reaper exists for.
    const namespace = text(lease.metadata.namespace) ?? text(ctx.config.namespace);
    if (namespace === null) return;
    const settings = { ...readSettings(ctx.config), namespace };
    if (settings.baseUrl === "" || tokenOf(ctx) === null) return;
    // A browser's lease names a pod, not a Job: there is no controller above it to collect, so the pod itself
    // is what goes. Everything else a lease can name is a Job.
    if (lease.metadata.kind === "browser") {
      const podName = text(lease.metadata.podName) ?? lease.providerLeaseId;
      await deleteOrThrow(ctx, settings, podPath(namespace, podName));
      return;
    }
    const jobName = text(lease.metadata.jobName);
    if (jobName === null) return;
    await deleteOrThrow(ctx, settings, `${jobPath(namespace, jobName)}?propagationPolicy=Background`);
  }

  /**
   * One browser pod. A pod made for a session carries its relay token by value and the session's id; a pool pod
   * carries neither — its token comes from the pool Secret (`secretKeyRef`), because the control plane must be
   * able to find that token later, when a different replica claims the pod, and a value in a manifest only the
   * creating process ever saw is findable by nobody.
   */
  function browserManifest(ctx: ProviderContext, settings: Settings, name: string, token: { value: string } | { secretName: string }, session: { sessionId: string } | { pool: "free" }): Record<string, unknown> {
    const labels: Record<string, string> = { [COMPANY_LABEL]: ctx.companyId, [POOL_LABEL]: "pool" in session ? session.pool : "claimed" };
    if ("sessionId" in session) labels[SESSION_LABEL] = session.sessionId;
    if (ctx.environmentId !== null) labels[ENVIRONMENT_LABEL] = ctx.environmentId;
    const env = "value" in token ? { name: "FLYWHEEL_RELAY_TOKEN", value: token.value } : { name: "FLYWHEEL_RELAY_TOKEN", valueFrom: { secretKeyRef: { name: token.secretName, key: POOL_SECRET_KEY } } };
    return {
      apiVersion: "v1",
      kind: "Pod",
      metadata: { name, labels },
      spec: {
        // A browser that died is a session that ended; a restarted Chromium would be an empty one under the
        // same name, and the host attached to the old socket would never know.
        restartPolicy: "Never",
        ...(settings.serviceAccountName === null ? {} : { serviceAccountName: settings.serviceAccountName }),
        ...(settings.imagePullSecrets.length === 0 ? {} : { imagePullSecrets: settings.imagePullSecrets.map((n) => ({ name: n })) }),
        // Nothing in the browser image calls the Kubernetes API.
        automountServiceAccountToken: false,
        containers: [
          {
            name: BROWSER_CONTAINER_NAME,
            image: settings.browserImage,
            // Unlike a Job's, this env holds a secret value: the relay's bearer token has to reach the container
            // somehow, and the manifest is the only channel a Pod create has. A session's pod gets it by value: it guards
            // one pod for the life of one session and nothing else, and `kubectl describe pod` showing it is the
            // cost accepted; a pool pod gets it from the pool Secret, see `ensureBrowserPool` for why.
            env: [env],
            ports: [{ name: "relay", containerPort: KUBERNETES_BROWSER_PORT }],
            // Nothing here reads Ready: the launch polls the relay itself. The probe is for the operator's
            // `kubectl get pods` and for the pool, which hands out only pods the kubelet says are ready.
            readinessProbe: { httpGet: { path: "/healthz", port: KUBERNETES_BROWSER_PORT }, initialDelaySeconds: 1, periodSeconds: 2 },
            resources: { requests: { cpu: settings.cpu, memory: settings.memory }, limits: { cpu: settings.cpu, memory: settings.memory } },
          },
        ],
      },
    };
  }

  const podsPath = (ns: string): string => `/api/v1/namespaces/${encodeURIComponent(ns)}/pods`;
  const secretPath = (ns: string, name: string): string => `/api/v1/namespaces/${encodeURIComponent(ns)}/secrets/${encodeURIComponent(name)}`;
  /** One pool, one Secret, per environment: the name is derived so a claim on any replica finds it without a lookup. */
  const poolSecretName = (environmentId: string): string => `flywheel-browser-pool-${environmentId}`;
  const poolSelector = (environmentId: string): string => encodeURIComponent(`${POOL_LABEL}=free,${ENVIRONMENT_LABEL}=${environmentId}`);
  /**
   * Pool pods are named by slot, `flywheel-browser-pool-<12 hex of the environment id>-<i>`, so that the create is
   * what makes the pool exclusive: every replica runs the `browser-pools` phase against the same list, and
   * random names would let N replicas each fill the same gap. A slot name that already exists is a 409, which is
   * another replica's sweep having got there first and not an error. Twelve hex characters keep the name a DNS
   * label with room for twenty slots; they are the id's last twelve, because an environment id is a UUIDv7
   * whose first twelve are its millisecond of creation, which two environments made in one request share. The
   * last twelve are random, and two environments sharing them is a 48-bit collision among a handful of rows.
   */
  const poolPodPrefix = (environmentId: string): string => `flywheel-browser-pool-${environmentId.replace(/-/g, "").slice(-12)}-`;
  const poolPodName = (environmentId: string, slot: number): string => `${poolPodPrefix(environmentId)}${slot}`;
  /** The slot a pool pod's name says it fills, or null for a pod from before slots were named, which the sweep retires. */
  const poolSlotOf = (environmentId: string, name: string): number | null => {
    const prefix = poolPodPrefix(environmentId);
    if (!name.startsWith(prefix)) return null;
    const slot = Number(name.slice(prefix.length));
    return Number.isInteger(slot) && slot >= 0 ? slot : null;
  };

  /**
   * The pool Secret's relay token, read through the API when a warm pod is claimed. The Secret is the one place
   * the token exists outside the pods themselves: a replica that did not make the pool has nothing else to reach
   * its relays with. Never logged and never in an error: a failure to read it is the cluster's sentence about
   * the Secret, which names the Secret and not its contents.
   */
  async function readPoolToken(ctx: ProviderContext, settings: Settings, environmentId: string): Promise<string> {
    const got = await readJson(ctx, settings, "GET", secretPath(settings.namespace, poolSecretName(environmentId)));
    if (!got.ok) throw new Error(`The browser pool's Secret could not be read. ${phrase(readApiMessage(got.status, got.body, ctx.credentials))}`);
    const encoded = (got.body as { data?: Record<string, unknown> })?.data?.[POOL_SECRET_KEY];
    const token = typeof encoded === "string" ? Buffer.from(encoded, "base64").toString("utf8") : "";
    if (token === "") throw new Error(`The browser pool's Secret ${poolSecretName(environmentId)} holds no ${POOL_SECRET_KEY}.`);
    return token;
  }

  /**
   * A warm pod from this environment's pool, if one can be had: listed `free`, Running, Ready and addressable,
   * and then taken with a merge patch that relabels it `claimed` under this session. The patch is what makes a
   * claim exclusive enough — two replicas can list the same pod, and the API server serialises the writes, so
   * the second's patch lands on a pod already labelled `claimed`. That is detected by the label selector in the
   * next list rather than by the patch (a merge patch does not conflict on a label), and a 409 or a 404 on the
   * patch — the pod changed or went while we looked — moves to the next candidate. None claimable is null, and
   * the caller makes a pod of its own.
   */
  async function claimWarmPod(ctx: ProviderContext, settings: Settings, environmentId: string, sessionId: string): Promise<{ podName: string; podIP: string; relayToken: string } | null> {
    const listed = await readJson(ctx, settings, "GET", `${podsPath(settings.namespace)}?labelSelector=${poolSelector(environmentId)}`);
    if (!listed.ok) throw new Error(phrase(readApiMessage(listed.status, listed.body, ctx.credentials)));
    const candidates = readPods(listed.body).filter((pod): pod is PodView & { name: string; podIP: string } => pod.name !== null && pod.phase === "Running" && pod.podIP !== null && pod.ready);
    if (candidates.length === 0) return null;
    // The token before the claim: a Secret that cannot be read means no pod in this pool is usable, and finding
    // that out after relabelling one would leave a claimed pod nothing will ever use or delete.
    const relayToken = await readPoolToken(ctx, settings, environmentId);
    for (const pod of candidates) {
      const patched = await call(ctx, settings, "PATCH", podPath(settings.namespace, pod.name), { metadata: { labels: { [POOL_LABEL]: "claimed", [SESSION_LABEL]: sessionId } } }, "application/json", "application/merge-patch+json");
      if (patched.ok) return { podName: pod.name, podIP: pod.podIP, relayToken };
      if (patched.status === 409 || patched.status === 404) continue;
      throw new Error(phrase(readApiMessage(patched.status, await readBody(patched), ctx.credentials)));
    }
    return null;
  }

  /**
   * A browser is one pod: a warm one claimed from the environment's pool (D5) when there is one, else one made
   * here, which is also the path a pool that has just been emptied falls back to. The relay is reached at the
   * pod's own address, which is cluster-internal — so this needs the API to run in the cluster, or to have a
   * route to pod IPs (a VPN, a node-port in front of the pool).
   */
  async function launchBrowser(ctx: ProviderContext, input: BrowserLaunchOptions): Promise<{ endpoint: BrowserEndpoint; lease: ProviderLease }> {
    const settings = readSettings(ctx.config);
    if (settings.baseUrl === "") throw new Error("No API server URL is configured for this cluster.");
    if (tokenOf(ctx) === null) throw new Error("No Service Account token is available for this cluster.");

    // A pool belongs to an environment, so a context without one (a draft being probed) has no pool to claim from.
    const warm = settings.browserPoolSize > 0 && ctx.environmentId !== null ? await claimWarmPod(ctx, settings, ctx.environmentId, input.sessionId) : null;
    const leaseOf = (podName: string, relayUrl: string): ProviderLease => ({ providerLeaseId: podName, metadata: { kind: "browser", namespace: settings.namespace, podName, relayUrl }, expiresAt: null, remoteCwd: "/" });
    if (warm !== null) {
      const relayUrl = `http://${warm.podIP}:${KUBERNETES_BROWSER_PORT}`;
      try {
        // Ready already says the relay answers, so there is no wait: the claim is the whole point of the pool.
        const launched = await createRelayLauncher({ url: relayUrl, token: warm.relayToken, fetchImpl }).launch(input);
        return { endpoint: { ...launched.endpoint, launcher: "sandbox", relayToken: warm.relayToken }, lease: leaseOf(warm.podName, relayUrl) };
      } catch (err) {
        // Claimed and unusable is a pod nothing else will ever delete: it goes now, like a created one would.
        await deleteOrThrow(ctx, settings, podPath(settings.namespace, warm.podName)).catch((cause: Error) => ctx.log.warn("a claimed kubernetes browser pod could not be deleted", { namespace: settings.namespace, pod: warm.podName, message: cause.message }));
        throw err;
      }
    }

    const requested = `flywheel-browser-${randomBytes(6).toString("hex")}`;
    // Per pod, random, and never logged: it is the only thing between the relay and anything else in the namespace.
    const relayToken = randomBytes(24).toString("hex");
    const created = await readJson(ctx, settings, "POST", podsPath(settings.namespace), browserManifest(ctx, settings, requested, { value: relayToken }, { sessionId: input.sessionId }));
    if (!created.ok) throw new Error(phrase(readApiMessage(created.status, created.body, ctx.credentials)));
    const podName = text((created.body as { metadata?: { name?: unknown } })?.metadata?.name) ?? requested;

    // The same budget a Job gets, measured from the create: it covers scheduling, a node coming up and the pull.
    const until = Date.now() + settings.startupBudgetSeconds * 1000;
    try {
      let podIP: string;
      for (;;) {
        // One failed read is not a failed pod: the API server can answer 5xx or drop a connection while the pod
        // is fine, so a read error is retried inside the budget and only the budget running out ends the wait.
        const got = await readJson(ctx, settings, "GET", podPath(settings.namespace, podName)).catch(() => null);
        if (got === null || !got.ok) {
          if (got !== null && got.status === 404) throw new Error(phrase(readApiMessage(got.status, got.body, ctx.credentials)));
          if (Date.now() >= until) throw new Error(got === null ? `The browser pod could not be read inside ${settings.startupBudgetSeconds} seconds.` : phrase(readApiMessage(got.status, got.body, ctx.credentials)));
          await sleep(pollMs);
          continue;
        }
        const pod = readPodObject(got.body);
        // Read before waiting, for the reason the Job loop does: a pod whose image will not pull stays Pending
        // for the whole budget, and the cluster's real reason is only ever here.
        const blocked = startFailureOf(pod, ctx.credentials);
        if (blocked !== null) throw new Error(blocked);
        if (pod.phase === "Running" && pod.podIP !== null) {
          podIP = pod.podIP;
          break;
        }
        if (pod.phase === "Failed" || pod.phase === "Succeeded") throw new Error(`The browser pod exited${pod.exitCode === null ? "" : ` ${pod.exitCode}`} before it was ready.`);
        if (Date.now() >= until) throw new Error(`The browser pod did not start inside ${settings.startupBudgetSeconds} seconds.`);
        await sleep(pollMs);
      }
      const relayUrl = `http://${podIP}:${KUBERNETES_BROWSER_PORT}`;
      // Running says the kubelet started the container; the relay says when it listens. Its health is asked
      // through the same fetch the cluster is, so a test records both and nothing here opens a socket of its own.
      for (;;) {
        const healthy = await fetchImpl(`${relayUrl}/healthz`, { method: "GET" }).then((res) => res.ok, () => false);
        if (healthy) break;
        if (Date.now() >= until) throw new Error(`The browser relay in ${podName} did not answer inside ${settings.startupBudgetSeconds} seconds.`);
        await sleep(pollMs);
      }
      const launched = await createRelayLauncher({ url: relayUrl, token: relayToken, fetchImpl }).launch(input);
      // The pod is what ends the session, so the relay's own `kill` is not kept: `destroy` on the lease is. The
      // relay token rides the endpoint (D4) because it exists nowhere else: a replica that did not launch this
      // pod reaches its relay with it, and the endpoint's home is the vault, not the lease row's metadata.
      return { endpoint: { ...launched.endpoint, launcher: "sandbox", relayToken }, lease: leaseOf(podName, relayUrl) };
    } catch (err) {
      // Nothing above recorded the pod yet, so nothing but this line would ever delete it.
      await deleteOrThrow(ctx, settings, podPath(settings.namespace, podName)).catch((cause: Error) => ctx.log.warn("a kubernetes browser pod could not be deleted", { namespace: settings.namespace, pod: podName, message: cause.message }));
      throw err;
    }
  }

  /**
   * The pool (D5): `browserPoolSize` warm pods per environment, labelled `free`, topped up by the `browser-pools`
   * phase. Their relay token lives in one Secret per pool, `flywheel-browser-pool-<environmentId>`, made here
   * the first time and never by the probe: a pod's env takes it by `secretKeyRef`, and `launchBrowser` reads it
   * back through the API when it claims a pod, so a replica that did not make the pool can still drive its
   * browsers. One Secret per pool rather than per pod because a per-pod Secret is a second object to reap for
   * every pod, for the same exposure; and a Secret rather than a pod annotation because an annotation is readable
   * by anyone who can read pods, which is a wider audience than one who can read Secrets. For the pool, the control
   * plane's Service Account needs `get` and `create` on secrets in the namespace; to rotate, delete the
   * Secret and the pool's pods, and the next sweep makes both afresh. One token per pool means one token for
   * every pod in it: a session's stored endpoint carries the pool token, so anything that reads one session's
   * endpoint can reach every relay in that pool — which is why the endpoint lives in the vault and nowhere else,
   * and why a pool is per environment and not per cluster.
   *
   * The pool is a set of named slots, `0..size-1` (see `poolPodName`), and this is a reconcile against them: a
   * missing slot is created, a slot past the size is deleted (lowering the size, to zero included, trims the
   * pool), a free pod that died is deleted, and a free pod that has not become Ready inside the startup budget —
   * an image that will not pull, a node that will not schedule it — is deleted rather than counted as warm
   * forever. A pod still inside the budget is left alone and its slot is not filled twice.
   */
  async function ensureBrowserPool(ctx: ProviderContext): Promise<{ created: number }> {
    const settings = readSettings(ctx.config);
    if (settings.baseUrl === "") throw new Error("No API server URL is configured for this cluster.");
    if (tokenOf(ctx) === null) throw new Error("No Service Account token is available for this cluster.");
    // A pool belongs to an environment; a context without one has no pool to keep and none to trim.
    if (ctx.environmentId === null) return { created: 0 };
    const environmentId = ctx.environmentId;
    const size = settings.browserPoolSize;
    const secretName = poolSecretName(environmentId);

    // The Secret only for a pool that will have pods: a size of zero is a trim, and a trim needs no token.
    if (size > 0) {
      const existing = await readJson(ctx, settings, "GET", secretPath(settings.namespace, secretName));
      if (!existing.ok && existing.status !== 404) throw new Error(phrase(readApiMessage(existing.status, existing.body, ctx.credentials)));
      if (existing.status === 404) {
        const labels: Record<string, string> = { [COMPANY_LABEL]: ctx.companyId, [ENVIRONMENT_LABEL]: environmentId };
        const made = await readJson(ctx, settings, "POST", `/api/v1/namespaces/${encodeURIComponent(settings.namespace)}/secrets`, {
          apiVersion: "v1",
          kind: "Secret",
          metadata: { name: secretName, labels },
          type: "Opaque",
          data: { [POOL_SECRET_KEY]: Buffer.from(randomBytes(24).toString("hex"), "utf8").toString("base64") },
        });
        // Another replica's sweep made it between our read and our write: theirs is the pool's token, and fine.
        if (!made.ok && made.status !== 409) throw new Error(phrase(readApiMessage(made.status, made.body, ctx.credentials)));
      }
    }

    const listed = await readJson(ctx, settings, "GET", `${podsPath(settings.namespace)}?labelSelector=${poolSelector(environmentId)}`);
    if (!listed.ok) throw new Error(phrase(readApiMessage(listed.status, listed.body, ctx.credentials)));
    const retire = (pod: PodView, why: string) =>
      pod.name === null ? Promise.resolve() : deleteOrThrow(ctx, settings, podPath(settings.namespace, pod.name)).catch((cause: Error) => ctx.log.warn(`a ${why} kubernetes browser pool pod could not be deleted`, { namespace: settings.namespace, pod: pod.name, message: cause.message }));
    const budgetMs = settings.startupBudgetSeconds * 1000;
    const now = Date.now();
    const filled = new Set<number>();
    for (const pod of readPods(listed.body)) {
      const slot = pod.name === null ? null : poolSlotOf(environmentId, pod.name);
      if (pod.phase === "Failed" || pod.phase === "Succeeded") await retire(pod, "dead");
      else if (slot === null || slot >= size) await retire(pod, "surplus");
      else if (!pod.ready && pod.createdAt !== null && now - pod.createdAt > budgetMs) await retire(pod, "stuck");
      else filled.add(slot);
    }

    let created = 0;
    for (let slot = 0; slot < size; slot += 1) {
      if (filled.has(slot)) continue;
      const made = await readJson(ctx, settings, "POST", podsPath(settings.namespace), browserManifest(ctx, settings, poolPodName(environmentId, slot), { secretName }, { pool: "free" }));
      // 409 is the slot's name already taken: another replica's sweep, or a pod retired above still terminating
      // under that name. Either way the slot is somebody's, and the next sweep sees whose.
      if (made.status === 409) continue;
      if (!made.ok) throw new Error(phrase(readApiMessage(made.status, made.body, ctx.credentials)));
      created += 1;
    }
    return { created };
  }

  async function probe(ctx: ProviderContext): Promise<ProviderProbe> {
    const verdict = validateConfig(ctx.config);
    if (!verdict.ok) return { ok: false, message: verdict.errors.join(" ") };
    const lease = await acquire(ctx, { runId: null, leasePolicy: "ephemeral" });
    try {
      const r = await exec(ctx, lease, {
        command: "printf",
        args: ["flywheel-probe"],
        stdin: null,
        cwd: lease.remoteCwd,
        env: {},
        timeoutMs: 60_000,
        signal: new AbortController().signal,
      });
      if (r.startFailure !== null) return { ok: false, message: r.startFailure };
      if (r.timedOut) return { ok: false, message: "The Job did not finish inside its deadline." };
      if (r.exitCode !== 0) return { ok: false, message: `The Job exited ${r.exitCode ?? "without a status"}. ${r.stdout}`.trim() };
      return { ok: true, message: r.stdout.trim() === "" ? "The Job finished." : r.stdout.trim() };
    } catch (err) {
      // No teardown here on purpose: `exec` deletes the Job and the Secret it created, and a lease holds
      // nothing else. A probe that called `destroy` as well would delete a name it never used.
      return { ok: false, message: sanitize(err instanceof Error ? err.message : String(err), ctx.credentials) };
    }
  }

  return {
    key: "kubernetes",
    displayName: "Kubernetes",
    description: "A cluster you already have. Each command becomes one batch/v1 Job in a namespace you choose, and nothing is installed in the cluster.",
    capabilities: KUBERNETES_CAPABILITIES,
    configFields: KUBERNETES_CONFIG_FIELDS,
    destroyOnMissing: "resolves",
    validateConfig,
    probe,
    acquire,
    // Ephemeral or not, there is nothing to keep: the Job is created and deleted inside `exec`, and the lease
    // itself holds only a name. `release` is `destroy` so a name that did survive a crash is freed either way.
    release: (ctx, held) => destroy(ctx, { providerLeaseId: held.providerLeaseId, metadata: held.metadata }),
    destroy,
    exec,
    launchBrowser,
    ensureBrowserPool,
  };
}
