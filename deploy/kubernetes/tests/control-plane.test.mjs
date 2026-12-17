import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseAllDocuments } from "yaml";

function render(chart, ...options) {
  const dir = fileURLToPath(new URL(`../${chart}/`, import.meta.url));
  const yaml = execFileSync("helm", ["template", "sample", dir, ...options], { encoding: "utf8" });
  return parseAllDocuments(yaml).map(doc => doc.toJS()).filter(Boolean);
}

test("control plane defaults to external dependencies and a private gateway", () => {
  const resources = render("control-plane");
  assert.ok(!resources.some(r => ["Ingress", "StatefulSet"].includes(r.kind)));
  const hook = resources.find(r => r.kind === "Job");
  assert.equal(hook.metadata.annotations["helm.sh/hook"], "pre-install,pre-upgrade");
});

test("placement values reach all pods, including migration, relay and bundled dependencies", () => {
  const tolerations = [{ key: "kubernetes.io/arch", operator: "Equal", value: "arm64", effect: "NoSchedule" }];
  const options = ["--set-json", `tolerations=${JSON.stringify(tolerations)}`, "--set-json", 'nodeSelector={"kubernetes.io/arch":"arm64"}'];
  const resources = [...render("control-plane", ...options, "--set", "browser.enabled=true,spreadWorkersAcrossNodes=true"), ...render("dependencies", ...options)];
  const pods = resources.filter(r => ["Job", "Deployment", "StatefulSet"].includes(r.kind));
  assert.equal(pods.length, 9);
  for (const resource of pods) {
    const spec = resource.spec.template.spec;
    assert.deepEqual(spec.tolerations, tolerations, resource.metadata.name);
    assert.deepEqual(spec.nodeSelector, { "kubernetes.io/arch": "arm64" }, resource.metadata.name);
    if (resource.metadata.name === "sample-worker") {
      assert.deepEqual(spec.topologySpreadConstraints[0].matchLabelKeys, ["pod-template-hash"]);
      assert.equal(spec.topologySpreadConstraints[0].nodeTaintsPolicy, "Honor");
    } else {
      assert.equal(spec.topologySpreadConstraints, undefined);
    }
  }
});

test("server roles trust only the selected CA bundle and leave service account tokens unmounted", () => {
  for (const [setting, source, field] of [["configMapName", "configMap", "name"], ["secretName", "secret", "secretName"]]) {
    const resources = render("control-plane", "--set", `extraCA.${setting}=private-pki,extraCA.key=trust.pem`);
    for (const role of ["api", "scheduler", "worker", "migrate"]) {
      const pod = resources.find(r => r.spec?.template && r.metadata.name === `sample-${role}`).spec.template.spec;
      assert.equal(pod.automountServiceAccountToken, false);
      const volume = pod.volumes.find(v => v.name === "extra-ca");
      assert.deepEqual(volume[source], { [field]: "private-pki", items: [{ key: "trust.pem", path: "ca.pem" }] });
      const container = pod.containers[0];
      const mount = container.volumeMounts.find(v => v.name === volume.name);
      assert.equal(mount.readOnly, true);
      assert.equal(container.env.find(e => e.name === "NODE_EXTRA_CA_CERTS").value, mount.mountPath + "/ca.pem");
    }
  }
});

test("TLS ingress routes the configured public host and all paths to the gateway", () => {
  const host = "flywheel.example.org";
  const resources = render("control-plane", "--set", `publicUrl=https://${host},ingress.enabled=true,ingress.className=nginx,ingress.tlsSecret=flywheel-tls`);
  const ingress = resources.find(r => r.kind === "Ingress").spec;
  assert.equal(ingress.ingressClassName, "nginx");
  assert.deepEqual(ingress.tls, [{ hosts: [host], secretName: "flywheel-tls" }]);
  const [rule] = ingress.rules;
  assert.equal(rule.host, host);
  assert.deepEqual(rule.http.paths, [{ path: "/", pathType: "Prefix", backend: { service: { name: "sample-gateway", port: { number: 8080 } } } }]);
});

test("dependency releases create independently selectable, durable, private services", () => {
  for (const component of ["postgres", "hindsight"]) {
    const other = component === "postgres" ? "hindsight" : "postgres";
    const docs = render("dependencies", "--set", `${other}.enabled=false,${component}.storageClassName=fast`);
    const [state] = docs.filter(r => r.kind === "StatefulSet");
    assert.equal(state.metadata.name, `sample-${component}`);
    assert.equal(state.spec.replicas, 1);
    const claim = state.spec.volumeClaimTemplates[0];
    assert.equal(claim.spec.storageClassName, "fast");
    const container = state.spec.template.spec.containers[0];
    assert.equal(container.volumeMounts[0].name, claim.metadata.name);
    assert.ok(container.readinessProbe);
    const service = docs.find(r => r.kind === "Service");
    assert.equal(service.metadata.name, state.spec.serviceName);
    assert.deepEqual(service.spec.selector, state.spec.selector.matchLabels);
    assert.equal(service.spec.clusterIP, "None");
    assert.ok(!docs.some(r => r.metadata.name === `sample-${other}`));
    assert.ok(!docs.some(r => r.kind === "Secret"));
  }
});

test("the paired releases share service addresses and allow the pre-install migration pod to connect", () => {
  const docs = render("dependencies", "--set", "controlPlaneRelease=sample");
  const app = render("control-plane", "--set", "memoryUrl=http://sample-hindsight:8888");
  const job = app.find(r => r.kind === "Job");
  const pod = job.spec.template;
  const secretRef = pod.spec.containers[0].envFrom[0].secretRef;
  assert.equal(secretRef.name, "flywheel-runtime");
  const [policy] = docs.filter(r => r.kind === "NetworkPolicy" && r.metadata.name.endsWith("-postgres"));
  const match = policy.spec.ingress[0].from[0].podSelector;
  for (const [key, value] of Object.entries(match.matchLabels)) assert.equal(pod.metadata.labels[key], value);
  for (const { key, values } of match.matchExpressions) assert.ok(values.includes(pod.metadata.labels[key]));
  const service = docs.find(r => r.kind === "Service" && r.metadata.name.endsWith("-hindsight"));
  const memory = pod.spec.containers[0].env.find(e => e.name === "FLYWHEEL_HINDSIGHT_URL");
  assert.equal(memory.value, `http://${service.metadata.name}:${service.spec.ports[0].port}`);
});
