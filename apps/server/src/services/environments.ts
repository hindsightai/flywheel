import { newId, type Database, type Executor } from "@hindsightai/db";
import {
  getEnvironmentCapabilities, PACKAGE_TARGET_FIELDS,
  type Environment,
  type EnvironmentLease,
  type EnvironmentLeaseStatus,
  type EnvironmentCapabilities,
  type EnvironmentConfig,
  type EnvironmentConfigField,
  type EnvironmentCreate,
  type EnvironmentDeleteImpact,
  type EnvironmentDriver,
  type EnvironmentPatch,
  type EnvironmentProbeConfig,
  type EnvironmentProbeResult,
  type SandboxProviderKey,
} from "@hindsightai/shared";
import type { AdapterRegistry } from "../adapters/registry";
import type { ExecRequest, ExecutionBackend } from "../environments/backend";
import type { LeasePolicy, ProviderContext, ProviderLease, ProviderLeaseRef, SandboxProviderModule } from "../environments/contract";
import { createLocalBackend } from "../environments/local";
import type { ProviderRegistry } from "../environments/registry";
import { createSandboxBackend } from "../environments/sandbox";
import { createSshBackend, SSH_CONFIG_FIELDS } from "../environments/ssh";
import { createSshBrowserLauncher } from "../environments/ssh-browser";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, DomainError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import type { BrowserLauncher, LaunchedBrowser } from "./browser-launcher";
import { findAgent } from "../repos/agents";
import { findCompanyById, listCompanyIds } from "../repos/companies";
import * as leaseRepo from "../repos/environment-leases";
import * as repo from "../repos/environments";
import { sentences } from "./sentences";

/**
 * The name of every company's own machine. Fixed, not configurable, and not a field on any form: a company that
 * never opens this page still has somewhere for its agents to run, and that somewhere is the behaviour that
 * shipped in P2.
 */
export const LOCAL_ENVIRONMENT_NAME = "Local";

/**
 * The three codes a probe can answer with, and the whole of what the server composes about one. Each is a key in
 * `en.json`; the operator's sentence is rendered there from `{code, params}` and the provider's own words go to
 * `providerMessage`, verbatim, under the "What the provider said" disclosure.
 */
export const PROBE_CODES = { ok: "environments.probe.ok", failed: "environments.probe.failed", invalidConfig: "environments.probe.invalidConfig" } as const;

/** What a probe runs, everywhere it runs anything. No output is required of it: the exit status is the answer. */
const PROBE_COMMAND = { command: "printf", args: ["flywheel-probe"] };

/** A probe is a question, not a job. A place that cannot answer in this long has answered. */
const PROBE_TIMEOUT_MS = 60_000;

/**
 * How many times the reaper asks a provider to tear one lease down before it stops asking and leaves the row
 * `failed` for the operator to read. Five cheap calls, then a sentence from the provider on a row the environment
 * page shows — never a silent `released`, because a sandbox nobody is tracking is a bill nobody can see.
 */
export const MAX_CLEANUP_ATTEMPTS = 5;

export interface EnvironmentServiceDeps {
  db: Database;
  log: Logger;
  /** What each harness can run under, which is half of the capability answer. The other half is the providers. */
  registry: AdapterRegistry;
  /** Which sandbox providers answer to a key on this server. A key with no module is an unconfigured provider. */
  providers: ProviderRegistry;
  /**
   * Which keys the company's vault holds, and — at the one moment a place is about to run something — what is
   * behind one. A config stores keys; `resolveCredentials` turns them into values in memory, for the life of a
   * single call, and nothing in between ever holds one.
   */
  secrets: {
    keys(companyId: string): Promise<string[]>;
    readValue(companyId: string, key: string): Promise<string | null>;
  };
  /**
   * Where a browser runs for the `Local` environment: the Chromium on this machine, or the relay at
   * `FLYWHEEL_BROWSER_RELAY_URL` (D1). Null where neither exists, and `browserLauncherFor` says so in the sentence the
   * connection's health already uses.
   */
  localBrowserLauncher: BrowserLauncher | null;
}

/** What a driver or a provider calls itself while refusing a configuration, and the fields it accepts. */
interface ConfigShape {
  label: string;
  fields: EnvironmentConfigField[];
}

/**
 * An `ExecutionBackend` and the teardown for whatever making it created. `local` and `ssh` create nothing, so
 * their `release` is a no-op and a caller may always call it; a sandbox's destroys the provider lease. One
 * shape, so the executor has one `finally` and not a branch on the driver.
 */
export interface EnvironmentBackend extends ExecutionBackend {
  release(): Promise<void>;
}

/**
 * The capability answer as it goes over the wire. `EnvironmentCapabilities.drivers` is the `as const` tuple the
 * domain module owns, which is `readonly` and therefore not what a JSON response body's type is; the one copy
 * happens here rather than in the route.
 */
export type EnvironmentCapabilitiesResponse = Omit<EnvironmentCapabilities, "drivers"> & { drivers: EnvironmentDriver[] };

/**
 * A run's place to work: the row it was given, the lease it holds on it, and the backend commands go through.
 * The executor keeps exactly one of these and releases `lease` in a `finally` — one shape for all three drivers,
 * so there is no branch on the driver anywhere above this line.
 */
export interface Placement {
  environment: repo.EnvironmentRow;
  lease: leaseRepo.LeaseRow;
  backend: ExecutionBackend;
}

export interface AcquireForRunInput {
  companyId: string;
  agentId: string | null;
  taskId: string | null;
  runId: string | null;
  /** The row the caller already resolved, so the environment is read once and the two cannot disagree. */
  environment?: repo.EnvironmentRow | undefined;
}

export interface AcquireForBrowserInput {
  companyId: string;
  /** The agent whose environment the browser runs in; null is a person's flow, which runs in the company default (D2). */
  agentId: string | null;
  taskId: string | null;
  /**
   * The session row the lease is for, written before this is called so the row's foreign key has something to
   * point at. Null for a throwaway browser — an identity check, a device probe — which has no session row and
   * closes in the same call that opened it.
   */
  browserSessionId: string | null;
  /** The row the caller already resolved, so the environment is read once and the two cannot disagree. */
  environment?: repo.EnvironmentRow | undefined;
}

/**
 * A browser's place to run (P4b D3): the environment, the lease row that records it, and a launcher whose
 * `launch` is the one the caller's host opens with. One shape for every driver, like `Placement`: the host never
 * learns whether the lease holds a pod, an SSH tunnel or nothing at all, and the release is the same call for each.
 */
export interface BrowserPlacement {
  environment: repo.EnvironmentRow;
  lease: leaseRepo.LeaseRow;
  launcher: BrowserLauncher;
}

/** Whatever a thrown thing had to say, without ever stringifying an object into `[object Object]`. */
export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : typeof err === "string" ? err : "The provider failed without saying why.");

/**
 * The most a browser lease may hold anything, measured from the acquire. A browser's lease has no run to end it,
 * and a throwaway one (an identity check, a device probe) has no session row either: a process that dies
 * mid-check would otherwise leave an `active` lease nothing ever reaps, since a pod's own expiry is null. Six
 * hours is longer than any session a person keeps open on purpose and short enough that a leaked pod is one
 * afternoon's cost; a provider that names an earlier expiry wins.
 */
export const BROWSER_LEASE_MAX_MS = 6 * 60 * 60_000;

/**
 * A provider that created something and then threw puts the id it did get on the error. That id is the only
 * reference anything will ever have to the thing it made, so it is read structurally rather than by class: a
 * provider is free to throw its own error type as long as it carries the id.
 */
const partialLeaseIdOf = (err: unknown): string | null =>
  typeof err === "object" && err !== null && typeof (err as { providerLeaseId?: unknown }).providerLeaseId === "string" ? (err as { providerLeaseId: string }).providerLeaseId : null;

const isSecretRef = (value: unknown): value is { secretKey: string } =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 1 && typeof (value as { secretKey?: unknown }).secretKey === "string";

export function createEnvironmentService(deps: EnvironmentServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  const invalid = (label: string, problems: string[]): DomainError =>
    new DomainError("environment_invalid_config", 422, sentences.environmentConfigInvalid(label, problems.join(" ")), { problems });

  /**
   * The field list a config is checked against. `local` takes none; `ssh`'s live beside the backend that reads
   * them; a `sandbox`'s come from the provider registry. A key no module answers to is an unconfigured provider
   * and a create naming one is `422 environment_invalid_config` — the same refusal a provider the operator has
   * not installed would get, which is why the fake is a key in the list and a module only when asked for.
   */
  function fieldsFor(driver: EnvironmentDriver, provider: SandboxProviderKey | null): ConfigShape {
    if (driver === "local") return { label: "Local", fields: [] };
    if (driver === "ssh") return { label: "SSH", fields: SSH_CONFIG_FIELDS };
    const module = requireProvider(provider);
    return { label: module.displayName, fields: [...module.configFields, ...PACKAGE_TARGET_FIELDS] };
  }

  /** The module behind a key, or the 422 an operator gets for a provider this server does not have. */
  function requireProvider(provider: SandboxProviderKey | null): SandboxProviderModule {
    const key = provider ?? "sandbox";
    const module = provider === null ? null : deps.providers.get(provider);
    if (!module) throw invalid(key, [`No sandbox provider named ${key} is registered on this server.`]);
    return module;
  }

  /**
   * The provider's own look at a config the field list already accepted. Called on create and on patch as well as
   * before every probe, because a field list can only say a value is a number and a provider knows whether it is
   * a number it can use. Pure, synchronous and offline by contract.
   */
  function assertProviderAccepts(driver: EnvironmentDriver, provider: SandboxProviderKey | null, config: Record<string, unknown>): void {
    if (driver !== "sandbox") return;
    const module = requireProvider(provider);
    const verdict = module.validateConfig(config);
    if (!verdict.ok) throw invalid(module.displayName, verdict.errors);
  }

  /**
   * Validate a config against the field list for its driver or provider, and prove every secret reference names a
   * key the vault actually has. Returns the normalized config to store — which, for a `secret` field, is always
   * `{ secretKey }` and never a value. A string where a secret field belongs is `environment_invalid_config`: it is
   * almost certainly a pasted token, and storing it would put a credential in a row that a listing endpoint returns.
   */
  async function normalizeConfig(companyId: string, shape: ConfigShape, config: EnvironmentConfig): Promise<Record<string, unknown>> {
    const problems: string[] = [];
    const normalized: Record<string, unknown> = {};
    // Read once, and only when a secret field was actually sent: the common config has none.
    let vaultKeys: string[] | null = null;
    const vaultHas = async (key: string): Promise<boolean> => {
      vaultKeys ??= await deps.secrets.keys(companyId);
      return vaultKeys.includes(key);
    };
    for (const field of shape.fields) {
      // An unknown key is dropped rather than refused: a provider that removed a field must not make an
      // environment configured before the removal unloadable.
      const value = config[field.key];
      if (value === undefined || value === "") {
        if (field.required) problems.push(`${field.label} is required.`);
        continue;
      }
      switch (field.kind) {
        case "secret": {
          if (!isSecretRef(value)) {
            problems.push(`${field.label} must be stored in the vault, not typed into the configuration.`);
            break;
          }
          if (!(await vaultHas(value.secretKey))) {
            problems.push(`${field.label} names ${value.secretKey}, which this organization has no secret for.`);
            break;
          }
          normalized[field.key] = { secretKey: value.secretKey };
          break;
        }
        case "number": {
          if (typeof value !== "number" || !Number.isFinite(value)) problems.push(`${field.label} must be a number.`);
          else normalized[field.key] = value;
          break;
        }
        case "boolean": {
          if (typeof value !== "boolean") problems.push(`${field.label} must be yes or no.`);
          else normalized[field.key] = value;
          break;
        }
        case "stringList": {
          if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) problems.push(`${field.label} must be a list of words.`);
          else normalized[field.key] = [...value];
          break;
        }
        default: {
          if (typeof value !== "string") problems.push(`${field.label} must be text.`);
          else normalized[field.key] = value;
          break;
        }
      }
    }
    if (problems.length > 0) throw invalid(shape.label, problems);
    return normalized;
  }

  /**
   * Idempotent, and safe to call inside the company-create transaction. The partial unique index
   * `environments_company_local_uq` is the real guarantee; this is the path that never trips it.
   */
  async function ensureLocal(companyId: string, tx: Executor = db): Promise<repo.EnvironmentRow> {
    const existing = await repo.findLocalEnvironment(tx, companyId);
    if (existing) return existing;
    // Default unless the company already made something else its default, which only an operator who deliberately
    // moved it can have done. A new company has nothing, so `Local` is the default and nobody chose it.
    const isDefault = (await repo.findDefaultEnvironment(tx, companyId)) === null;
    return repo.insertEnvironment(tx, {
      id: newId(),
      companyId,
      name: LOCAL_ENVIRONMENT_NAME,
      driver: "local",
      provider: null,
      isDefault,
      config: {},
      envVars: {},
    });
  }

  async function present(companyId: string, row: repo.EnvironmentRow): Promise<Environment> {
    const [activeLeases, agentCount] = await Promise.all([repo.countOpenLeasesIn(db, companyId, row.id), repo.countAgentsIn(db, companyId, row.id)]);
    return repo.toEnvironment(row, { activeLeases, agentCount });
  }

  async function load(companyId: string, id: string): Promise<repo.EnvironmentRow> {
    const row = await repo.findEnvironment(db, companyId, id);
    if (!row) throw new NotFoundError("Environment not found", { companyId, environmentId: id });
    return row;
  }

  const nameTaken = (name: string) => new ConflictError(`An environment called "${name}" already exists in this organization`, { field: "name" });

  /**
   * Every `{ secretKey }` in a stored config, turned into a value. The map lives for the length of one call and
   * is handed to a backend or a provider in memory: nothing logs it, nothing stores it, and no endpoint returns
   * it. A key the vault no longer has is refused **by name** — the service does not have the value either, so
   * the refusal could not leak one if it tried.
   */
  async function resolveCredentials(companyId: string, name: string, config: Record<string, unknown>): Promise<Record<string, string>> {
    const credentials: Record<string, string> = {};
    for (const value of Object.values(config)) {
      if (!isSecretRef(value)) continue;
      const secret = await deps.secrets.readValue(companyId, value.secretKey);
      if (secret === null) throw invalid(name, [`${value.secretKey} is no longer in this organization's vault.`]);
      credentials[value.secretKey] = secret;
    }
    return credentials;
  }

  /** Everything a provider is given for one call, and all of it available from a lease row alone. */
  const providerContext = (input: { companyId: string; environmentId: string | null; name: string; config: Record<string, unknown>; credentials: Record<string, string> }): ProviderContext => ({
    companyId: input.companyId,
    environmentId: input.environmentId,
    name: input.name,
    config: input.config,
    credentials: input.credentials,
    log,
  });

  /** Never throws: a teardown that fails is a line in the log and, for a run, a row the reaper comes back to. */
  async function destroyQuietly(module: SandboxProviderModule, ctx: ProviderContext, lease: { providerLeaseId: string; metadata: Record<string, unknown> }): Promise<void> {
    try {
      await module.destroy(ctx, lease);
    } catch (err) {
      log.warn("a sandbox lease could not be torn down", { provider: module.key, providerLeaseId: lease.providerLeaseId, message: messageOf(err) });
    }
  }

  /**
   * One provider lease, as a backend plus its teardown. A provider that created something and then threw puts the
   * id it did get on the error, which is the only reference anything will ever have to it — so the id is torn
   * down here rather than left for the reaper when the caller is a probe and there is no lease row yet.
   */
  async function openSandbox(module: SandboxProviderModule, ctx: ProviderContext, envVars: Record<string, string>, runId: string | null): Promise<{ backend: ExecutionBackend; release(): Promise<void> }> {
    let lease: ProviderLease;
    try {
      lease = await module.acquire(ctx, { runId, leasePolicy: "ephemeral" });
    } catch (err) {
      const partial = partialLeaseIdOf(err);
      if (partial !== null) await destroyQuietly(module, ctx, { providerLeaseId: partial, metadata: {} });
      throw err;
    }
    return {
      backend: createSandboxBackend({ provider: module, ctx, lease, envVars }),
      release: () => destroyQuietly(module, ctx, { providerLeaseId: lease.providerLeaseId, metadata: lease.metadata }),
    };
  }

  /**
   * The one place a stored environment becomes something that can run a command. Everything above it deals in
   * rows; everything below it deals in processes. The third arm is the only one that creates anything, which is
   * why what comes back carries its own `release`: `local` and `ssh` make nothing and theirs is a no-op.
   */
  async function backendFor(environment: repo.EnvironmentRow, input: { runId?: string | null } = {}): Promise<EnvironmentBackend> {
    const nothingToRelease = async (): Promise<void> => {};
    if (environment.driver === "local") return Object.assign(createLocalBackend(), { release: nothingToRelease });
    const credentials = await resolveCredentials(environment.companyId, environment.name, environment.config);
    if (environment.driver === "ssh") {
      return Object.assign(createSshBackend({ config: environment.config, credentials, envVars: environment.envVars }), { release: nothingToRelease });
    }
    const module = deps.providers.get(environment.provider as SandboxProviderKey);
    // A row whose provider this server has no module for cannot be made into a place, and saying so as a 502 is
    // the same answer a provider that refused a lease gives: the operator's run is not going to happen here.
    if (!module) throw new DomainError("environment_lease_unavailable", 502, sentences.environmentLeaseUnavailable(environment.name));
    const ctx = providerContext({ companyId: environment.companyId, environmentId: environment.id, name: environment.name, config: environment.config, credentials });
    const opened = await openSandbox(module, ctx, environment.envVars, input.runId ?? null);
    return Object.assign(opened.backend, { release: opened.release });
  }

  /** `printf flywheel-probe` through whatever backend this place is, with a ceiling of its own. */
  async function execProbe(backend: ExecutionBackend): Promise<{ ok: boolean; detail: string | null }> {
    const controller = new AbortController();
    const stderr: string[] = [];
    const request: ExecRequest = {
      command: PROBE_COMMAND.command,
      args: [...PROBE_COMMAND.args],
      stdin: null,
      cwd: backend.cwd ?? process.cwd(),
      env: {},
      signal: controller.signal,
      timeoutMs: PROBE_TIMEOUT_MS,
      onStdout: async () => {},
      onStderr: async (chunk) => {
        stderr.push(chunk);
      },
      onSpawn: async () => {},
    };
    const outcome = await backend.exec(request);
    if (outcome.spawnError !== null) return { ok: false, detail: outcome.spawnError };
    if (outcome.timedOut) return { ok: false, detail: `No answer within ${PROBE_TIMEOUT_MS / 1000}s.` };
    if (outcome.exitCode !== 0) return { ok: false, detail: stderr.join("").trim() || `Exit status ${outcome.exitCode ?? "unknown"}.` };
    return { ok: true, detail: stderr.join("").trim() || null };
  }

  /**
   * Saved or unsaved, the same function: a draft has no id and is never written, and everything else about the
   * question is identical. `params` carries only machine values — a provider's `displayName` — and never a
   * provider string, because a provider may own the words on its own form and may not have them spliced into a
   * sentence the product renders. What the provider actually said goes to `providerMessage`, verbatim.
   */
  async function runProbe(input: {
    companyId: string;
    environmentId: string | null;
    name: string;
    driver: EnvironmentDriver;
    provider: SandboxProviderKey | null;
    config: Record<string, unknown>;
    envVars: Record<string, string>;
  }): Promise<EnvironmentProbeResult> {
    const started = Date.now();
    const answer = (ok: boolean, code: string, label: string, providerMessage: string | null): EnvironmentProbeResult => ({
      ok,
      code,
      params: { provider: label },
      providerMessage,
      durationMs: Math.max(0, Date.now() - started),
      at: new Date().toISOString(),
    });

    if (input.driver === "local") return answer(true, PROBE_CODES.ok, LOCAL_ENVIRONMENT_NAME, null);

    if (input.driver === "ssh") {
      let credentials: Record<string, string>;
      try {
        credentials = await resolveCredentials(input.companyId, input.name, input.config);
      } catch (err) {
        return answer(false, PROBE_CODES.invalidConfig, "SSH", messageOf(err));
      }
      const backend = createSshBackend({ config: input.config, credentials, envVars: input.envVars });
      const ran = await execProbe(backend).catch((err: unknown) => ({ ok: false, detail: messageOf(err) }));
      return answer(ran.ok, ran.ok ? PROBE_CODES.ok : PROBE_CODES.failed, "SSH", ran.detail);
    }

    const key = input.provider ?? "sandbox";
    const module = input.provider === null ? null : deps.providers.get(input.provider);
    if (!module) return answer(false, PROBE_CODES.invalidConfig, key, `No sandbox provider named ${key} is registered on this server.`);

    const verdict = module.validateConfig(input.config);
    if (!verdict.ok) return answer(false, PROBE_CODES.invalidConfig, module.displayName, verdict.errors.join(" "));

    let credentials: Record<string, string>;
    try {
      credentials = await resolveCredentials(input.companyId, input.name, input.config);
    } catch (err) {
      return answer(false, PROBE_CODES.invalidConfig, module.displayName, messageOf(err));
    }

    const ctx = providerContext({ companyId: input.companyId, environmentId: input.environmentId, name: input.name, config: input.config, credentials });
    const said = await module.probe(ctx).catch((err: unknown) => ({ ok: false, message: messageOf(err) }));
    if (!said.ok) return answer(false, PROBE_CODES.failed, module.displayName, said.message);
    // Credentials that work prove nothing about whether work can run, so the probe actually runs something —
    // and takes the lease back down in a `finally`, because a probe that leaves a sandbox behind is a bill.
    if (!module.capabilities.runExecution) return answer(true, PROBE_CODES.ok, module.displayName, said.message);
    let opened: { backend: ExecutionBackend; release(): Promise<void> };
    try {
      opened = await openSandbox(module, ctx, input.envVars, null);
    } catch (err) {
      return answer(false, PROBE_CODES.failed, module.displayName, messageOf(err));
    }
    try {
      const ran = await execProbe(opened.backend).catch((err: unknown) => ({ ok: false, detail: messageOf(err) }));
      return answer(ran.ok, ran.ok ? PROBE_CODES.ok : PROBE_CODES.failed, module.displayName, ran.detail ?? said.message);
    } finally {
      await opened.release();
    }
  }

  /**
   * Where a browser for this environment is started (D2): on this machine for `local`, on the ssh host with its
   * DevTools port tunnelled for `ssh`, and through the provider's `launchBrowser` for a `sandbox` whose provider
   * declares `browser`. A sandbox launch carries its `ProviderLease` on the result, so the caller can record it
   * as the session's lease (D3) and the reaper can reach the pod with nothing but the row. The refusal names the
   * environment and the provider, because the fix is on the agent's page and not on the connection's.
   */
  async function browserLauncherFor(environment: repo.EnvironmentRow): Promise<BrowserLauncher> {
    if (environment.driver === "local") {
      if (deps.localBrowserLauncher === null) throw new ConflictError("No Chromium was found on this machine. Run flywheel browser install, then restart Flywheel. You can also install Google Chrome or Chromium, or set FLYWHEEL_CHROMIUM_PATH.");
      return deps.localBrowserLauncher;
    }
    const credentials = await resolveCredentials(environment.companyId, environment.name, environment.config);
    if (environment.driver === "ssh") {
      // The operator's own FLYWHEEL_CHROMIUM_PATH for that machine, if they set one among the environment's variables.
      return createSshBrowserLauncher({ config: environment.config, credentials, chromiumPath: environment.envVars.FLYWHEEL_CHROMIUM_PATH });
    }
    const module = environment.provider === null ? null : deps.providers.get(environment.provider as SandboxProviderKey);
    const launchBrowser = module?.capabilities.browser ? module.launchBrowser?.bind(module) : undefined;
    if (!module || !launchBrowser) {
      const providerName = module?.displayName ?? environment.provider ?? "sandbox";
      throw new ConflictError(`Browsers cannot run in ${environment.name}: the ${providerName} provider does not run them yet. Move the agent to an environment that does, or use the local one.`);
    }
    const ctx = providerContext({ companyId: environment.companyId, environmentId: environment.id, name: environment.name, config: environment.config, credentials });
    return {
      kind: "sandbox",
      async launch(options) {
        const { endpoint, lease } = await launchBrowser(ctx, options);
        return {
          endpoint,
          lease,
          // The pod, not the relay session, is what ends this browser: `destroy` on the lease is one call and
          // the same one the reaper makes for a session nobody closed.
          kill: () => module.destroy(ctx, { providerLeaseId: lease.providerLeaseId, metadata: lease.metadata }),
        };
      },
    };
  }

  // ---- Leases: the record of a sandbox somebody is paying for ----

  /**
   * Which row this run happens in. The agent's environment, else the company's default, else — for a company that
   * somehow has neither — the local one, created on the spot. **This never refuses for a provider reason**: it is
   * one read, it is called before the acquire so the sentence can name the place even when the acquire fails, and
   * every reason a run cannot have a place (disabled, wrong driver, a provider that will not answer) lives in
   * `acquireForRun`. A run is never refused for want of a place; only for a place that will not answer.
   */
  async function resolveEnvironment(companyId: string, agentId: string | null): Promise<repo.EnvironmentRow> {
    if (agentId !== null) {
      const agent = await findAgent(db, companyId, agentId);
      if (agent?.environmentId) {
        const chosen = await repo.findEnvironment(db, companyId, agent.environmentId);
        if (chosen) return chosen;
      }
    }
    return (await repo.findDefaultEnvironment(db, companyId)) ?? (await ensureLocal(companyId));
  }

  /** The module behind a lease's snapshotted provider key, or a throw naming the key the operator would have to install. */
  function registeredProvider(provider: string): SandboxProviderModule {
    const module = deps.providers.get(provider as SandboxProviderKey);
    if (!module) throw new Error(`No sandbox provider named ${provider} is registered on this server.`);
    return module;
  }

  /**
   * The agent page refuses this at the point of choosing, so reaching it means the harness changed after the
   * environment was picked — which is exactly when a defensive check earns its place. Raised **before** the lease
   * row exists, because nothing was created and there is nothing to tear down.
   */
  async function assertHarnessCanUse(companyId: string, agentId: string | null, environment: repo.EnvironmentRow): Promise<void> {
    if (agentId === null) return;
    const agent = await findAgent(db, companyId, agentId);
    const harness = agent?.harness ?? null;
    if (!harness) return;
    const module = deps.registry.get(harness.kind);
    // An unknown harness is the executor's own `configuration` failure and not this service's to report.
    if (!module) return;
    if (!module.drivers.includes(environment.driver as EnvironmentDriver)) {
      throw new DomainError("environment_unsupported_driver", 422, sentences.harnessCannotUseDriver(module.label, environment.driver), {
        harness: harness.kind,
        driver: environment.driver,
      });
    }
  }

  /**
   * Everything a provider needs for one call, built **from the lease row alone**. Nothing here joins to
   * `environments`: the rows this exists for are exactly the ones whose environment may already be gone, so a
   * join would return null for every one of them and the sweep would be a no-op that looks healthy.
   * `environmentName` and `providerConfig` were snapshotted at acquire; credentials are re-resolved from the
   * snapshot's keys, which still exist because the vault is company-scoped and outlives the environment.
   */
  async function leaseContext(lease: leaseRepo.LeaseRow): Promise<ProviderContext> {
    const credentials = await resolveCredentials(lease.companyId, lease.environmentName, lease.providerConfig);
    return providerContext({
      companyId: lease.companyId,
      environmentId: lease.environmentId,
      name: lease.environmentName,
      config: lease.providerConfig,
      credentials,
    });
  }

  const leaseRef = (lease: leaseRepo.LeaseRow): ProviderLeaseRef => ({ providerLeaseId: lease.providerLeaseId ?? "", metadata: lease.providerMetadata });

  /**
   * Writes the row first, then calls the provider. The order is the whole design: if the provider throws after
   * making something, the row is already there to record what to tear down, and the reaper has an instruction
   * rather than a bill nobody can see.
   */
  async function acquireForRun(input: AcquireForRunInput): Promise<Placement> {
    const environment = input.environment ?? (await resolveEnvironment(input.companyId, input.agentId));
    // Disabling is the operator saying stop, and it is refused here rather than in `resolveEnvironment` so the
    // sentence can still name the place.
    if (environment.status === "disabled") {
      throw new DomainError("environment_lease_unavailable", 502, sentences.environmentLeaseUnavailable(environment.name), { environmentId: environment.id });
    }
    await assertHarnessCanUse(input.companyId, input.agentId, environment);

    const driver = environment.driver as EnvironmentDriver;
    const module = driver === "sandbox" && environment.provider !== null ? deps.providers.get(environment.provider as SandboxProviderKey) : null;
    // `reusable` only when the registered provider **declares** reusable leases and the config asks for it. In
    // P4a both real providers declare `false`, so in practice only the fake takes this branch — which is the
    // point of a declared capability: the behaviour is driven by the declaration, and a test flips it.
    const leasePolicy: LeasePolicy = module?.capabilities.reusableLeases === true && environment.config.reuseLease === true ? "reusable" : "ephemeral";

    const lease = await leaseRepo.insertLease(db, {
      id: newId(),
      companyId: input.companyId,
      environmentId: environment.id,
      agentId: input.agentId,
      taskId: input.taskId,
      runId: input.runId,
      status: "pending",
      leasePolicy,
      // The acquire-time snapshot, and the reason the `pending_cleanup` rows the schema goes out of its way to
      // keep are rows something can act on. A stored config is keys and scalars only, so nothing secret is copied.
      provider: environment.provider,
      environmentName: environment.name,
      providerConfig: environment.config,
    });

    // Held outside the try: once the provider has made something, its id is the only reference anything will
    // ever have to it, and the thing that throws next may be the write that was going to record it.
    let created: ProviderLease | null = null;
    try {
      if (driver !== "sandbox") {
        // `local` and `ssh` create nothing, so there is no provider call and no id to record.
        const backend = await backendFor(environment);
        return { environment, lease: await leaseRepo.updateLease(db, lease.id, { status: "active", lastUsedAt: new Date() }), backend };
      }
      if (!module) throw new Error(`No sandbox provider named ${environment.provider ?? "sandbox"} is registered on this server.`);
      const credentials = await resolveCredentials(environment.companyId, environment.name, environment.config);
      const ctx = providerContext({ companyId: environment.companyId, environmentId: environment.id, name: environment.name, config: environment.config, credentials });

      let held: ProviderLease | null = null;
      let adopted: leaseRepo.LeaseRow | null = null;
      if (leasePolicy === "reusable" && module.resume) {
        const open = await leaseRepo.findReusableLease(db, input.companyId, environment.id);
        if (open?.providerLeaseId) {
          // A null answer is the contract's whole point: the sandbox is gone and the fall-through below makes a new one.
          held = await module.resume(ctx, open.providerLeaseId);
          adopted = open;
        }
      }
      if (held === null) held = await module.acquire(ctx, { runId: input.runId, leasePolicy });
      created = held;
      // The older row stops being the holder either way: this row adopted its sandbox, or the provider said the
      // sandbox is gone. Two `active` rows pointing at one provider lease would make the next resume a coin toss.
      if (adopted) await leaseRepo.updateLease(db, adopted.id, { status: "released", releasedAt: new Date() });

      const active = await leaseRepo.updateLease(db, lease.id, {
        status: "active",
        providerLeaseId: held.providerLeaseId,
        providerMetadata: held.metadata,
        expiresAt: held.expiresAt,
        lastUsedAt: new Date(),
        failureReason: null,
      });
      return {
        environment,
        lease: active,
        backend: createSandboxBackend({ provider: module, ctx, lease: { providerLeaseId: held.providerLeaseId, metadata: held.metadata, remoteCwd: held.remoteCwd }, envVars: environment.envVars }),
      };
    } catch (err) {
      // A provider that created something and then threw puts the id it did get on the error. That id is the only
      // reference anything will ever have to the thing it made, so the row keeps it and the reaper tears it down.
      // `created` covers the other half of the same hazard: a provider that answered and then a write that
      // failed before the id reached the row. Either way the id is kept and the reaper has something to call.
      const partial = partialLeaseIdOf(err) ?? created?.providerLeaseId ?? null;
      const changes: leaseRepo.LeaseChanges = { failureReason: messageOf(err) };
      if (partial !== null) {
        changes.status = "pending_cleanup";
        changes.providerLeaseId = partial;
        if (created) changes.providerMetadata = created.metadata;
      } else {
        changes.status = "failed";
      }
      await leaseRepo.updateLease(db, lease.id, changes).catch((inner: unknown) => {
        log.error("a failed lease could not be recorded", { leaseId: lease.id, message: messageOf(inner) });
      });
      // A `DomainError` already says which refusal this was (a vault key that is gone is `environment_invalid_config`,
      // and the operator has to fix it); anything else is the provider declining, which is a 502.
      if (err instanceof DomainError) throw err;
      throw new DomainError("environment_lease_unavailable", 502, sentences.environmentLeaseUnavailable(environment.name), { environmentId: environment.id });
    }
  }

  /**
   * **Never throws.** A failed teardown must not turn a completed run into a failed one — and it must not be
   * recorded as done either: the row keeps its reference, goes `pending_cleanup`, and the reaper comes back to it.
   */
  async function releaseForRun(lease: leaseRepo.LeaseRow): Promise<void> {
    const now = new Date();
    try {
      if (lease.provider !== null && lease.providerLeaseId !== null) {
        const module = registeredProvider(lease.provider);
        await module.release(await leaseContext(lease), { ...leaseRef(lease), leasePolicy: lease.leasePolicy as LeasePolicy });
      }
      if (lease.leasePolicy === "reusable" && lease.providerLeaseId !== null) {
        // Detached, not destroyed: the row stays `active` so the next run can resume the sandbox, which is what
        // reusable means and why the orphan sweep leaves a reusable row alone.
        await leaseRepo.updateLease(db, lease.id, { status: "active", lastUsedAt: now });
      } else {
        await leaseRepo.updateLease(db, lease.id, { status: "released", releasedAt: now, lastUsedAt: now });
      }
    } catch (err) {
      log.warn("a lease could not be released; the reaper will come back to it", { leaseId: lease.id, provider: lease.provider, message: messageOf(err) });
      await leaseRepo.updateLease(db, lease.id, { status: "pending_cleanup", failureReason: messageOf(err) }).catch((inner: unknown) => {
        log.error("a lease could not even be marked for cleanup", { leaseId: lease.id, message: messageOf(inner) });
      });
    }
  }

  /**
   * A browser's lease (D3). The row is written before anything is launched, for the reason `acquireForRun`
   * writes its row first: once the launcher has made something, the row is where its id goes, and a launch that
   * throws after creating leaves a `pending_cleanup` row the reaper acts on rather than a pod nobody can name.
   *
   * The launcher is resolved **before** the row, which differs from the run path on purpose: resolving creates
   * nothing — it reads the vault and builds a closure — and its refusals are configuration ("no Chromium here",
   * "this provider does not run browsers"), which the connection's health already shows. A lease row for every
   * refused open would be a table of sentences the operator has read elsewhere.
   *
   * What comes back is the real launcher wrapped once: `launch` records the provider's lease on the row and sets
   * it `active`, or applies the run path's partial-id rule when the launch throws. The error is rethrown as it
   * came — a relay's "answered 503" is the sentence the agent should read — and never wrapped as a 502.
   */
  async function acquireForBrowser(input: AcquireForBrowserInput): Promise<BrowserPlacement> {
    const environment = input.environment ?? (await resolveEnvironment(input.companyId, input.agentId));
    if (environment.status === "disabled") {
      throw new DomainError("environment_lease_unavailable", 502, sentences.environmentLeaseUnavailable(environment.name), { environmentId: environment.id });
    }
    const launcher = await browserLauncherFor(environment);

    const lease = await leaseRepo.insertLease(db, {
      id: newId(),
      companyId: input.companyId,
      environmentId: environment.id,
      agentId: input.agentId,
      taskId: input.taskId,
      runId: null,
      browserSessionId: input.browserSessionId,
      status: "pending",
      // A browser is never resumed: its state lives in the identity's vault entry, not in the pod.
      leasePolicy: "ephemeral",
      provider: environment.provider,
      environmentName: environment.name,
      providerConfig: environment.config,
      // From the insert, so a lease the launch never finishes recording still expires (see the constant).
      expiresAt: new Date(Date.now() + BROWSER_LEASE_MAX_MS),
    });

    const recordFailure = async (err: unknown, created: LaunchedBrowser["lease"] | null): Promise<void> => {
      const partial = partialLeaseIdOf(err) ?? created?.providerLeaseId ?? null;
      const changes: leaseRepo.LeaseChanges = { failureReason: messageOf(err) };
      if (partial !== null) {
        changes.status = "pending_cleanup";
        changes.providerLeaseId = partial;
        if (created) changes.providerMetadata = created.metadata;
      } else {
        changes.status = "failed";
      }
      await leaseRepo.updateLease(db, lease.id, changes).catch((inner: unknown) => {
        log.error("a failed browser lease could not be recorded", { leaseId: lease.id, message: messageOf(inner) });
      });
    };

    const wrapped: BrowserLauncher = {
      kind: launcher.kind,
      async launch(options) {
        let launched: LaunchedBrowser;
        try {
          launched = await launcher.launch(options);
        } catch (err) {
          await recordFailure(err, null);
          throw err;
        }
        const changes: leaseRepo.LeaseChanges = { status: "active", lastUsedAt: new Date(), failureReason: null };
        if (launched.lease) {
          // Verbatim: `metadata.kind === "browser"` is what tells the provider's `destroy` to delete a pod rather
          // than a Job, and the reaper hands the row's metadata back exactly as it was stored.
          changes.providerLeaseId = launched.lease.providerLeaseId;
          changes.providerMetadata = launched.lease.metadata;
          // The provider's expiry only ever shortens the one the insert set; its null would make the lease immortal.
          if (launched.lease.expiresAt && lease.expiresAt && launched.lease.expiresAt < lease.expiresAt) changes.expiresAt = launched.lease.expiresAt;
        }
        let active: leaseRepo.LeaseRow | null;
        try {
          // Only while still `pending`: a close that landed during the launch (the sweep giving up on a `starting`
          // row) has already released this lease, and an unconditional write here would resurrect it.
          active = await leaseRepo.updateLeaseIf(db, lease.id, ["pending"], changes);
        } catch (err) {
          // The browser is up and the row does not say so. It is ended here rather than left for a reaper that
          // may have nothing to go on, and the row keeps whatever id there was in case the second write lands.
          await recordFailure(err, launched.lease ?? null);
          await launched.kill().catch(() => undefined);
          throw err;
        }
        if (!active) {
          // Released under the launch. What the launch made is ended now, by the kill that knows what it is; a
          // kill that fails leaves the id on the row for the reaper, which is the one record of the thing.
          await launched.kill().catch(async (err: unknown) => {
            log.warn("a browser launched under a released lease could not be ended; the reaper will", { leaseId: lease.id, message: messageOf(err) });
            await recordFailure(err, launched.lease ?? null);
          });
          throw new ConflictError("The browser was closed while it was starting", { leaseId: lease.id });
        }
        return launched;
      },
    };
    if (launcher.reattach) wrapped.reattach = launcher.reattach.bind(launcher);
    if (launcher.profiles) wrapped.profiles = launcher.profiles.bind(launcher);
    return { environment, lease, launcher: wrapped };
  }

  /**
   * **Never throws**, and never releases twice: the row is claimed in one statement — `released`, only while it
   * is still `pending` or `active` — and whoever's statement updated nothing stops there. That is what lets every
   * close path — the agent's end, the sweep, the idle clock, a throwaway's `finally`, a replica's — call this
   * without knowing whether another already has, and without two of them reaching the provider at once. The
   * provider is told after the claim, through the run path's `release`, which puts the row back to
   * `pending_cleanup` with the provider's words if the teardown fails; for a sandbox it is the same deletion the
   * host's `kill` made, answered by an already-gone pod.
   */
  async function releaseForBrowser(leaseId: string): Promise<void> {
    const now = new Date();
    const claimed = await leaseRepo.updateLeaseIf(db, leaseId, ["pending", "active"], { status: "released", releasedAt: now, lastUsedAt: now }).catch((err: unknown) => {
      log.warn("a browser lease could not be claimed for release", { leaseId, message: messageOf(err) });
      return null;
    });
    if (!claimed) return;
    await releaseForRun(claimed);
  }

  /** The lease's status as the row has it, for the browser sweep; null when the row is gone. */
  async function browserLeaseStatus(leaseId: string): Promise<EnvironmentLeaseStatus | null> {
    const row = await leaseRepo.findLeaseById(db, leaseId);
    return row ? (row.status as EnvironmentLeaseStatus) : null;
  }

  /**
   * The six-hour expiry is a backstop for a browser nobody closes, not a ceiling on one somebody is using: the
   * sweep pushes it forward each time it reaches the browser, so a kept-open session the person is still
   * watching is not cut at hour six, and a session whose process died stops being renewed and is reaped. Only
   * while `active`, in one statement, so a lease a close path has already claimed is never made active again.
   * A throwaway's lease has no session row, is never renewed, and expires as the insert said.
   */
  async function renewBrowserLease(leaseId: string, now: Date): Promise<boolean> {
    const renewed = await leaseRepo.updateLeaseIf(db, leaseId, ["active"], { expiresAt: new Date(now.getTime() + BROWSER_LEASE_MAX_MS), lastUsedAt: now });
    return renewed !== null;
  }

  /**
   * A hold nobody is holding becomes a teardown instruction. No sentence is composed onto `failureReason`: that
   * field is the provider's own words, and the row's status, `runId` and `expiresAt` already say what happened.
   */
  async function markForCleanup(lease: leaseRepo.LeaseRow): Promise<void> {
    if (lease.providerLeaseId === null) {
      // Nothing was created: a `local` or `ssh` lease makes nothing at all, and that is simply done. A sandbox
      // lease with no id is the one case nothing can act on, so it ends `failed` where the operator can see it
      // rather than `released`, which would claim a teardown that never happened.
      await leaseRepo.updateLease(db, lease.id, lease.provider === null ? { status: "released", releasedAt: new Date() } : { status: "failed" });
      return;
    }
    await leaseRepo.updateLease(db, lease.id, { status: "pending_cleanup" });
  }

  /**
   * The phase. Three passes, in this order, so a hold that has just become garbage is torn down by the same
   * sweep rather than the next one: expired holds, holds whose run is over, then the teardown queue itself.
   */
  async function reapLeases(now: Date): Promise<{ released: number; failed: number }> {
    for (const lease of await leaseRepo.listExpiredLeases(db, now)) await markForCleanup(lease);
    for (const lease of await leaseRepo.listOrphanedLeases(db)) await markForCleanup(lease);

    const counts = { released: 0, failed: 0 };
    for (const lease of await leaseRepo.listPendingCleanup(db, MAX_CLEANUP_ATTEMPTS)) {
      if (lease.provider === null || lease.providerLeaseId === null) {
        await markForCleanup(lease);
        if (lease.provider === null) counts.released += 1;
        else counts.failed += 1;
        continue;
      }
      try {
        const module = registeredProvider(lease.provider);
        await module.destroy(await leaseContext(lease), leaseRef(lease));
        // **Only a resolved destroy ends the row**, and `destroyOnMissing` is why that is a rule rather than an
        // assumption. A provider declaring `resolves` can tell an already-gone sandbox from a failed call and
        // answers by resolving; one declaring `throws` cannot tell them apart, so its error is evidence of
        // nothing. In neither case may a throw be read as "already gone and therefore done".
        await leaseRepo.updateLease(db, lease.id, { status: "released", releasedAt: new Date(), failureReason: null });
        counts.released += 1;
      } catch (err) {
        const attempts = lease.cleanupAttempts + 1;
        const exhausted = attempts >= MAX_CLEANUP_ATTEMPTS;
        if (exhausted) counts.failed += 1;
        // Verbatim, because this is the provider's own words channel — the same one the probe's disclosure uses.
        await leaseRepo.updateLease(db, lease.id, { status: exhausted ? "failed" : "pending_cleanup", cleanupAttempts: attempts, failureReason: messageOf(err) });
        // A `throws` provider's error may mean the sandbox was already gone, so it is a warning; a `resolves`
        // provider's error means the sandbox is still there and nobody could remove it, which is an error.
        const unknowable = deps.providers.get(lease.provider as SandboxProviderKey)?.destroyOnMissing === "throws";
        const line = { leaseId: lease.id, provider: lease.provider, providerLeaseId: lease.providerLeaseId, attempts, exhausted, message: messageOf(err) };
        if (unknowable) log.warn("a sandbox lease could not be torn down, and this provider cannot say whether it is already gone", line);
        else log.error("a sandbox lease could not be torn down and is still there", line);
      }
    }
    return counts;
  }

  /**
   * The `browser-pools` phase (D5). Every sandbox environment whose provider runs browsers and keeps a pool is
   * reconciled against the size its config asks for: topped up where it is short, trimmed where it is over. A
   * disabled environment, and one whose config no longer asks for a pool, is reconciled to zero rather than
   * skipped, because the pods a pool once made are still running and still paid for until something says
   * otherwise — the provider's own sweep is what says it. A pool that cannot be reconciled is a warning
   * carrying the provider's own sentence, never a thrown phase: one cluster that is down must not stop
   * another's pool from being kept warm.
   */
  async function ensureBrowserPools(_now: Date): Promise<{ created: number; failed: number }> {
    const counts = { created: 0, failed: 0 };
    for (const environment of await repo.listSandboxEnvironments(db)) {
      const module = environment.provider === null ? null : deps.providers.get(environment.provider as SandboxProviderKey);
      if (!module?.capabilities.browser || !module.ensureBrowserPool) continue;
      const asked = environment.config.browserPoolSize;
      // A place whose config never had the field has never had a pool and has nothing to trim; one whose field
      // says zero may have had one yesterday, and the one list call a trim costs is paid to find out.
      if (typeof asked !== "number") continue;
      const size = environment.status === "active" && asked > 0 ? asked : 0;
      try {
        const credentials = await resolveCredentials(environment.companyId, environment.name, environment.config);
        const ctx = providerContext({ companyId: environment.companyId, environmentId: environment.id, name: environment.name, config: { ...environment.config, browserPoolSize: size }, credentials });
        const { created } = await module.ensureBrowserPool(ctx);
        counts.created += created;
        if (created > 0) log.info("browser pool topped up", { companyId: environment.companyId, environmentId: environment.id, provider: module.key, created, size });
      } catch (err) {
        counts.failed += 1;
        log.warn("a browser pool could not be topped up", { companyId: environment.companyId, environmentId: environment.id, provider: module.key, message: messageOf(err) });
      }
    }
    return counts;
  }

  async function loadLease(companyId: string, id: string): Promise<leaseRepo.LeaseRow> {
    const row = await leaseRepo.findLease(db, companyId, id);
    if (!row) throw new NotFoundError("Environment lease not found", { companyId, leaseId: id });
    return row;
  }

  /**
   * The operator's "stop paying for that". Unconditional teardown, so it works on a `pending_cleanup` row and on
   * one whose environment is gone. A teardown the provider refuses is **not** reported as released: the row goes
   * back on the reaper's queue carrying the provider's words, and the operator is told it did not happen.
   */
  async function releaseLease(companyId: string, id: string): Promise<EnvironmentLease> {
    await requireCompany(companyId);
    const row = await loadLease(companyId, id);
    if (row.status === "released") return leaseRepo.toEnvironmentLease(row);
    if (row.provider === null || row.providerLeaseId === null) {
      await markForCleanup(row);
      return leaseRepo.toEnvironmentLease(await loadLease(companyId, id));
    }
    try {
      const module = registeredProvider(row.provider);
      await module.destroy(await leaseContext(row), leaseRef(row));
    } catch (err) {
      await leaseRepo.updateLease(db, row.id, { status: "pending_cleanup", failureReason: messageOf(err) });
      throw new DomainError("environment_lease_unavailable", 502, sentences.environmentLeaseUnavailable(row.environmentName), { leaseId: id });
    }
    return leaseRepo.toEnvironmentLease(await leaseRepo.updateLease(db, row.id, { status: "released", releasedAt: new Date(), failureReason: null }));
  }

  return {
    ensureLocal,
    backendFor,
    browserLauncherFor,
    resolveEnvironment,
    acquireForRun,
    releaseForRun,
    acquireForBrowser,
    releaseForBrowser,
    browserLeaseStatus,
    renewBrowserLease,
    reapLeases,
    ensureBrowserPools,
    releaseLease,

    /** Every lease ever taken on one environment, newest first. The operator's "what is open, and what failed". */
    async leases(companyId: string, environmentId: string): Promise<EnvironmentLease[]> {
      await requireCompany(companyId);
      await load(companyId, environmentId);
      return (await leaseRepo.listLeasesForEnvironment(db, companyId, environmentId)).map(leaseRepo.toEnvironmentLease);
    },

    /** One lease by its own id, which is how a row whose environment has been deleted is still reachable. */
    async lease(companyId: string, id: string): Promise<EnvironmentLease> {
      await requireCompany(companyId);
      return leaseRepo.toEnvironmentLease(await loadLease(companyId, id));
    },

    /**
     * What this server can actually do, composed from what the adapter registry and the provider registry
     * declare and from nothing else. The operator's page hides a surface a provider does not claim rather than
     * offering a button that 404s.
     */
    async capabilities(companyId: string): Promise<EnvironmentCapabilitiesResponse> {
      await requireCompany(companyId);
      const harnesses = deps.registry.list().map((m) => ({ kind: m.kind, drivers: m.drivers }));
      const composed = getEnvironmentCapabilities({ harnesses, providers: deps.providers.declarations() });
      return { ...composed, drivers: [...composed.drivers] };
    },

    /** Ask a saved place whether it works, and remember the answer where the list can show it. */
    async probe(companyId: string, id: string): Promise<EnvironmentProbeResult> {
      await requireCompany(companyId);
      const row = await load(companyId, id);
      const result = await runProbe({
        companyId,
        environmentId: row.id,
        name: row.name,
        driver: row.driver as EnvironmentDriver,
        provider: row.provider as SandboxProviderKey | null,
        config: row.config,
        envVars: row.envVars,
      });
      await repo.updateEnvironment(db, companyId, id, { lastProbe: result, lastProbeOk: result.ok, lastProbeAt: new Date(result.at) });
      return result;
    },

    /**
     * The same question about a draft nothing has stored yet, so the create form can say yes before the operator
     * commits. The config goes through `normalizeConfig` first, which is what refuses a pasted value where a
     * vault key belongs — a draft probe is not a hole in that rule.
     */
    async probeConfig(companyId: string, draft: EnvironmentProbeConfig): Promise<EnvironmentProbeResult> {
      await requireCompany(companyId);
      const shape = fieldsFor(draft.driver, draft.provider);
      const config = await normalizeConfig(companyId, shape, draft.config);
      return runProbe({
        companyId,
        environmentId: null,
        name: draft.name ?? shape.label,
        driver: draft.driver,
        provider: draft.provider,
        config,
        envVars: {},
      });
    },

    /** The one-off for companies that predate P4a. Idempotent, so it costs one query per company and writes nothing twice. */
    async ensureLocalForAllCompanies(): Promise<number> {
      let made = 0;
      for (const companyId of await listCompanyIds(db)) {
        const before = await repo.findLocalEnvironment(db, companyId);
        if (before) continue;
        await ensureLocal(companyId);
        made += 1;
      }
      if (made > 0) log.info("local environments created for companies that predate P4a", { companies: made });
      return made;
    },

    /** Where an agent with no environment of its own runs. Null only for a company whose rows were deleted by hand. */
    async defaultFor(companyId: string): Promise<repo.EnvironmentRow | null> {
      return repo.findDefaultEnvironment(db, companyId);
    },

    async list(companyId: string): Promise<Environment[]> {
      await requireCompany(companyId);
      const [rows, leases, agents] = await Promise.all([
        repo.listEnvironments(db, companyId),
        repo.countOpenLeasesByEnvironment(db, companyId),
        repo.countAgentsByEnvironment(db, companyId),
      ]);
      return rows.map((row) => repo.toEnvironment(row, { activeLeases: leases.get(row.id) ?? 0, agentCount: agents.get(row.id) ?? 0 }));
    },

    async get(companyId: string, id: string): Promise<Environment> {
      await requireCompany(companyId);
      return present(companyId, await load(companyId, id));
    },

    async create(companyId: string, input: EnvironmentCreate): Promise<Environment> {
      await requireCompany(companyId);
      // Thrown before anything is written, so a refused configuration leaves no row and no half-made name.
      const config = await normalizeConfig(companyId, fieldsFor(input.driver, input.provider), input.config);
      assertProviderAccepts(input.driver, input.provider, config);
      if (input.driver === "local" && (await repo.findLocalEnvironment(db, companyId))) {
        throw new ConflictError("This organization already has its own machine; there is nothing a second one would mean", { field: "driver" });
      }
      let row: repo.EnvironmentRow;
      try {
        row = await repo.insertEnvironment(db, {
          id: newId(),
          companyId,
          name: input.name,
          description: input.description,
          driver: input.driver,
          provider: input.provider,
          // Never on create: the first environment a company has is the `Local` row it was made with, and a new
          // one becoming the default is a separate, deliberate patch.
          isDefault: false,
          config,
          envVars: input.envVars,
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw nameTaken(input.name);
        throw err;
      }
      log.info("environment created", { companyId, environmentId: row.id, driver: row.driver, provider: row.provider });
      return present(companyId, row);
    },

    async patch(companyId: string, id: string, patch: EnvironmentPatch): Promise<Environment> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        const current = await repo.findEnvironment(tx, companyId, id);
        if (!current) throw new NotFoundError("Environment not found", { companyId, environmentId: id });
        const changes: repo.EnvironmentChanges = {};
        if (patch.name !== undefined) changes.name = patch.name;
        if (patch.description !== undefined) changes.description = patch.description;
        if (patch.status !== undefined) changes.status = patch.status;
        if (patch.envVars !== undefined) changes.envVars = patch.envVars;
        if (patch.config !== undefined) {
          const driver = current.driver as EnvironmentDriver;
          const provider = current.provider as SandboxProviderKey | null;
          changes.config = await normalizeConfig(companyId, fieldsFor(driver, provider), patch.config);
          assertProviderAccepts(driver, provider, changes.config);
        }
        if (patch.isDefault !== undefined) {
          if (patch.isDefault) {
            // One transaction, because `environments_company_default_uq` would refuse the intermediate state.
            await repo.clearDefaultExcept(tx, companyId, id);
            changes.isDefault = true;
          } else if (current.isDefault) {
            throw new ConflictError("Make another environment the default instead; an organization always has one", { field: "isDefault" });
          }
        }
        const updated = await repo.updateEnvironment(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Environment not found", { companyId, environmentId: id });
        return updated;
      });
      return present(companyId, row);
    },

    /** What deleting would take with it, so the confirm says a number rather than a warning. */
    async deleteImpact(companyId: string, id: string): Promise<EnvironmentDeleteImpact> {
      await requireCompany(companyId);
      const row = await load(companyId, id);
      const [agents, activeLeases] = await Promise.all([repo.listAgentsIn(db, companyId, row.id), repo.countOpenLeasesIn(db, companyId, row.id)]);
      return { agents, activeLeases, isDefault: row.isDefault };
    },

    /**
     * The default is refused; everything else goes, and `agents.environment_id`'s `on delete set null` leaves its
     * agents running in the company default rather than pointing at nothing. A lease row survives the delete on
     * purpose: it is the only durable reference the reaper has to a sandbox the operator is paying for.
     */
    async remove(companyId: string, id: string): Promise<void> {
      await requireCompany(companyId);
      const row = await load(companyId, id);
      if (row.isDefault) throw new ConflictError("This is where work runs when nobody chose; make another environment the default first", { field: "isDefault" });
      if (!(await repo.deleteEnvironment(db, companyId, id))) throw new NotFoundError("Environment not found", { companyId, environmentId: id });
      log.info("environment deleted", { companyId, environmentId: id, driver: row.driver });
    },
  };
}

export type EnvironmentService = ReturnType<typeof createEnvironmentService>;
