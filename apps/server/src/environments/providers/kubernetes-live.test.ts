import { connectCdp } from "../../services/cdp";
import { relayWsUrl } from "../../services/browser-launcher";
import type { Logger } from "../../log";
import type { ProviderContext, ProviderLease } from "../contract";
import { createKubernetesProvider } from "./kubernetes";

/**
 * A real cluster, over the real API. Skipped unless HOS_LIVE_KUBERNETES=1 and the cluster is named, the same
 * shape as `modal-live.test.ts`. Nothing in CI sets these.
 *
 *   HOS_LIVE_KUBERNETES=1
 *   HOS_LIVE_KUBE_API_URL=https://…        the API server, https only (a token on plain http is a leak)
 *   HOS_LIVE_KUBE_TOKEN=…                  a Service Account token with pods and secrets in the namespace
 *   HOS_LIVE_KUBE_NAMESPACE=…              where the pod is made
 *   HOS_LIVE_BROWSER_IMAGE=…               the image `scripts/build-browser-image.sh` built, default hindsight-browser:dev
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
