import type { Logger } from "../../../src/log";
import type { ProviderContext } from "../../../src/environments/contract";
import { createModalProvider } from "../../../src/environments/providers/modal";
import { createModalTransport } from "../../../src/environments/providers/modal-transport";
import { sanitize } from "../../../src/environments/providers/redact";

/**
 * The real Modal, over the real SDK. Skipped unless FLYWHEEL_LIVE_MODAL=1 and both halves of a token are exported,
 * the same shape as `apps/server/test/routes/claude-live.test.ts`. Nothing in CI sets these.
 *
 * This is the only test in P4a that costs money. Each sandbox it makes has a 120 s ceiling (`sandboxTimeoutMs`
 * below, which is Modal's own backstop) and is terminated in an `afterEach` whether the test passed or not, so a
 * failing run cannot leave one burning. Every lease id is recorded **before** anything is done with it, which is
 * the property that makes that true: a `release` that throws, an `exec` that hangs past its timeout and an
 * assertion that fails all leave the id in `leases`, and the hook still terminates it. The one case no code here
 * can hold an id for is an `acquire` that throws after Modal has already made the sandbox, and the 120 s ceiling
 * is what bounds that.
 *
 * `afterEach` and `describe.skipIf` are globals here — `apps/server/vitest.config.ts` sets `globals: true` and no
 * test file in this package imports from `"vitest"`. The hook is nonetheless the only thing standing between a
 * failed run and a sandbox that keeps billing, so it is the first thing to read in this file.
 */

/** Finding 13, the same reason as `modal.test.ts`: a local logger, because `silentLog` pulls the database harness in. */
const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

const tokenId = process.env.MODAL_TOKEN_ID ?? "";
const tokenSecret = process.env.MODAL_TOKEN_SECRET ?? "";
const enabled = process.env.FLYWHEEL_LIVE_MODAL === "1" && tokenId !== "" && tokenSecret !== "";
if (!enabled) console.log("modal-live.test.ts: set FLYWHEEL_LIVE_MODAL=1 with MODAL_TOKEN_ID and MODAL_TOKEN_SECRET to run the live Modal provider test");

const APP = "flywheel-live-test";

/**
 * A provider context built by hand, exactly as the service would build one: the config holds the two vault
 * **keys** and the resolved values arrive separately in `credentials`, which is the only path the provider reads
 * a token through.
 *
 * One honesty note, because it would otherwise look like this file proves more than it does. `modal@0.11.1`
 * reads `MODAL_TOKEN_ID`, `MODAL_TOKEN_SECRET` and `MODAL_ENVIRONMENT` from `process.env` itself
 * (`dist/index.js:74119-74129`), and the operator exports all of them to run this file — so a live pass is not
 * evidence that the config → credentials → transport plumbing carried them. The test that proves that is
 * `modal.test.ts`, against the fake transport, where no environment variable exists. What this file proves is
 * that the calls the provider makes are the calls Modal accepts.
 */
const ctx = (over: Record<string, unknown> = {}): ProviderContext => ({
  companyId: "11111111-1111-7111-8111-111111111111",
  environmentId: "22222222-2222-7222-8222-222222222222",
  name: "Modal (live)",
  config: {
    appName: APP,
    image: "node:24",
    tokenId: { secretKey: "MODAL_TOKEN_ID" },
    tokenSecret: { secretKey: "MODAL_TOKEN_SECRET" },
    workdir: "/workspace",
    sandboxTimeoutMs: 120_000,
    execTimeoutMs: 60_000,
    ...(process.env.MODAL_ENVIRONMENT ? { environment: process.env.MODAL_ENVIRONMENT } : {}),
    ...over,
  },
  credentials: { MODAL_TOKEN_ID: tokenId, MODAL_TOKEN_SECRET: tokenSecret },
  log: silentLog,
});

describe.skipIf(!enabled)("modal provider against a real account", () => {
  const provider = createModalProvider({ transport: createModalTransport() });
  const leases: string[] = [];

  afterEach(async () => {
    // Terminate everything this file made, pass or fail. A leaked sandbox is a bill. The errors are swallowed on
    // purpose: `destroy` declares `destroyOnMissing: "throws"`, so a sandbox this file already released throws
    // here, and that is the expected case rather than a second failure to report.
    for (const id of leases.splice(0)) await provider.destroy(ctx(), { providerLeaseId: id, metadata: {} }).catch(() => undefined);
  }, 60_000);

  it("probes green and says so in the provider's own words", { timeout: 120_000 }, async () => {
    // `probe` makes its own sandbox and terminates it in its own `finally`, so there is no id for `leases` here.
    const probe = await provider.probe(ctx());
    expect(probe.ok, probe.message).toBe(true);
  });

  it("acquires a sandbox, runs node, and gets the version back on stdout", { timeout: 120_000 }, async () => {
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    leases.push(lease.providerLeaseId);
    expect(lease.providerLeaseId, `modal returned a sandbox id this test did not expect: ${lease.providerLeaseId}`).toMatch(/^sb-/);
    const r = await provider.exec(ctx(), lease, { command: "node", args: ["-v"], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 60_000, signal: new AbortController().signal });
    expect(r.startFailure).toBeNull();
    expect(r.exitCode).toBe(0);
    expect(r.stdout.trim()).toMatch(/^v\d+\./);
  });

  it("carries the run's environment into the command and keeps stdin and stderr apart", { timeout: 120_000 }, async () => {
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    leases.push(lease.providerLeaseId);
    const r = await provider.exec(ctx(), lease, {
      command: "sh",
      args: ["-c", 'printf "%s" "$FLYWHEEL_PROBE"; printf oops 1>&2; cat'],
      stdin: "piped",
      cwd: "/workspace",
      env: { FLYWHEEL_PROBE: "carried" },
      timeoutMs: 60_000,
      signal: new AbortController().signal,
    });
    // The trailing newline is the here-document's and is asserted rather than trimmed away: `buildRemoteScript`
    // terminates a stdin payload that does not end in one, so `cat` writes "piped\n" and that is the real shape
    // of what a provider hands back. Trimming it would hide a day when it stops arriving.
    expect(r.stdout).toBe("carriedpiped\n");
    expect(r.stderr).toBe("oops");
  });

  /**
   * The test that earns `reusableLeases: false`, and the one that gives P4b the facts it needs to change it.
   *
   * There is no `resume` to check, deliberately: `fromId` makes no network call, so nothing in the fake suite
   * can prove a sandbox is gone and nothing in the real one could be checked against it. What *can* be proved
   * against a real account is that `release` actually releases — a command against a released sandbox must come
   * back as a start failure and not as a quiet success. If it ever comes back as a success, release is a no-op
   * and every "ephemeral" lease is a sandbox still running, which is a bill.
   *
   * Two sentences are recorded rather than asserted, because this plan does not invent what Modal says. The
   * first is what a command against a released sandbox comes back with. The second is what `terminate` does to a
   * sandbox that is already terminated — the exact question behind `destroyOnMissing: "throws"`, which the
   * provider declares because it cannot tell "already gone" from "the call failed". It costs one extra call and
   * no sandbox, and it is the fact P4b needs to either keep that declaration or turn it into `"resolves"`.
   */
  it("a released sandbox is really released: a command against it is a start failure, not a silent success", { timeout: 120_000 }, async () => {
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    // Recorded before the release, not after: a `release` that threw would otherwise leave a sandbox running
    // with nothing holding its id.
    leases.push(lease.providerLeaseId);
    await provider.release(ctx(), { providerLeaseId: lease.providerLeaseId, metadata: {}, leasePolicy: "ephemeral" });

    const r = await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 30_000, signal: new AbortController().signal });
    // Printed before the assertions so the sentence is captured even on a run that then goes red. `startFailure`
    // has already been through `sanitize`; the raw `destroy` error has not, because `destroy` rethrows whatever
    // the SDK gave it, so this file puts it through the same function before printing a word of it.
    const safe = (value: string): string => sanitize(value, { MODAL_TOKEN_ID: tokenId, MODAL_TOKEN_SECRET: tokenSecret });
    console.log(`modal says this about a command against a released sandbox: ${JSON.stringify(r.startFailure)} (exitCode ${r.exitCode}, stdout ${JSON.stringify(r.stdout)}, stderr ${JSON.stringify(r.stderr)})`);
    try {
      await provider.destroy(ctx(), { providerLeaseId: lease.providerLeaseId, metadata: {} });
      console.log('modal says this about terminating an already-terminated sandbox: nothing — the call resolved, so `destroyOnMissing` could be "resolves" rather than "throws"');
    } catch (err) {
      console.log(`modal says this about terminating an already-terminated sandbox: ${JSON.stringify(safe(err instanceof Error ? err.message : String(err)))}`);
    }

    expect(r.startFailure, "a terminated sandbox answered a command, so `release` released nothing").not.toBeNull();
    expect(r.startFailure).not.toBe("");
  });
});
