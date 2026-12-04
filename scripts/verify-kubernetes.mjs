// Exercise two distinct API pods in a disposable deployment, including an API restart during a run.
// Usage: KUBECONFIG=... node scripts/verify-kubernetes.mjs <disposable-namespace> <helm-release>
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { until, verifyTwoApis } from "./lib/verify-two-apis.mjs";

const [namespace, release] = process.argv.slice(2);
const dnsLabel = /^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/;
if (!dnsLabel.test(namespace ?? "") || !dnsLabel.test(release ?? "")) throw new Error("Supply the disposable namespace and Helm release.");
const kubectl = (...args) => execFileSync("kubectl", ["--namespace", namespace, ...args], {
  encoding: "utf8", maxBuffer: 4_000_000, timeout: 180_000,
});
const forwards = new Set();

async function forward(name) {
  const child = spawn("kubectl", ["--namespace", namespace, "port-forward", "--address", "127.0.0.1", "pod/" + name, ":4800"],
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
  assert.equal(JSON.parse(kubectl("get", "namespace", namespace, "-o", "json")).metadata.labels["hindsight-os/disposable"], "true",
    "The namespace must be explicitly labelled hindsight-os/disposable=true");
  const selector = "app.kubernetes.io/instance=" + release + ",app.kubernetes.io/component=api";
  const pods = () => JSON.parse(kubectl("get", "pods", "-l", selector, "-o", "json")).items.filter(p =>
    !p.metadata.deletionTimestamp && p.status.conditions?.some(c => c.type === "Ready" && c.status === "True"));
  const [a, b] = pods();
  assert.ok(a && b, "Two Ready API pods are required");
  for (const pod of [a, b]) {
    const container = pod.spec.containers.find(c => c.name === "api");
    assert.ok(container?.env.some(e => e.name === "HOS_FAKE_ADAPTER" && e.value === "1"), "Use the smokeMode test release");
  }
  const workers = "deployment/" + release + "-worker";
  const originalReplicaCount = Number(kubectl("get", workers, "-o", "jsonpath={.spec.replicas}"));
  assert.equal(originalReplicaCount, 1, "Install the disposable release with replicas.worker=1");
  const endpoints = await Promise.all([forward(a.metadata.name), forward(b.metadata.name)]);
  await verifyTwoApis(...endpoints, async () => {
    kubectl("delete", "pod", a.metadata.name, "--wait=false");
    const replacement = await until("a replacement API pod", () => pods().find(p => p.metadata.uid !== a.metadata.uid && p.metadata.uid !== b.metadata.uid));
    return forward(replacement.metadata.name);
  }, () => {
    kubectl("scale", workers, "--replicas=2");
    kubectl("rollout", "status", workers, "--timeout=120s");
  });
} finally {
  for (const child of forwards) child.kill("SIGTERM");
}
