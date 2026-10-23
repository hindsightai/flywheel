import type { EnvironmentConfigField, SandboxProviderCapabilities, SandboxProviderKey } from "@hindsight-os/shared";
import type { Logger } from "../log";
import type { BrowserEndpoint, BrowserLaunchOptions } from "../services/browser-launcher";

/**
 * What the service hands a provider for one call. `credentials` is already resolved from the vault — a provider
 * never sees a key, never reads `process.env`, and never puts a value on a command line. `config` is the stored
 * config with its `{ secretKey }` values still in place, because a provider sometimes needs to know *which* key
 * was used (for a log line that names the key and not the value).
 *
 * Every field here is available **from the lease row alone**, which is the property the reaper depends on: a
 * `pending_cleanup` lease outlives its environment by design (`on delete set null`), so a context built by
 * joining to `environments` would be unbuildable for exactly the rows the reaper exists for. `acquire` snapshots
 * `name` and `config` onto the lease, the reaper re-resolves `credentials` from the snapshot's keys, and
 * `environmentId` is nullable because after the delete there is no id and nothing a teardown does needs one —
 * labels and tags are written at create time, not at destroy time.
 */
export interface ProviderContext {
  companyId: string;
  /** Null for a reaper context whose environment has been deleted, and for an unsaved draft being probed. */
  environmentId: string | null;
  name: string;
  config: Record<string, unknown>;
  credentials: Record<string, string>;
  log: Logger;
}

/** What `acquire` and `resume` return, and what the lease row stores. Nothing here is a credential. */
export interface ProviderLease {
  providerLeaseId: string;
  metadata: Record<string, unknown>;
  /** When the provider will reclaim this itself, if it will. The reaper uses it; nothing depends on it. */
  expiresAt: Date | null;
  /** Where commands run. Becomes the backend's `cwd`. */
  remoteCwd: string;
}

/** The subset of a lease a provider needs to act on one: never the row, so a reaper can rebuild it from a snapshot. */
export interface ProviderLeaseRef {
  providerLeaseId: string;
  metadata: Record<string, unknown>;
}

/**
 * One command, as a provider receives it. **No stream callbacks**: a provider returns buffered output and
 * `sandbox.ts` replays it through the backend's `onStdout`/`onStderr` once the call settles. This is a real
 * limitation, stated so nobody looks for streaming and concludes it was forgotten — Modal's `ContainerProcess`
 * streams, a Kubernetes Job's log does not, and the two adapters that need incremental output (`claude_local`,
 * `codex_local`) are `local`-only in P4a anyway. P4b, which makes those adapters sandbox-capable, is where
 * streaming exec belongs.
 *
 * `command` is always `sh` and `args` always `["-c", script]`: the backend builds one self-contained script with
 * `buildRemoteScript`, so a provider needs no opinion about quoting, `cd`, environment assignment or here-documents.
 * `cwd` and `env` are passed **as well**, unchanged, for a provider whose API sets them natively (Modal's
 * `workdir`, a Kubernetes container's `workingDir`); the script sets them too, so a provider that ignores both
 * fields is still correct.
 */
export interface ProviderExecRequest {
  command: string;
  args: string[];
  /**
   * Always null in P4a. The script carries the command's stdin as a quoted here-document, which is the only form
   * that works for a provider with no stdin channel (a Kubernetes Job has none). The field stays in the contract
   * because it is the provider-facing shape, and a provider that one day streams will be handed the real thing
   * here rather than having to parse it back out of a script.
   */
  stdin: string | null;
  cwd: string;
  env: Record<string, string>;
  timeoutMs?: number | undefined;
  signal: AbortSignal;
}

export interface ProviderExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The provider could not run anything at all. The backend turns this into `spawnError`, never a throw. */
  startFailure: string | null;
}

export interface ProviderProbe {
  ok: boolean;
  /** Verbatim, for the "What the provider said" disclosure. The provider composes no operator sentence. */
  message: string;
}

export type LeasePolicy = "ephemeral" | "reusable";

export interface SandboxProviderModule {
  key: SandboxProviderKey;
  displayName: string;
  description: string;
  capabilities: SandboxProviderCapabilities;
  configFields: EnvironmentConfigField[];
  /**
   * What `destroy` does when the thing is already gone, declared because the reaper branches on it and because
   * the honest answer is not the same for every provider. `"resolves"`: the provider can tell (Kubernetes gets a
   * 404) and the reaper marks the row `released` on the first attempt. `"throws"`: the provider cannot tell a
   * missing sandbox from a failed call (Modal), so it does not guess and the reaper retries to `cleanupAttempts`.
   * Not in the eight `capabilities` booleans: those are about what the operator can be offered, this is about
   * how a teardown failure is read.
   */
  destroyOnMissing: "resolves" | "throws";
  /** Pure, synchronous, offline. Called on create, on patch and before every probe. */
  validateConfig(config: Record<string, unknown>): { ok: true } | { ok: false; errors: string[] };
  probe(ctx: ProviderContext): Promise<ProviderProbe>;
  acquire(ctx: ProviderContext, input: { runId: string | null; leasePolicy: LeasePolicy }): Promise<ProviderLease>;
  /**
   * Present if and only if `capabilities.reusableLeases`, and it must be able to **answer null** — not merely be
   * callable. In P4a only the fake provider implements it: neither real provider can prove a sandbox is still
   * alive with the APIs it has, and a `resume` that cannot return null hands every later run a dead handle.
   * See the `reusableLeases` decision.
   */
  resume?(ctx: ProviderContext, providerLeaseId: string): Promise<ProviderLease | null>;
  /** End of a run. A reusable lease is detached; an ephemeral one is destroyed. */
  release(ctx: ProviderContext, lease: ProviderLeaseRef & { leasePolicy: LeasePolicy }): Promise<void>;
  /**
   * Unconditional teardown, used by the reaper and by a probe. **Idempotent**: calling it twice must never make
   * things worse. Whether it *resolves* on something already gone is the provider's own honest answer and is
   * documented per provider, because it is not the same answer twice: Kubernetes returns a 404 and resolves;
   * Modal gives no documented way to tell "already terminated" from "the call failed", so it throws rather than
   * guess, and `cleanupAttempts` is the backstop — five cheap calls, then a `failed` row carrying the provider's
   * own words where the operator can read them. A provider that swallowed an error it could not classify would
   * be reporting a sandbox as torn down while it was still billing.
   *
   * A lease whose `metadata.kind === "browser"` came from `launchBrowser`, not `acquire`, and a provider that
   * declares `browser` must tear that down here too: the reaper reaches a browser's pod through the same call
   * it reaches a run's sandbox through, with nothing but the lease row to go on.
   */
  destroy(ctx: ProviderContext, lease: ProviderLeaseRef): Promise<void>;
  exec(ctx: ProviderContext, lease: ProviderLeaseRef, request: ProviderExecRequest): Promise<ProviderExecResult>;
  /**
   * Present if and only if `capabilities.browser` (D2). Starts a browser where this provider runs things and
   * answers where its DevTools socket is reachable from here, plus the lease that names what to destroy: the
   * service records that lease so a browser nobody closed is reaped like a run's sandbox. The endpoint's
   * `launcher` is `"sandbox"` whatever the provider did underneath.
   */
  launchBrowser?(ctx: ProviderContext, input: BrowserLaunchOptions): Promise<{ endpoint: BrowserEndpoint; lease: ProviderLease }>;
  /**
   * Optional, and only meaningful with `capabilities.browser` (D5): keep warm browsers ready for this environment
   * so a launch takes a second rather than a scheduling round and an image pull. Called on the `browser-pools`
   * phase for every enabled sandbox environment whose config asks for a pool; it tops the pool up to the size
   * asked for and answers how many it made. What a "warm browser" is — a pod, a container, a VM — is the
   * provider's business; `launchBrowser` is what claims one, and falls back to making one when none is free.
   */
  ensureBrowserPool?(ctx: ProviderContext): Promise<{ created: number }>;
}
