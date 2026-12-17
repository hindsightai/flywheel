// Exercise two distinct API pods in a disposable deployment, including an API restart during a run.
// Usage: KUBECONFIG=... node scripts/verify-kubernetes.mjs <disposable-namespace> <helm-release>
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { prepareBrowserRollout } from "./lib/verify-browser-rollout.mjs";
import { until, verifyTwoApis } from "./lib/verify-two-apis.mjs";

const [namespace, release] = process.argv.slice(2);
const dnsLabel = /^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/;
if (!dnsLabel.test(namespace ?? "") || !dnsLabel.test(release ?? "")) throw new Error("Supply the disposable namespace and Helm release.");
const kubectl = (...args) => execFileSync("kubectl", ["--namespace", namespace, ...args], {
  encoding: "utf8", maxBuffer: 4_000_000, timeout: 180_000,
});
const waitForRollout = resource => new Promise((resolve, reject) => {
  execFile("kubectl", ["--namespace", namespace, "rollout", "status", resource, "--timeout=120s"], error => {
    if (error) reject(error);
    else resolve();
  });
});
const forwards = new Set();

async function forward(name, portNumber = 4800) {
  const child = spawn("kubectl", ["--namespace", namespace, "port-forward", "--address", "127.0.0.1", name, ":" + portNumber],
    { stdio: ["ignore", "pipe", "pipe"] });
  forwards.add(child);
  const port = await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error("Timeout opening port-forward for " + name)), 30_000);
    let output = "";
    child.stdout.on("data", chunk => {
      output += chunk;
      const port = /Forwarding from 127\.0\.0\.1:(\d+)/.exec(output)?.[1];
      if (port) { clearTimeout(deadline); resolve(port); }
    });
    child.on("error", error => { clearTimeout(deadline); reject(error); });
    child.on("exit", code => { clearTimeout(deadline); forwards.delete(child); reject(new Error("Port-forward exited: " + code)); });
    child.stderr.on("data", () => {});
  });
  return "http://127.0.0.1:" + port;
}

try {
  assert.equal(JSON.parse(kubectl("get", "namespace", namespace, "-o", "json")).metadata.labels["flywheel/disposable"], "true",
    "The namespace must be explicitly labelled flywheel/disposable=true");
  const selector = "app.kubernetes.io/instance=" + release + ",app.kubernetes.io/component=api";
  const pods = () => JSON.parse(kubectl("get", "pods", "-l", selector, "-o", "json")).items.filter(p =>
    !p.metadata.deletionTimestamp && p.status.conditions?.some(c => c.type === "Ready" && c.status === "True"));
  const [a, b] = pods();
  assert.ok(a && b, "Two Ready API pods are required");
  for (const pod of [a, b]) {
    const container = pod.spec.containers.find(c => c.name === "api");
    assert.ok(container?.env.some(e => e.name === "FLYWHEEL_FAKE_ADAPTER" && e.value === "1"), "Use the smokeMode test release");
  }
  const gateway = await forward("svc/" + release + "-gateway", 8080);
  const access = process.env.FLYWHEEL_ACCESS_TOKEN;
  assert.ok(access, "Supply the disposable instance access token");
  const companiesPath = "/api/v1/companies";
  assert.equal((await fetch(gateway + companiesPath)).status, 401);
  const admission = await fetch(gateway + "/?token=" + encodeURIComponent(access), { redirect: "manual" });
  assert.equal(admission.status, 303);
  const cookie = admission.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const headers = { cookie };
  assert.equal((await fetch(gateway + companiesPath, { headers })).status, 200);
  const home = await fetch(gateway + "/", { headers });
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type") ?? "", /text\/html/);
  assert.match(new URL(home.url).pathname, /\/c\/[^/]+/);
  console.log("The gateway authenticated the web session and opened its organization.");
  const workers = "deployment/" + release + "-worker";
  const originalReplicaCount = Number(kubectl("get", workers, "-o", "jsonpath={.spec.replicas}"));
  assert.equal(originalReplicaCount, 1, "Install the disposable release with replicas.worker=1");
  const endpoints = await Promise.all([forward("pod/" + a.metadata.name), forward("pod/" + b.metadata.name)]);
  const browserEnabled = a.spec.containers.find(c => c.name === "api").env.some(e => e.name === "FLYWHEEL_BROWSER_RELAY_URL");
  const checkBrowser = browserEnabled ? await prepareBrowserRollout(...endpoints) : undefined;
  const multiNode = process.env.FLYWHEEL_VERIFY_MULTINODE === "1";
  const verifyPlacement = () => {
    const workerPods = JSON.parse(kubectl("get", "pods", "-l",
      "app.kubernetes.io/instance=" + release + ",app.kubernetes.io/component=worker", "-o", "json")).items;
    const active = workerPods.filter(p => !p.metadata.deletionTimestamp);
    assert.equal(active.length, 2, "Expected both replacement workers");
    assert.equal(new Set(active.map(p => p.spec.nodeName)).size, 2, "Workers must run on separate nodes");
  };
  await verifyTwoApis(...endpoints, async () => {
    kubectl("delete", "pod", a.metadata.name, "--wait=false");
    const replacement = await until("a replacement API pod", () => pods().find(p => p.metadata.uid !== a.metadata.uid && p.metadata.uid !== b.metadata.uid));
    const address = await forward("pod/" + replacement.metadata.name);
    if (checkBrowser) await checkBrowser(address);
    return address;
  }, async () => {
    kubectl("scale", workers, "--replicas=2");
    await waitForRollout(workers);
    if (multiNode) verifyPlacement();
  });
  if (multiNode) {
    kubectl("rollout", "restart", workers);
    await waitForRollout(workers);
    verifyPlacement();
    console.log("Workers are on separate Kubernetes nodes after scaling and rolling restart.");
  }
} finally {
  for (const child of forwards) child.kill("SIGTERM");
}
