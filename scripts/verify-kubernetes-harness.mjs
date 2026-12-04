import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const [namespace, release] = process.argv.slice(2);
const label = /^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/;
assert.ok(label.test(namespace ?? "") && label.test(release ?? ""), "Supply disposable namespace and release");
const kubectl = (args, input) => execFileSync("kubectl", ["--namespace", namespace, ...args], { input, encoding: "utf8", timeout: 120_000 });
assert.equal(JSON.parse(kubectl(["get", "namespace", namespace, "-o", "json"])).metadata.labels["hindsight-os/disposable"], "true");
const selector = "app.kubernetes.io/instance=" + release + ",app.kubernetes.io/component=worker";
const pods = JSON.parse(kubectl(["get", "pods", "-l", selector, "-o", "json"])).items.filter(pod =>
  !pod.metadata.deletionTimestamp && pod.status.conditions.some(c => c.type === "Ready" && c.status === "True"));
assert.ok(pods.length >= 2, "Two Ready workers must mount the same instance volume");
const fixture = readFileSync(new URL("./lib/verify-worker-resume.mjs", import.meta.url));
const run = (pod, ...args) => JSON.parse(kubectl(["exec", "-i", pod.metadata.name, "--", "node", "--input-type=module", "-", ...args], fixture));
const first = run(pods[0]);
const next = run(pods[1], first.root, first.thread);
assert.equal(next.thread, first.thread);
console.log("Codex resumed across " + pods[0].metadata.name + " and " + pods[1].metadata.name + " with the original conversation.");
