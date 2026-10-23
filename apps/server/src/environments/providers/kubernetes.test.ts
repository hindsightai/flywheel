import type { Logger } from "../../log";
import { createKubernetesProvider, type KubeFetch } from "./kubernetes";

/** Finding 13: a local logger rather than `silentLog`, which would pull the database harness into this file. */
const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

/**
 * A recorded Kubernetes API. Keyed `"${method} ${pathname}"`, values answered in order so a test can script
 * "the Job is not finished, then it is". An unrecorded request throws with its key, which is the failure you
 * want: it names the call the provider made that the test did not expect.
 */
function recordedKube(answers: Record<string, Array<{ status?: number; body?: unknown; text?: string }>>) {
  const calls: Array<{ method: string; url: string; body: unknown; headers: Record<string, string> }> = [];
  const fetchImpl: KubeFetch = async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const key = `${method} ${new URL(url).pathname}`;
    // Header keys are compared lowercase: the provider writes `authorization`, and a test that asserted
    // `headers.Authorization` would pass or fail on a capital letter rather than on behaviour.
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : null, headers });
    const queue = answers[key];
    if (!queue || queue.length === 0) throw new Error(`recordedKube: no answer for ${key}`);
    const next = queue.length === 1 ? queue[0]! : queue.shift()!;
    return new Response(next.text ?? JSON.stringify(next.body ?? {}), { status: next.status ?? 200, headers: { "content-type": next.text ? "text/plain" : "application/json" } });
  };
  return { calls, fetchImpl };
}

const ctx = (over: Record<string, unknown> = {}) => ({
  companyId: "11111111-1111-7111-8111-111111111111",
  environmentId: "22222222-2222-7222-8222-222222222222",
  name: "Cluster",
  config: { apiServerUrl: "https://k8s.test", namespace: "hos", image: "node:24", token: { secretKey: "K8S_API_TOKEN" }, ...over },
  credentials: { K8S_API_TOKEN: "sa-token-value" },
  log: silentLog,
});

describe("the kubernetes provider", () => {
  it("declares a Job backend: run execution, no reusable leases, a browser pod, and none of the other P4b surfaces", () => {
    expect(createKubernetesProvider().capabilities).toEqual({
      savedProbe: true,
      unsavedProbe: true,
      runExecution: true,
      reusableLeases: false,
      interactiveSetup: false,
      templateCapture: false,
      templateDelete: false,
      loginTerminal: false,
      browser: true,
    });
  });

  it("refuses a config with no API server, no namespace, no image and no token, one sentence each", () => {
    const r = createKubernetesProvider().validateConfig({});
    expect(r.ok).toBe(false);
    expect((r as { errors: string[] }).errors).toHaveLength(4);
  });

  it("refuses an apiServerUrl that is not https, because a Service Account token on plain http is a leak", () => {
    const r = createKubernetesProvider().validateConfig({ apiServerUrl: "http://k8s.test", namespace: "hos", image: "node:24", token: { secretKey: "K8S_API_TOKEN" } });
    expect(r.ok).toBe(false);
  });

  it("acquires a lease without calling the cluster, because a Job backend has nothing to hold open", async () => {
    const k = recordedKube({});
    const lease = await createKubernetesProvider({ fetchImpl: k.fetchImpl }).acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    expect(k.calls).toHaveLength(0);
    expect(lease.providerLeaseId).toMatch(/^hos-/);
    expect(lease.remoteCwd).toBe("/workspace");
  });

  it("makes the working directory it promised, because `node:24` has no /workspace", async () => {
    // `remoteCwd: "/workspace"` is a promise to the backend, and the default image does not keep it: without
    // this, the very first command is `cd '/workspace'`, the shell answers `can't cd to /workspace`, and every
    // run in a freshly configured cluster fails with a message about a directory nobody chose. Belt and braces:
    // `workingDir` on the container (which the kubelet creates) and `mkdir -p` in the script (which does not
    // depend on that being true of every runtime).
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    const container = (k.calls[0]!.body as { spec: { template: { spec: { containers: Array<{ workingDir: string; args: string[] }> } } } }).spec.template.spec.containers[0]!;
    expect(container.workingDir).toBe("/workspace");
    expect(container.args[0]).toMatch(/^mkdir -p '\/workspace' && cd '\/workspace' && exec /);
  });

  it("runs a command as a Job, waits for it, reads the pod log, and deletes the Job", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "hos-abc" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/hos-abc": [{ body: { status: {} } }, { body: { status: { succeeded: 1, conditions: [{ type: "Complete", status: "True" }] } } }],
      "GET /api/v1/namespaces/hos/pods": [{ body: { items: [{ metadata: { name: "hos-abc-9xk2" }, status: { phase: "Succeeded", containerStatuses: [{ state: { terminated: { exitCode: 0 } } }] } }] } }],
      "GET /api/v1/namespaces/hos/pods/hos-abc-9xk2/log": [{ text: "hello\n" }],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/hos-abc": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "echo", args: ["hello"], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 60_000, signal: new AbortController().signal });
    expect(r).toMatchObject({ exitCode: 0, stdout: "hello\n", timedOut: false, startFailure: null });
    // POST the Job, then per poll: the Job, then the pod (the pod read is what makes step 4's early bail-out
    // possible; a pod that is Pending-and-waiting ends the call, a Succeeded one does not). Then the log, then
    // the delete. The pod answer is a one-element queue, so `recordedKube` replays it for both polls.
    expect(k.calls.map((c) => `${c.method} ${new URL(c.url).pathname.split("/").at(-1)}`)).toEqual(["POST jobs", "GET hos-abc", "GET pods", "GET hos-abc", "GET pods", "GET log", "DELETE hos-abc"]);
  });

  it("puts the Service Account token in the Authorization header and never in a manifest or an argument", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await provider.probe(ctx()).catch(() => undefined);
    const post = k.calls.find((c) => c.method === "POST")!;
    expect(post.headers.authorization).toBe("Bearer sa-token-value");
    expect(JSON.stringify(post.body)).not.toContain("sa-token-value");
  });

  it("passes the command through sh -c with its environment, and never on the Job's own command line", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "node", args: ["-v"], stdin: null, cwd: "/workspace", env: { SECRET_ISH: "v" }, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    const container = (k.calls[0]!.body as { spec: { template: { spec: { containers: Array<{ command: string[]; args: string[]; env: Array<{ name: string; value: string }> }> } } } }).spec.template.spec.containers[0]!;
    expect(container.command).toEqual(["sh", "-c"]);
    expect(container.args[0]).toContain(`exec env SECRET_ISH='v' 'node' '-v'`);
    expect(container.env).toEqual([]); // the script carries it, so nothing lands in the Job spec where kubectl describe would print it
  });

  it("gives the deadline a startup budget, because it is measured from Job start and not from container start", async () => {
    // `activeDeadlineSeconds` runs from when the Job starts, so it covers scheduling, scale-up and the image
    // pull. Setting it to ceil(timeoutMs/1000) reports a 60 s command behind a 90 s pull as a timeout, and the
    // command never ran. The budget is declared (`startupBudgetSeconds`, default 120) rather than guessed.
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    const spec = (k.calls[0]!.body as { spec: { ttlSecondsAfterFinished: number; activeDeadlineSeconds: number; backoffLimit: number } }).spec;
    expect(spec).toMatchObject({ ttlSecondsAfterFinished: 900, backoffLimit: 0 });
    expect(spec.activeDeadlineSeconds).toBe(121); // ceil(timeoutMs / 1000) + startupBudgetSeconds
  });

  it("an image that will not pull is a start failure in the cluster's own words, not a timeout", async () => {
    // This is the exemplar message the probe panel and `docs/environments/kubernetes.md` both show. Without the
    // poll reading the pod's waiting reason it is unreachable: `backoffLimit: 0` means an ImagePullBackOff pod
    // never terminates and never fails the Job, so the only exit is DeadlineExceeded — minutes later, with the
    // pods already garbage-collected, an empty pod list and no log. A provider whose own documentation shows a
    // message it cannot produce is the defect this slice exists to catch.
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/j": [{ body: { status: { active: 1 } } }],
      "GET /api/v1/namespaces/hos/pods": [{ body: { items: [{ metadata: { name: "j-1" }, status: { phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ImagePullBackOff", message: "manifest for node:24 not found" } } }] } }] } }],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/j": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.timedOut).toBe(false);
    expect(r.startFailure).toContain("ImagePullBackOff");
    expect(r.startFailure).toContain("manifest for node:24 not found");
  });

  it("a pod nothing will schedule says so too, rather than waiting out the deadline", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/j": [{ body: { status: { active: 1 } } }],
      "GET /api/v1/namespaces/hos/pods": [
        { body: { items: [{ metadata: { name: "j-1" }, status: { phase: "Pending", conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "0/3 nodes are available: insufficient cpu" }] } }] } },
      ],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/j": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.startFailure).toContain("insufficient cpu");
  });

  it("labels every Job with the company and the environment, so an operator can find what we made", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: "33333333-3333-7333-8333-333333333333", leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    expect((k.calls[0]!.body as { metadata: { labels: Record<string, string> } }).metadata.labels).toMatchObject({
      "hindsight-os/company": "11111111-1111-7111-8111-111111111111",
      "hindsight-os/environment": "22222222-2222-7222-8222-222222222222",
    });
  });

  it("a 401 from the cluster is a start failure with a readable reason and no token in it", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 401, body: { message: "Unauthorized" } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.startFailure).toContain("401");
    expect(r.startFailure).not.toContain("sa-token-value");
  });

  it("a Job that runs past its deadline comes back timedOut rather than hanging the run", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/j": [{ body: { status: { failed: 1, conditions: [{ type: "Failed", status: "True", reason: "DeadlineExceeded" }] } } }],
      "GET /api/v1/namespaces/hos/pods": [{ body: { items: [] } }],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/j": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    expect(await provider.exec(ctx(), lease, { command: "sleep", args: ["99"], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal })).toMatchObject({ timedOut: true, exitCode: null });
  });

  it("probe runs one Job and says what the cluster said", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "p" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/p": [{ body: { status: { succeeded: 1, conditions: [{ type: "Complete", status: "True" }] } } }],
      "GET /api/v1/namespaces/hos/pods": [{ body: { items: [{ metadata: { name: "p-1" }, status: { phase: "Succeeded", containerStatuses: [{ state: { terminated: { exitCode: 0 } } }] } }] } }],
      "GET /api/v1/namespaces/hos/pods/p-1/log": [{ text: "hos-probe" }],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/p": [{ body: {} }],
    });
    expect(await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).probe(ctx())).toMatchObject({ ok: true });
  });

  it("destroy deletes the Job and treats a 404 as done, which is what it declares", async () => {
    // `declaration is a promise` applied to teardown: the reaper calls this on every row it exists for, and a
    // destroy that threw on a Job the TTL already collected would spend five attempts and end `failed`.
    expect(createKubernetesProvider().destroyOnMissing).toBe("resolves");
    const k = recordedKube({ "DELETE /apis/batch/v1/namespaces/hos/jobs/gone": [{ status: 404, body: { message: "not found" } }] });
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy(ctx(), { providerLeaseId: "lease", metadata: { jobName: "gone", namespace: "hos" } })).resolves.toBeUndefined();
  });

  it("implements launchBrowser, because it declares a browser", () => {
    expect(typeof createKubernetesProvider().launchBrowser).toBe("function");
  });
  it("destroy still works for a lease whose environment has been deleted, because it reads only the lease", async () => {
    // The reaper's context has `environmentId: null` and a config snapshotted at acquire time. Nothing in a
    // teardown needs the id — labels are written at create — and this is the test that keeps it that way.
    const k = recordedKube({ "DELETE /apis/batch/v1/namespaces/hos/jobs/orphan": [{ body: {} }] });
    const reaped = { ...ctx(), environmentId: null };
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy(reaped, { providerLeaseId: "lease", metadata: { jobName: "orphan", namespace: "hos" } })).resolves.toBeUndefined();
  });
});

/**
 * A browser is one pod from the browser image (D2), reached through its relay at the pod's own address. The
 * relay is asked through the same `fetchImpl` the cluster is, so one recording answers both.
 */
describe("the kubernetes provider's browser pod", () => {
  const launch = { sessionId: "sess-1", width: 1280, height: 800 };
  const running = { metadata: { name: "hos-browser-abc" }, status: { phase: "Running", podIP: "10.1.2.3", containerStatuses: [{ ready: true, state: { running: {} } }] } };
  const pending = { metadata: { name: "hos-browser-abc" }, status: { phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ContainerCreating" } } }] } };
  const happy = () =>
    recordedKube({
      "POST /api/v1/namespaces/hos/pods": [{ status: 201, body: { metadata: { name: "hos-browser-abc" } } }],
      "GET /api/v1/namespaces/hos/pods/hos-browser-abc": [{ body: pending }, { body: running }],
      "GET /healthz": [{ body: { ok: true } }],
      "POST /sessions": [{ status: 201, body: { id: "sess-1", wsUrl: "ws://10.1.2.3:9222/sessions/sess-1/devtools", token: "per-session-token" } }],
    });

  it("creates one pod from the browser image, labelled for the company, the environment and the session, with the relay token in its env", async () => {
    const k = happy();
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await provider.launchBrowser!(ctx({ browserImage: "ghcr.io/acme/hindsight-browser:1", serviceAccountName: "hos-browser", imagePullSecrets: ["ghcr"], cpu: "1", memory: "2Gi" }), launch);
    const manifest = k.calls[0]!.body as { kind: string; metadata: { name: string; labels: Record<string, string> }; spec: Record<string, unknown> & { containers: Array<Record<string, unknown>> } };
    expect(k.calls[0]!.method).toBe("POST");
    expect(manifest.kind).toBe("Pod");
    expect(manifest.metadata.name).toMatch(/^hos-browser-[0-9a-f]{12}$/);
    expect(manifest.metadata.labels).toEqual({
      "hindsight-os/company": "11111111-1111-7111-8111-111111111111",
      "hindsight-os/environment": "22222222-2222-7222-8222-222222222222",
      "hindsight-os/browser-session": "sess-1",
    });
    expect(manifest.spec).toMatchObject({ restartPolicy: "Never", serviceAccountName: "hos-browser", imagePullSecrets: [{ name: "ghcr" }] });
    const container = manifest.spec.containers[0]!;
    expect(container).toMatchObject({
      image: "ghcr.io/acme/hindsight-browser:1",
      ports: [{ containerPort: 9222, name: "relay" }],
      readinessProbe: { httpGet: { path: "/healthz", port: 9222 } },
      resources: { requests: { cpu: "1", memory: "2Gi" }, limits: { cpu: "1", memory: "2Gi" } },
    });
    const env = container.env as Array<{ name: string; value: string }>;
    expect(env.map((e) => e.name)).toEqual(["HOS_RELAY_TOKEN"]);
    // Per pod and random: two launches never share one, and nothing about it is derived from the cluster token.
    expect(env[0]!.value).toMatch(/^[0-9a-f]{48}$/);
    expect(env[0]!.value).not.toBe("sa-token-value");
  });

  it("defaults the browser image to the one the build script makes", async () => {
    const k = happy();
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!(ctx(), launch);
    expect((k.calls[0]!.body as { spec: { containers: Array<{ image: string }> } }).spec.containers[0]!.image).toBe("hindsight-browser:dev");
  });

  it("waits for Running with a podIP, then asks the relay for a session with the token it minted, and answers a sandbox endpoint plus a browser lease", async () => {
    const k = happy();
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const { endpoint, lease } = await provider.launchBrowser!(ctx(), { ...launch, proxyServer: "http://proxy.test:3128" });
    expect(k.calls.map((c) => `${c.method} ${new URL(c.url).host}${new URL(c.url).pathname}`)).toEqual([
      "POST k8s.test/api/v1/namespaces/hos/pods",
      "GET k8s.test/api/v1/namespaces/hos/pods/hos-browser-abc",
      "GET k8s.test/api/v1/namespaces/hos/pods/hos-browser-abc",
      "GET 10.1.2.3:9222/healthz",
      "POST 10.1.2.3:9222/sessions",
    ]);
    const minted = ((k.calls[0]!.body as { spec: { containers: Array<{ env: Array<{ value: string }> }> } }).spec.containers[0]!.env[0]!).value;
    const relayCall = k.calls[4]!;
    expect(relayCall.headers.authorization).toBe(`Bearer ${minted}`);
    expect(relayCall.body).toEqual({ id: "sess-1", width: 1280, height: 800, proxyServer: "http://proxy.test:3128" });
    // The pod's relay token is on the endpoint and nowhere else (D4): it exists only in this process until the
    // endpoint reaches the vault, and a replica that did not make the pod ends its relay session with it.
    expect(endpoint).toEqual({ launcher: "sandbox", wsUrl: "ws://10.1.2.3:9222/sessions/sess-1/devtools", token: "per-session-token", relayUrl: "http://10.1.2.3:9222", relaySessionId: "sess-1", relayToken: minted, portable: true });
    expect(lease).toEqual({ providerLeaseId: "hos-browser-abc", metadata: { kind: "browser", namespace: "hos", podName: "hos-browser-abc", relayUrl: "http://10.1.2.3:9222" }, expiresAt: null, remoteCwd: "/" });
    expect(JSON.stringify(lease)).not.toContain(minted);
  });

  it("a relay that refuses the session is its own sentence with neither token in it, and the pod is deleted", async () => {
    const k = recordedKube({
      "POST /api/v1/namespaces/hos/pods": [{ status: 201, body: { metadata: { name: "hos-browser-abc" } } }],
      "GET /api/v1/namespaces/hos/pods/hos-browser-abc": [{ body: running }],
      "GET /healthz": [{ body: { ok: true } }],
      "POST /sessions": [{ status: 503, text: "no browser slots free" }],
      "DELETE /api/v1/namespaces/hos/pods/hos-browser-abc": [{ body: {} }],
    });
    const failure = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!(ctx(), launch).then(() => null, (err: Error) => err);
    const minted = ((k.calls[0]!.body as { spec: { containers: Array<{ env: Array<{ value: string }> }> } }).spec.containers[0]!.env[0]!).value;
    expect(failure?.message).toContain("503");
    expect(failure?.message).toContain("no browser slots free");
    expect(failure?.message).not.toContain(minted);
    expect(failure?.message).not.toContain("sa-token-value");
    expect(k.calls.at(-1)).toMatchObject({ method: "DELETE", url: "https://k8s.test/api/v1/namespaces/hos/pods/hos-browser-abc" });
  });

  it("an image that will not pull is the cluster's own sentence, and the pod is deleted rather than left Pending", async () => {
    const k = recordedKube({
      "POST /api/v1/namespaces/hos/pods": [{ status: 201, body: { metadata: { name: "hos-browser-abc" } } }],
      "GET /api/v1/namespaces/hos/pods/hos-browser-abc": [{ body: { metadata: { name: "hos-browser-abc" }, status: { phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ImagePullBackOff", message: "manifest for hindsight-browser:dev not found" } } }] } } }],
      "DELETE /api/v1/namespaces/hos/pods/hos-browser-abc": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await expect(provider.launchBrowser!(ctx(), launch)).rejects.toThrow("ImagePullBackOff: manifest for hindsight-browser:dev not found");
    expect(k.calls.at(-1)).toMatchObject({ method: "DELETE" });
  });

  it("a pod that does not reach Running inside the startup budget is given up on and deleted", async () => {
    const k = recordedKube({
      "POST /api/v1/namespaces/hos/pods": [{ status: 201, body: { metadata: { name: "hos-browser-abc" } } }],
      "GET /api/v1/namespaces/hos/pods/hos-browser-abc": [{ body: pending }],
      "DELETE /api/v1/namespaces/hos/pods/hos-browser-abc": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await expect(provider.launchBrowser!(ctx({ startupBudgetSeconds: 0 }), launch)).rejects.toThrow("did not start inside 0 seconds");
    expect(k.calls.at(-1)).toMatchObject({ method: "DELETE" });
  });

  it("a cluster that refuses the create is its own sentence with no token in it, and nothing is deleted", async () => {
    const k = recordedKube({ "POST /api/v1/namespaces/hos/pods": [{ status: 403, body: { message: "pods is forbidden" } }] });
    const failure = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!(ctx(), launch).then(() => null, (err: Error) => err);
    expect(failure?.message).toBe("Kubernetes answered 403: pods is forbidden");
    expect(failure?.message).not.toContain("sa-token-value");
    expect(k.calls).toHaveLength(1);
  });

  it("destroy of a browser lease deletes the pod, not a Job, and takes a 404 as done", async () => {
    const k = recordedKube({ "DELETE /api/v1/namespaces/hos/pods/hos-browser-gone": [{ status: 404, body: { message: "not found" } }] });
    const lease = { providerLeaseId: "hos-browser-gone", metadata: { kind: "browser", namespace: "hos", podName: "hos-browser-gone", relayUrl: "http://10.1.2.3:9222" } };
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy({ ...ctx(), environmentId: null }, lease)).resolves.toBeUndefined();
    expect(k.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(["DELETE /api/v1/namespaces/hos/pods/hos-browser-gone"]);
  });

  it("destroy of a browser lease the cluster refuses is the cluster's own sentence, so the reaper keeps the row", async () => {
    const k = recordedKube({ "DELETE /api/v1/namespaces/hos/pods/hos-browser-x": [{ status: 500, body: { message: "etcd is unhappy" } }] });
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy(ctx(), { providerLeaseId: "hos-browser-x", metadata: { kind: "browser", namespace: "hos", podName: "hos-browser-x" } })).rejects.toThrow("Kubernetes answered 500: etcd is unhappy");
  });
});
