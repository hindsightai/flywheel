// Exercise two distinct API pods in a disposable deployment, including an API restart during a run.
// Usage: KUBECONFIG=... node scripts/verify-kubernetes.mjs <disposable-namespace> <helm-release>
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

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

async function until(label, probe, timeout = 120_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await sleep(500);
  }
  throw new Error("Timed out waiting for " + label);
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
  const endpoints = await Promise.all([forward(a.metadata.name), forward(b.metadata.name)]);
  const headers = process.env.HOS_ACCESS_TOKEN ? { "x-hos-access-token": process.env.HOS_ACCESS_TOKEN } : {};
  async function json(host, path, body) {
    const response = await fetch(host + "/api/v1" + path, {
      method: body === undefined ? "GET" : "POST", headers: { ...headers, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(path + " returned " + response.status + ": " + (await response.text()).slice(0, 350));
    return response.json();
  }
  const [first, second] = endpoints;
  const company = await json(first, "/companies", { name: "Cluster verification", slug: "verify-" + randomUUID().slice(0, 8) });
  const base = "/companies/" + company.id;
  const file = new FormData();
  file.set("as", "deliverable");
  file.set("file", new Blob(["0123456789"], { type: "video/mp4" }), "range-test.mp4");
  const upload = await fetch(first + "/api/v1" + base + "/assets", { method: "POST", headers, body: file });
  assert.equal(upload.status, 201);
  const { id: assetId } = await upload.json();
  const chunk = await fetch(second + "/api/v1/assets/" + assetId + "/content", { headers: { ...headers, range: "bytes=3-5" } });
  assert.equal(chunk.status, 206);
  assert.equal(await chunk.text(), "345");
  console.log("Cross-pod asset byte range verified.");
  const agent = await json(first, base + "/agents", { role: "general", name: "Deployment verifier", harness: { kind: "fake", config: { sleepMs: 180000 } } });
  const task = await json(first, base + "/tasks", { title: "Exercise cancellation", assignee: { kind: "agent", id: agent.id } });
  const runs = () => json(second, base + "/tasks/" + task.id + "/runs");
  const run = await until("a worker process to start", async () => (await runs()).items.find(r => r.status === "running" && r.processStartedAt));
  kubectl("delete", "pod", a.metadata.name, "--wait=false");
  await until("a replacement API pod", () => pods().find(p => p.metadata.uid !== a.metadata.uid && p.metadata.uid !== b.metadata.uid));
  const after = await runs();
  assert.deepEqual(after.items.map(r => [r.id, r.status]), [[run.id, "running"]]);
  await json(second, base + "/runs/" + run.id + "/cancel", {});
  await until("the cancellation on the worker", async () => (await runs()).items.find(r => r.id === run.id && r.status === "cancelled"));
  console.log("API replacement preserved the active run; cancellation through the surviving API reached its worker.");
  const next = await json(second, base + "/agents", { role: "general", name: "Completion verifier", harness: { kind: "fake", config: { markDone: true } } });
  const assigned = await json(second, base + "/tasks", { title: "Complete after rollout", assignee: { kind: "agent", id: next.id } });
  await until("a completed run after rollout", async () => (await json(second, base + "/tasks/" + assigned.id + "/runs")).items.some(r => r.status === "completed"));
  console.log("A second task completed after the rollout. Test organization: " + company.id);
} finally {
  for (const child of forwards) child.kill("SIGTERM");
}
