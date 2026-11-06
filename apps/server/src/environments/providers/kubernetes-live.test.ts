import { connectCdp } from "../../services/cdp";
import { relayWsUrl } from "../../services/browser-launcher";
import type { Logger } from "../../log";
import type { ProviderContext, ProviderLease } from "../contract";
import { createSandboxBackend } from "../sandbox";
import { createKubernetesProvider, type KubeFetch } from "./kubernetes";

/**
 * A real cluster, over the real API. Skipped unless HOS_LIVE_KUBERNETES=1 and the cluster is named, the same
 * shape as `modal-live.test.ts`. Nothing in CI sets these.
 *
 *   HOS_LIVE_KUBERNETES=1
 *   HOS_LIVE_KUBE_API_URL=https://…        the API server, https only (a token on plain http is a leak)
 *   HOS_LIVE_KUBE_TOKEN=…                  a Service Account token with pods and secrets in the namespace
 *   HOS_LIVE_KUBE_NAMESPACE=…              where the pod is made
 *   HOS_LIVE_BROWSER_IMAGE=…               the image `scripts/build-browser-image.sh` built, default hindsight-browser:dev
 *   HOS_LIVE_AGENT_IMAGE=…                 the image of an agent's Job, default node:24
 *   HOS_LIVE_KUBE_TOKEN_NO_SECRETS=…       optional: a token whose Role has no permission on secrets
 *   HOS_LIVE_KUBE_RUNTIME_CLASS=…          optional: a RuntimeClass that exists in the cluster
 *   HOS_LIVE_KUBE_NETWORK_POLICY=…         optional: `applied` or `absent`, the state of agent-networkpolicy.yaml
 *
 * The two agent suites need only the Role in `docs/environments/kubernetes.md`. Lines that begin `LIVE ` are the
 * measured results. Nothing here prints a token.
 *
 * What it proves: that `launchBrowser` makes a pod the cluster accepts, that the relay inside it answers a
 * session, that the DevTools socket is reachable through `relayWsUrl` with the per-session token, and that
 * `destroy` takes the pod with it. The relay is reached at the pod's own address, which is cluster-internal:
 * run this from inside the cluster, or over a route to pod IPs (a VPN, `kubectl port-forward` will not do, the
 * endpoint names the pod's IP).
 *
 * Every pod this file makes is recorded in `leases` **before** anything is done with it, and `afterEach`
 * deletes them whether the test passed or not, so a failing run cannot leave one running. The one case no code
 * here can hold a name for is a `launchBrowser` that throws after the pod was created, and the provider's own
 * `catch` is what deletes that one.
 *
 * `afterEach` and `describe.skipIf` are globals here: `apps/server/vitest.config.ts` sets `globals: true`.
 */

/** A local logger, for the reason `modal-live.test.ts` gives: `silentLog` pulls the database harness in. */
const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

const apiServerUrl = process.env.HOS_LIVE_KUBE_API_URL ?? "";
const token = process.env.HOS_LIVE_KUBE_TOKEN ?? "";
const namespace = process.env.HOS_LIVE_KUBE_NAMESPACE ?? "";
const browserImage = process.env.HOS_LIVE_BROWSER_IMAGE ?? "hindsight-browser:dev";
const enabled = process.env.HOS_LIVE_KUBERNETES === "1" && apiServerUrl !== "" && token !== "" && namespace !== "";
if (!enabled) console.log("kubernetes-live.test.ts: set HOS_LIVE_KUBERNETES=1 with HOS_LIVE_KUBE_API_URL, HOS_LIVE_KUBE_TOKEN and HOS_LIVE_KUBE_NAMESPACE to run the live Kubernetes browser test");

/**
 * The context as the service would build it: the config names the vault **key** and the resolved token
 * arrives separately in `credentials`, the only path the provider reads it through.
 */
const ctx = (): ProviderContext => ({
  companyId: "11111111-1111-7111-8111-111111111111",
  environmentId: "22222222-2222-7222-8222-222222222222",
  name: "Kubernetes (live)",
  config: { apiServerUrl, namespace, image: "node:24", browserImage, token: { secretKey: "K8S_API_TOKEN" }, startupBudgetSeconds: 180 },
  credentials: { K8S_API_TOKEN: token },
  log: silentLog,
});

/** The pod as the cluster has it, read with the same token; 404 is "gone". */
const podStatus = async (podName: string): Promise<number> => {
  const res = await fetch(`${apiServerUrl.replace(/\/+$/, "")}/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(podName)}`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
  await res.text();
  return res.status;
};

describe.skipIf(!enabled)("kubernetes provider against a real cluster", () => {
  const provider = createKubernetesProvider();
  const leases: ProviderLease[] = [];

  afterEach(async () => {
    // Delete everything this file made, pass or fail: a leaked browser pod is a Chromium nobody closes. 404 is
    // what `destroy` answers for a pod the test already deleted, and it resolves rather than throws.
    for (const lease of leases.splice(0)) await provider.destroy(ctx(), { providerLeaseId: lease.providerLeaseId, metadata: lease.metadata }).catch(() => undefined);
  }, 120_000);

  it("launches a browser pod, reaches Chromium through the relay, and destroys the pod", { timeout: 300_000 }, async () => {
    const sessionId = `live-${Date.now().toString(36)}`;
    const { endpoint, lease } = await provider.launchBrowser!(ctx(), { sessionId, width: 1280, height: 800 });
    leases.push(lease);
    expect(lease.metadata).toMatchObject({ kind: "browser", namespace });
    expect(endpoint).toMatchObject({ launcher: "sandbox", portable: true });
    expect(endpoint.relayUrl).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:9222$/);
    // The DevTools socket, through the relay, with the per-session token as the last path segment and never a
    // query string (D1). `Browser.getVersion` is the one command that needs no page.
    const cdp = await connectCdp(relayWsUrl(endpoint));
    try {
      const version = await cdp.send<{ product: string; userAgent: string }>("Browser.getVersion");
      expect(version.product).toMatch(/Chrom/);
      expect(version.userAgent).toMatch(/Chrome\//);
    } finally {
      cdp.close();
    }
    expect(await podStatus(lease.providerLeaseId)).toBe(200);

    await provider.destroy(ctx(), { providerLeaseId: lease.providerLeaseId, metadata: lease.metadata });
    leases.length = 0;
    // A delete is graceful: the pod is `Terminating` for a moment, then gone. Up to a minute for the kubelet.
    const until = Date.now() + 60_000;
    let status = await podStatus(lease.providerLeaseId);
    while (status !== 404 && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      status = await podStatus(lease.providerLeaseId);
    }
    expect(status).toBe(404);
    // Destroy is `resolves` on a pod that is already gone, which is what the reaper relies on.
    await expect(provider.destroy(ctx(), { providerLeaseId: lease.providerLeaseId, metadata: lease.metadata })).resolves.toBeUndefined();
  });
});

const agentImage = process.env.HOS_LIVE_AGENT_IMAGE ?? "node:24";
const tokenNoSecrets = process.env.HOS_LIVE_KUBE_TOKEN_NO_SECRETS ?? "";
const runtimeClass = process.env.HOS_LIVE_KUBE_RUNTIME_CLASS ?? "";
const networkPolicy = process.env.HOS_LIVE_KUBE_NETWORK_POLICY ?? "";
const JOB_TEST_TIMEOUT_MS = 300_000;

const agentCtx = (over: Record<string, unknown> = {}, credential = token): ProviderContext => ({ ...ctx(), config: { apiServerUrl, namespace, image: agentImage, token: { secretKey: "K8S_API_TOKEN" }, startupBudgetSeconds: 180, ...over }, credentials: { K8S_API_TOKEN: credential } });

const kube = async (method: string, path: string, body?: unknown): Promise<{ status: number; text: string }> => {
  const res = await fetch(`${apiServerUrl.replace(/\/+$/, "")}${path}`, { method, headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, text: await res.text() };
};
const ns = (): string => encodeURIComponent(namespace);
const jobStatus = async (name: string): Promise<number> => (await kube("GET", `/apis/batch/v1/namespaces/${ns()}/jobs/${name}`)).status;
/** The documented Role has no `get` on secrets. A server-side dry run answers 409 for a name that exists and writes nothing. */
const secretExists = async (name: string): Promise<boolean> => (await kube("POST", `/api/v1/namespaces/${ns()}/secrets?dryRun=All`, { apiVersion: "v1", kind: "Secret", metadata: { name } })).status === 409;
const podsOfJob = async (name: string): Promise<{ text: string; items: Array<{ metadata: { name: string }; spec: { runtimeClassName?: string }; status: { phase?: string; podIP?: string; hostIP?: string } }> }> => {
  const got = await kube("GET", `/api/v1/namespaces/${ns()}/pods?labelSelector=${encodeURIComponent(`job-name=${name}`)}`);
  return { text: got.text, items: (JSON.parse(got.text) as { items: [] }).items };
};
const waitFor = async <T>(what: string, read: () => Promise<T | null | undefined>, ms = 120_000): Promise<T> => {
  const until = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== null && value !== undefined) return value;
    if (Date.now() >= until) throw new Error(`${what}: not seen inside ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
};
const report = (name: string, value: unknown): void => console.log(`LIVE ${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
/** Each line of a shell body the agent's pod runs, on one stream. */
const shell = (body: string, env: Record<string, string> = {}, signal = new AbortController().signal) => ({ command: "sh", args: ["-c", body], stdin: null, cwd: "/workspace", env, timeoutMs: 150_000, signal });
const linesOf = (stdout: string): Record<string, string> => Object.fromEntries(stdout.split("\n").filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));

describe.skipIf(!enabled)("agent Job containment against a real cluster", () => {
  const provider = createKubernetesProvider();

  it("runs as uid 1000 with a read-only root, three writable paths, no API token, and no script in the Job", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const value = `live-env-value-${Date.now().toString(36)}`;
    const lease = await provider.acquire(agentCtx(), { runId: null, leasePolicy: "ephemeral" });
    const secretName = `${lease.providerLeaseId}-script`;
    const marker = `live-script-marker-${Date.now().toString(36)}`;
    const body = [
      `: ${marker}`,
      `echo uid=$(id -u)`,
      `echo gid=$(id -g)`,
      `echo groups=$(id -G)`,
      `if touch /root-write 2>/dev/null; then echo root_write=ok; else echo root_write=refused; fi`,
      `if touch /run/hos/write 2>/dev/null; then echo script_dir_write=ok; else echo script_dir_write=refused; fi`,
      `for d in /workspace "$HOME" /tmp; do if touch "$d/probe"; then echo "write:$d=ok"; else echo "write:$d=refused"; fi; done`,
      `echo home=$HOME`,
      `echo tmpdir=$TMPDIR`,
      `if test -e /var/run/secrets/kubernetes.io/serviceaccount; then echo token_dir=present; else echo token_dir=absent; fi`,
      `echo env_value=$LIVE_VALUE`,
      `echo script_mode=$(stat -Lc '%a %u %g' /run/hos/script)`,
      `echo cap_eff=$(grep CapEff /proc/self/status | cut -f2)`,
      `echo no_new_privs=$(grep NoNewPrivs /proc/self/status | cut -f2)`,
      `echo seccomp=$(grep '^Seccomp:' /proc/self/status | cut -f2)`,
      // Kubernetes always sets KUBERNETES_SERVICE_*. `enableServiceLinks: false` removes the variables of other services.
      `echo service_links=$(env | grep '_SERVICE_HOST=' | grep -vc '^KUBERNETES_')`,
      `sleep 8`,
      `echo done=yes`,
    ].join("\n");
    const running = provider.exec(agentCtx(), lease, shell(body, { LIVE_VALUE: value }));

    // Read back while the command runs: the Job, its pod, and the Secret that must exist only now.
    const pod = await waitFor("a running pod", async () => (await podsOfJob(lease.providerLeaseId)).items.find((item) => item.status.phase === "Running"));
    const job = await kube("GET", `/apis/batch/v1/namespaces/${ns()}/jobs/${lease.providerLeaseId}`);
    const podRead = await podsOfJob(lease.providerLeaseId);
    const during = { jobStatus: job.status, podPhase: pod.status.phase, jobHoldsEnvValue: job.text.includes(value), jobHoldsMarker: job.text.includes(marker), jobHoldsExec: job.text.includes("exec "), podHoldsEnvValue: podRead.text.includes(value), podHoldsMarker: podRead.text.includes(marker), secretExistsDuringRun: await secretExists(secretName) };
    report("read back during the run", during);
    expect(during).toEqual({ jobStatus: 200, podPhase: "Running", jobHoldsEnvValue: false, jobHoldsMarker: false, jobHoldsExec: false, podHoldsEnvValue: false, podHoldsMarker: false, secretExistsDuringRun: true });
    const command = (JSON.parse(job.text) as { spec: { template: { spec: { containers: Array<{ command: string[]; args?: string[] }> } } } }).spec.template.spec.containers[0]!;
    report("job container command", { command: command.command, args: command.args ?? null });

    const r = await running;
    report("exec result", { exitCode: r.exitCode, timedOut: r.timedOut, startFailure: r.startFailure });
    report("pod output", r.stdout);
    expect(r).toMatchObject({ exitCode: 0, timedOut: false, startFailure: null });
    const seen = linesOf(r.stdout);
    expect(seen).toMatchObject({ uid: "1000", gid: "1000", root_write: "refused", script_dir_write: "refused", "write:/workspace": "ok", "write:/home/hos": "ok", "write:/tmp": "ok", home: "/home/hos", tmpdir: "/tmp", token_dir: "absent", env_value: value, script_mode: "440 0 1000", cap_eff: "0000000000000000", no_new_privs: "1", seccomp: "2", service_links: "0", done: "yes" });

    const after = { secretExists: await secretExists(secretName), jobStatus: await jobStatus(lease.providerLeaseId) };
    report("after exec returns", after);
    expect(after).toEqual({ secretExists: false, jobStatus: 404 });
    // Background deletion removes the pod. The kubelet takes a moment to finish the delete.
    const podGone = await waitFor("the pod removed", async () => ((await podsOfJob(lease.providerLeaseId)).items.length === 0 ? true : null));
    report("pod removed after the Job delete", podGone);
  });

  it("carries the stdin and the env of the sandbox backend through the Secret", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const context = agentCtx();
    const lease = await provider.acquire(context, { runId: null, leasePolicy: "ephemeral" });
    const backend = createSandboxBackend({ provider, ctx: context, lease, envVars: { FROM_ENVIRONMENT: "from-the-environment" } });
    let out = "";
    const prompt = `line one with 'quotes' and $HOME and \`backticks\`\nline two\n`;
    const outcome = await backend.exec({
      command: "sh",
      args: ["-c", `echo run=$FROM_RUN; echo environment=$FROM_ENVIRONMENT; cat`],
      stdin: prompt,
      cwd: "/workspace",
      env: { FROM_RUN: "from-the-run" },
      signal: new AbortController().signal,
      onStdout: async (chunk: string) => { out += chunk; },
      onStderr: async () => {},
      onSpawn: async () => {},
    });
    report("sandbox backend", { exitCode: outcome.exitCode, spawnError: outcome.spawnError, out });
    expect(outcome.exitCode).toBe(0);
    expect(out).toBe(`run=from-the-run\nenvironment=from-the-environment\n${prompt}`);
  });

  it("measures the gap between the Job create and the Secret create", { timeout: 600_000 }, async () => {
    /** A transport that records when the Secret create returns, and delays it by the forced gap. */
    const timedRun = async (forcedGapMs: number) => {
      const times = { jobCreated: 0, secretCreated: 0 };
      const fetchImpl: KubeFetch = async (url, init = {}) => {
        const isPost = init.method === "POST";
        if (isPost && url.endsWith("/secrets")) await new Promise((resolve) => setTimeout(resolve, forcedGapMs));
        const res = await fetch(url, init);
        if (isPost && url.endsWith("/jobs")) times.jobCreated = Date.now();
        if (isPost && url.endsWith("/secrets")) times.secretCreated = Date.now();
        return res;
      };
      const timed = createKubernetesProvider({ fetchImpl, pollMs: 100 });
      const lease = await timed.acquire(agentCtx(), { runId: null, leasePolicy: "ephemeral" });
      const r = await timed.exec(agentCtx(), lease, shell(`date +%s%3N`));
      const started = Number(r.stdout.trim());
      const measured = { forcedGapMs, exitCode: r.exitCode, gapMs: times.secretCreated - times.jobCreated, jobCreateToCommandMs: started - times.jobCreated, secretCreateToCommandMs: started - times.secretCreated };
      report("secret gap", measured);
      return measured;
    };
    const natural = [];
    for (let i = 0; i < 5; i += 1) natural.push(await timedRun(0));
    for (const run of natural) expect(run.exitCode).toBe(0);
    for (const gap of [1000, 3000, 10_000, 30_000]) expect((await timedRun(gap)).exitCode).toBe(0);
  });

  it("the cluster collects the Secret through the owner reference when the provider never deletes it", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    // A server that crashed after the create makes no delete. This transport drops every delete, then the Job's TTL acts.
    const fetchImpl: KubeFetch = (url, init = {}) => (init.method === "DELETE" ? Promise.resolve(new Response("{}", { status: 200 })) : fetch(url, init));
    const crashing = createKubernetesProvider({ fetchImpl, pollMs: 200 });
    const context = agentCtx({ jobTtlSeconds: 2 });
    const lease = await crashing.acquire(context, { runId: null, leasePolicy: "ephemeral" });
    const secretName = `${lease.providerLeaseId}-script`;
    const r = await crashing.exec(context, lease, shell("echo ran"));
    expect(r.exitCode).toBe(0);
    expect(await secretExists(secretName)).toBe(true);
    const from = Date.now();
    await waitFor("the Job removed by its TTL", async () => ((await jobStatus(lease.providerLeaseId)) === 404 ? true : null));
    const jobGoneMs = Date.now() - from;
    await waitFor("the Secret collected", async () => ((await secretExists(secretName)) ? null : true));
    report("garbage collection", { jobGoneMs, secretGoneMs: Date.now() - from });
  });

  it("a Secret the cluster refuses for its size is a start failure with no script text, and the Job is deleted", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const lines: string[] = [];
    const push = (m: string, meta?: unknown) => void lines.push(JSON.stringify({ m, meta }));
    const context = { ...agentCtx(), log: { debug: push, info: push, warn: push, error: push } };
    const lease = await provider.acquire(context, { runId: null, leasePolicy: "ephemeral" });
    const prompt = `oversize-prompt-${"x".repeat(1100 * 1024)}`;
    const r = await provider.exec(context, lease, { ...shell("cat", { LIVE_SECRET: "oversize-secret-value" }), stdin: prompt });
    report("oversize", { exitCode: r.exitCode, startFailure: r.startFailure, logLines: lines });
    expect(r.startFailure).toContain("Kubernetes answered");
    for (const text of [r.startFailure!, lines.join("\n")]) {
      expect(text).not.toContain("oversize-prompt");
      expect(text).not.toContain("oversize-secret-value");
    }
    expect(await jobStatus(lease.providerLeaseId)).toBe(404);
  });

  it("carries a prompt that is too long for one command line", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const lease = await provider.acquire(agentCtx(), { runId: null, leasePolicy: "ephemeral" });
    const prompt = `${"y".repeat(512 * 1024)}\n`;
    const r = await provider.exec(agentCtx(), lease, { ...shell("wc -c"), stdin: prompt });
    report("512 KiB prompt", { exitCode: r.exitCode, bytes: r.stdout.trim(), startFailure: r.startFailure });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.trim()).toBe(String(prompt.length));
  });

  it("runs two commands in a row on one lease, each with its own output and its own Secret", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const lease = await provider.acquire(agentCtx(), { runId: null, leasePolicy: "ephemeral" });
    const results = [];
    for (let run = 0; run < 3; run += 1) results.push(await provider.exec(agentCtx(), lease, shell(`echo command-${run}; exit ${run}`)));
    report("three commands on one lease", results.map((r) => ({ exitCode: r.exitCode, stdout: r.stdout, startFailure: r.startFailure })));
    expect(results.map((r) => r.stdout)).toEqual(["command-0\n", "command-1\n", "command-2\n"]);
    expect(results.map((r) => r.exitCode)).toEqual([0, 1, 2]);
  });

  it("reports what a long prompt does through the sandbox backend, which puts the prompt on one command line", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const context = agentCtx();
    const lease = await provider.acquire(context, { runId: null, leasePolicy: "ephemeral" });
    const backend = createSandboxBackend({ provider, ctx: context, lease });
    let out = "";
    const outcome = await backend.exec({ command: "wc", args: ["-c"], stdin: `${"z".repeat(200 * 1024)}\n`, cwd: "/workspace", env: {}, signal: new AbortController().signal, onStdout: async (chunk: string) => { out += chunk; }, onStderr: async () => {}, onSpawn: async () => {} });
    report("200 KiB prompt through the sandbox backend", { exitCode: outcome.exitCode, spawnError: outcome.spawnError, out: out.slice(0, 200) });
  });

  it.skipIf(tokenNoSecrets === "")("a Service Account with no permission on secrets reads as a clear start failure, and the Job is deleted", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const context = agentCtx({}, tokenNoSecrets);
    const lease = await provider.acquire(context, { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(context, lease, shell("echo must-not-run", { LIVE_SECRET: "forbidden-secret-value" }));
    report("403 start failure", { exitCode: r.exitCode, startFailure: r.startFailure });
    expect(r.startFailure).toContain("secrets: create, delete");
    expect(r.startFailure).toContain("403");
    expect(r.startFailure).not.toContain("forbidden-secret-value");
    expect(await jobStatus(lease.providerLeaseId)).toBe(404);
    const verdict = await provider.probe(context);
    report("403 probe panel", verdict);
    expect(verdict.ok).toBe(false);
  });

  it.skipIf(runtimeClass === "")("sets a runtimeClassName that exists, and the pod runs under it", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const context = agentCtx({ runtimeClassName: runtimeClass });
    const lease = await provider.acquire(context, { runId: null, leasePolicy: "ephemeral" });
    const running = provider.exec(context, lease, shell("sleep 4; echo ran"));
    const pod = await waitFor("a pod", async () => (await podsOfJob(lease.providerLeaseId)).items[0]);
    const r = await running;
    report("runtime class", { asked: runtimeClass, onPod: pod.spec.runtimeClassName, exitCode: r.exitCode });
    expect(pod.spec.runtimeClassName).toBe(runtimeClass);
    expect(r.exitCode).toBe(0);
  });

  it("reports what happens with a runtimeClassName the cluster does not have", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const context = agentCtx({ runtimeClassName: "no-such-class", startupBudgetSeconds: 15 });
    const lease = await provider.acquire(context, { runId: null, leasePolicy: "ephemeral" });
    const from = Date.now();
    const r = await provider.exec(context, lease, { ...shell("echo must-not-run"), timeoutMs: 1000 });
    report("missing runtime class", { ms: Date.now() - from, exitCode: r.exitCode, timedOut: r.timedOut, startFailure: r.startFailure, stdout: r.stdout });
    expect(r.exitCode).toBeNull();
  });
});

/**
 * A plugin can install the rules for a new pod after the pod starts. The test below measures that delay, so this
 * probe waits past it, and the result describes the policy.
 */
const POLICY_SETTLE_MS = 5000;

/** One node script run inside an agent's pod. Each target gets one line, `name=result`. */
const probeScript = (targets: Record<string, { host: string; port: number }>, settleMs: number): string => `
const net = require("node:net"), dns = require("node:dns").promises;
const tcp = ({ host, port }) => new Promise((done) => {
  const s = net.connect({ host, port, timeout: 5000 });
  s.once("connect", () => { s.destroy(); done("connected"); });
  s.once("timeout", () => { s.destroy(); done("timeout"); });
  s.once("error", (e) => done(e.code || e.message));
});
(async () => {
  await new Promise((resolve) => setTimeout(resolve, ${settleMs}));
  for (const [name, target] of Object.entries(${JSON.stringify(targets)})) console.log(name + "=" + (await tcp(target)));
  for (const host of ["kubernetes.default.svc.cluster.local", "registry.npmjs.org"]) {
    console.log("dns:" + host + "=" + (await dns.lookup(host).then((r) => r.address, (e) => e.code)));
  }
  const res = await fetch("https://registry.npmjs.org/is-number/7.0.0", { signal: AbortSignal.timeout(20000) }).then((r) => "HTTP " + r.status, (e) => (e.cause && e.cause.code) || e.name);
  console.log("https:registry.npmjs.org=" + res);
})();
`;

describe.skipIf(!enabled || (networkPolicy !== "applied" && networkPolicy !== "absent"))("agent network policy against a real cluster", () => {
  const provider = createKubernetesProvider();
  const applied = networkPolicy === "applied";

  it(`internal addresses are ${applied ? "blocked" : "open"}, and DNS and the public internet work`, { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    // Another agent's pod, with a listener, stays up while the probe runs.
    const serverLease = await provider.acquire(agentCtx(), { runId: null, leasePolicy: "ephemeral" });
    const server = provider.exec(agentCtx(), serverLease, shell(`node -e 'require("node:http").createServer((q,s)=>s.end("ok")).listen(8080); setTimeout(()=>process.exit(0),60000)'`));
    try {
      const peer = await waitFor("the peer pod", async () => (await podsOfJob(serverLease.providerLeaseId)).items.find((item) => item.status.phase === "Running" && item.status.podIP));
      // The listener needs a moment after the container starts. The peer's own start is not what this test measures.
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const targets = {
        "tcp:kubernetes.default.svc": { host: "kubernetes.default.svc.cluster.local", port: 443 },
        "tcp:api-service-ip": { host: "10.43.0.1", port: 443 },
        "tcp:metadata": { host: "169.254.169.254", port: 80 },
        "tcp:peer-pod": { host: peer.status.podIP!, port: 8080 },
        "tcp:node-api": { host: peer.status.hostIP!, port: 6443 },
        "tcp:node-kubelet": { host: peer.status.hostIP!, port: 10250 },
      };
      report("targets", targets);
      const lease = await provider.acquire(agentCtx(), { runId: null, leasePolicy: "ephemeral" });
      const r = await provider.exec(agentCtx(), lease, { ...shell(`node -`), stdin: probeScript(targets, POLICY_SETTLE_MS) });
      report(`network with the policy ${networkPolicy}`, r.stdout);
      expect(r.exitCode).toBe(0);
      const seen = linesOf(r.stdout);
      expect(seen["dns:kubernetes.default.svc.cluster.local"]).toBe("10.43.0.1");
      expect(seen["dns:registry.npmjs.org"]).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
      expect(seen["https:registry.npmjs.org"]).toBe("HTTP 200");
      if (applied) {
        for (const name of ["tcp:kubernetes.default.svc", "tcp:api-service-ip", "tcp:metadata", "tcp:peer-pod", "tcp:node-api", "tcp:node-kubelet"]) expect(seen[name], name).not.toBe("connected");
      } else {
        for (const name of ["tcp:kubernetes.default.svc", "tcp:api-service-ip", "tcp:peer-pod"]) expect(seen[name], name).toBe("connected");
      }
    } finally {
      await provider.destroy(agentCtx(), { providerLeaseId: serverLease.providerLeaseId, metadata: serverLease.metadata }).catch(() => undefined);
      await server.catch(() => undefined);
    }
  });

  it.skipIf(!applied)("measures how long after the pod starts the policy takes effect", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const script = `
const net = require("node:net"), started = Date.now();
const tcp = (host, port) => new Promise((done) => {
  const s = net.connect({ host, port, timeout: 1500 });
  s.once("connect", () => { s.destroy(); done("connected"); });
  s.once("timeout", () => { s.destroy(); done("timeout"); });
  s.once("error", (e) => done(e.code));
});
(async () => {
  let last = "";
  while (Date.now() - started < 8000) {
    const result = await tcp("10.43.0.1", 443);
    if (result !== last) console.log("t+" + (Date.now() - started) + "ms=" + result);
    last = result;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
})();
`;
    for (let run = 0; run < 3; run += 1) {
      const lease = await provider.acquire(agentCtx(), { runId: null, leasePolicy: "ephemeral" });
      const r = await provider.exec(agentCtx(), lease, { ...shell("node -"), stdin: script });
      report(`policy start delay, run ${run}`, r.stdout.trim().split("\n").join(" "));
      expect(r.exitCode).toBe(0);
      expect(r.stdout.trim().split("\n").at(-1)).not.toMatch(/=connected$/);
    }
  });

  it("a build works under the limits: node, npm, and npm install in /workspace as uid 1000", { timeout: JOB_TEST_TIMEOUT_MS }, async () => {
    const lease = await provider.acquire(agentCtx(), { runId: null, leasePolicy: "ephemeral" });
    const body = [
      `set -e`,
      `echo uid=$(id -u)`,
      `echo node=$(node --version)`,
      `echo npm=$(npm --version)`,
      `npm init -y >/dev/null`,
      `npm install --no-audit --no-fund is-number@7.0.0 2>&1 | tail -3`,
      `echo installed=$(node -p 'require("is-number")(5)')`,
      `echo npm_cache=$(du -sh "$HOME/.npm" | cut -f1)`,
      `echo workspace_owner=$(stat -c '%u:%g' node_modules)`,
    ].join("\n");
    const r = await provider.exec(agentCtx(), lease, shell(body));
    report(`build with the policy ${networkPolicy}`, { exitCode: r.exitCode, stdout: r.stdout, startFailure: r.startFailure });
    expect(r.exitCode).toBe(0);
    expect(linesOf(r.stdout)).toMatchObject({ uid: "1000", installed: "true", workspace_owner: "1000:1000" });
  });
});
