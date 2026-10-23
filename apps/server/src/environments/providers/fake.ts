import type { EnvironmentConfigField, SandboxProviderCapabilities } from "@hindsight-os/shared";
import type { BrowserEndpoint, BrowserLaunchOptions } from "../../services/browser-launcher";
import type { LeasePolicy, ProviderContext, ProviderExecRequest, ProviderExecResult, ProviderLease, ProviderLeaseRef, ProviderProbe, SandboxProviderModule } from "../contract";

/**
 * A sandbox provider that makes nothing anywhere. It exists for the same reason the fake harness does: the
 * Playwright flow and the server suite need a provider whose every call is in this process, and a provider that
 * is registered only when asked for is honest in a way that "always listed, always unsupported" is not.
 *
 * The labels and sentences below are this provider's **own field vocabulary**, which is the one declared
 * exemption from "every operator-facing sentence lives in en.json". The bound on that exemption is tested:
 * `providers.test.ts` refuses any provider string that names a run, a task, an agent, a company or a time.
 */

/** The vault key a pasted value for `token` is stored under. Derived from the provider and the field, never typed. */
export const FAKE_TOKEN_KEY = "FAKE_TOKEN";

/**
 * Two fields, and the second is load-bearing rather than decorative: `normalizeConfig` drops a key no field
 * declares, so without `reuseLease` the reusable-lease tests would set it, have it silently removed, and assert
 * against a policy that was never applied.
 */
export const FAKE_CONFIG_FIELDS: EnvironmentConfigField[] = [
  { key: "token", label: "Token", kind: "secret", required: true, derivedSecretKey: FAKE_TOKEN_KEY, hint: "Any value will do; nothing here leaves this process." },
  { key: "reuseLease", label: "Keep the sandbox between commands", kind: "boolean", required: false, hint: "Hold one sandbox open instead of making a new one each time." },
  // Load-bearing for the same reason as `reuseLease`: the `browser-pools` phase reads this key off the stored
  // config, and `normalizeConfig` would drop it from a create that set it if no field declared it.
  { key: "browserPoolSize", label: "Warm browsers", kind: "number", required: false, hint: "How many pretend browsers to keep ready; nothing is made." },
];

const FAKE_CAPABILITIES: SandboxProviderCapabilities = {
  savedProbe: true,
  unsavedProbe: true,
  runExecution: true,
  reusableLeases: false,
  interactiveSetup: false,
  templateCapture: false,
  templateDelete: false,
  loginTerminal: false,
  // True, so the service's sandbox arm has a provider to be tested against; `launchBrowser` makes nothing.
  browser: true,
};

/** Where a fake sandbox pretends its commands run. A remote path, so a caller that resolves it locally is caught. */
export const FAKE_REMOTE_CWD = "/workspace";

export interface FakeAcquireRecord {
  companyId: string;
  environmentId: string | null;
  runId: string | null;
  leasePolicy: LeasePolicy;
  credentials: Record<string, string>;
}

/** The context a `destroy` was called with, which is the assertion the reaper's tests need and ids alone cannot make. */
export interface FakeDestroyRecord {
  name: string;
  config: Record<string, unknown>;
  credentials: Record<string, string>;
  environmentId: string | null;
  /** The lease's metadata as handed back, so a test can prove `kind: "browser"` survived the row (D3). */
  metadata: Record<string, unknown>;
}

export interface FakeExecRecord {
  leaseId: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
}

/**
 * Every knob a test steers the fake with, and every list it reads back. The module's closures hold **this
 * object**, never a copy of it — see the note on `createFakeProvider`.
 */
export interface FakeProviderState {
  /** Mutable on purpose: one test can ask what a provider with `reusableLeases: true` does without a second fake. */
  capabilities: SandboxProviderCapabilities;
  acquired: FakeAcquireRecord[];
  released: string[];
  resumed: string[];
  destroyed: string[];
  destroyedWith: FakeDestroyRecord[];
  execs: FakeExecRecord[];
  /** The browsers `launchBrowser` was asked for, so a test can see the session and size the service passed. */
  browsers: BrowserLaunchOptions[];
  /** Every `ensureBrowserPool` call, by environment, so a test can see which places the pool phase touched. */
  pools: Array<{ environmentId: string | null; size: unknown }>;
  /** What `ensureBrowserPool` answers as made; a string makes it throw with exactly that sentence instead. */
  poolCreated: number | string;
  probeOk: boolean;
  probeMessage: string;
  /** Non-empty makes `validateConfig` refuse with exactly these strings, for the invalidConfig probe sentence. */
  validateErrors: string[];
  failAcquire: string | null;
  /** Set with `failAcquire` to model a provider that made something and then threw: the pending_cleanup path. */
  partialLeaseId: string | null;
  /**
   * Non-null makes `destroy` throw with exactly this message, which is the only way to reach the reaper's
   * attempt budget: a teardown a provider refuses must end on a `failed` row carrying the provider's own words,
   * never on a row silently marked done.
   */
  failDestroy: string | null;
  answer: { exitCode: number | null; stdout: string; stderr: string };
  /** The ids this fake has handed out and not torn down, so `resume` can answer null for one that is gone. */
  live: Set<string>;
  nextLease: number;
}

export function createFakeProviderState(): FakeProviderState {
  return {
    capabilities: { ...FAKE_CAPABILITIES },
    acquired: [],
    released: [],
    resumed: [],
    destroyed: [],
    destroyedWith: [],
    execs: [],
    browsers: [],
    pools: [],
    poolCreated: 0,
    probeOk: true,
    probeMessage: "fake sandbox answered",
    validateErrors: [],
    failAcquire: null,
    partialLeaseId: null,
    failDestroy: null,
    answer: { exitCode: 0, stdout: "", stderr: "" },
    live: new Set<string>(),
    nextLease: 0,
  };
}

/** In place, because the module's closures hold the object a test is still holding. */
export function resetFakeProviderState(state: FakeProviderState): void {
  const fresh = createFakeProviderState();
  state.capabilities = fresh.capabilities;
  state.acquired.length = 0;
  state.released.length = 0;
  state.resumed.length = 0;
  state.destroyed.length = 0;
  state.destroyedWith.length = 0;
  state.execs.length = 0;
  state.browsers.length = 0;
  state.pools.length = 0;
  state.poolCreated = fresh.poolCreated;
  state.probeOk = fresh.probeOk;
  state.probeMessage = fresh.probeMessage;
  state.validateErrors.length = 0;
  state.failAcquire = null;
  state.partialLeaseId = null;
  state.failDestroy = null;
  state.answer = fresh.answer;
  state.live.clear();
  state.nextLease = 0;
}

/**
 * An `acquire` that created something and then failed. The lease id is on the error because that is the only
 * thing that makes the `pending_cleanup` path possible: a provider that threw with nothing attached leaves a
 * sandbox nobody has a reference to.
 */
export class PartialAcquireError extends Error {
  constructor(
    message: string,
    readonly providerLeaseId: string,
    readonly metadata: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "PartialAcquireError";
  }
}

const snapshot = (ctx: ProviderContext, held: ProviderLeaseRef): FakeDestroyRecord => ({
  name: ctx.name,
  config: { ...ctx.config },
  credentials: { ...ctx.credentials },
  environmentId: ctx.environmentId,
  metadata: { ...held.metadata },
});

export interface FakeProviderModuleOptions {
  /**
   * Whether the module carries `resume`. The registered fake does not: it declares `reusableLeases: false`, and
   * `providers.test.ts` asserts a provider implements `resume` **if and only if** it declares the capability.
   * The test harness's fake does, because its `capabilities` are mutable and a suite flips the declaration to
   * watch the service start and stop calling it — which is the capability model's own test.
   */
  resumable: boolean;
}

export function buildFakeProviderModule(state: FakeProviderState, options: FakeProviderModuleOptions): SandboxProviderModule {
  const lease = (id: string): ProviderLease => ({ providerLeaseId: id, metadata: { fake: true }, expiresAt: null, remoteCwd: FAKE_REMOTE_CWD });

  const module: SandboxProviderModule = {
    key: "fake",
    displayName: "Fake sandbox",
    description: "A sandbox that creates nothing. Every call stays in this process.",
    get capabilities(): SandboxProviderCapabilities {
      return state.capabilities;
    },
    configFields: FAKE_CONFIG_FIELDS,
    destroyOnMissing: "resolves",
    validateConfig(config: Record<string, unknown>): { ok: true } | { ok: false; errors: string[] } {
      if (state.validateErrors.length > 0) return { ok: false, errors: [...state.validateErrors] };
      if (config.token === undefined) return { ok: false, errors: ["Token is required."] };
      return { ok: true };
    },
    async probe(): Promise<ProviderProbe> {
      return { ok: state.probeOk, message: state.probeMessage };
    },
    async acquire(ctx: ProviderContext, input: { runId: string | null; leasePolicy: LeasePolicy }): Promise<ProviderLease> {
      state.acquired.push({ companyId: ctx.companyId, environmentId: ctx.environmentId, runId: input.runId, leasePolicy: input.leasePolicy, credentials: { ...ctx.credentials } });
      if (state.failAcquire !== null) {
        if (state.partialLeaseId !== null) {
          state.live.add(state.partialLeaseId);
          throw new PartialAcquireError(state.failAcquire, state.partialLeaseId, { fake: true });
        }
        throw new Error(state.failAcquire);
      }
      state.nextLease += 1;
      const id = `fake-lease-${state.nextLease}`;
      state.live.add(id);
      return lease(id);
    },
    async release(_ctx: ProviderContext, held: ProviderLeaseRef & { leasePolicy: LeasePolicy }): Promise<void> {
      state.released.push(held.providerLeaseId);
      if (held.leasePolicy === "ephemeral") state.live.delete(held.providerLeaseId);
    },
    async destroy(ctx: ProviderContext, held: ProviderLeaseRef): Promise<void> {
      state.destroyed.push(held.providerLeaseId);
      state.destroyedWith.push(snapshot(ctx, held));
      // Recorded before the refusal, so a test can count the attempts the reaper actually made.
      if (state.failDestroy !== null) throw new Error(state.failDestroy);
      state.live.delete(held.providerLeaseId);
    },
    async exec(_ctx: ProviderContext, held: ProviderLeaseRef, request: ProviderExecRequest): Promise<ProviderExecResult> {
      state.execs.push({ leaseId: held.providerLeaseId, command: request.command, args: [...request.args], env: { ...request.env }, cwd: request.cwd });
      return { exitCode: state.answer.exitCode, stdout: state.answer.stdout, stderr: state.answer.stderr, timedOut: false, startFailure: null };
    },
    // Present because the fake declares `browser: true`; the lease it answers is destroyed through `destroy`
    // like any other, which is what lets the service's sandbox arm be tested without a cluster.
    async launchBrowser(_ctx: ProviderContext, input: BrowserLaunchOptions): Promise<{ endpoint: BrowserEndpoint; lease: ProviderLease }> {
      state.browsers.push({ ...input });
      state.nextLease += 1;
      const id = `fake-browser-${state.nextLease}`;
      state.live.add(id);
      return {
        endpoint: { launcher: "sandbox", wsUrl: `ws://fake.invalid/devtools/browser/${id}`, portable: true },
        lease: { providerLeaseId: id, metadata: { kind: "browser", fake: true, session: input.sessionId }, expiresAt: null, remoteCwd: "/" },
      };
    },
    // Present so the `browser-pools` phase has a provider to be tested against; it keeps nothing warm.
    async ensureBrowserPool(ctx: ProviderContext): Promise<{ created: number }> {
      state.pools.push({ environmentId: ctx.environmentId, size: ctx.config.browserPoolSize });
      if (typeof state.poolCreated === "string") throw new Error(state.poolCreated);
      return { created: state.poolCreated };
    },
  };

  // Assigned, never spread in: `{ ...module }` would evaluate the `capabilities` getter once and freeze the
  // declaration a test is about to flip, which is the same copy-instead-of-reference bug the harness's fake
  // guards against with `Object.assign`.
  if (options.resumable) {
    module.resume = async (_ctx: ProviderContext, providerLeaseId: string): Promise<ProviderLease | null> => {
      state.resumed.push(providerLeaseId);
      // The contract's hard requirement: a `resume` that cannot answer null hands every later call a dead handle.
      return state.live.has(providerLeaseId) ? lease(providerLeaseId) : null;
    };
  }
  return module;
}

/** The registered fake: no `resume`, because it declares no reusable leases. */
export function createFakeProviderModule(): SandboxProviderModule {
  return buildFakeProviderModule(createFakeProviderState(), { resumable: false });
}
