import { randomBytes } from "node:crypto";
import type { EnvironmentConfigField, SandboxProviderCapabilities } from "@hindsight-os/shared";
import type { LeasePolicy, ProviderContext, ProviderExecRequest, ProviderExecResult, ProviderLease, ProviderLeaseRef, ProviderProbe, SandboxProviderModule } from "../contract";
import { buildRemoteScript } from "../shell";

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
const DEFAULT_CPU = "500m";
const DEFAULT_MEMORY = "1Gi";
const DEFAULT_JOB_TTL_SECONDS = 900;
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

/** The container's name inside the Job. One container, and its name is never shown to an operator. */
const CONTAINER_NAME = "hos";

/** A `state.waiting.reason` that means the work will never begin, whatever the Job's status still says. */
const BLOCKED_WAITING_REASONS = new Set(["ImagePullBackOff", "ErrImagePull", "InvalidImageName", "CreateContainerConfigError", "CreateContainerError"]);

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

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
    hint: "From kubectl create token, for a Service Account allowed to create Jobs in that namespace.",
  },
  { key: "image", label: "Image", kind: "text", required: true, default: DEFAULT_IMAGE, hint: "Needs sh and mkdir on its PATH, plus whatever the command itself needs." },
  { key: "imagePullSecrets", label: "Image pull secrets", kind: "stringList", required: false, hint: "Names of secrets that already exist in the namespace." },
  { key: "cpu", label: "CPU", kind: "text", required: false, default: DEFAULT_CPU, hint: "A Kubernetes quantity, asked for and capped at the same value." },
  { key: "memory", label: "Memory", kind: "text", required: false, default: DEFAULT_MEMORY, hint: "A Kubernetes quantity, asked for and capped at the same value." },
  { key: "jobTtlSeconds", label: "Keep a finished Job for (seconds)", kind: "number", required: false, default: DEFAULT_JOB_TTL_SECONDS, hint: "The backstop for a delete that did not happen." },
  {
    key: "startupBudgetSeconds",
    label: "Startup budget (seconds)",
    kind: "number",
    required: false,
    default: DEFAULT_STARTUP_BUDGET_SECONDS,
    hint: "Added to each command's own ceiling, because the cluster's deadline starts before the image is pulled.",
  },
  { key: "serviceAccountName", label: "Service account name", kind: "text", required: false, hint: "The pod's identity, if the namespace wants one." },
];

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
};

interface Settings {
  baseUrl: string;
  namespace: string;
  image: string;
  cpu: string;
  memory: string;
  ttlSeconds: number;
  startupBudgetSeconds: number;
  imagePullSecrets: string[];
  serviceAccountName: string | null;
}

function readSettings(config: Record<string, unknown>): Settings {
  const pullSecrets = Array.isArray(config.imagePullSecrets) ? config.imagePullSecrets.filter((entry): entry is string => typeof entry === "string" && entry !== "") : [];
  return {
    baseUrl: (text(config.apiServerUrl) ?? "").replace(/\/+$/, ""),
    namespace: text(config.namespace) ?? "default",
    image: text(config.image) ?? DEFAULT_IMAGE,
    cpu: text(config.cpu) ?? DEFAULT_CPU,
    memory: text(config.memory) ?? DEFAULT_MEMORY,
    ttlSeconds: positiveInt(config.jobTtlSeconds, DEFAULT_JOB_TTL_SECONDS),
    startupBudgetSeconds: positiveInt(config.startupBudgetSeconds, DEFAULT_STARTUP_BUDGET_SECONDS),
    imagePullSecrets: pullSecrets,
    serviceAccountName: text(config.serviceAccountName),
  };
}

/**
 * Nothing the cluster says is printed, stored or returned without passing through here. The token is never in a
 * body, so it cannot normally be in a message — but a cluster that echoed a header, or an operator who put a
 * credential in a URL, would otherwise put one in a lease row the operator's page renders.
 */
function sanitize(message: string, credentials: Record<string, string>): string {
  let out = message;
  for (const value of Object.values(credentials)) {
    if (value.length >= 8) out = out.split(value).join("[redacted]");
  }
  return out.replace(/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]").replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@");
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
}

function readPod(body: unknown): PodView | null {
  const items = (body as { items?: unknown })?.items;
  if (!Array.isArray(items) || items.length === 0) return null;
  const pod = items[0] as {
    metadata?: { name?: unknown };
    status?: {
      containerStatuses?: Array<{ state?: { waiting?: { reason?: unknown; message?: unknown }; terminated?: { exitCode?: unknown } } }>;
      conditions?: Array<{ type?: unknown; status?: unknown; reason?: unknown; message?: unknown }>;
    };
  };
  const first = pod.status?.containerStatuses?.[0];
  const waiting = first?.state?.waiting;
  const scheduled = pod.status?.conditions?.find((c) => c.type === "PodScheduled" && c.status === "False");
  const terminated = first?.state?.terminated?.exitCode;
  return {
    name: typeof pod.metadata?.name === "string" ? pod.metadata.name : null,
    waiting: typeof waiting?.reason === "string" ? { reason: waiting.reason, message: typeof waiting.message === "string" ? waiting.message : "" } : null,
    unschedulable: scheduled ? { reason: typeof scheduled.reason === "string" ? scheduled.reason : "Unschedulable", message: typeof scheduled.message === "string" ? scheduled.message : "" } : null,
    exitCode: typeof terminated === "number" ? terminated : null,
  };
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

/**
 * Kubernetes, over the REST API, with one `batch/v1` Job per command.
 *
 * Paperclip's default backend is the `kubernetes-sigs/agent-sandbox` CRD, which gives a long-lived pod and
 * multi-command exec over the pod-exec websocket. That needs an alpha CRD installed in the operator's cluster and
 * a SPDY/`v4.channel.k8s.io` implementation here. This provider is Paperclip's own documented stable fallback:
 * plain REST, nothing to install, and therefore something an operator can verify against whatever cluster they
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
  async function call(ctx: ProviderContext, settings: Settings, method: string, path: string, body?: unknown, accept = "application/json"): Promise<Response> {
    const token = tokenOf(ctx);
    const headers: Record<string, string> = { accept };
    if (token !== null) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    return fetchImpl(`${settings.baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }

  /** A read whose failure is the cluster's own sentence rather than a stack trace about JSON. */
  async function readJson(ctx: ProviderContext, settings: Settings, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; body: unknown }> {
    const res = await call(ctx, settings, method, path, body);
    const raw = await res.text();
    let parsed: unknown = {};
    try {
      parsed = raw === "" ? {} : JSON.parse(raw);
    } catch {
      parsed = { message: raw };
    }
    return { ok: res.ok, status: res.status, body: parsed };
  }

  const jobPath = (ns: string, name: string): string => `/apis/batch/v1/namespaces/${encodeURIComponent(ns)}/jobs/${encodeURIComponent(name)}`;

  /** Never throws: a teardown is a best effort and the `ttlSecondsAfterFinished` is the backstop. */
  async function deleteQuietly(ctx: ProviderContext, settings: Settings, name: string): Promise<void> {
    try {
      await call(ctx, settings, "DELETE", `${jobPath(settings.namespace, name)}?propagationPolicy=Background`);
    } catch (err) {
      ctx.log.warn("a kubernetes Job could not be deleted", { namespace: settings.namespace, job: name, message: err instanceof Error ? err.message : String(err) });
    }
  }

  function manifest(ctx: ProviderContext, settings: Settings, lease: ProviderLeaseRef, name: string, script: string, cwd: string, deadlineSeconds: number): Record<string, unknown> {
    const labels: Record<string, string> = { "hindsight-os/company": ctx.companyId, "hindsight-os/lease": lease.providerLeaseId };
    if (ctx.environmentId !== null) labels["hindsight-os/environment"] = ctx.environmentId;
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
          metadata: { labels },
          spec: {
            restartPolicy: "Never",
            ...(settings.serviceAccountName === null ? {} : { serviceAccountName: settings.serviceAccountName }),
            ...(settings.imagePullSecrets.length === 0 ? {} : { imagePullSecrets: settings.imagePullSecrets.map((n) => ({ name: n })) }),
            containers: [
              {
                name: CONTAINER_NAME,
                image: settings.image,
                command: ["sh", "-c"],
                args: [script],
                // Both, deliberately. The kubelet creates `workingDir`, and the script's `mkdir -p` does not
                // depend on that being true of every runtime — and the default image has no /workspace at all.
                workingDir: cwd,
                // Empty on purpose: `kubectl describe pod` prints a container's env, and a command's environment
                // carries the run's own API key. The script carries it instead, as `exec env K=V`, which lands
                // in the pod's process table and nowhere durable.
                env: [],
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
    for (const key of ["jobTtlSeconds", "startupBudgetSeconds"] as const) {
      const value = config[key];
      if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
        errors.push(`${key === "jobTtlSeconds" ? "Keep a finished Job for" : "Startup budget"} must be a whole number of seconds, zero or more.`);
      }
    }
    if (config.imagePullSecrets !== undefined && (!Array.isArray(config.imagePullSecrets) || config.imagePullSecrets.some((entry) => typeof entry !== "string"))) {
      errors.push("Image pull secrets must be a list of names.");
    }
    return errors.length > 0 ? { ok: false, errors } : { ok: true };
  }

  async function acquire(ctx: ProviderContext, _input: { runId: string | null; leasePolicy: LeasePolicy }): Promise<ProviderLease> {
    // Nothing is called. A Job backend holds nothing open between commands, so a lease is a name and a namespace
    // — and an acquire that made a pod here would be a pod billed for the whole of a lease nobody is using yet.
    const id = `hos-${randomBytes(8).toString("hex")}`;
    return { providerLeaseId: id, metadata: { namespace: readSettings(ctx.config).namespace, jobName: id }, expiresAt: null, remoteCwd: KUBERNETES_REMOTE_CWD };
  }

  async function exec(ctx: ProviderContext, lease: ProviderLeaseRef, request: ProviderExecRequest): Promise<ProviderExecResult> {
    const settings = readSettings(ctx.config);
    const nothing = (startFailure: string | null): ProviderExecResult => ({ exitCode: null, stdout: "", stderr: "", timedOut: false, startFailure });
    if (settings.baseUrl === "") return nothing("No API server URL is configured for this cluster.");
    if (tokenOf(ctx) === null) return nothing("No Service Account token is available for this cluster.");

    const cwd = request.cwd === "" ? KUBERNETES_REMOTE_CWD : request.cwd;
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

    const created = await readJson(ctx, settings, "POST", `/apis/batch/v1/namespaces/${encodeURIComponent(settings.namespace)}/jobs`, manifest(ctx, settings, lease, requested, script, cwd, deadlineSeconds));
    if (!created.ok) return nothing(phrase(readApiMessage(created.status, created.body, ctx.credentials)));
    const name = text((created.body as { metadata?: { name?: unknown } })?.metadata?.name) ?? requested;

    const watchUntil = Date.now() + (deadlineSeconds + WATCH_GRACE_SECONDS) * 1000;
    try {
      let pod: PodView | null = null;
      let timedOut = false;
      for (;;) {
        const job = await readJson(ctx, settings, "GET", jobPath(settings.namespace, name));
        if (!job.ok) throw new Error(phrase(readApiMessage(job.status, job.body, ctx.credentials)));
        const view = readJob(job.body);

        const pods = await readJson(ctx, settings, "GET", `/api/v1/namespaces/${encodeURIComponent(settings.namespace)}/pods?labelSelector=${encodeURIComponent(`job-name=${name}`)}`);
        if (!pods.ok) throw new Error(phrase(readApiMessage(pods.status, pods.body, ctx.credentials)));
        pod = readPod(pods.body);

        if (view.finished) {
          timedOut = view.deadlineExceeded;
          break;
        }
        // Read before waiting: with `backoffLimit: 0` the Job never notices a pod that cannot start, so this is
        // the only place the cluster's real reason is ever available.
        const blocked = startFailureOf(pod, ctx.credentials);
        if (blocked !== null) return nothing(blocked);
        if (request.signal.aborted) return { exitCode: null, stdout: "", stderr: "", timedOut: false, startFailure: null };
        if (Date.now() >= watchUntil) {
          timedOut = true;
          break;
        }
        await sleep(pollMs);
      }

      let stdout = "";
      if (pod?.name) {
        const res = await call(ctx, settings, "GET", `/api/v1/namespaces/${encodeURIComponent(settings.namespace)}/pods/${encodeURIComponent(pod.name)}/log`, undefined, "text/plain");
        // A log that cannot be read is not a failure of the command: the exit code is already known, and a pod
        // the TTL collected first leaves nothing to say.
        stdout = res.ok ? await res.text() : "";
      }
      // One stream. A pod log merges stdout and stderr and nothing can separate them afterwards.
      return { exitCode: timedOut ? null : (pod?.exitCode ?? null), stdout, stderr: "", timedOut, startFailure: null };
    } finally {
      await deleteQuietly(ctx, settings, name);
    }
  }

  async function destroy(ctx: ProviderContext, lease: ProviderLeaseRef): Promise<void> {
    // The lease and nothing else: a reaper's context has `environmentId: null` and a config snapshotted at
    // acquire time, so a teardown that needed the row it came from would be unrunnable for exactly the leases
    // the reaper exists for.
    const namespace = text(lease.metadata.namespace) ?? text(ctx.config.namespace);
    const jobName = text(lease.metadata.jobName);
    if (namespace === null || jobName === null) return;
    const settings = { ...readSettings(ctx.config), namespace };
    if (settings.baseUrl === "" || tokenOf(ctx) === null) return;
    const res = await call(ctx, settings, "DELETE", `${jobPath(namespace, jobName)}?propagationPolicy=Background`);
    // Already gone is done, and saying so is what `destroyOnMissing: "resolves"` declares: the reaper marks the
    // row released on the first attempt instead of spending five on a Job the TTL collected.
    if (res.ok || res.status === 404) return;
    const raw = await res.text();
    let parsed: unknown = {};
    try {
      parsed = raw === "" ? {} : JSON.parse(raw);
    } catch {
      parsed = { message: raw };
    }
    throw new Error(phrase(readApiMessage(res.status, parsed, ctx.credentials)));
  }

  async function probe(ctx: ProviderContext): Promise<ProviderProbe> {
    const verdict = validateConfig(ctx.config);
    if (!verdict.ok) return { ok: false, message: verdict.errors.join(" ") };
    const lease = await acquire(ctx, { runId: null, leasePolicy: "ephemeral" });
    try {
      const r = await exec(ctx, lease, {
        command: "printf",
        args: ["hos-probe"],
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
      // No teardown here on purpose: `exec` deletes the Job it created in its own `finally`, and a lease holds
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
  };
}
