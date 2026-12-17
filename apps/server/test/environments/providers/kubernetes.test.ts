import type { Logger } from "../../../src/log";
import { createKubernetesProvider, type KubeFetch } from "../../../src/environments/providers/kubernetes";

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
    // Each command's Secret has a random suffix, so a test names it without the suffix.
    const key = `${method} ${new URL(url).pathname.replace(/-script-[0-9a-f]{12}$/, "-script")}`;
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
  environmentId: "22222222-2222-7222-8222-333333333333",
  name: "Cluster",
  config: { apiServerUrl: "https://k8s.test", namespace: "flywheel", image: "node:24", token: { secretKey: "K8S_API_TOKEN" }, ...over },
  credentials: { K8S_API_TOKEN: "sa-token-value" },
  log: silentLog,
});

const JOB_CREATED = { status: 201, body: { metadata: { name: "j", uid: "job-uid" } } };
const SECRET_CREATED = { status: 201, body: {} };
/** The script a recorded Secret create carried, decoded. */
const scriptIn = (body: unknown): string => Buffer.from((body as { data: { script: string } }).data.script, "base64").toString("utf8");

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
    const r = createKubernetesProvider().validateConfig({ apiServerUrl: "http://k8s.test", namespace: "flywheel", image: "node:24", token: { secretKey: "K8S_API_TOKEN" } });
    expect(r.ok).toBe(false);
  });

  it("acquires a lease without calling the cluster, because a Job backend has nothing to hold open", async () => {
    const k = recordedKube({});
    const lease = await createKubernetesProvider({ fetchImpl: k.fetchImpl }).acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    expect(k.calls).toHaveLength(0);
    expect(lease.providerLeaseId).toMatch(/^flywheel-/);
    expect(lease.remoteCwd).toBe("/workspace");
  });

  it("makes the working directory it promised, because `node:24` has no /workspace", async () => {
    // `remoteCwd: "/workspace"` is a promise to the backend, and the default image does not keep it: without
    // this, the very first command is `cd '/workspace'`, the shell answers `can't cd to /workspace`, and every
    // run in a freshly configured cluster fails with a message about a directory nobody chose. Belt and braces:
    // `workingDir` on the container (which the kubelet creates) and `mkdir -p` in the script (which does not
    // depend on that being true of every runtime).
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/flywheel/jobs": [JOB_CREATED], "POST /api/v1/namespaces/flywheel/secrets": [SECRET_CREATED], "GET /apis/batch/v1/namespaces/flywheel/jobs/j": [{ status: 404, body: { message: "gone" } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    const container = (k.calls[0]!.body as { spec: { template: { spec: { containers: Array<{ workingDir: string }> } } } }).spec.template.spec.containers[0]!;
    expect(container.workingDir).toBe("/workspace");
    expect(scriptIn(k.calls[1]!.body)).toMatch(/^mkdir -p '\/workspace' && cd '\/workspace' && exec /);
  });

  it("runs a command as a Job, waits for it, reads the pod log, and deletes the Job", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 201, body: { metadata: { name: "flywheel-abc", uid: "job-uid" } } }],
      "POST /api/v1/namespaces/flywheel/secrets": [SECRET_CREATED],
      "GET /apis/batch/v1/namespaces/flywheel/jobs/flywheel-abc": [{ body: { status: {} } }, { body: { status: { succeeded: 1, conditions: [{ type: "Complete", status: "True" }] } } }],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [{ metadata: { name: "flywheel-abc-9xk2" }, status: { phase: "Succeeded", containerStatuses: [{ state: { terminated: { exitCode: 0 } } }] } }] } }],
      "GET /api/v1/namespaces/flywheel/pods/flywheel-abc-9xk2/log": [{ text: "hello\n" }],
      "DELETE /apis/batch/v1/namespaces/flywheel/jobs/flywheel-abc": [{ body: {} }],
      "DELETE /api/v1/namespaces/flywheel/secrets/flywheel-abc-script": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = { providerLeaseId: "flywheel-abc", metadata: { jobName: "flywheel-abc" } };
    const r = await provider.exec(ctx(), lease, { command: "echo", args: ["hello"], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 60_000, signal: new AbortController().signal });
    expect(r).toMatchObject({ exitCode: 0, stdout: "hello\n", timedOut: false, startFailure: null });
    // POST the Job, POST its Secret, then per poll: the Job, then the pod (the pod read is what makes step 4's
    // early bail-out possible; a pod that is Pending-and-waiting ends the call, a Succeeded one does not). Then
    // the Secret delete, the log, then the Job delete. The pod answer is a one-element queue, so `recordedKube` replays it for both polls.
    expect(k.calls.map((c) => `${c.method} ${new URL(c.url).pathname.split("/").at(-1)!.replace(/-script-[0-9a-f]{12}$/, "-script")}`)).toEqual(["POST jobs", "POST secrets", "GET flywheel-abc", "GET pods", "GET flywheel-abc", "GET pods", "DELETE flywheel-abc-script", "GET log", "DELETE flywheel-abc"]);
  });

  it("puts the Service Account token in the Authorization header and never in a manifest or an argument", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await provider.probe(ctx()).catch(() => undefined);
    const post = k.calls.find((c) => c.method === "POST")!;
    expect(post.headers.authorization).toBe("Bearer sa-token-value");
    expect(JSON.stringify(post.body)).not.toContain("sa-token-value");
  });

  it("runs the script from the Secret volume, so the Job holds the command path and no script text", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/flywheel/jobs": [JOB_CREATED], "POST /api/v1/namespaces/flywheel/secrets": [SECRET_CREATED], "GET /apis/batch/v1/namespaces/flywheel/jobs/j": [{ status: 404, body: { message: "gone" } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "node", args: ["-v"], stdin: null, cwd: "/workspace", env: { SECRET_ISH: "v" }, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    const container = (k.calls[0]!.body as { spec: { template: { spec: { containers: Array<Record<string, unknown>> } } } }).spec.template.spec.containers[0]!;
    expect(container.command).toEqual(["sh", "/run/flywheel/script"]);
    expect(container).not.toHaveProperty("args");
    expect(scriptIn(k.calls[1]!.body)).toContain(`exec env SECRET_ISH='v' 'node' '-v'`);
  });

  it("gives the deadline a startup budget, because it is measured from Job start and not from container start", async () => {
    // `activeDeadlineSeconds` runs from when the Job starts, so it covers scheduling, scale-up and the image
    // pull. Setting it to ceil(timeoutMs/1000) reports a 60 s command behind a 90 s pull as a timeout, and the
    // command never ran. The budget is declared (`startupBudgetSeconds`, default 120) rather than guessed.
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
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
      "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 201, body: { metadata: { name: "j", uid: "job-uid" } } }],
      "POST /api/v1/namespaces/flywheel/secrets": [SECRET_CREATED],
      "GET /apis/batch/v1/namespaces/flywheel/jobs/j": [{ body: { status: { active: 1 } } }],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [{ metadata: { name: "j-1" }, status: { phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ImagePullBackOff", message: "manifest for node:24 not found" } } }] } }] } }],
      "DELETE /apis/batch/v1/namespaces/flywheel/jobs/j": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx({ startupBudgetSeconds: 0 }), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.timedOut).toBe(false);
    expect(r.startFailure).toContain("ImagePullBackOff");
    expect(r.startFailure).toContain("manifest for node:24 not found");
  });

  it("a pod nothing will schedule says so too, rather than waiting out the deadline", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 201, body: { metadata: { name: "j", uid: "job-uid" } } }],
      "POST /api/v1/namespaces/flywheel/secrets": [SECRET_CREATED],
      "GET /apis/batch/v1/namespaces/flywheel/jobs/j": [{ body: { status: { active: 1 } } }],
      "GET /api/v1/namespaces/flywheel/pods": [
        { body: { items: [{ metadata: { name: "j-1" }, status: { phase: "Pending", conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "0/3 nodes are available: insufficient cpu" }] } }] } },
      ],
      "DELETE /apis/batch/v1/namespaces/flywheel/jobs/j": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx({ startupBudgetSeconds: 0 }), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.startFailure).toContain("insufficient cpu");
  });

  it("labels every Job with the company and the environment, so an operator can find what we made", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: "33333333-3333-7333-8333-333333333333", leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    expect((k.calls[0]!.body as { metadata: { labels: Record<string, string> } }).metadata.labels).toMatchObject({
      "flywheel/company": "11111111-1111-7111-8111-111111111111",
      "flywheel/environment": "22222222-2222-7222-8222-333333333333",
    });
  });

  it("a 401 from the cluster is a start failure with a readable reason and no token in it", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 401, body: { message: "Unauthorized" } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.startFailure).toContain("401");
    expect(r.startFailure).not.toContain("sa-token-value");
  });

  it("a Job that runs past its deadline comes back timedOut rather than hanging the run", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 201, body: { metadata: { name: "j", uid: "job-uid" } } }],
      "POST /api/v1/namespaces/flywheel/secrets": [SECRET_CREATED],
      "GET /apis/batch/v1/namespaces/flywheel/jobs/j": [{ body: { status: { failed: 1, conditions: [{ type: "Failed", status: "True", reason: "DeadlineExceeded" }] } } }],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [] } }],
      "DELETE /apis/batch/v1/namespaces/flywheel/jobs/j": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    expect(await provider.exec(ctx(), lease, { command: "sleep", args: ["99"], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal })).toMatchObject({ timedOut: true, exitCode: null });
  });

  it("probe runs one Job and says what the cluster said", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 201, body: { metadata: { name: "p", uid: "job-uid" } } }],
      "POST /api/v1/namespaces/flywheel/secrets": [SECRET_CREATED],
      "GET /apis/batch/v1/namespaces/flywheel/jobs/p": [{ body: { status: { succeeded: 1, conditions: [{ type: "Complete", status: "True" }] } } }],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [{ metadata: { name: "p-1" }, status: { phase: "Succeeded", containerStatuses: [{ state: { terminated: { exitCode: 0 } } }] } }] } }],
      "GET /api/v1/namespaces/flywheel/pods/p-1/log": [{ text: "flywheel-probe" }],
      "DELETE /apis/batch/v1/namespaces/flywheel/jobs/p": [{ body: {} }],
    });
    expect(await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).probe(ctx())).toMatchObject({ ok: true });
  });

  it("destroy deletes the Job and treats a 404 as done, which is what it declares", async () => {
    // `declaration is a promise` applied to teardown: the reaper calls this on every row it exists for, and a
    // destroy that threw on a Job the TTL already collected would spend five attempts and end `failed`.
    expect(createKubernetesProvider().destroyOnMissing).toBe("resolves");
    const k = recordedKube({ "DELETE /apis/batch/v1/namespaces/flywheel/jobs/gone": [{ status: 404, body: { message: "not found" } }] });
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy(ctx(), { providerLeaseId: "lease", metadata: { jobName: "gone", namespace: "flywheel" } })).resolves.toBeUndefined();
  });

  it("implements launchBrowser, because it declares a browser", () => {
    expect(typeof createKubernetesProvider().launchBrowser).toBe("function");
  });
  it("destroy still works for a lease whose environment has been deleted, because it reads only the lease", async () => {
    // The reaper's context has `environmentId: null` and a config snapshotted at acquire time. Nothing in a
    // teardown needs the id — labels are written at create — and this is the test that keeps it that way.
    const k = recordedKube({ "DELETE /apis/batch/v1/namespaces/flywheel/jobs/orphan": [{ body: {} }] });
    const reaped = { ...ctx(), environmentId: null };
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy(reaped, { providerLeaseId: "lease", metadata: { jobName: "orphan", namespace: "flywheel" } })).resolves.toBeUndefined();
  });
});

/**
 * The script of one command holds the run's API key, the harness secrets and the prompt. It lives in one Secret
 * for the time of one command. The Job holds only the path to it.
 */
describe("the kubernetes provider's script Secret", () => {
  const API_KEY = "flywheel-run-api-key-value";
  const PROMPT = "the prompt text for this run";
  const JOB = "/apis/batch/v1/namespaces/flywheel/jobs";
  const SECRETS = "/api/v1/namespaces/flywheel/secrets";
  const lease = { providerLeaseId: "flywheel-abc", metadata: { jobName: "flywheel-abc" } };
  const request = (signal = new AbortController().signal) => ({ command: "node", args: ["-e", "work"], stdin: PROMPT, cwd: "/workspace", env: { FLYWHEEL_API_KEY: API_KEY }, timeoutMs: 60_000, signal });
  const finished = {
    [`GET ${JOB}/flywheel-abc`]: [{ body: { status: { succeeded: 1, conditions: [{ type: "Complete", status: "True" }] } } }],
    "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [{ metadata: { name: "flywheel-abc-1" }, status: { phase: "Succeeded", containerStatuses: [{ state: { terminated: { exitCode: 0 } } }] } }] } }],
    "GET /api/v1/namespaces/flywheel/pods/flywheel-abc-1/log": [{ text: "done\n" }],
    [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }],
    [`DELETE ${SECRETS}/flywheel-abc-script`]: [{ body: {} }],
  };
  const created = { status: 201, body: { metadata: { name: "flywheel-abc", uid: "job-uid" } } };
  const recordingLog = () => {
    const lines: string[] = [];
    const push = (m: string, meta?: unknown) => void lines.push(JSON.stringify({ m, meta }));
    const log: Logger = { debug: push, info: push, warn: push, error: push };
    return { lines, log };
  };
  const paths = (k: ReturnType<typeof recordedKube>) => k.calls.map((c) => `${c.method} ${new URL(c.url).pathname.split("/").at(-1)!.replace(/-script-[0-9a-f]{12}$/, "-script")}`);

  it("mounts the Secret read-only at /run/flywheel with mode 0440, under the name the Secret gets", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    const pod = (k.calls[0]!.body as { spec: { template: { spec: { volumes: Array<Record<string, unknown>>; containers: Array<{ volumeMounts: Array<Record<string, unknown>> }> } } } }).spec.template.spec;
    const secretName = (k.calls[1]!.body as { metadata: { name: string } }).metadata.name;
    expect(pod.volumes).toContainEqual({ name: "script", secret: { secretName, defaultMode: 0o440 } });
    expect(pod.containers[0]!.volumeMounts).toContainEqual({ name: "script", mountPath: "/run/flywheel", readOnly: true });
  });

  it("keeps the script text, the env value and the prompt out of the Job manifest", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    const job = JSON.stringify(k.calls[0]!.body);
    expect(k.calls[0]!.url).toContain(JOB);
    const script = scriptIn(k.calls[1]!.body);
    expect(job).not.toContain(API_KEY);
    expect(job).not.toContain(PROMPT);
    expect(job).not.toContain("FLYWHEEL_API_KEY");
    expect(job).not.toContain("exec ");
    expect(job).not.toContain(script);
    expect(job).not.toContain((k.calls[1]!.body as { data: { script: string } }).data.script);
  });

  it("puts the whole script in the Secret, owned by the Job through the uid of the create response", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    const secret = k.calls[1]!.body as { kind: string; type: string; metadata: { name: string; labels: Record<string, string>; ownerReferences: unknown[] } };
    expect(secret).toMatchObject({ kind: "Secret", type: "Opaque" });
    expect(secret.metadata.name).toMatch(/^flywheel-abc-script-[0-9a-f]{12}$/);
    expect(secret.metadata.labels).toMatchObject({ "flywheel/company": "11111111-1111-7111-8111-111111111111", "flywheel/lease": "flywheel-abc" });
    // No `blockOwnerDeletion`: with it, the create needs a permission on the Job's finalizers.
    expect(secret.metadata.ownerReferences).toEqual([{ apiVersion: "batch/v1", kind: "Job", name: "flywheel-abc", uid: "job-uid" }]);
    const script = scriptIn(secret);
    expect(script).toContain(`exec env FLYWHEEL_API_KEY='${API_KEY}' 'node' '-e' 'work'`);
    expect(script).toContain(PROMPT);
  });

  it("creates the Job, then the Secret, deletes the Secret before the log read, and deletes the Job last", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    expect(r).toMatchObject({ exitCode: 0, stdout: "done\n", startFailure: null });
    expect(paths(k)).toEqual(["POST jobs", "POST secrets", "GET flywheel-abc", "GET pods", "DELETE flywheel-abc-script", "GET log", "DELETE flywheel-abc"]);
    // Background removes the Job's pods too. An orphan policy leaves the pod and its logs behind.
    expect(k.calls.at(-1)!.url).toContain("propagationPolicy=Background");
  });

  it("a Secret create that fails deletes the Job and reports the status, and never the cluster's message", async () => {
    const { lines, log } = recordingLog();
    // The worst cluster: the refusal repeats the value, the plain script and the encoded script.
    const answers: Record<string, Array<{ status?: number; body?: unknown }>> = { [`POST ${JOB}`]: [created], [`DELETE ${JOB}/flywheel-abc`]: [{ status: 500, body: { message: `refused ${API_KEY}` } }] };
    const k = recordedKube(answers);
    const fetchImpl: KubeFetch = async (url, init = {}) => {
      if ((init.method ?? "GET") === "POST" && url.endsWith("/secrets")) {
        const sent = JSON.parse(String(init.body)) as { data: { script: string } };
        const plain = Buffer.from(sent.data.script, "base64").toString("utf8");
        return new Response(JSON.stringify({ message: `admission webhook "scan" denied: ${plain} ${sent.data.script} ${API_KEY} ${PROMPT}` }), { status: 422 });
      }
      return k.fetchImpl(url, init);
    };
    const r = await createKubernetesProvider({ fetchImpl, pollMs: 0 }).exec({ ...ctx(), log }, lease, request());
    expect(r).toMatchObject({ exitCode: null, stdout: "", timedOut: false });
    expect(r.startFailure).toBe("Kubernetes refused the Secret for this command. Kubernetes answered 422.");
    expect(k.calls.some((c) => c.method === "DELETE" && new URL(c.url).pathname === `${JOB}/flywheel-abc`)).toBe(true);
    for (const text of [r.startFailure!, lines.join("\n")]) {
      expect(text).not.toContain(API_KEY);
      expect(text).not.toContain(PROMPT);
      expect(text).not.toContain("exec env");
    }
    expect(lines.length).toBeGreaterThan(0); // the refused Job delete is a warning
  });

  it("a Secret create that throws deletes the Job and any Secret, with the secret values taken out of the failure", async () => {
    const { lines, log } = recordingLog();
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }], [`DELETE ${SECRETS}/flywheel-abc-script`]: [{ body: {} }] });
    const fetchImpl: KubeFetch = async (url, init = {}) => {
      if ((init.method ?? "GET") === "POST" && url.endsWith("/secrets")) throw new Error(`socket hang up after ${API_KEY}`);
      return k.fetchImpl(url, init);
    };
    const r = await createKubernetesProvider({ fetchImpl, pollMs: 0 }).exec({ ...ctx(), log }, lease, request());
    expect(r.startFailure).toContain("socket hang up");
    expect(r.startFailure).not.toContain(API_KEY);
    expect(paths(k)).toEqual(["POST jobs", "DELETE flywheel-abc-script", "DELETE flywheel-abc"]);
    expect(lines.join("\n")).not.toContain(API_KEY);
  });

  it("a 403 on the Secret names the missing permission and deletes the Job", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [{ status: 403, body: { message: 'secrets is forbidden: User "system:serviceaccount:flywheel:flywheel" cannot create resource "secrets"' } }], [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }] });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    expect(r.startFailure).toBe("The Service Account cannot create the Secret for a command in namespace flywheel. Add secrets: create, delete to its Role. Kubernetes answered 403.");
    expect(paths(k)).toEqual(["POST jobs", "POST secrets", "DELETE flywheel-abc"]);
  });

  it("a 403 on the Secret is what the probe panel says", async () => {
    const answer = { status: 403, body: { message: "secrets is forbidden" } };
    const fetchImpl: KubeFetch = async (url, init = {}) => {
      const method = init.method ?? "GET";
      if (method === "POST" && url.endsWith("/jobs")) return new Response(JSON.stringify({ metadata: { uid: "job-uid", name: JSON.parse(String(init.body)).metadata.name } }), { status: 201 });
      if (method === "POST" && url.endsWith("/secrets")) return new Response(JSON.stringify(answer.body), { status: answer.status });
      return new Response("{}", { status: 200 });
    };
    const verdict = await createKubernetesProvider({ fetchImpl, pollMs: 0 }).probe(ctx());
    expect(verdict.ok).toBe(false);
    expect(verdict.message).toContain("secrets: create, delete");
  });

  it("a create response with no uid deletes the Job, makes no Secret and says why", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [{ status: 201, body: { metadata: { name: "flywheel-abc" } } }], [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }] });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    expect(r.startFailure).toContain("uid");
    expect(r.startFailure).not.toContain(API_KEY);
    expect(paths(k)).toEqual(["POST jobs", "DELETE flywheel-abc"]);
  });

  it("deletes the Secret and the Job when the pod cannot start", async () => {
    const k = recordedKube({
      [`POST ${JOB}`]: [created],
      [`POST ${SECRETS}`]: [SECRET_CREATED],
      [`GET ${JOB}/flywheel-abc`]: [{ body: { status: { active: 1 } } }],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [{ metadata: { name: "p" }, status: { phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ErrImagePull", message: `pull failed ${API_KEY}` } } }] } }] } }],
      [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }],
      [`DELETE ${SECRETS}/flywheel-abc-script`]: [{ body: {} }],
    });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx({ startupBudgetSeconds: 0 }), lease, request());
    expect(r.startFailure).toContain("ErrImagePull");
    expect(r.startFailure).not.toContain(API_KEY);
    expect(paths(k).slice(-2)).toEqual(["DELETE flywheel-abc-script", "DELETE flywheel-abc"]);
  });

  it("deletes the Secret and the Job when the run is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const k = recordedKube({
      [`POST ${JOB}`]: [created],
      [`POST ${SECRETS}`]: [SECRET_CREATED],
      [`GET ${JOB}/flywheel-abc`]: [{ body: { status: { active: 1 } } }],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [] } }],
      [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }],
      [`DELETE ${SECRETS}/flywheel-abc-script`]: [{ body: {} }],
    });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request(controller.signal));
    expect(paths(k).slice(-2)).toEqual(["DELETE flywheel-abc-script", "DELETE flywheel-abc"]);
  });

  it("deletes the Secret and the Job when a poll answers 404, and the failure carries no secret value", async () => {
    const k = recordedKube({
      [`POST ${JOB}`]: [created],
      [`POST ${SECRETS}`]: [SECRET_CREATED],
      [`GET ${JOB}/flywheel-abc`]: [{ status: 404, body: { message: `the Job is gone ${API_KEY}` } }],
      [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }],
      [`DELETE ${SECRETS}/flywheel-abc-script`]: [{ body: {} }],
    });
    const failure = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request()).then(() => null, (err: Error) => err);
    expect(failure?.message).toContain("Kubernetes answered 404");
    expect(failure?.message).not.toContain(API_KEY);
    expect(paths(k).slice(-2)).toEqual(["DELETE flywheel-abc-script", "DELETE flywheel-abc"]);
  });

  it("a Secret delete the cluster refuses is a warning and the Job is still deleted", async () => {
    const { lines, log } = recordingLog();
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished, [`DELETE ${SECRETS}/flywheel-abc-script`]: [{ status: 403, body: { message: `secrets is forbidden ${API_KEY}` } }] });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec({ ...ctx(), log }, lease, request());
    expect(r).toMatchObject({ exitCode: 0, startFailure: null });
    expect(paths(k).at(-1)).toBe("DELETE flywheel-abc");
    expect(lines.join("\n")).toContain("flywheel-abc-script");
    expect(lines.join("\n")).not.toContain(API_KEY);
  });

  it("asks for the pod log with an Accept header the API server takes, because text/plain answers 406", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    expect(k.calls.find((c) => new URL(c.url).pathname.endsWith("/log"))!.headers.accept).toBe("*/*");
  });

  it("a pod log the cluster refuses is a warning with the cluster's words, and the command's exit code stands", async () => {
    const { lines, log } = recordingLog();
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished, "GET /api/v1/namespaces/flywheel/pods/flywheel-abc-1/log": [{ status: 406, body: { message: `not acceptable ${API_KEY}` } }] });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec({ ...ctx(), log }, lease, request());
    expect(r).toMatchObject({ exitCode: 0, stdout: "", startFailure: null });
    expect(lines.join("\n")).toContain("Kubernetes answered 406");
    expect(lines.join("\n")).not.toContain(API_KEY);
  });

  it("a pod log that is gone writes no warning, because the TTL can collect the pod first", async () => {
    const { lines, log } = recordingLog();
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished, "GET /api/v1/namespaces/flywheel/pods/flywheel-abc-1/log": [{ status: 404, body: { message: "not found" } }] });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec({ ...ctx(), log }, lease, request());
    expect(lines).toEqual([]);
  });

  it("gives each command its own random Secret name, so a pod cannot mount the Secret of an earlier command", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await provider.exec(ctx(), lease, request());
    await provider.exec(ctx(), lease, request());
    const posts = k.calls.filter((c) => c.method === "POST");
    const secretNames = posts.filter((c) => c.url.endsWith("/secrets")).map((c) => (c.body as { metadata: { name: string } }).metadata.name);
    const mounted = posts.filter((c) => c.url.endsWith("/jobs")).map((c) => (c.body as { spec: { template: { spec: { volumes: Array<{ secret?: { secretName: string } }> } } } }).spec.template.spec.volumes[0]!.secret!.secretName);
    expect(secretNames[0]).not.toBe(secretNames[1]);
    expect(mounted).toEqual(secretNames);
    const deletedSecrets = k.calls.filter((c) => c.method === "DELETE" && c.url.includes("/secrets/")).map((c) => new URL(c.url).pathname.split("/").at(-1));
    expect(deletedSecrets).toEqual(secretNames);
  });

  it("selects the pod by the uid of this Job, so a pod of an earlier Job with the same name is never read", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    const list = k.calls.find((c) => c.method === "GET" && new URL(c.url).pathname.endsWith("/pods"))!;
    expect(new URL(list.url).searchParams.get("labelSelector")).toBe("batch.kubernetes.io/controller-uid=job-uid");
  });

  describe("while the command runs", () => {
    const POD_DONE = { body: { items: [{ metadata: { name: "flywheel-abc-1" }, status: { phase: "Succeeded", containerStatuses: [{ state: { terminated: { exitCode: 0 } } }] } }] } };
    const JOB_RUNNING = { body: { status: { active: 1 } } };
    const JOB_DONE = { body: { status: { succeeded: 1, conditions: [{ type: "Complete", status: "True" }] } } };
    const waitingPod = (reason: string) => ({ body: { items: [{ metadata: { name: "flywheel-abc-1" }, status: { phase: "Pending", containerStatuses: [{ state: { waiting: { reason, message: "the registry refused" } } }] } }] } });
    const unschedulablePod = { body: { items: [{ metadata: { name: "flywheel-abc-1" }, status: { phase: "Pending", conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "0/1 nodes" }] } }] } };
    const start = { [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED] };
    const exec = (k: ReturnType<typeof recordedKube>, context = ctx(), signal?: AbortSignal) => createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(context, lease, request(signal));

    it("a failed Job read does not end the command: it retries and returns the exit code", async () => {
      const k = recordedKube({ ...start, ...finished, [`GET ${JOB}/flywheel-abc`]: [{ status: 500, body: { message: "etcd leader changed" } }, { status: 503, body: { message: "no" } }, JOB_DONE] });
      expect(await exec(k)).toMatchObject({ exitCode: 0, stdout: "done\n", startFailure: null, timedOut: false });
    });

    it("a failed pod read does not end the command: it retries and returns the exit code", async () => {
      const k = recordedKube({ ...start, ...finished, "GET /api/v1/namespaces/flywheel/pods": [{ status: 500, body: { message: "no" } }, POD_DONE] });
      expect(await exec(k)).toMatchObject({ exitCode: 0, stdout: "done\n", startFailure: null });
    });

    it("a Job read that throws does not end the command", async () => {
      const k = recordedKube({ ...start, ...finished });
      let thrown = false;
      const fetchImpl: KubeFetch = async (url, init = {}) => {
        if (!thrown && (init.method ?? "GET") === "GET" && url.endsWith("/jobs/flywheel-abc")) {
          thrown = true;
          throw new Error("socket hang up");
        }
        return k.fetchImpl(url, init);
      };
      const r = await createKubernetesProvider({ fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
      expect(thrown).toBe(true);
      expect(r).toMatchObject({ exitCode: 0, startFailure: null });
    });

    it("a finished Job waits for a pod read that succeeds, so the exit code is not lost", async () => {
      const k = recordedKube({ ...start, ...finished, "GET /api/v1/namespaces/flywheel/pods": [{ status: 500, body: {} }, POD_DONE] });
      expect((await exec(k)).exitCode).toBe(0);
      expect(k.calls.filter((c) => new URL(c.url).pathname.endsWith("/pods")).length).toBe(2);
    });

    it("reads that fail until the watch ends throw the cluster's words, with no secret value, and both objects are deleted", async () => {
      let now = 1_000_000;
      const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 30_000));
      try {
        const k = recordedKube({ ...start, ...finished, [`GET ${JOB}/flywheel-abc`]: [{ status: 500, body: { message: `etcd lost ${API_KEY}` } }] });
        const failure = await exec(k).then(() => null, (err: Error) => err);
        expect(failure?.message).toContain("Kubernetes answered 500");
        expect(failure?.message).not.toContain(API_KEY);
        expect(paths(k).slice(-2)).toEqual(["DELETE flywheel-abc-script", "DELETE flywheel-abc"]);
      } finally {
        clock.mockRestore();
      }
    });

    it("an aborted run stops retrying failed reads", async () => {
      const controller = new AbortController();
      const k = recordedKube({ ...start, ...finished, [`GET ${JOB}/flywheel-abc`]: [{ status: 500, body: {} }] });
      controller.abort();
      expect(await exec(k, ctx(), controller.signal)).toMatchObject({ exitCode: null, startFailure: null, timedOut: false });
    });

    for (const [name, pod] of [["Unschedulable", unschedulablePod], ["ErrImagePull", waitingPod("ErrImagePull")], ["ImagePullBackOff", waitingPod("ImagePullBackOff")]] as const) {
      it(`${name} inside the startup budget keeps waiting, so a node that scales from zero can still run the command`, async () => {
        const k = recordedKube({ ...start, ...finished, [`GET ${JOB}/flywheel-abc`]: [JOB_RUNNING, JOB_RUNNING, JOB_DONE], "GET /api/v1/namespaces/flywheel/pods": [pod, pod, POD_DONE] });
        expect(await exec(k)).toMatchObject({ exitCode: 0, startFailure: null });
      });

      it(`${name} is a start failure after the startup budget ends`, async () => {
        const k = recordedKube({ ...start, ...finished, [`GET ${JOB}/flywheel-abc`]: [JOB_RUNNING], "GET /api/v1/namespaces/flywheel/pods": [pod] });
        const r = await exec(k, ctx({ startupBudgetSeconds: 0 }));
        expect(r.startFailure).toContain(name);
        expect(r.exitCode).toBeNull();
      });
    }

    for (const reason of ["InvalidImageName", "CreateContainerConfigError", "CreateContainerError"]) {
      it(`${reason} is final at once, because a retry cannot change it`, async () => {
        const k = recordedKube({ ...start, ...finished, [`GET ${JOB}/flywheel-abc`]: [JOB_RUNNING], "GET /api/v1/namespaces/flywheel/pods": [waitingPod(reason)] });
        expect((await exec(k)).startFailure).toContain(reason);
      });
    }
  });

  describe("the pod log", () => {
    const LOG = "GET /api/v1/namespaces/flywheel/pods/flywheel-abc-1/log";
    const LIMIT = 8 * 1024 * 1024;
    const MARK = "[flywheel: the pod log stopped at 8388608 bytes]";
    const exec = (k: ReturnType<typeof recordedKube>, log = silentLog) => createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec({ ...ctx(), log }, lease, request());
    const base = { [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished };

    it("asks the cluster for at most 8 MiB", async () => {
      const k = recordedKube(base);
      await exec(k);
      expect(new URL(k.calls.find((c) => new URL(c.url).pathname.endsWith("/log"))!.url).searchParams.get("limitBytes")).toBe(String(LIMIT));
    });

    it("adds a marker when the log reaches the limit", async () => {
      const k = recordedKube({ ...base, [LOG]: [{ text: "x".repeat(LIMIT) }] });
      const r = await exec(k);
      expect(r.stdout.startsWith("xxx")).toBe(true);
      expect(r.stdout.endsWith(`${MARK}\n`)).toBe(true);
      expect(r.exitCode).toBe(0);
    });

    it("stops reading a body larger than the limit, for a cluster or proxy that ignores limitBytes", async () => {
      const k = recordedKube({ ...base, [LOG]: [{ text: "x".repeat(LIMIT + 4096) }] });
      const r = await exec(k);
      expect(Buffer.byteLength(r.stdout)).toBeLessThanOrEqual(LIMIT + MARK.length + 2);
      expect(r.stdout).toContain(MARK);
    });

    it("adds no marker to a log under the limit", async () => {
      const k = recordedKube(base);
      expect((await exec(k)).stdout).toBe("done\n");
    });

    it("keeps the exit code when the log read throws, and the warning carries no secret value", async () => {
      const { lines, log } = recordingLog();
      const k = recordedKube(base);
      const fetchImpl: KubeFetch = async (url, init = {}) => {
        if (new URL(url).pathname.endsWith("/log")) throw new Error(`socket hang up ${API_KEY}`);
        return k.fetchImpl(url, init);
      };
      const r = await createKubernetesProvider({ fetchImpl, pollMs: 0 }).exec({ ...ctx(), log }, lease, request());
      expect(r).toMatchObject({ exitCode: 0, stdout: "", startFailure: null });
      expect(lines.join("\n")).toContain("socket hang up");
      expect(lines.join("\n")).not.toContain(API_KEY);
    });

    it("takes the env values and the provider credentials out of the output, because a command can print its own script", async () => {
      const k = recordedKube({ ...base, [LOG]: [{ text: `exec env FLYWHEEL_API_KEY='${API_KEY}' and sa-token-value\n` }] });
      const r = await exec(k);
      expect(r.stdout).toBe("exec env FLYWHEEL_API_KEY='[redacted]' and [redacted]\n");
    });

    it("deletes the Secret once on the path that reads the log", async () => {
      const k = recordedKube(base);
      await exec(k);
      expect(k.calls.filter((c) => c.method === "DELETE" && c.url.includes("/secrets/"))).toHaveLength(1);
    });
  });

  it("does not quote a webhook that quotes the prompt, on the path where the prompt is only inside an argument", async () => {
    // `sandbox.ts` passes `stdin: null` and puts the prompt in the inner script, so no redaction value equals the prompt.
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [{ status: 422, body: { reason: "Invalid", message: `denied: found ${PROMPT}` } }], [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }] });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, { ...request(), stdin: null, args: ["-c", `work <<'E'\n${PROMPT}\nE\n`] });
    expect(r.startFailure).toBe("Kubernetes refused the Secret for this command. Kubernetes answered 422 (Invalid).");
    expect(r.startFailure).not.toContain(PROMPT);
  });

  it("reports a reason only when it has the form of a Kubernetes reason, because a webhook sets this field too", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [{ status: 400, body: { reason: `found ${PROMPT}` } }], [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }] });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    expect(r.startFailure).toBe("Kubernetes refused the Secret for this command. Kubernetes answered 400.");
  });

  it("states the size when the script is too large for a Secret", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [{ status: 422, body: { reason: "Invalid", message: "data: Too long" } }], [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }] });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, { ...request(), stdin: "p".repeat(1024 * 1024 + 1) });
    expect(r.startFailure).toMatch(/^The script for this command is \d+ bytes\. A Kubernetes Secret holds at most 1048576 bytes\. Kubernetes answered 422 \(Invalid\)\.$/);
  });

  it("states the size on a 413, which a proxy or the API server sends for a large body", async () => {
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [{ status: 413, text: "Request entity too large" }], [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }] });
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request());
    expect(r.startFailure).toContain("A Kubernetes Secret holds at most 1048576 bytes");
    expect(r.startFailure).toContain("Kubernetes answered 413");
  });

  it("takes the secret values out of an error that a create throws", async () => {
    const fetchImpl: KubeFetch = async () => {
      throw new Error(`connect failed ${API_KEY} sa-token-value`);
    };
    const failure = await createKubernetesProvider({ fetchImpl, pollMs: 0 }).exec(ctx(), lease, request()).then(() => null, (err: Error) => err);
    expect(failure?.message).toContain("connect failed");
    expect(failure?.message).not.toContain(API_KEY);
    expect(failure?.message).not.toContain("sa-token-value");
  });

  it("takes an argument's value out of an error that a create throws", async () => {
    const fetchImpl: KubeFetch = async () => {
      throw new Error("connect failed long-argument-value");
    };
    const failure = await createKubernetesProvider({ fetchImpl, pollMs: 0 }).exec(ctx(), lease, { ...request(), args: ["long-argument-value"] }).then(() => null, (err: Error) => err);
    expect(failure?.message).toBe("connect failed [redacted]");
  });

  describe("redaction of what the cluster says", () => {
    const CANARY_ARG = "canary-argument-value";
    const start = { [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], [`DELETE ${JOB}/flywheel-abc`]: [{ body: {} }], [`DELETE ${SECRETS}/flywheel-abc-script`]: [{ body: {} }] };
    const withArg = () => ({ ...request(), args: [CANARY_ARG] });
    const failing = (p: Promise<unknown>) => p.then(() => { throw new Error("expected a failure"); }, (err: Error) => err.message);

    it("takes the encoded script out of a read failure", async () => {
      // The encoded script is known only once the Secret create has sent it, so the answer is built from that request.
      const k = recordedKube({ ...start });
      let encoded = "";
      const fetchImpl: KubeFetch = async (url, init = {}) => {
        if (init.method === "POST" && url.endsWith("/secrets")) encoded = (JSON.parse(String(init.body)) as { data: { script: string } }).data.script;
        if ((init.method ?? "GET") === "GET" && url.endsWith("/jobs/flywheel-abc")) return new Response(JSON.stringify({ message: `echo ${encoded}` }), { status: 404 });
        return k.fetchImpl(url, init);
      };
      const message = await failing(createKubernetesProvider({ fetchImpl, pollMs: 0 }).exec(ctx(), lease, request()));
      expect(encoded).not.toBe("");
      expect(message).toBe("Kubernetes answered 404: echo [redacted]");
    });

    it("takes an argument's value out of a read failure", async () => {
      const k = recordedKube({ ...start, [`GET ${JOB}/flywheel-abc`]: [{ status: 404, body: { message: `echo ${CANARY_ARG}` } }] });
      const message = await failing(createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, withArg()));
      expect(message).toBe("Kubernetes answered 404: echo [redacted]");
    });

    it("takes the provider's credentials out of a read failure", async () => {
      const k = recordedKube({ ...start, [`GET ${JOB}/flywheel-abc`]: [{ status: 404, body: { message: "echo sa-token-value" } }] });
      const message = await failing(createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request()));
      expect(message).toBe("Kubernetes answered 404: echo [redacted]");
    });

    it("takes the env value, the argument and the credential out of a refused Job create", async () => {
      const k = recordedKube({ [`POST ${JOB}`]: [{ status: 422, body: { message: `denied ${API_KEY} ${CANARY_ARG} sa-token-value` } }] });
      const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, withArg());
      expect(r.startFailure).toBe("Kubernetes answered 422: denied [redacted] [redacted] [redacted]");
    });

    it("takes the env value out of a pod list that answers 404", async () => {
      const k = recordedKube({ ...start, [`GET ${JOB}/flywheel-abc`]: [{ body: { status: { active: 1 } } }], "GET /api/v1/namespaces/flywheel/pods": [{ status: 404, body: { message: `namespace gone ${API_KEY}` } }] });
      const message = await failing(createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, request()));
      expect(message).toBe("Kubernetes answered 404: namespace gone [redacted]");
    });

    it("takes the env value out of a warning about a delete that throws", async () => {
      const { lines, log } = recordingLog();
      const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished });
      const fetchImpl: KubeFetch = async (url, init = {}) => {
        if (init.method === "DELETE") throw new Error(`socket closed ${API_KEY}`);
        return k.fetchImpl(url, init);
      };
      await createKubernetesProvider({ fetchImpl, pollMs: 0 }).exec({ ...ctx(), log }, lease, request());
      expect(lines.filter((line) => line.includes("socket closed"))).toHaveLength(2);
      expect(lines.join("\n")).not.toContain(API_KEY);
    });
  });

  it("destroy deletes a Job with the Background policy, because that removes the pod", async () => {
    const k = recordedKube({ [`DELETE ${JOB}/gone`]: [{ body: {} }] });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy(ctx(), { providerLeaseId: "lease", metadata: { jobName: "gone", namespace: "flywheel" } });
    expect(new URL(k.calls[0]!.url).searchParams.get("propagationPolicy")).toBe("Background");
  });

  it("the probe panel gets no credential from an error that a create throws", async () => {
    const fetchImpl: KubeFetch = async () => {
      throw new Error("connect failed sa-token-value");
    };
    expect(await createKubernetesProvider({ fetchImpl, pollMs: 0 }).probe(ctx())).toEqual({ ok: false, message: "connect failed [redacted]" });
  });

  it("a Secret delete that answers 404 is done and writes no warning", async () => {
    const { lines, log } = recordingLog();
    const k = recordedKube({ [`POST ${JOB}`]: [created], [`POST ${SECRETS}`]: [SECRET_CREATED], ...finished, [`DELETE ${SECRETS}/flywheel-abc-script`]: [{ status: 404, body: { message: "not found" } }] });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec({ ...ctx(), log }, lease, request());
    expect(lines).toEqual([]);
  });
});

/** The containment of an agent's pod. No config field turns any of it off. */
describe("the kubernetes provider's agent pod", () => {
  const lease = { providerLeaseId: "flywheel-abc", metadata: { jobName: "flywheel-abc" } };
  type Pod = { metadata: { labels: Record<string, string> }; spec: Record<string, unknown> & { volumes: Array<Record<string, unknown>>; containers: Array<Record<string, unknown> & { volumeMounts: Array<Record<string, unknown>> }> } };
  /** The pod template of the Job this context makes. The answers stop at the Secret, because only the manifest matters here. */
  const podOf = async (context: ReturnType<typeof ctx>, cwd = "/workspace") => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/flywheel/jobs": [{ status: 201, body: { metadata: { name: "flywheel-abc" } } }] });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(context, lease, { command: "true", args: [], stdin: null, cwd, env: { TOKEN_VALUE: "env-value-not-for-the-job" }, timeoutMs: 1000, signal: new AbortController().signal });
    return { job: k.calls[0]?.body as { metadata: { labels: Record<string, string> }; spec: { template: Pod } } | undefined, calls: k.calls };
  };
  const template = async (context = ctx(), cwd = "/workspace") => (await podOf(context, cwd)).job!.spec.template;

  it("takes the API token and the service links away from the pod", async () => {
    expect((await template()).spec).toMatchObject({ automountServiceAccountToken: false, enableServiceLinks: false });
  });

  it("runs the pod as uid 1000, group 1000, non-root, with the default seccomp profile", async () => {
    expect((await template()).spec.securityContext).toEqual({ runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: { type: "RuntimeDefault" } });
  });

  it("gives the container a read-only root, no privilege escalation and no capabilities", async () => {
    expect((await template()).spec.containers[0]!.securityContext).toEqual({ allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ["ALL"] } });
  });

  it("gives the working directory, the home directory and /tmp a size-limited emptyDir", async () => {
    const pod = await template();
    const sizes = Object.fromEntries(pod.spec.volumes.filter((v) => "emptyDir" in v).map((v) => [v.name, (v.emptyDir as { sizeLimit: string }).sizeLimit]));
    const paths = Object.fromEntries(pod.spec.containers[0]!.volumeMounts.filter((m) => m.name !== "script").map((m) => [m.mountPath, sizes[m.name as string]]));
    expect(paths).toEqual({ "/workspace": "10Gi", "/home/flywheel": "2Gi", "/tmp": "4Gi" });
    for (const mount of pod.spec.containers[0]!.volumeMounts) if (mount.name !== "script") expect(mount).not.toHaveProperty("readOnly");
  });

  it("sets HOME and TMPDIR in the container env, and only those", async () => {
    const pod = await template();
    expect(pod.spec.containers[0]!.env).toEqual([{ name: "HOME", value: "/home/flywheel" }, { name: "TMPDIR", value: "/tmp" }]);
    expect(JSON.stringify(pod)).not.toContain("env-value-not-for-the-job");
  });

  it("labels the pod for the network policy, and leaves the existing labels", async () => {
    const { job } = await podOf(ctx());
    expect(job!.spec.template.metadata.labels).toMatchObject({ "flywheel/role": "agent", "flywheel/company": "11111111-1111-7111-8111-111111111111", "flywheel/lease": "flywheel-abc" });
  });

  it("keeps the service account, the pull secrets, and the cpu and memory values and defaults", async () => {
    const set = await template(ctx({ serviceAccountName: "flywheel-agent", imagePullSecrets: ["ghcr"], cpu: "2", memory: "4Gi" }));
    expect(set.spec).toMatchObject({ serviceAccountName: "flywheel-agent", imagePullSecrets: [{ name: "ghcr" }] });
    expect(set.spec.containers[0]!.resources).toEqual({ requests: { cpu: "2", memory: "4Gi" }, limits: { cpu: "2", memory: "4Gi" } });
    const plain = await template();
    expect(plain.spec).not.toHaveProperty("serviceAccountName");
    expect(plain.spec.containers[0]!.resources).toEqual({ requests: { cpu: "500m", memory: "1Gi" }, limits: { cpu: "500m", memory: "1Gi" } });
  });

  it("has no config field that changes these settings", async () => {
    const pod = await template(ctx({ securityContext: { runAsUser: 0 }, automountServiceAccountToken: true, readOnlyRootFilesystem: false, runAsUser: 0 }));
    expect(pod.spec).toMatchObject({ automountServiceAccountToken: false, securityContext: { runAsUser: 1000 } });
    expect(pod.spec.containers[0]!.securityContext).toMatchObject({ readOnlyRootFilesystem: true });
    expect(createKubernetesProvider().configFields.map((f) => f.key).filter((key) => /security|automount|root|privilege|seccomp/i.test(key))).toEqual([]);
  });

  it("gives a command 5 seconds to stop", async () => {
    expect((await template()).spec.terminationGracePeriodSeconds).toBe(5);
  });

  it("refuses a Job TTL under 60 seconds, because the cluster could remove the pod and its log before the provider reads them", () => {
    const base = { apiServerUrl: "https://k8s.test", namespace: "flywheel", image: "node:24", token: { secretKey: "K8S_API_TOKEN" } };
    const provider = createKubernetesProvider();
    for (const good of [60, 900, undefined]) expect(provider.validateConfig({ ...base, jobTtlSeconds: good }), String(good)).toEqual({ ok: true });
    for (const bad of [0, 1, 59, -1, "60"]) {
      const r = provider.validateConfig({ ...base, jobTtlSeconds: bad });
      expect(r.ok, String(bad)).toBe(false);
      expect((r as { errors: string[] }).errors).toEqual(["Keep a finished Job for must be a whole number of seconds, 60 or more."]);
    }
  });

  it("uses one volume for a working directory that is also the home directory or /tmp, because mount paths must be unique", async () => {
    for (const cwd of ["/tmp", "/tmp/", "/home/flywheel"]) {
      const mounts = (await template(ctx(), cwd)).spec.containers[0]!.volumeMounts.map((m) => m.mountPath);
      expect(new Set(mounts).size, cwd).toBe(mounts.length);
      expect(mounts).toContain(cwd.replace(/\/$/, ""));
    }
  });

  it("refuses a working directory it cannot mount, and calls the cluster for nothing", async () => {
    for (const cwd of ["/", "relative/path", "/run/flywheel", "/run/flywheel/deeper", "/workspace/../run/flywheel"]) {
      const { calls } = await podOf(ctx(), cwd);
      expect(calls, cwd).toEqual([]);
    }
    const k = recordedKube({});
    const r = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/run/flywheel", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.startFailure).toContain("/run/flywheel");
  });

  it("omits runtimeClassName when none is set, and sets it on the agent's Job when one is", async () => {
    expect((await template()).spec).not.toHaveProperty("runtimeClassName");
    expect((await template(ctx({ runtimeClassName: "gvisor" }))).spec.runtimeClassName).toBe("gvisor");
    expect((await template(ctx({ runtimeClassName: "" }))).spec).not.toHaveProperty("runtimeClassName");
  });

  it("declares runtimeClassName as an optional text field with no default", () => {
    const field = createKubernetesProvider().configFields.find((f) => f.key === "runtimeClassName");
    expect(field).toMatchObject({ kind: "text", required: false });
    expect(field).not.toHaveProperty("default");
  });

  it("accepts a runtimeClassName that is an RFC 1123 DNS subdomain and refuses any other", () => {
    const base = { apiServerUrl: "https://k8s.test", namespace: "flywheel", image: "node:24", token: { secretKey: "K8S_API_TOKEN" } };
    const provider = createKubernetesProvider();
    for (const good of ["gvisor", "kata-qemu", "runsc.gke.io", "a", "0a", undefined, "", `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`]) {
      expect(provider.validateConfig({ ...base, runtimeClassName: good }), String(good)).toEqual({ ok: true });
    }
    for (const bad of ["Gvisor", "-gvisor", "gvisor-", "a..b", ".a", "a.", "under_score", "has space", 5, `${"a".repeat(254)}`]) {
      const r = provider.validateConfig({ ...base, runtimeClassName: bad });
      expect(r.ok, String(bad)).toBe(false);
      expect((r as { errors: string[] }).errors).toEqual(["Runtime class name must be lowercase letters, digits, dashes and dots, 253 characters at most."]);
    }
  });
});

/**
 * A browser is one pod from the browser image (D2), reached through its relay at the pod's own address. The
 * relay is asked through the same `fetchImpl` the cluster is, so one recording answers both.
 */
describe("the kubernetes provider's browser pod", () => {
  const launch = { sessionId: "sess-1", width: 1280, height: 800 };
  const running = { metadata: { name: "flywheel-browser-abc" }, status: { phase: "Running", podIP: "10.1.2.3", containerStatuses: [{ ready: true, state: { running: {} } }] } };
  const pending = { metadata: { name: "flywheel-browser-abc" }, status: { phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ContainerCreating" } } }] } };
  const happy = () =>
    recordedKube({
      "POST /api/v1/namespaces/flywheel/pods": [{ status: 201, body: { metadata: { name: "flywheel-browser-abc" } } }],
      "GET /api/v1/namespaces/flywheel/pods/flywheel-browser-abc": [{ body: pending }, { body: running }],
      "GET /healthz": [{ body: { ok: true } }],
      "POST /sessions": [{ status: 201, body: { id: "sess-1", wsUrl: "ws://10.1.2.3:9222/sessions/sess-1/devtools", token: "per-session-token" } }],
    });

  it("creates one pod from the browser image, labelled for the company, the environment and the session, with the relay token in its env", async () => {
    const k = happy();
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await provider.launchBrowser!(ctx({ browserImage: "ghcr.io/acme/flywheel-browser:1", serviceAccountName: "flywheel-browser", imagePullSecrets: ["ghcr"], cpu: "1", memory: "2Gi" }), launch);
    const manifest = k.calls[0]!.body as { kind: string; metadata: { name: string; labels: Record<string, string> }; spec: Record<string, unknown> & { containers: Array<Record<string, unknown>> } };
    expect(k.calls[0]!.method).toBe("POST");
    expect(manifest.kind).toBe("Pod");
    expect(manifest.metadata.name).toMatch(/^flywheel-browser-[0-9a-f]{12}$/);
    expect(manifest.metadata.labels).toEqual({
      "flywheel/company": "11111111-1111-7111-8111-111111111111",
      "flywheel/environment": "22222222-2222-7222-8222-333333333333",
      "flywheel/browser-session": "sess-1",
      // Made for a session, never offered to one: a pod a browser has run in is not clean.
      "flywheel/browser-pool": "claimed",
    });
    expect(manifest.spec).toMatchObject({ restartPolicy: "Never", serviceAccountName: "flywheel-browser", imagePullSecrets: [{ name: "ghcr" }] });
    const container = manifest.spec.containers[0]!;
    expect(container).toMatchObject({
      image: "ghcr.io/acme/flywheel-browser:1",
      ports: [{ containerPort: 9222, name: "relay" }],
      readinessProbe: { httpGet: { path: "/healthz", port: 9222 } },
      resources: { requests: { cpu: "1", memory: "2Gi" }, limits: { cpu: "1", memory: "2Gi" } },
    });
    const env = container.env as Array<{ name: string; value: string }>;
    expect(env.map((e) => e.name)).toEqual(["FLYWHEEL_RELAY_TOKEN"]);
    // Per pod and random: two launches never share one, and nothing about it is derived from the cluster token.
    expect(env[0]!.value).toMatch(/^[0-9a-f]{48}$/);
    expect(env[0]!.value).not.toBe("sa-token-value");
  });

  it("takes the API token away from a browser pod, and sets no other pod or container restriction", async () => {
    const k = happy();
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!(ctx({ runtimeClassName: "gvisor" }), launch);
    const spec = (k.calls[0]!.body as { spec: Record<string, unknown> & { containers: Array<Record<string, unknown>> } }).spec;
    expect(spec.automountServiceAccountToken).toBe(false);
    for (const key of ["securityContext", "enableServiceLinks", "runtimeClassName", "volumes"]) expect(spec).not.toHaveProperty(key);
    expect(spec.containers[0]).not.toHaveProperty("securityContext");
  });

  it("defaults the browser image to the one the build script makes", async () => {
    const k = happy();
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!(ctx(), launch);
    expect((k.calls[0]!.body as { spec: { containers: Array<{ image: string }> } }).spec.containers[0]!.image).toBe("flywheel-browser:dev");
  });

  it("waits for Running with a podIP, then asks the relay for a session with the token it minted, and answers a sandbox endpoint plus a browser lease", async () => {
    const k = happy();
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const { endpoint, lease } = await provider.launchBrowser!(ctx(), { ...launch, proxyServer: "http://proxy.test:3128" });
    expect(k.calls.map((c) => `${c.method} ${new URL(c.url).host}${new URL(c.url).pathname}`)).toEqual([
      "POST k8s.test/api/v1/namespaces/flywheel/pods",
      "GET k8s.test/api/v1/namespaces/flywheel/pods/flywheel-browser-abc",
      "GET k8s.test/api/v1/namespaces/flywheel/pods/flywheel-browser-abc",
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
    expect(lease).toEqual({ providerLeaseId: "flywheel-browser-abc", metadata: { kind: "browser", namespace: "flywheel", podName: "flywheel-browser-abc", relayUrl: "http://10.1.2.3:9222" }, expiresAt: null, remoteCwd: "/" });
    expect(JSON.stringify(lease)).not.toContain(minted);
  });

  it("a relay that refuses the session is its own sentence with neither token in it, and the pod is deleted", async () => {
    const k = recordedKube({
      "POST /api/v1/namespaces/flywheel/pods": [{ status: 201, body: { metadata: { name: "flywheel-browser-abc" } } }],
      "GET /api/v1/namespaces/flywheel/pods/flywheel-browser-abc": [{ body: running }],
      "GET /healthz": [{ body: { ok: true } }],
      "POST /sessions": [{ status: 503, text: "no browser slots free" }],
      "DELETE /api/v1/namespaces/flywheel/pods/flywheel-browser-abc": [{ body: {} }],
    });
    const failure = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!(ctx(), launch).then(() => null, (err: Error) => err);
    const minted = ((k.calls[0]!.body as { spec: { containers: Array<{ env: Array<{ value: string }> }> } }).spec.containers[0]!.env[0]!).value;
    expect(failure?.message).toContain("503");
    expect(failure?.message).toContain("no browser slots free");
    expect(failure?.message).not.toContain(minted);
    expect(failure?.message).not.toContain("sa-token-value");
    expect(k.calls.at(-1)).toMatchObject({ method: "DELETE", url: "https://k8s.test/api/v1/namespaces/flywheel/pods/flywheel-browser-abc" });
  });

  it("an image that will not pull is the cluster's own sentence, and the pod is deleted rather than left Pending", async () => {
    const k = recordedKube({
      "POST /api/v1/namespaces/flywheel/pods": [{ status: 201, body: { metadata: { name: "flywheel-browser-abc" } } }],
      "GET /api/v1/namespaces/flywheel/pods/flywheel-browser-abc": [{ body: { metadata: { name: "flywheel-browser-abc" }, status: { phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ImagePullBackOff", message: "manifest for flywheel-browser:dev not found" } } }] } } }],
      "DELETE /api/v1/namespaces/flywheel/pods/flywheel-browser-abc": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await expect(provider.launchBrowser!(ctx(), launch)).rejects.toThrow("ImagePullBackOff: manifest for flywheel-browser:dev not found");
    expect(k.calls.at(-1)).toMatchObject({ method: "DELETE" });
  });

  it("a pod that does not reach Running inside the startup budget is given up on and deleted", async () => {
    const k = recordedKube({
      "POST /api/v1/namespaces/flywheel/pods": [{ status: 201, body: { metadata: { name: "flywheel-browser-abc" } } }],
      "GET /api/v1/namespaces/flywheel/pods/flywheel-browser-abc": [{ body: pending }],
      "DELETE /api/v1/namespaces/flywheel/pods/flywheel-browser-abc": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await expect(provider.launchBrowser!(ctx({ startupBudgetSeconds: 0 }), launch)).rejects.toThrow("did not start inside 0 seconds");
    expect(k.calls.at(-1)).toMatchObject({ method: "DELETE" });
  });

  it("a cluster that refuses the create is its own sentence with no token in it, and nothing is deleted", async () => {
    const k = recordedKube({ "POST /api/v1/namespaces/flywheel/pods": [{ status: 403, body: { message: "pods is forbidden" } }] });
    const failure = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!(ctx(), launch).then(() => null, (err: Error) => err);
    expect(failure?.message).toBe("Kubernetes answered 403: pods is forbidden");
    expect(failure?.message).not.toContain("sa-token-value");
    expect(k.calls).toHaveLength(1);
  });

  it("destroy of a browser lease deletes the pod, not a Job, and takes a 404 as done", async () => {
    const k = recordedKube({ "DELETE /api/v1/namespaces/flywheel/pods/flywheel-browser-gone": [{ status: 404, body: { message: "not found" } }] });
    const lease = { providerLeaseId: "flywheel-browser-gone", metadata: { kind: "browser", namespace: "flywheel", podName: "flywheel-browser-gone", relayUrl: "http://10.1.2.3:9222" } };
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy({ ...ctx(), environmentId: null }, lease)).resolves.toBeUndefined();
    expect(k.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(["DELETE /api/v1/namespaces/flywheel/pods/flywheel-browser-gone"]);
  });

  it("destroy of a browser lease the cluster refuses is the cluster's own sentence, so the reaper keeps the row", async () => {
    const k = recordedKube({ "DELETE /api/v1/namespaces/flywheel/pods/flywheel-browser-x": [{ status: 500, body: { message: "etcd is unhappy" } }] });
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy(ctx(), { providerLeaseId: "flywheel-browser-x", metadata: { kind: "browser", namespace: "flywheel", podName: "flywheel-browser-x" } })).rejects.toThrow("Kubernetes answered 500: etcd is unhappy");
  });
});

/**
 * The pool (D5): warm pods labelled `free`, claimed with a merge patch, their relay token in one Secret per
 * environment that `ensureBrowserPool` makes and a claim reads back. The recording answers both the cluster
 * and the relay, as above.
 */
describe("the kubernetes provider's browser pool", () => {
  // The context's environment: a UUIDv7 whose first twelve hex characters are the millisecond it was made in, and whose last twelve are its own.
  const envId = "22222222-2222-7222-8222-333333333333";
  const secretName = `flywheel-browser-pool-${envId}`;
  const POOL_TOKEN = "pool-relay-token-secret";
  const launch = { sessionId: "sess-1", width: 1280, height: 800 };
  const warm = (name: string, ip: string, over: Record<string, unknown> = {}) => ({
    metadata: { name, labels: { "flywheel/browser-pool": "free", "flywheel/environment": envId } },
    status: { phase: "Running", podIP: ip, conditions: [{ type: "Ready", status: "True" }], containerStatuses: [{ ready: true, state: { running: {} } }], ...over },
  });
  const secret = { body: { metadata: { name: secretName }, data: { token: Buffer.from(POOL_TOKEN, "utf8").toString("base64") } } };
  const session = { status: 201, body: { id: "sess-1", wsUrl: "ws://10.1.2.9:9222/sessions/sess-1/devtools", token: "per-session-token" } };
  const pooled = (over: Record<string, unknown> = {}) => ctx({ browserPoolSize: 2, ...over });
  /** Every line the provider logs, so a test can read them for the token. */
  const recordingLog = () => {
    const lines: string[] = [];
    const log: Logger = { debug: (m, meta) => void lines.push(JSON.stringify({ m, meta })), info: (m, meta) => void lines.push(JSON.stringify({ m, meta })), warn: (m, meta) => void lines.push(JSON.stringify({ m, meta })), error: (m, meta) => void lines.push(JSON.stringify({ m, meta })) };
    return { lines, log };
  };

  it("claims a warm pod from this environment's pool: list, the pool Secret, one merge patch, the relay — and no pod is created", async () => {
    const k = recordedKube({
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [warm("flywheel-browser-warm1", "10.1.2.9")] } }],
      [`GET /api/v1/namespaces/flywheel/secrets/${secretName}`]: [secret],
      "PATCH /api/v1/namespaces/flywheel/pods/flywheel-browser-warm1": [{ body: {} }],
      "POST /sessions": [session],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const { endpoint, lease } = await provider.launchBrowser!(pooled(), launch);
    expect(k.calls.map((c) => `${c.method} ${new URL(c.url).host}${new URL(c.url).pathname}`)).toEqual([
      "GET k8s.test/api/v1/namespaces/flywheel/pods",
      `GET k8s.test/api/v1/namespaces/flywheel/secrets/${secretName}`,
      "PATCH k8s.test/api/v1/namespaces/flywheel/pods/flywheel-browser-warm1",
      "POST 10.1.2.9:9222/sessions",
    ]);
    // Scoped to the environment: one environment's pool is not another's.
    expect(new URL(k.calls[0]!.url).searchParams.get("labelSelector")).toBe(`flywheel/browser-pool=free,flywheel/environment=${envId}`);
    const patch = k.calls[2]!;
    expect(patch.headers["content-type"]).toBe("application/merge-patch+json");
    expect(patch.body).toEqual({ metadata: { labels: { "flywheel/browser-pool": "claimed", "flywheel/browser-session": "sess-1" } } });
    // The relay is reached with the pool's token, read from the Secret and nowhere else.
    expect(k.calls[3]!.headers.authorization).toBe(`Bearer ${POOL_TOKEN}`);
    expect(endpoint).toMatchObject({ launcher: "sandbox", relayUrl: "http://10.1.2.9:9222", relayToken: POOL_TOKEN, portable: true });
    expect(lease).toEqual({ providerLeaseId: "flywheel-browser-warm1", metadata: { kind: "browser", namespace: "flywheel", podName: "flywheel-browser-warm1", relayUrl: "http://10.1.2.9:9222" }, expiresAt: null, remoteCwd: "/" });
    expect(JSON.stringify(lease)).not.toContain(POOL_TOKEN);
  });

  it("a pod whose claim answers 409 was somebody else's; the next one is tried, and a pod that is not Ready is never a candidate", async () => {
    const k = recordedKube({
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [warm("flywheel-browser-taken", "10.1.2.1"), warm("flywheel-browser-pending", "10.1.2.2", { conditions: [{ type: "Ready", status: "False" }] }), warm("flywheel-browser-mine", "10.1.2.3")] } }],
      [`GET /api/v1/namespaces/flywheel/secrets/${secretName}`]: [secret],
      "PATCH /api/v1/namespaces/flywheel/pods/flywheel-browser-taken": [{ status: 409, body: { message: "the object has been modified" } }],
      "PATCH /api/v1/namespaces/flywheel/pods/flywheel-browser-mine": [{ body: {} }],
      "POST /sessions": [session],
    });
    const { lease } = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!(pooled(), launch);
    expect(lease.providerLeaseId).toBe("flywheel-browser-mine");
    expect(k.calls.filter((c) => c.method === "PATCH").map((c) => new URL(c.url).pathname.split("/").at(-1))).toEqual(["flywheel-browser-taken", "flywheel-browser-mine"]);
    expect(k.calls.some((c) => c.method === "POST" && new URL(c.url).pathname.endsWith("/pods"))).toBe(false);
  });

  it("an empty pool falls back to creating a pod, labelled claimed, exactly as a cluster with no pool does", async () => {
    const running = { metadata: { name: "flywheel-browser-abc" }, status: { phase: "Running", podIP: "10.1.2.3" } };
    const k = recordedKube({
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [] } }],
      "POST /api/v1/namespaces/flywheel/pods": [{ status: 201, body: { metadata: { name: "flywheel-browser-abc" } } }],
      "GET /api/v1/namespaces/flywheel/pods/flywheel-browser-abc": [{ body: running }],
      "GET /healthz": [{ body: { ok: true } }],
      "POST /sessions": [{ status: 201, body: { id: "sess-1", wsUrl: "ws://10.1.2.3:9222/sessions/sess-1/devtools", token: "per-session-token" } }],
    });
    const { lease } = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!(pooled(), launch);
    expect(lease.providerLeaseId).toBe("flywheel-browser-abc");
    const created = k.calls.find((c) => c.method === "POST" && new URL(c.url).pathname.endsWith("/pods"))!;
    expect((created.body as { metadata: { labels: Record<string, string> } }).metadata.labels["flywheel/browser-pool"]).toBe("claimed");
    // No Secret was read: a created pod carries its own token by value.
    expect(k.calls.some((c) => new URL(c.url).pathname.includes("/secrets/"))).toBe(false);
  });

  /** Pool pods are named by slot, from the last twelve hex characters of the environment id (the random ones, not the timestamp), so every replica fills the same gaps by the same names. */
  const slotName = (i: number) => `flywheel-browser-pool-333333333333-${i}`;
  /** A pool pod as the list answers it: Ready unless said otherwise, made `ageMs` ago. */
  const slotPod = (i: number, { ready = true, ageMs = 0, phase = "Running" }: { ready?: boolean; ageMs?: number; phase?: string } = {}) => ({
    metadata: { name: slotName(i), creationTimestamp: new Date(Date.now() - ageMs).toISOString(), labels: { "flywheel/browser-pool": "free", "flywheel/environment": envId } },
    status: { phase, podIP: `10.1.3.${i}`, conditions: [{ type: "Ready", status: ready ? "True" : "False" }] },
  });
  const deleted = (k: ReturnType<typeof recordedKube>) => k.calls.filter((c) => c.method === "DELETE").map((c) => new URL(c.url).pathname.split("/").at(-1));
  const posted = (k: ReturnType<typeof recordedKube>) => k.calls.filter((c) => c.method === "POST" && new URL(c.url).pathname.endsWith("/pods")).map((c) => (c.body as { metadata: { name: string } }).metadata.name);

  it("ensureBrowserPool makes the Secret once, deletes a free pod that died, and makes the missing slots from the Secret, labelled free", async () => {
    const k = recordedKube({
      [`GET /api/v1/namespaces/flywheel/secrets/${secretName}`]: [{ status: 404, body: { message: "not found" } }, secret],
      "POST /api/v1/namespaces/flywheel/secrets": [{ status: 201, body: {} }],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [slotPod(0), { ...slotPod(1), metadata: { ...slotPod(1).metadata, name: "flywheel-browser-dead" }, status: { phase: "Failed" } }] } }, { body: { items: [slotPod(0), slotPod(1), slotPod(2)] } }],
      "DELETE /api/v1/namespaces/flywheel/pods/flywheel-browser-dead": [{ body: {} }],
      "POST /api/v1/namespaces/flywheel/pods": [{ status: 201, body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    expect(await provider.ensureBrowserPool!(ctx({ browserPoolSize: 3 }))).toEqual({ created: 2 });
    const made = k.calls.find((c) => c.method === "POST" && new URL(c.url).pathname.endsWith("/secrets"))!;
    const secretBody = made.body as { kind: string; type: string; metadata: { name: string; labels: Record<string, string> }; data: { token: string } };
    expect(secretBody).toMatchObject({ kind: "Secret", type: "Opaque", metadata: { name: secretName, labels: { "flywheel/company": "11111111-1111-7111-8111-111111111111", "flywheel/environment": envId } } });
    // A random token, base64 as the API wants it, and not the cluster token.
    expect(Buffer.from(secretBody.data.token, "base64").toString("utf8")).toMatch(/^[0-9a-f]{48}$/);
    expect(JSON.stringify(secretBody)).not.toContain("sa-token-value");
    expect(deleted(k)).toEqual(["flywheel-browser-dead"]);
    const pods = k.calls.filter((c) => c.method === "POST" && new URL(c.url).pathname.endsWith("/pods")).map((c) => c.body as { metadata: { name: string; labels: Record<string, string> }; spec: { containers: Array<{ env: unknown[] }> } });
    // Slot 0 is filled; the dead pod carried no slot; slots 1 and 2 are the gaps.
    expect(pods.map((p) => p.metadata.name)).toEqual([slotName(1), slotName(2)]);
    for (const pod of pods) {
      expect(pod.metadata.labels).toEqual({ "flywheel/company": "11111111-1111-7111-8111-111111111111", "flywheel/environment": envId, "flywheel/browser-pool": "free" });
      // From the Secret, not by value: the token must be findable by whichever replica claims the pod.
      expect(pod.spec.containers[0]!.env).toEqual([{ name: "FLYWHEEL_RELAY_TOKEN", valueFrom: { secretKeyRef: { name: secretName, key: "token" } } }]);
    }
    // The next sweep finds the Secret and a full pool, and makes nothing.
    expect(await provider.ensureBrowserPool!(ctx({ browserPoolSize: 3 }))).toEqual({ created: 0 });
    expect(k.calls.filter((c) => c.method === "POST" && new URL(c.url).pathname.endsWith("/secrets"))).toHaveLength(1);
    expect(k.calls.filter((c) => c.method === "POST" && new URL(c.url).pathname.endsWith("/pods"))).toHaveLength(2);
  });

  it("takes the API token away from a pool pod too", async () => {
    const k = recordedKube({
      [`GET /api/v1/namespaces/flywheel/secrets/${secretName}`]: [secret],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [] } }],
      "POST /api/v1/namespaces/flywheel/pods": [{ status: 201, body: {} }],
    });
    await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).ensureBrowserPool!(ctx({ browserPoolSize: 1 }));
    const pod = k.calls.find((c) => c.method === "POST")!.body as { spec: Record<string, unknown> };
    expect(pod.spec.automountServiceAccountToken).toBe(false);
    expect(pod.spec).not.toHaveProperty("securityContext");
  });

  it("two replicas filling the same slot make one pod: the second's create is a 409, which is not an error", async () => {
    const k = recordedKube({
      [`GET /api/v1/namespaces/flywheel/secrets/${secretName}`]: [secret],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [] } }],
      "POST /api/v1/namespaces/flywheel/pods": [{ status: 201, body: {} }, { status: 409, body: { message: `pods "${slotName(0)}" already exists` } }],
    });
    const replicaA = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const replicaB = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    expect(await replicaA.ensureBrowserPool!(ctx({ browserPoolSize: 1 }))).toEqual({ created: 1 });
    expect(await replicaB.ensureBrowserPool!(ctx({ browserPoolSize: 1 }))).toEqual({ created: 0 });
    expect(posted(k)).toEqual([slotName(0), slotName(0)]);
  });

  it("lowering the size trims the slots past it, and a size of zero trims them all without touching the Secret", async () => {
    const k = recordedKube({
      [`GET /api/v1/namespaces/flywheel/secrets/${secretName}`]: [secret],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [slotPod(0), slotPod(1), slotPod(2)] } }],
      [`DELETE /api/v1/namespaces/flywheel/pods/${slotName(0)}`]: [{ body: {} }],
      [`DELETE /api/v1/namespaces/flywheel/pods/${slotName(1)}`]: [{ body: {} }],
      [`DELETE /api/v1/namespaces/flywheel/pods/${slotName(2)}`]: [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    expect(await provider.ensureBrowserPool!(ctx({ browserPoolSize: 1 }))).toEqual({ created: 0 });
    expect(deleted(k)).toEqual([slotName(1), slotName(2)]);
    expect(posted(k)).toEqual([]);
    k.calls.length = 0;
    expect(await provider.ensureBrowserPool!(ctx({ browserPoolSize: 0 }))).toEqual({ created: 0 });
    expect(deleted(k)).toEqual([slotName(0), slotName(1), slotName(2)]);
    expect(k.calls.some((c) => new URL(c.url).pathname.includes("/secrets"))).toBe(false);
  });

  it("retires a free pod that has not become Ready inside the startup budget, and leaves one still inside it alone", async () => {
    const k = recordedKube({
      [`GET /api/v1/namespaces/flywheel/secrets/${secretName}`]: [secret],
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [slotPod(0, { ready: false, ageMs: 10 * 60_000, phase: "Pending" }), slotPod(1, { ready: false, ageMs: 5_000, phase: "Pending" })] } }],
      [`DELETE /api/v1/namespaces/flywheel/pods/${slotName(0)}`]: [{ body: {} }],
      "POST /api/v1/namespaces/flywheel/pods": [{ status: 201, body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    // The default budget is 120 s: ten minutes Pending is an image that will not pull or a node that will not come; five seconds is a pod on its way.
    expect(await provider.ensureBrowserPool!(ctx({ browserPoolSize: 2 }))).toEqual({ created: 1 });
    expect(deleted(k)).toEqual([slotName(0)]);
    expect(posted(k)).toEqual([slotName(0)]);
  });

  it("ensureBrowserPool makes nothing for a context with no environment, and does not read the cluster", async () => {
    const k = recordedKube({});
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    expect(await provider.ensureBrowserPool!({ ...ctx({ browserPoolSize: 2 }), environmentId: null })).toEqual({ created: 0 });
    expect(k.calls).toHaveLength(0);
  });

  it("the pool's token is read from the Secret and is in no log line and no error, even when the relay refuses the session", async () => {
    const { lines, log } = recordingLog();
    const k = recordedKube({
      "GET /api/v1/namespaces/flywheel/pods": [{ body: { items: [warm("flywheel-browser-warm1", "10.1.2.9")] } }],
      [`GET /api/v1/namespaces/flywheel/secrets/${secretName}`]: [secret],
      "PATCH /api/v1/namespaces/flywheel/pods/flywheel-browser-warm1": [{ body: {} }],
      "POST /sessions": [{ status: 503, text: `no browser slots free; you sent ${POOL_TOKEN}` }],
      "DELETE /api/v1/namespaces/flywheel/pods/flywheel-browser-warm1": [{ status: 500, body: { message: "etcd is unhappy" } }],
    });
    const failure = await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).launchBrowser!({ ...pooled(), log }, launch).then(() => null, (err: Error) => err);
    expect(failure?.message).toContain("503");
    expect(failure?.message).not.toContain(POOL_TOKEN);
    expect(failure?.message).not.toContain("sa-token-value");
    // A claimed pod nothing will use is deleted, and a delete the cluster refuses is a warning, not a leak.
    expect(k.calls.at(-1)).toMatchObject({ method: "DELETE", url: "https://k8s.test/api/v1/namespaces/flywheel/pods/flywheel-browser-warm1" });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain(POOL_TOKEN);
  });

  it("validateConfig keeps the pool a whole number from 0 to 20", () => {
    const base = { apiServerUrl: "https://k8s.test", namespace: "flywheel", image: "node:24", token: { secretKey: "K8S_API_TOKEN" } };
    const provider = createKubernetesProvider();
    expect(provider.validateConfig({ ...base, browserPoolSize: 0 })).toEqual({ ok: true });
    expect(provider.validateConfig({ ...base, browserPoolSize: 20 })).toEqual({ ok: true });
    for (const bad of [21, -1, 1.5, "3"]) {
      const r = provider.validateConfig({ ...base, browserPoolSize: bad });
      expect(r.ok, String(bad)).toBe(false);
      expect((r as { errors: string[] }).errors).toEqual(["Browser pool size must be a whole number from 0 to 20."]);
    }
    expect(provider.configFields.find((f) => f.key === "browserPoolSize")).toMatchObject({ kind: "number", required: false, default: 0 });
  });
});
